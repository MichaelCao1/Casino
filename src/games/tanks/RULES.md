# 坦克大战（`tanks`）规则卡与接口规范

- **规则 ID**：`tanks`
- **游戏名称**：坦克大战（抽象街机版）
- **引擎版本**：`1.0.0`
- **分类**：街机（`arcade`）
- **席位范围**：**4–6 席**（`minSeats: 4`，`maxSeats: 6`；拒绝 3 席及以下或 7 席及以上）
- **随机来源**：仅在 `create({ seats, rng, options })` 阶段使用权威端提供的无偏 `rng.shuffle` 与 `rng.int` 分配可重放的出生点与初始朝向；对局开始后的所有 tick 结算完全确定性，不调用 `Math.random()` 或真实时钟。

---

## 1. 竞技场与瓦片规则

- 默认封闭网格尺寸为 **13 × 13**（坐标 `x ∈ [0, 12]`、`y ∈ [0, 12]`，左上角 `(0, 0)`，`+x` 向东，`+y` 向南）。
- 外圈边界（`x = 0`、`x = 12`、`y = 0`、`y = 12`）恒为不可破坏**钢墙（`steel` / `#`）**，确保竞技场严格封闭。
- 瓦片类型：
  - `empty`（`.`）：可通行的空地。
  - `steel`（`#`）：不可破坏的实心钢墙；阻挡坦克通行、视线与炮弹（命中后炮弹销毁、钢墙完好）。
  - `brick`（`B`）：可破坏砖墙（耐久 1）；阻挡坦克通行与视线，但被任意炮弹命中后立即销毁并变为 `empty`。
- 内置两张对称地图：`bastion`（堡垒街区，默认）与 `crossroads`（十字要冲）。
- 4 席对局使用 4 个对称角落出生位洗牌分配；5–6 席使用 6 个对称出生位洗牌分配，每位坦克初始面向开阔空地且开局第 0 刻不存在无遮挡的出生点直瞄。

---

## 2. 行动顺序与同步固定 Tick 机制

- **输入收集阶段**：每个 tick 开始时，`actors(state)` 返回本刻**存活且尚未提交动作**的座位数组（升序）。
- **并发隐藏**：在收齐本刻全部存活席位输入前，状态停留在当前 `tick`；`observe(state, seat)` 严格隐藏其他席位已提交但尚未结算的动作，旁观者（`seat = null`）同样不可见任何未结算动作。
- **超时兜底**：若权威服务器触发单席超时，可直接为该席提交默认合法动作 `'wait'`（已标记 `isDefault: true, timeoutFallback: true`）。
- **提交顺序无关**：收齐全部存活席位输入后，引擎在 `apply` 内自动同步推进 1 刻；结果与各席位提交顺序完全无关。

### 单刻确定性结算管线（Tick `T` → `T + 1`）

1. **阶段 1 — 同步转向**：所有选择 `turn_left` / `turn_right` 的存活坦克原地旋转 90°。
2. **阶段 2 — 同步移动与碰撞裁决**：
   - `move_forward` / `move_backward` 计算目标格；若目标为越界、钢墙或砖墙，则取消移动并记录 `wall_block` 事件（0 伤害）。
   - **对穿交换（`swap`）**：两辆坦克试图互换相邻格位时，双方同时取消移动并记录 `tank_collision`。
   - **同格争抢与链式阻挡（`contested` / `occupied`）**：迭代不动点消解，凡多个坦克目标落在同一格时，所有试图移入该格的移动者均退回原位（完全对称，无座位号偏置）；首尾相接且前车顺利腾空格位的车队可同步前进。
