# 五子棋规则卡（自由规则 · 15 路）

- **规则 ID**：`gomoku`
- **规则集**：`freestyle-15x15`（自由五子棋 / Freestyle Gomoku）
- **版本**：`1.0.0`
- **棋盘规格**：15 × 15 交叉点（行索引 `0..14` 自上而下对应 `15..1`，列索引 `0..14` 自左而右对应 `A..O`；天元为 `(7, 7)` / `H8`）

---

## 1. 人数与席位

- **席位限制**：固定 2 人（`minSeats = 2`, `maxSeats = 2`），拒绝任何非 2 席配置。
- **黑白分配**：
  - 默认 `0` 号位执黑先手，`1` 号位执白后手（`options.firstSeat` 可显式指定 `0` 或 `1`）。
  - 若传入 `options.randomizeFirst: true` 且权威服务端提供 `rng.int(n)`，开局通过 `rng.int(2)` 无偏抽签决定先手席位。
  - 棋盘矩阵中以席位号 `0` / `1` 表示落子归属，`null` 表示空位；`observe` 同时提供 `firstSeat` 与 `colors`（`['black','white']` 或 `['white','black']`）。

## 2. 行动顺序

- 由 `firstSeat`（默认 `0` 号位黑方）先行，双方严格交替落子，每次在棋盘上放置 1 枚己方棋子。
- 不允许停着（Pass）、悔棋或移动/提去已落棋子。
- 非当前行动席位提交动作（抢手/连走）会被权威状态机直接抛错拒绝。

## 3. 可见信息

- 五子棋为**完全信息确定性博弈**，不存在私密手牌或隐藏牌库。
- `observe(state, seat)`（`seat` 为 `0`、`1` 或 `null` 旁观）返回公开投影：
  - `kind: 'gomoku'`
  - `board`：15 × 15 二维数组，元素为 `null`（空位）、`0` 或 `1`（落子席位号）
  - `turn`、`seat`、`firstSeat`、`colors`、`moveCount`、`lastMove`、`winningLine`、`winningDirection`、`outcome`、`message`
- 内置 Bot、`signals(view, actionList)` 与 `evaluate(view, actionList, budget)` 仅消费可见棋盘投影，不读取隐含状态、真实时间或外部随机源。

## 4. 合法动作与动作编码

- 对局未结束且轮到 `seat` 时，棋盘上所有值为 `null` 的交叉点均为合法动作；非行动席位及终局后合法动作列表为空 `[]`。
- 动作描述格式：`{ id: "r<row>c<col>", label: "落子 <coord>", row, col, coord }`，例如天元为 `{ id: "r7c7", label: "落子 H8", row: 7, col: 7, coord: "H8" }`。
- `apply(state, seat, actionId)` 仅接受规范动作 ID（无前导零、未越界、未占用、轮到该席、未终局）；任何非法输入均抛错且不污染原状态。

## 5. 终局与平局条件

- **四向五连获胜**：某方落子后，在以下任意一个方向形成至少 5 枚同席连续棋子即立即获胜：
  1. 水平方向（`horizontal`, `dr=0, dc=1`）
  2. 垂直方向（`vertical`, `dr=1, dc=0`）
  3. 主对角线（`diag-down`, `dr=1, dc=1`）
  4. 反对角线（`diag-up`, `dr=1, dc=-1`）
- **长连判胜（自由规则）**：连续 **6 子或以上**（长连 / Overline）同样立即判胜，**无禁手**（不设三三、四四、长连禁手）。原因文案区分为 `黑/白方五连获胜` 与 `黑/白方长连获胜（N连）`。
- **满盘和棋**：当全部 225 格均已落子（`moveCount === 225`）且仍无任一方形成 ≥ 5 连珠时，判为平局（`reason: "满盘和棋"`）。
- 终局后 `actors(state)` 必为空数组 `[]`，`turn` 为 `null`。

## 6. 计分规则

- 胜方获 `1` 分，负方获 `0` 分：`{ winners: [winnerSeat], scores: [1, 0] 或 [0, 1], reason }`。
- 和棋双方各获 `0.5` 分：`{ winners: [], scores: [0.5, 0.5], reason: "满盘和棋" }`。

## 7. 内置战术 Bot、信号与估值接口

- **战术 Bot (`bot(stateView, legalActions, level)`)**：完全确定性，仅依据可见 `board` 决策：
  - 必杀优先（己方五连/长连绝杀）→ 必防（封堵对手冲四/跳冲四胜点）→ 必胜进攻（活四/双四）→ 攻防棋型与多步 Alpha-Beta 极小极大搜索（识别四三、双活三、活三、跳活三、眠三、活二与先手权）。
  - 难度档位真实映射搜索深度与候选宽度：`easy`/`1`（1 层战术评估）、`normal`/`2`（2 层 Alpha-Beta，10 候选）、`hard`/`3`（3 层 Alpha-Beta，12 候选）。
- **`signals(view, actionList)`**：输出纯数值标量字典（如 `canWinNow`、`mustBlockNow`、`myOpenFours`、`oppOpenFours`、`myFourThrees`、`myDoubleThrees`、`tacticalAdvantage`、`winEstimate` 等），供声明式策略使用。
- **`evaluate(view, actionList, budget)`**：返回 `{ metric: 'expected_score', evaluatorVersion: 'gomoku-tac-v1', calibrated: false, samples, depth, uncertainty, bestAction, values }`，将每个合法动作映射至 `[0, 1]` 预期得分以支持决策损失分析；显式标注 `calibrated: false`（启发式搜索分值转换，未经大规模实盘校准）。

## 8. 赛事规则差异说明

本实现采用经典 **15 路自由五子棋（Freestyle Gomoku）**，适合大众 PVE、快速对弈与确定性接口验证。与专业竞赛变体的主要差异如下：

| 维度 | 本版（自由五子棋） | 标准五子棋（Standard Gomoku） | 国际连珠（RIF Renju / Swap2） |
|---|---|---|---|
| 长连（≥6连） | **判胜** | 仅恰好 5 连获胜（长连不算胜） | 黑方长连禁手判负；白方长连判胜 |
| 黑方禁手（三三/四四） | 无禁手 | 无禁手 | 黑方双活三、双四、长连均禁手 |
| 开局平衡机制 | 直接交替落子（可抽签先手） | 常配合 Swap2 开局 | 指定开局 / Swap2 / Taraguchi |
| 赛事换先建议 | 循环赛/瑞士制中安排双方先后手均等，同分可按对手分或加赛决胜 | 同左 | 遵循 RIF 赛事开局细则 |

## 9. 规则来源与验收夹具

- **规则参考**：
  - International Renju Federation (RIF) 五子棋/连珠规则综述（Freestyle Gomoku 定义与棋盘坐标规范）：<https://www.renju.net/rules/>
  - Victor Allis (1994), *Searching for Solutions in Games and Artificial Intelligence*（15×15 Freestyle Gomoku 规则与战术定义）
- **本目录测试与固定样本**：
  - 引擎实现：[index.mjs](./index.mjs)
  - 固定金标夹具：[fixtures.json](./fixtures.json)（四向五连、6/7 长连、满盘 225 手和棋 4×4 周期无四连平铺、五大战术题）
  - 自动化测试：[index.test.mjs](./index.test.mjs)（`node --test src/games/gomoku/index.test.mjs`）
