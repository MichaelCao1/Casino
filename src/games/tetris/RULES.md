# 俄罗斯方块（Tetris）规则卡与金标证据

- **游戏 ID**：`tetris`
- **规则版本**：`tetris-srs-7bag-v1`
- **估值器版本**：`tetris-eval-v1`
- **规则依据与来源**：Tetris Guideline（2009 版）核心规范 —— 标准 `10 × 20` 棋盘、7-bag 袋式随机发块（Random Generator）、SRS（Super Rotation System）旋转中心与 5 步踢墙表（JLSTZ / I / O）、Extended Placement 15 步贴地锁定上限。

---

## 1. 人数与席位约定

- **合同席位**：`minSeats = 1`，`maxSeats = 1`。
- **API 行动席位**：仅 `0` 号位为玩家席位（真人或策略 Bot）；旁观视图传 `seat = null`，其余席号视为越权并拒绝。
- **独立双棋盘 PVE 幽灵对照**：
  - 在 `pve-score`、`pve-race`、`pve-timer` 模式下，权威引擎内部维护一名**同序列幽灵对手 Bot**（`ghost`），拥有完全独立的 `10 × 20` 棋盘、得分、消行、空洞与高度指标，与玩家共享完全相同的 7-bag 方块序列且互不发送垃圾行。
  - 幽灵对手不占用 API 席位；终局 `outcome.scores` 恒为长度 1 的 `[playerScore]`，`outcome.winners` 为 `[0]`（玩家胜）或 `[]`（幽灵胜 / 平局 / 经典单人堆顶），并同步返回 `outcome.seatResults = [result]`（`'win' | 'loss' | 'draw'`）以区分负局与平局。

---

## 2. 公开配置（`publicOptions` 与 `publicOptionDetails`）

- `publicOptions` 导出经过严格校验的字符串键名数组：`['mode', 'ghostLevel', 'targetLines', 'maxPieces', 'timeLimitSec', 'previewCount']`，供权威服务端白名单放行与入参键名校验。
- `publicOptionDetails` 保留完整结构化配置元数据对象数组，供前端 UI 渲染选项表单。

| 参数键 | 类型 | 默认值 | 取值范围 / 选项 | 说明 |
|---|---|---:|---|---|
| `mode` | `select` | `pve-score` | `pve-score`、`pve-race`、`pve-timer`、`classic` | 同序比成绩、同序消行竞速、同序限时赛、经典单人 |
| `ghostLevel` | `select` | `2` | `1`（入门）– `4`（大师） | PVE 幽灵 Bot 难度等级 |
| `targetLines` | `number` | `20` | `4–100` | `pve-race` 竞速目标消行数 |
| `maxPieces` | `number` | `60` | `14–300` | 单人或比成绩模式的确定性落块上限 |
| `timeLimitSec` | `number` | `120` | `30–300` | `pve-timer` 确定性虚拟时钟上限（秒） |
| `previewCount` | `number` | `5` | `1–5` | 公开可见的后续方块预览数量 |

---

## 3. 发块机制、随机性与可见信息

1. **标准 7-bag**：每 7 块为一袋，包含 `I、O、T、S、Z、J、L` 各 1 块，使用权威 `rng.shuffle`（返回新数组，不修改入参）生成初始袋池。
2. **可序列化种子材料**：`create` 抽取 4 个 32 位无符号整数存入私有 `_private.seedMaterial` 与 `sfc32` 确定性流状态 `_private.prngState`，长对局按无模偏差 Fisher–Yates 续袋；所有中间与终局状态均可无损 `JSON.parse(JSON.stringify(state))` 往返。
3. **可见信息边界**：
   - `observe(state, 0)` 与 `observe(state, null)` 仅公开：当前活动方块、落地幽灵影（`ghostPiece`）、接下来 `previewCount` 块可见预览（`preview`）、已消耗序列前缀、棋盘指标及幽灵对手当前已同步盘面。
   - 严禁泄露 `_private`、种子材料或超出 `previewCount` 的未公开袋；对局进行中 `sameSequenceEvidence.sharedSequencePrefix` 严格限定为玩家已落块的消费前缀，完局后双方棋盘均结算完毕再统一计算终局 `sameSequenceEvidence`，确保 `outcome(state).sameSequenceEvidence` 与 `observe(state, seat).sameSequenceEvidence` 完全一致。
   - 在 `pve-timer` 对局进行中，幽灵对手的可见进度严格受限于 `ghost.pieceIndex <= player.pieceIndex`，杜绝借对手盘面提前泄露后续方块；玩家结束或到时后再确定性推演幽灵对手剩余虚拟时间。

