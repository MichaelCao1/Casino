# 围棋（Go）规则卡与实现说明

- **规则 ID**：`go`
- **规则版本**：`chinese-area-19x19-v1`
- **默认盘面与规则体系**：19 路（19×19）、双人、中国数子规则（Area Scoring）、黑贴 3¾ 子（7.5 目）、禁自杀、全同再现禁止（Positional Superko）。

---

## 1. 人数、席位与行动顺序

- **支持人数**：严格 2 人（`minSeats = 2`，`maxSeats = 2`），座位号为 `0`、`1`。
- **执子与先手**：
  - 默认 `randomFirst: false` 时，座位 `0` 执黑先行，座位 `1` 执白后行并获贴目。
  - 若开启公开选项 `randomFirst: true`，开局优先通过权威端独立座位流 `rng.forDomain('seats')`（兼容无 `forDomain` 的旧注入 RNG）无偏抽签决定 `blackSeat` 与 `whiteSeat`，不扰动发牌/对局流。
- **阶段机（显式入状态）**：
  1. `play`（行棋阶段）：双方轮流行动，每次仅当前轮次座位在 `actors(state)` 中。
  2. `scoring`（死子标记与点目阶段）：行棋阶段连续两次 `pass` 后自动进入。先由下一行动席确认或标记死子；任一方修改死子会清空双方的确认状态并保持当前操作席继续标记，直至其提交 `agree_score` 交由对方复核；双方均确认则终局计分，任一方提交 `resume_play` 则清空死子标记并恢复 `play` 阶段（由提出争议的一方先行）。
  3. `finished`（终局）：`actors(state)` 返回 `[]`，`outcome(state)` 返回最终胜负与分数。

---

## 2. 坐标系统与可见信息

- **坐标记法**：采用国际通用围棋坐标（列自左向右为 `A–T` 且**跳过字母 `I`**；行自上而下为 `19–1`，例如 19 路左上星位为 `D16`，天元为 `K10`，右下星位为 `Q4`）。
- **完全信息**：围棋无隐藏手牌。`observe(state, seat)` 对席位 `0`、`1` 以及旁观者 `null` 返回一致的公开棋盘视图：
  - `kind: 'go'`
  - `board`: `boardSize × boardSize` 二维矩阵，每个交叉点为 `null`（空）或座位号 `0` / `1`。
  - 同时提供 `ruleSummary`（亦在插件顶层导出供开局前展示）、`seatColors`、`phase`、`turn`、`captures`、`lastMove`、`koPoint`、`deadStones`、`deadBoard`、`agreements`、`scoreEstimate`、`starPoints`、`coords` 与中文 `message`。
  - 公开视图绝不暴露 RNG 或内部可变引用；状态与视图均严格支持 JSON 序列化往返。

---

## 3. 合法动作（`legal(state, seat)`）

所有合法动作均包含唯一字符串 `id`、中文 `label`、分类 `type`/`action` 以及坐标元数据（`row`、`col`、`coord`）：

| 阶段 | 动作 ID | 中文标签 | 说明 |
|---|---|---|---|
| `play` | `play:<COORD>` | `落子 <COORD>` | 在合法空交叉点落子 |
| `play` | `pass` | `停着（虚手）` | 放弃一手；连续两次停着进入 `scoring` |
| `play` | `resign` | `认输` | 中盘认负，立即判对方获胜 |
| `scoring` | `mark_dead:<COORD>` | `标记死子 <COORD>` | 整块标记该棋子所属连通棋串为死子，并重置双方确认 |
| `scoring` | `unmark_dead:<COORD>` | `取消死子 <COORD>` | 整块取消该棋串的死子标记，并重置双方确认 |
| `scoring` | `agree_score` | `确认当前死子标记` / `同意死子并终局计分` | 确认当前死子集合；双方确认后结算终局 |
| `scoring` | `resume_play` | `死活有争议，恢复行棋` | 清空死子标记，恢复行棋并保留历史局面记录 |

---

## 4. 棋规细则

1. **提子（Captures）**：落子后先检查所有正交相邻的对方连通棋块；气数为 0 的对方棋块立即全部提离棋盘，计入 `captures` 统计（数子规则中仅作展示信息）。
2. **禁自杀（Suicide Prohibition）**：在完成提子后，若己方新落子所属连通棋块的气数仍为 0，则该落子为禁着点（不合法）。若落子本身可提走至少一颗对方棋子从而产生气，则合法（提子优先于自杀检查）。
3. **全同再现禁止（Positional Superko）**：除停着外，任何落子（包括简单打劫、双劫循环、三劫循环与跨停着重复）不得使棋盘恢复到本局此前已出现过的任何盘面（含开局空盘与 `resume_play` 之前的所有历史盘面）。扑吃（倒扑）因盘面发生变化而不受劫限制。
4. **双停与死活争议处理**：
   - 连续两次 `pass` 后进入 `scoring` 阶段。
   - 死子按**连通棋串**整块标记或取消。
   - 若双方对死活存在分歧，任一方可随时选择 `resume_play` 恢复行棋，在盘面上实战验证死活；历史盘面集合全程保留，防止借恢复绕过超级劫。

