# 二十一点规则卡（Blackjack · Classic 6-Deck S17）

- **规则 ID**：`blackjack`
- **规则版本**：`1.0.0`
- **游戏分类**：`cards`（纸牌）
- **玩家席位**：`1–7` 个玩家席（编号 `0` 至 `seats - 1`）；**庄家（Dealer）独立单列**，不计入 `minSeats / maxSeats`，也不进入 `actors(state)`。

---

## 1. 核心规则参数

| 项目 | 约定 |
| --- | --- |
| 牌靴副数 | 默认 **6 副标准 52 张扑克牌**（共 312 张，无大小王）；每张牌具备独立实体 ID（如 `d0-S-A` 至 `d5-C-K`） |
| 切牌与重洗 | 默认渗透率 **75%**（余牌 `<= 78` 张时触发切牌标记）；本手正常打完，**下一手下注前重洗整靴**并递增 `shoeNumber` |
| 极端补洗 | 若在自定义少副数且多席分牌的极端局中出现牌靴中途抽空，仅将已公开的弃牌堆重洗补靴（牌桌在用牌不动），保证牌张守恒与零重牌，并于本手结束后再次整靴重洗 |
| 庄家规则 | **S17（软 17 停牌）**：庄家点数 `< 17` 必须补牌，`>= 17`（含软 17 如 `A+6`）必须停牌 |
| 庄家暗牌与偷看 | 美式发牌与偷看（American Peek）：庄家明牌为 `A` 或 `10/J/Q/K` 时自动检测天然 21 点；若成天然 21 点则立刻亮牌并结算，避免玩家多输加倍/分牌筹码 |
| 天然 21 赔付 | **3:2**（起手两张合计 21 点且庄家非天然 21 点时，净赢 `1.5 × 下注额`，连本返还 `2.5 × 下注额`） |
| 普通胜 / 平局 / 负 | 普通胜 **1:1**（返还 `2 × 下注额`）；平局（Push）原额退还（净盈亏 `0`）；负或爆牌输掉本手下注 |
| 分牌（Split） | 起手两张**同点数**牌（含 `10-J`、`Q-K` 等 10 点牌）可分牌，每席每局最多拆至 **4 手**（最多分牌 3 次）；分牌后非 A 手牌允许再加倍（**DAS**） |
| 分 A 特例 | 起手 `A-A` 仅可分牌一次（**不可续分 A**），每手仅补 1 张牌并自动停牌；分牌后组成的 `A+10` 按**普通 21 点（1:1）**结算，不计天然 21 点 |
| 加倍（Double） | 仅限当前手牌正好 2 张（含分牌后的非 A 手牌）且剩余筹码 `>= 本手下注额` 时合法；追加等额筹码，仅补 1 张牌后自动停牌或爆牌 |
| 保险 / 投降 | **本版不提供保险（No Insurance）与投降（No Surrender）**；提交此类动作 ID 一律视为非法输入并抛出错误 |

---

## 2. 公开配置项（`publicOptions`）与受信任赛事配置

创建对局 `create({ seats, rng, options })` 区分**公开安全配置项**（声明于插件 `publicOptions` 数组，供不受信任的客户端创建房间时白名单过滤）与**受信任服务端/锦标赛配置项**（仅由权威服务端或锦标赛调度器在 `create()` 传入，不暴露于 `publicOptions`）：

### 公开配置项（`publicOptions`）

- `hands`（别名 `maxHands`、`rounds`）：有限局数，安全正整数范围 `[1, 200]`；默认 `10`（经典多手会话生命周期），传入 `hands: 1` 可用于单手锦标赛结算并结转筹码。
- `startingChips`：全体座位统一的标量初始筹码（实数范围 `[0, 1_000_000_000]`，拒绝数组或对象），默认 `1000`。
- `minBet`：牌桌最低下注额，正整数范围 `[1, 1_000_000_000]`，默认 `10`。
- `maxBet`：牌桌最高下注额，整数范围 `[minBet, 1_000_000_000]`，默认 `min(1_000_000_000, max(200, minBet * 20))`。
- `decks`：牌靴副数，整数范围 `[1, 8]`，默认 `6`。
- `penetration`：切牌渗透率，实数范围 `[0.2, 0.9]`，默认 `0.75`。