3. **阶段 2.5 — 移动后反穿模检测**：若坦克在阶段 2 直接踏入敌方已有炮弹所在格，立即触发命中并销毁炮弹，防止与炮弹对穿。
4. **阶段 3 — 同步开火**：仍存活且本刻选择 `fire` 的坦克按座位升序生成炮弹（初位置为炮口格，朝向为坦克朝向，速度默认 `2` 格/刻），并进入 `fireCooldown` 冷却（默认 `2` 刻）。
5. **阶段 4 — 炮弹分步飞行与同刻命中**：
   - 炮弹每刻执行 `projectileSpeed` 次 1 格微步（默认 2 微步）。
   - 每一微步内**先统一判定全部炮弹**与墙体/敌方坦克的碰撞，再统一销毁被击中的砖墙与结算全部伤害（同微步多弹命中同一目标均计伤害与击杀归属，互相击中同时生效，严格与座位编号和遍历顺序无关）。
   - 炮弹不会误伤发射者自身，炮弹之间不空中互相抵消。
   - 坦克生命值（默认 `maxHp = 3`）降至 `0` 时立即淘汰（`alive = false`，`eliminatedTick = T`），自下一刻起退出 `actors(state)`。
6. **阶段 5 — 存活与冷却结算**：仍存活的坦克 `survivedTicks += 1`；本刻未开火且 `cooldown > 0` 的坦克 `cooldown -= 1`。

---

## 3. 合法动作与真人输入映射

| 规范动作 ID | 中文标签 | 快捷键 | 类别 | 合法条件与说明 |
|---|---|---|---|---|
| `move_forward` | 前进 | `W` | `move` | 始终合法（遇墙或阻挡时原地受阻） |
| `turn_left` | 左转 | `A` | `turn` | 始终合法，原地逆时针旋转 90° |
| `turn_right` | 右转 | `D` | `turn` | 始终合法，原地顺时针旋转 90° |
| `move_backward` | 后退 | `S` | `move` | 始终合法，保持朝向后退 1 格 |
| `fire` | 开火 | `Space` | `combat` | 仅当 `cooldown === 0` 时合法；冷却中提交将抛错 |
| `wait` | 待机 | `E` | `wait` | 始终合法；默认超时兜底动作 |

`resolveAction(state, seat, input)` 额外支持键盘按键（`W/A/S/D`、方向键、`Space`、`Enter`、`E`）、中文标签及相对四向输入 `{ dir: 'N'|'E'|'S'|'W' }`，并返回经过规则校验的规范动作对象。

---

## 4. 终局、平局与计分规则

### 终局条件

1. **最后存活（`last_standing`）**：存活坦克仅剩 1 名时立即结束，该存活者为唯一胜者（`最后存活获胜`）。
2. **同刻全灭（`mutual_elimination`）**：存活坦克降至 0 名时立即结束，最后一批淘汰（`eliminatedTick` 最大）的坦克进入决胜梯队比较战绩；若同分则判定平局（`同刻互毁平局`）。
3. **回合上限（`tick_limit`）**：达到 `maxTicks`（默认 `80` 刻）且仍有 2 名以上存活时结束，所有存活者进入决胜梯队比较战绩；若最高分并列则判定平局（`到达回合上限，平局`）。

### 计分公式

```text
tierBonus = (是否属于决胜梯队) ? max(10000, (maxTicks + 10) * 50) : 0
score[seat] = tierBonus + survivedTicks + kills * 100 + hits * 25 + (alive ? hp * 20 : 0)
```

- `outcome(state)` 未结束返回 `null`，终局返回 `{ winners, scores, reason, tie, ending }`。
- 恒满足：`winners` 严格等于 `scores` 中取得最高分的所有席位（升序）。

### 赛事差异

- 单局制直接使用 `outcome.winners` 与 `outcome.scores` 判定名次。
- 多局循环/积分锦标赛可按每局名次分叠加（建议：单胜 +4、并列胜 +2、按 `scores` 次序区分第 2–6 名），并可配置地图轮换（`bastion` / `crossroads`）与固定每局种子序列实现公平同场对照。

---

## 5. 渲染器消费的 `observe(state, seat)` Schema（v1）

供前端（`ui/arena`）直接渲染棋盘、坦克朝向/血条/冷却、炮弹插值动画、特效与战术 HUD：