---

## 4. 合法动作、旋转踢墙、重力与暂停

| 动作 ID | 中文标签 | 合法条件与效果 |
|---|---|---|
| `left` | 左移 | 左移 1 格无碰撞；累计重力步数，虚拟时钟 `+250ms` |
| `right` | 右移 | 右移 1 格无碰撞；累计重力步数，虚拟时钟 `+250ms` |
| `rotate_cw` | 顺时针旋转 | 按 SRS 顺时针 5 组踢墙偏移依次检测，取首个无碰撞位置；`+250ms` |
| `rotate_ccw` | 逆时针旋转 | 按 SRS 逆时针 5 组踢墙偏移依次检测，取首个无碰撞位置；`+250ms` |
| `soft_drop` | 软降一格 | 下方 1 格无碰撞时可下移 1 格，得分 `+1`，重置重力计数；`+200ms` |
| `lock` | 锁定方块 | 仅在方块已贴地/贴堆（不可下移）时合法；不额外加下落分，立即锁定；`+350ms` |
| `hard_drop` | 硬降锁定 | 非暂停时恒合法；直落至 `ghostPiece.y`，得分 `+2 × 下落格数`，立即锁定；`+350ms` |
| `pause` | 暂停对局 | 未暂停时合法；冻结盘面与虚拟时钟（`+0ms`），递增 `pauseCount` |
| `resume` | 继续对局 | 仅在已暂停时为**唯一合法动作**；恢复对局（`+0ms`），与未暂停同操作序列结果完全一致 |

- **确定性重力**：每 `gravityInterval = max(1, 5 - floor((level - 1) / 2))` 次水平/旋转操作触发 1 格重力下落；贴地状态下最多允许 `15` 次水平/旋转微调（Guideline 15-move 规则），单块总操作上限 `48` 次自动锁定，杜绝无限拖延。
- **不读取真实时间或环境随机源**：所有时钟推进均基于确定性动作耗时，可 100% 逐帧重放。

---

## 5. 消行计分、棋面指标与堆顶判定

- **速度等级**：`level = 1 + floor(lines / 10)`。
- **消行得分**：
  - 单消（Single）：`100 × level`
  - 双消（Double）：`300 × level`
  - 三消（Triple）：`500 × level`
  - 四消（Tetris）：`800 × level`；连续四消触发 **Back-to-Back**（`× 1.5 = 1200 × level`），不消行落块不断 B2B，1–3 行普通消行重置 B2B。
  - **连消（Combo）**：连续多块消行时，第 2 次起附加 `50 × combo × level`。
  - **全清（Perfect Clear）**：消行后盘面完全清空，附加 `1800 × level`。
- **棋面指标**：实时统计 `holes`（被上方实块封盖的空洞数）、`maxHeight`、`aggregateHeight`、`bumpiness`（相邻列高差之和）、`wellDepth`、`filledCells`（未越顶锁定时满足守恒式 `filledCells = 4 × piecesLocked - 10 × lines`）。
- **堆顶判定（Top-Out）**：
  - **出生格受阻（Block-Out）**：新方块在标准出生位与现有堆叠重叠。
  - **越顶锁定（Lock-Out）**：方块锁定时任意组成格位于可视区顶部（`y < 0`）之上。

---

## 6. 终局、平局与赛事差异

- **`classic`（经典单人）**：在 `maxPieces` 块内未堆顶完赛判胜（`winners: [0]`）；堆顶结束判负（`winners: []`），`scores: [player.score]`。
- **`pve-score`（同序比成绩）**：双方独立完成 `maxPieces` 块（先堆顶方冻结成绩，若玩家提前堆顶则幽灵对手即时推演完剩余配额）。胜负顺序：**总分 → 消行数 → 未堆顶优先 → 平局**。
- **`pve-race`（同序消行竞速）**：率先达到 `targetLines` 获胜；一方先堆顶判对方胜；同块达标依次比较 **消行数 → 总分 → 更短虚拟用时 → 平局**；若达上限块数（`max(maxPieces, targetLines × 5)`）均未达标，按消行数与总分决胜。
- **`pve-timer`（同序限时赛）**：确定性虚拟时钟达到 `timeLimitSec × 1000 ms` 或玩家堆顶时结算，幽灵对手在相同虚拟时长预算内跑完同序队列后按 **总分 → 消行数 → 未堆顶优先 → 平局** 裁定。
- **赛事差异**：单局排位或锦标赛以统一固定种子（同一 7-bag 序列）下 `scores[0]`（及同序净胜分差）计分；不支持多人互发垃圾行。