### 受信任配置项（`create()` 内部支持，不列入 `publicOptions`）

- `startingStacks` / `stacks`：锦标赛按座位指定的初始筹码数组（长度须等于 `seats`，每项为 `[0, 1_000_000_000]` 有限数）、座位键映射对象（`"0"` 至 `String(seats - 1)`）或统一数值；优先级 `startingStacks > stacks > startingChips > 1000`。用于跨手/锦标赛结转真实座位余额，避免不可信客户端伪造非对称起始筹码。

---

## 3. 点数计算与多 A 处理

- `2`–`10` 按面值计点，`J / Q / K` 均计 `10` 点。
- `A` 初始按 `11` 点计；只要总点数 `> 21` 且仍有按 `11` 点计的 `A`，逐张将 `A` 转为 `1` 点（减 `10`）。
- 若最终总点数 `<= 21` 且仍存在至少一张按 `11` 计的 `A`，称为**软牌（Soft）**，否则为**硬牌（Hard）**。
- 举例：`[A, A]` = 软 12；`[A, A, A]` = 软 13；`[A, A, 9]` = 软 21（3 张，非天然）；`[A, A, 9, K]` = 硬 21；`[A, A, 10, K]` = 22（爆牌）。

---

## 4. 行动顺序与合法动作

每手牌严格按以下阶段推进：

1. **下注阶段（`betting`）**：按座位号 `0 → seats - 1` 依次下注（仅筹码 `<= 0` 的归零淘汰席位自动跳过）。
   - 规范化策略动作 ID（按金额去重并严格递增，支持小筹码限幅全下）：
     - 当 `0 < chips < minBet`（最低下注超过当前小额筹码）时：席位**不提前淘汰**，自动将首注限幅为剩余全部筹码全下，提供唯一合法动作 `bet_min`（`amount = round2(chips)`，`allIn: true`，`clamped: true`）。
     - 当 `chips >= minBet` 时，按档位提供：
       - `bet_min`（`minBet`；若 `chips === minBet` 则标记 `allIn: true`）
       - `bet_2x`（`2 × minBet`，仅当严格小于 `maxAllowed = min(maxBet, round2(chips))` 时开放）
       - `bet_5x`（`5 × minBet`，同上）
       - `bet_10x`（`10 × minBet`，同上）
       - `bet_max`（`maxAllowed`，当高于前面档位时开放；若 `chips < maxBet` 则自动限幅为剩余全部筹码并标记 `allIn: true, clamped: true`）
   - 加倍（`double`）与分牌（`split`）不提供不足额跟注，仍须满足 `chips >= hand.bet`。
2. **发牌与庄家偷看**：按座位顺序顺时针各发第 1 张明牌 → 庄家第 1 张明牌 → 各发第 2 张明牌 → 庄家第 2 张**暗牌**。若庄家成天然 21 点则直接亮牌结算；否则标记玩家的天然 21 点并进入行牌阶段。
3. **行牌阶段（`playing`）**：按座位号与分牌手序号顺序逐手行动；达到 21 点或分 A 补牌后自动停牌。
   - 合法动作 ID：
     - `hit`（要牌）
     - `stand`（停牌）
     - `double`（加倍，仅两张牌、非分 A 且筹码足够）
     - `split`（分牌，仅同点数两张、非分 A、当前手数 `< 4` 且筹码足够）
4. **庄家补牌与结算**：若桌上存在至少一手未爆牌且非天然 21 的停牌手牌，庄家亮出暗牌并按 **S17** 补牌；否则庄家仅亮牌不补牌。随后统一结算所有手牌并写入 `handResults`。

---

## 5. 可见信息与隐私隔离

`observe(state, seat)`（`seat === null` 为旁观视图）严格保证：