```json
{
  "kind": "tanks",
  "schemaVersion": 1,
  "seat": 0,
  "isSpectator": false,
  "phase": "collecting",
  "tick": 1,
  "maxTicks": 80,
  "ticksRemaining": 79,
  "mapId": "bastion",
  "board": {
    "width": 13,
    "height": 13,
    "tiles": [["steel", "..."], ["steel", "empty", "brick", "..."]],
    "legend": { "empty": "空地", "steel": "钢墙", "brick": "砖墙" }
  },
  "tanks": [
    {
      "seat": 0,
      "label": "1号坦克",
      "color": "#38bdf8",
      "x": 1,
      "y": 1,
      "dir": "E",
      "dx": 1,
      "dy": 0,
      "hp": 3,
      "maxHp": 3,
      "alive": true,
      "cooldown": 2,
      "fireCooldown": 2,
      "canFire": false,
      "kills": 0,
      "hits": 0,
      "survivedTicks": 1,
      "eliminatedTick": null,
      "isSelf": true,
      "submitted": false
    }
  ],
  "projectiles": [
    {
      "id": "p-1",
      "owner": 0,
      "x": 3,
      "y": 1,
      "prevX": 1,
      "prevY": 1,
      "dir": "E",
      "dx": 1,
      "dy": 0,
      "speed": 2,
      "spawnTick": 0
    }
  ],
  "self": {
    "seat": 0,
    "alive": true,
    "awaitingInput": true,
    "submitted": false,
    "pendingAction": null,
    "x": 1,
    "y": 1,
    "dir": "E",
    "hp": 3,
    "maxHp": 3,
    "cooldown": 2,
    "canFire": false,
    "sensors": {
      "frontBlocked": false,
      "frontTile": "empty",
      "frontTank": false,
      "backBlocked": true,
      "backTile": "steel",
      "leftBlocked": true,
      "leftTile": "steel",
      "rightBlocked": false,
      "rightTile": "empty",
      "enemyInFrontSight": false,
      "enemyInFrontDistance": null,
      "enemyInFrontSeat": null,
      "enemyInSightDirs": [],
      "enemyToLeft": false,
      "enemyToRight": false,
      "enemyBehind": false,
      "nearestEnemyDistance": 10,
      "nearestEnemySeat": 1,
      "nearestEnemyDir": "E",
      "nearestEnemyRelativeDirs": ["front"],
      "incomingThreat": false,
      "incomingThreatDirs": [],
      "safeMoveForward": true,
      "safeMoveBackward": false,
      "brickInFront": false,
      "steelInFront": false
    }
  },
  "table": {
    "seats": 4,
    "aliveCount": 4,
    "pendingSeats": [0, 1, 2, 3],
    "submittedCount": 0,
    "projectileSpeed": 2,
    "fireCooldown": 2,
    "scores": [61, 61, 61, 61]
  },
  "lastTick": {
    "tick": 0,
    "actions": { "0": "fire", "1": "move_forward", "2": "turn_left", "3": "wait" },
    "events": []
  },
  "outcome": null,
  "message": "第 1 刻：轮到 1号坦克提交指令"
}
```

- 旁观者调用 `observe(state, null)` 时：`seat = null`、`isSpectator = true`、`self = null`，所有坦克 `isSelf = false`。
- `lastTick.events` 事件类型：`turn`、`move`、`wall_block`、`tank_collision`、`fire`、`projectile_hit_wall`、`hit`、`elimination`，可直接驱动渲染层特效（炮口火光、砖墙爆碎、碰撞火花、受击与击毁动画）。

---

## 6. 标量信号、白名单战术脚本 DSL 与内置 Bot

- `signals(view, actionList)`：基于当前座位可见视图输出 34 项有限数值标量（见 `ALLOWED_SIGNAL_KEYS`），包括 `frontBlocked`、`frontClear`、`frontBrick`、`enemyInSight`、`enemyInSightDistance`、`enemyToLeft`、`enemyToRight`、`incomingThreat`、`frontSafe`、`backSafe`、`canFire`、`nearestEnemyDistance` 等。
- **白名单受限解释器**（`validateTacticScript` / `parseTacticText` / `runTacticScript`）：
  - 仅消费当前座位 `view` 与 `legalActions`，无 `eval`/动态代码执行，拒绝原型链污染键与非白名单信号/字段/运算符。
  - 硬上限：文件体积 `<= 16384B`、规则条数 `<= 32`、单条条件数 `<= 8`、单刻运算步数 `<= 256`。
  - 任意校验失败、越权字段或超预算均自动回退到合法兜底动作 `'wait'`，并返回 `fallbackUsed: true` 与明确 `fallbackReason`。