---

## 7. Bot 分级、声明式战术契约与诚实估值

- **四级原生 Bot（`bot(view, legal, level)`）**：
  - **L1 入门**：仅当前块水平/旋转搜索，弱化空洞与起伏权重，带居中倾向。
  - **L2 标准**：当前块完整 SRS 踢墙搜索，采用 Dellacherie/El-Tetris 结构启发式。
  - **L3 进阶**：增加软降穿插（Tuck）搜索 + `preview[0]` 1 步公开前瞻与连消权重。
  - **L4 大师**：完整软降穿插 + `preview[0..1]` 2 步集束前瞻与模式自适应（比成绩重四消/连消，竞速重零洞快消）。
- **战术契约（`botContract` + `signals`）**：公开 21 项标量信号（含 `holes`、`dangerRatio`、`canClearNow`、`atBestTarget`、`bestTargetDx`、`bestTargetRotDelta`、`hardDropQuality`、`scoreDiff` 等）与 8 项合法动作，供战术脚本直接消费。
- **诚实估值（`evaluate(view, legal, budget)`）**：
  - 返回 `{ metric: 'expectedScore', evaluatorVersion: 'tetris-eval-v1', version: 'tetris-eval-v1', calibrated: false, samples, values, bestAction, uncertainty }`（同时在默认导出对象上暴露 `evaluatorVersion: 'tetris-eval-v1'`）。
  - 仅在当前盘面与公开可见 `view.preview` 上进行确定性推演，**绝不模拟或偷窥未公开的后续 7-bag 序列**；所有合法动作使用统一前瞻深度，按实测节点数上报 `samples`，并诚实标记 `calibrated: false`。

---

## 8. 固定金标测试证据（`fixtures.mjs` & `index.test.mjs`）

验证命令（由协调者/监工在仓库根目录执行）：

```bash
node --test src/games/tetris/index.test.mjs
```

核心金标用例清单：
1. **合同与非法输入负例**：验证 `seats !== 1`、残缺 `rng`、越界 `options`、越权 `seat = 1`、未暂停调用 `resume`、悬空调用 `lock`、靠墙 `left`、贴地 `soft_drop`、终局后再提交均抛错，且 `apply` 不修改入参状态。
2. **7-bag 与信息隔离**：验证 `rng.shuffle` 返回新数组不改入参、每 7 块精准排列 7 种方块、全状态 JSON 往返一致，以及 `hiddenBagA` vs `hiddenBagB`（首袋相同、次袋相反）下 `observe`、`signals`、`bot`、`evaluate` 输出完全一致（零隐藏信息泄露）。
3. **SRS 踢墙与软/硬降**：
   - T 块贴左墙 `1→2` 顺转触发踢墙 #1 `[+1, 0]`；
   - I 块贴左墙 `1→0`（踢墙 #1 `[+2, 0]`）与 `1→2`（踢墙 #2 `[+2, 0]`）；
   - I 块软降 19 格贴地后顺转 `0→1` 触发地板踢墙 #4 `[+1, -2]`，随后 `lock` 保留精确软降分 `19`。
4. **消行、空洞与守恒**：`GOLDEN_BAGS.singleLineClear` 执行 16 步脚本在第 4 块精准单消，得分 `38 + 36 + 36 + 32 + 100 = 242`、空洞 `0`、实格 `6 = 4×4 - 10×1`；倒 T 落地精准产生 `2` 空洞；验证四消 + 全清（`2600`）与 L2 连四消 + 连消（`2500`）。
5. **堆顶、暂停与重放一致**：验证中心直落必触发堆顶终局；在多处插入 `pause`/`resume` 并每步 JSON 往返，终盘状态、虚拟时钟与幽灵盘面和无暂停重放完全一致。
6. **四模式有限终局与同序证据**：实测 `classic`、`pve-score`、`pve-race`、`pve-timer` 均有限完局，`sameSequenceEvidence.sequenceAligned === true`；验证多粒种子下 L3/L4 Bot 显著优于 L1，两组声明式战术策略产生不同合法轨迹，以及 `evaluate` 明确区分「转向消行」与「原地硬降造洞」的决策损失。