- **公开可见**：牌桌规则、所有已发出的玩家明牌、庄家明牌（翻牌前仅第 1 张，翻牌后全部）、牌靴计数（余牌数、弃牌数、切牌状态、靴号）、完全由**公开已亮牌面**推导的 Hi-Lo 流水数/真数与余牌点数统计、各席筹码与胜率统计、`handResults` 逐手结算记录及脱敏历史事件。
- **严格保密**：未发出的牌靴序列 `state.shoe`、续洗用私有随机流 `state.shoeRng`、未亮出的庄家暗牌 `state.dealer.cards[1]` 均绝不出现在 `observe()` 投影或 `history` 中。
- **随机域隔离与可复现续洗**：开局 `create({ seats, rng, options })` 当权威端提供 `rng.forDomain` 时，严格通过专用发牌随机域 `rng.forDomain('deal')`（对应 `src/server/random.mjs` 的 `deal` 域）完成首靴洗牌并派生私有可序列化续洗流 `state.shoeRng`，绝不从无域限定的 `rng.int`（`game` 域）或 `bot` / `seats` / `simulation` 域取数；切牌点由 `options.penetration` 确定性计算（无随机烧牌），保证无关 `game`/`bot` 随机抽样不影响首靴与后续各靴牌序，且任意断点恢复或同种子重放保持完全确定性。
- **状态完备性**：引擎内部完整状态 100% 可 JSON 往返序列化，且 `apply()` 为纯函数式推进，绝不修改输入状态，也不访问真实时钟或 `Math.random()`。

---

## 6. 终局、记分与赛事规则

- **终局条件与会话生命周期**：
  - 默认采用经典多手会话（`hands = 10`），牌靴、弃牌堆、切牌点与重洗状态跨手延续；当完成全部 `options.hands` 手牌，或所有座位筹码均归零（`<= 0`）时终局。
  - 锦标赛可传入 `options.hands = 1` 配合受信任 `options.stacks` / `options.startingStacks` 执行单手对局，并将终局 `finalStacks` 结转至下一手。
  - 终局时 `actors(state)` 必为空数组 `[]`，`outcome(state)` 返回完整且无歧义的结算对象。
- **无歧义终局记分结构（`outcome(state)`）**：
  - `scoreMode: 'stacks'`：显式声明 `scores` 为各席**最终绝对筹码余额**，而非净盈亏差值，防止下游将正余额（如 `[1030, 960]` 中净亏 `-40` 的席位）误判为胜局。
  - `startingStacks`：开局时各席初始筹码数组。
  - `finalStacks` / `scores`：终局时各席最终筹码数组（保留 `scores` 兼容字段，与 `finalStacks` 完全一致）。
  - `netChips` / `netProfits`：各席相对初始筹码的实际净盈亏数组（`round2(finalStacks[i] - startingStacks[i])`，保留 `netProfits` 兼容字段）。
  - `seatResults`：各席**相对庄家**的实际输赢平数组（严格取值 `'win' | 'loss' | 'draw'`），完全依据实际净盈亏 `netChips[i]` 判定（`> 0` 为 `'win'`，`< 0` 为 `'loss'`，`=== 0` 为 `'draw'`），自动准确合并分牌多手（例如一手赢一手输净盈亏为 `0` 记 `'draw'`、加倍赢一手输一手净赢记 `'win'`）、平局（Push）与多手累计结果。
  - `handResults[h].seats[s].seatResult`：同步提供单手内每席相对庄家的 `'win' | 'loss' | 'draw'` 汇总结果。
- **桌内名次与 `winners`**：
  - **单人模式（`seats === 1`）**：净盈利 `netChips[0] > 0` 时 `winners: [0]`，打平或亏损时 `winners: []`（庄家守平或胜出）。
  - **多人与锦标赛模式（`seats >= 2`，定手数排筹码）**：最高最终筹码 `max(finalStacks) > 0` 时，所有并列最高最终筹码的席位计入 `winners`（支持多人并列第一）；所有席位均归零时 `winners: []`。