- **文本 DSL 语法示例**：
  ```text
  # 前方阻挡则转向，可见对手且路径通畅则发射，否则巡逻
  priority 100: when enemyInSight == 1 and canFire == 1 => fire
  priority 80: when frontBlocked == 1 => turn_right
  priority 10: always => move_forward
  ```
- **内置对照预设**（`TACTIC_PRESETS`）：
  - `patrol_clockwise`（顺时针巡逻）：遇阻右转，见敌且通畅则射击，否则前进。
  - `patrol_counterclockwise`（逆时针巡逻）：遇阻左转，见敌且通畅则射击，否则前进（同场产生与顺时针截然不同的巡逻轨迹）。
  - `hunter`（主动追击）：优先规避来袭弹道、转向锁敌与破砖推进。
  - `sentinel`（稳健哨兵）：规避后撤、冷却期风筝、原地旋转索敌。
- **`botContract` 与共享平台策略样例（`sample-profile.json`）**：
  - 插件默认导出 `botContract`，声明全部 6 个稳定动作 ID（`actions`）、34 项可见数值战术信号（`signals`）、共享平台比较符（`ops: ['eq', 'lt', 'lte', 'gt', 'gte']`）、中文 `actionLabels` / `signalLabels` 与补充别名表 `actionAliases` / `signalAliases`（支持直接编译“前方阻挡则转向，可见对手且路径通畅则发射，否则巡逻”等自然中文战术，其中 `转向`→`turn_right`、`发射`→`fire`、`巡逻`→`move_forward`、`前方阻挡`→`frontBlocked`、`可见对手`→`enemyInSight`、`路径通畅`→`frontClear`）。
  - 导出 `sampleProfile`（与 `src/games/tanks/sample-profile.json` 一致），严格遵循共享平台 `parseBotProfile` 格式 `{ version: 1, name, game: 'tanks', intelligence, fallback: 'wait', rules: [{ when: { signal, op: 'eq'|'lt'|'lte'|'gt'|'gte', value }, action }] }`，同时保留完整自定义多条件/优先级文本与 JSON DSL 解释器兼容。
- **`bot(stateView, legalActions, level)` 与 1–10 递增努力档位**：
  - `1`（`'beginner'`）→ `patrol_clockwise`（基础巡逻）
  - `2`（`'easy'`）→ `hunter`（基础追击脚本）
  - `3–4` → 1 层战术投影估值（`depth: 1`，威胁前瞻 1–2 刻）
  - `5–6`（`5` = `'normal'` / `'medium'`）→ 含敌方视线暴露检测的战术估值（`depth: 2`，6 档启用 2 刻宽束前瞻）
  - `7–8`（`8` = `'hard'`）→ 双刻序列前瞻估值（`depth: 3`，束宽 3–4）
  - `9–10`（`9` = `'expert'`、`10` = `'master'`）→ 含 3 刻弹道前瞻与对手反击/侧翼响应的完整双刻前瞻估值（`depth: 3`，束宽 5–6）
  - 也可直接传入预设名称、共享平台 JSON Profile 或自定义脚本对象。
- **`evaluate(view, actionList, budget)`**：返回 `{ metric, evaluatorVersion, estimatorVersion, version, calibrated, samples, depth, uncertainty, bestAction, values }`。

---

## 7. 规则来源与参考

- 经典抽象俯视角街机坦克竞技规则（封闭瓦片巷战、可破砖墙与不可破钢墙、四向网格移动与弹道判定，参考 *Battle City* / *Tank Battalion* 街机传统，并针对 4–6 席多人竞技改造为完全对称的同步固定 tick 确定性引擎）。
- 项目接口规范：[CONTRACT.md](../../../CONTRACT.md) 与 [MASTER_PROMPT.md](../../../MASTER_PROMPT.md)。