---

## 5. 中国数子计分、贴目与和棋

双方确认死子后，先移除所有约定死子，再按中国数子规则计算双方实占面积：

$$\text{黑方归属子数 } A_B = \text{黑活子数} + \text{仅与黑活子相邻的空交叉点数}$$
$$\text{白方归属子数 } A_W = \text{白活子数} + \text{仅与白活子相邻的空交叉点数}$$
$$\text{黑方得分} = A_B, \qquad \text{白方得分} = A_W + \text{komi}$$

- **默认贴目**：`komi = 7.5`（折合传统贴 $3\frac{3}{4}$ 子）。
  - 19 路共 361 点，无公气时：黑 185 子、白 176 子 → 黑 `185` 对白 `183.5`，黑胜 `1.5` 目（`0.75` 子）；黑 184 子、白 177 子 → 黑 `184` 对白 `184.5`，白胜 `0.5` 目（`0.25` 子）。
- **单官 / 双活公气（Neutral Points）**：同时接触黑白双方的空点（或全空盘未接触任何一方的空点）记入 `neutralPoints`，双方均不加分，差值等价于各半归属。
- **和棋（Draw）**：默认 `komi = 7.5`（半目）在数学上无和棋；当通过公开选项设置整数贴目（如 `komi: 0` 或 `komi: 7`）且 `黑方得分 === 白方得分` 时，判和（`winners: [0, 1]`）。

---

## 6. 允许的公开配置项（`publicOptions`）

插件通过 `publicOptions: ['boardSize', 'komi', 'randomFirst']` 显式声明允许的公开选项，拒绝未登记字段与越界值：

| 配置项 | 类型 | 默认值 | 允许范围 | 说明 |
|---|---|---|---|---|
| `boardSize` | integer | `19` | `5`–`19` | 棋盘路数（支持 19/13/9 路及小盘测试） |
| `komi` | number | `7.5` | `-50`–`50` | 白方贴目数（默认中国规则 7.5 目） |
| `randomFirst` | boolean | `false` | `true` / `false` | 是否由权威 RNG 抽签决定先手黑方 |

---

## 7. Bot 协议、声明式信号与诚实估值

- **`botContract`**：导出 23 个围棋战术/形势标量信号（`phase_scoring`、`score_diff`、`my_atari_groups`、`opp_atari_groups`、`can_capture`、`max_capture_gain`、`can_save_atari`、`unsettled_points`、`dead_discrepancy` 等）及 7 类动作与完整中文标签。
- **`bot(view, legal, level)`**：1–10 级确定性 Bot（不读取真实时间或外部随机源），涵盖布局角边选点、吃子、救打吃、避自打吃与真眼保护、官子与收单官、定型后主动停着以及点目阶段死子判定与确认/争议恢复，保证 19 路对局可靠推进至终局。
- **`evaluate(view, legal, budget)`**：仅基于公开视图 `view` 与 `legal` 运行有界计算（受 `budget` 限制、不读取隐藏信息），返回：
  - `metric: 'expectedScore'`（中国规则预期分差，单位：目）
  - `calibrated: false`（诚实标注启发式与局部 2-ply 推演未做大规模胜率校准）
  - `samples`（实际执行的候选推演评估次数）
  - `version: 'go-area-tactical-v1'`
  - `values`（覆盖全部合法动作 ID 的有限数值映射）

---

## 8. 规则依据与赛事差异说明

- **参考依据**：
  - 中国围棋协会《中国围棋竞赛规则》（数子法、贴 $3\frac{3}{4}$ 子 / 7.5 目、禁自杀、禁止全局同形再现）。
  - British Go Association — *Comparison of Some Go Rules*（<https://www.britgo.org/rules/compare.html>）。
- **赛事差异**：相较日本规则（数目法、贴 6.5 目、提子计入死活惩罚、收单官无价值），中国数子规则下收单官等价于争得实子，且双方约定死活有争议时可直接恢复行棋证明死活而无需裁判口头裁定，天然适配权威服务端与自动复盘。