- **筹码与牌张守恒**：
  - 任意时刻：`shoe.length + discard.length + 桌面全部手牌张数 === decks × 52`，且全部实体 ID 互不重复。
  - 每手结算后：`round2(houseNet + sum(finalStacks - startingStacks)) === 0`。

---

## 7. Bot 策略契约与诚实估值接口

- `botContract` 导出 21 项数值标量信号（`signals` 与中文 `signalLabels`，含点数、软硬牌、对子、庄家明牌、可加倍/可分牌、剩余筹码与局数、公开 Hi-Lo 流水/真数、牌靴渗透率、筹码领先差、一步爆牌风险）及 9 项规范动作 ID（`bet_min`..`bet_max`, `hit`, `stand`, `double`, `split`）。
- `evaluate(view, legal, budget)` 仅读取公开 `view`，基于当前公开余牌占比与 S17/DAS/美式偷看规则，通过**独立放回抽样（with-replacement）近似动态规划**估算每项合法动作的单手期望最终筹码（`metric: 'expectedScore'`）：
  - 透明声明近似性质：`exact: false`、`approximate: true`、`model: 'with-replacement-dp'`、`sampling: 'with-replacement'`、`calibrated: false`（因忽略有限牌靴单手内连续抽牌的无放回牌张消耗，不冒充有限牌靴无放回精确值）。
  - 准确标识版本与量纲：`estimatorVersion` / `evaluatorVersion` / `version: 'blackjack-approx-with-replacement-dp-v2'`、`unit: 'chips'`、`units: { values: 'chips', actionEvUnits: 'bet_units', payoutStdChips: 'chips', samples: 'dp_transitions' }`、`samples` 为实际 DP 状态转移次数。
  - 诚实不确定性表达：`uncertainty: null`、`uncertaintyCalibrated: false`、`intervals: null`、`simultaneousIntervals: false`，绝不将单手赔付波动或分牌启发式系数（如 `1.15`）包装为已校准不确定度；放回模型下的非分牌单手赔付标准差单列于诊断字段 `payoutStdChips`（单位 `chips`），其中 `split` 及下注阶段因未解析建模共庄协方差而显式返回 `null`。
  - **绝不窥视或模拟隐藏暗牌与未发牌靴顺序**。
- 内置 `bot(view, legal, level)` 支持 3 档确定性策略：新手（模仿庄家）、标准（经典 6 副 S17 DAS 基本策略）、困难（公开余牌近似组合 DP EV + 算牌下注与残局追分）。

---

## 8. 规则参考来源与金标验收用例

- **经典规则依据**：Nevada Gaming Control Board / Las Vegas Strip 6-Deck S17 DAS 3:2 经典二十一点标准规则；Edward O. Thorp《Beat the Dealer》与 Stanford Wong《Professional Blackjack》关于 S17 基本策略与 Hi-Lo 算牌定义。
- **金标验收文件**：见同目录 [golden.json](file:///D:/Antigravity%20Ultra%2011.30/.arena-worktrees/blackjack/src/games/blackjack/golden.json) 与自动化测试 [blackjack.test.mjs](file:///D:/Antigravity%20Ultra%2011.30/.arena-worktrees/blackjack/src/games/blackjack/blackjack.test.mjs)，覆盖多 A、天然 21（3:2）、庄家偷看天然 21、S17 软 17 停牌与软 16 补牌、分牌与分牌后加倍（DAS）、分 A 限补 1 张按 1:1 赔付、爆牌与平局、切牌重洗、隐私隔离、筹码/牌张守恒、锦标赛 `startingStacks`/`stacks` 与 `hands=1` 单手结转、`scoreMode='stacks'` 与 `seatResults` 分牌/平局净结算、小筹码限幅全下、有限牌靴放回 DP 估值透明性回归（含 `5/7/10` 各 3 张对照无放回精确 EV 与分牌无启发式不确定度校验）、权威 `deal` 随机域隔离与多靴恢复确定性回归，以及固定种子结果一致性校验。
