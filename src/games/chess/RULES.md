# 国际象棋规则卡（Standard Chess · FIDE）

- **规则 ID**：`chess-fide-standard`
- **插件 ID**：`chess`
- **版本**：`1.0.0`
- **参考标准**：FIDE Laws of Chess（国际棋联竞赛规则，2023 版）
- **底层走法校验库**：`chess.js`（由集成协调者固定版本并放置于 `./vendor/chess.mjs`，BSD-2-Clause 许可证由协调者统一维护）

---

## 1. 人数、执色与行动顺序

- **席位数**：固定 2 人（`minSeats = 2`, `maxSeats = 2`），拒绝非 2 席配置。
- **默认执色**：0 号席执白先行（`w`），1 号席执黑后行（`b`）。
- **可选配置**：
  - `options.whiteSeat`（`0` 或 `1`）：显式指定执白席位（用于换先或真人执黑，优先于随机抽签）。
  - `options.randomFirst`（`true`，亦兼容别名 `options.randomColors`）：优先使用独立随机流 `rng.fork('seats')`（兼容 `rng.forDomain('seats')`）的 `int(2)`（或 `shuffle([0, 1])`）无偏抽签决定执白先手席位；对仅提供旧版 `rng.int` / `rng.shuffle` 的随机源保持兼容，保持 `game`/`deal` 随机流完全独立。
  - `options.fen`：指定合法起始 FEN 局面（拒绝非行棋方王已被将军或易位权与王车位置不符的非法局面，供练习、残局与金标夹具使用）。
  - `options.moves`：在起始局面上按顺序应用的初始 UCI / 和棋申诉动作序列。
  - 面向客户端公开的 `publicOptions` 为 `['randomFirst', 'randomColors', 'whiteSeat']`。
- **行动顺序**：白方先行，双方交替每次提交 1 个合法动作，直到出现终局条件。终局后 `actors(state)` 返回 `[]`。

---

## 2. 可见信息与公平性

- 国际象棋为**完全信息确定性博弈**。
- `observe(state, seat)` 对 0 号席、1 号席及旁观者（`seat = null`）返回完整公开棋面（8×8 棋盘、FEN、当前行棋方、将军状态与受将王格、易位权、合法过路兵目标格、吃子与子力统计、重复次数、可申诉和棋状态、历史着法与终局结果），不包含 RNG 或非序列化对象。
- 全部状态与动作严格可 JSON 序列化，`apply` 纯函数无副作用，不读取系统时间或环境随机源。

---

## 3. 合法动作编码

- **棋盘着法（UCI 规范化 ID）**：
  - 普通走子 / 吃子：`e2e4`、`g1f3`、`d4e5`（`from + to`）。
  - 王车易位：白方王翼 `e1g1`、白方后翼 `e1c1`；黑方王翼 `e8g8`、黑方后翼 `e8c8`。
  - 吃过路兵：以目标落点表示（如 `e5d6`），自动移除对方刚前进两格的相邻兵。
  - 兵升变：强制指定升变子种（`q` 后、`r` 车、`b` 象、`n` 马），如 `g7g8q`、`g7g8n`；省略升变子种的动作（如 `g7g8`）按非法动作拒绝。
- **和棋申诉动作（条件开放，显式动作 ID）**：
  - **当前局面申诉（FIDE Art. 9.2.1.2 / 9.3.2）**：ID 为 `claim_draw`，**仅在当前已呈现局面满足三次重复（`repetitionCount >= 3`）或五十步规则（`halfmoveClock >= 100`）时**出现在当前行棋方的 `legal(state, seat)` 列表中。
  - **声明下一着申诉（FIDE Art. 9.2.1.1 / 9.3.1）**：ID 为 `claim_draw:<uci>`（例如 `claim_draw:f6g8`、`claim_draw:h1g1`），**仅当指定合法着法 `<uci>` 不将死对手，且执行后会产生第三次（及以上）规范局面重复或使连续无吃子且无兵进计数达到 ≥ 100 半步时**出现在 `legal(state, seat)` 列表中。执行后按 FIDE 记谱记录该声明着法并立即判和。
  - **将死优先（FIDE Art. 5.1.1 / 9.6.2）**：若某着法 `<uci>` 将死对手，将死立即生效并优先于任何和棋申诉或七十五回合规则，因此不会为将死着法提供 `claim_draw:<uci>`，强行提交将抛错拒绝。
  - 在过早或不满足申诉条件的局面提交 `claim_draw` 或无效的 `claim_draw:<uci>` 将抛出非法动作异常。

---

## 4. 特殊着法校验

1. **王车易位（Castling）**：
   - 王与对应车从未移动，且两者之间无其他棋子。
   - 王当前未处于被将军状态（禁止借易位解将）。
   - 王经过的格与落点格均不受敌方任何棋子攻击（禁止穿越受攻格或落入受攻格）。
2. **吃过路兵（En Passant）**：
   - 仅限对方兵从起始行一次前进两格到达己方兵同行相邻列后的**紧邻下一回合**；若未立即吃过路兵则该权利过期。
   - 若执行吃过路兵会因同行两个兵同时离开而暴露己方王（横向牵制），该着法非法。
3. **兵升变（Promotion）**：
   - 兵抵达底线时必须升变为同色后、车、象或马之一，不可保留为兵或升变为王。

---

## 5. 终局条件、和棋规则与计分

按 FIDE 优先级顺序判定：

| 类别 | 触发条件 | 结束方式 | 计分 `[seat0, seat1]` | 结果码 `code` |
|---|---|---|---|---|
| 将死 | 行棋方被将军且无任何合法着法（**优先于声明和棋申诉与七十五回合规则**，FIDE Art. 5.1.1 / 9.6.2） | 自动终局 | 胜方 `1`，负方 `0` | `checkmate` |
| 逼和 | 行棋方未被将军但无任何合法着法 | 自动和棋 | `[0.5, 0.5]` | `stalemate` |
| 子力不足 | 双方剩余子力无法构成将死（王对王、单象/单马对王、同色格象对同色格象） | 自动和棋 | `[0.5, 0.5]` | `insufficient_material` |
| 五次重复 | 同一规范局面（子位、行棋方、易位权、实际合法过路兵权一致）出现满 5 次（FIDE Art. 9.6.1） | 自动和棋 | `[0.5, 0.5]` | `fivefold_repetition` |
| 七十五回合 | 连续 150 半步无吃子且无兵进且未将死（FIDE Art. 9.6.2） | 自动和棋 | `[0.5, 0.5]` | `seventy_five_move` |
| 三次重复申诉 | 当前局面已出现 ≥ 3 次执行 `claim_draw`（Art. 9.2.1.2），或声明非将死合法着法 `claim_draw:<uci>` 使结果局面出现 ≥ 3 次（Art. 9.2.1.1）；依据 Art. 9.2.2 区分过路兵权与易位权变化 | 申诉和棋 | `[0.5, 0.5]` | `threefold_repetition_claim` |
| 五十步申诉 | 当前连续 ≥ 100 半步执行 `claim_draw`（Art. 9.3.2），或声明非吃子、非兵进、非将死合法着法 `claim_draw:<uci>` 使结果半步计数 ≥ 100（Art. 9.3.1，含王车易位）；若同时满足三次重复与五十步则记录双原因并以三次重复为主码 | 申诉和棋 | `[0.5, 0.5]` | `fifty_move_claim` |

---

## 6. 赛事差异与默认约定

- 本插件遵循 FIDE 慢棋/标准赛核心规则，单局记分为胜 `1` / 和 `0.5` / 负 `0`，可直接对接平台的循环赛与瑞士制锦标赛（通过 `options.whiteSeat` 实现换先）。
- 走棋时钟与超时判负由平台权威服务端统一管理，不在纯状态引擎内读取真实时间。

---

## 7. 战术 PvE Bot、声明式策略合同与估值接口

- `bot(stateView, legalActions, level)`：确定性迭代加深 Negamax + Fail-Soft Alpha-Beta 剪枝 + 静态置换表 + 静态/动态战术延伸（Quiescence Search）+ MVV-LVA 与时钟重置排序 + 中残局渐变子力位置表与单王逼边杀法评估。面对五十步规则或三次重复局面（含当前局面与声明下一着申诉）时，仅在真实处于劣势（含忽略中继提和后的复核）时主动申诉和棋，优势方拒绝所有提和并优先推进争胜。
- 难度档位 `1`–`10` 单调递增映射到搜索深度、静态延伸层数与节点预算；旧版命名档位（`easy`/`casual`/`medium`/`hard`/`strong`/`expert`/`master`）单独保留原有预算语义，同时支持风格配置 `{ level, style, depth, nodeBudget, drawContempt }` 与 v1 声明式策略档案 `{ version: 1, game: 'chess', name, intelligence, fallback, rules }`，全程不使用时钟或随机源。
- `signals(view, actionList)`：从当前观察席位视角返回扁平数值标量字典（`inCheck`、`materialAdvantage`、`myMaterial`、`opponentMaterial`、`evalCp`、`attackedValue`、`canCheckmate`、`canCapture`、`canWinningCapture`、`canCheck`、`canPromote`、`canCastle`、`canClaimDraw`、`canClaimCurrentDraw`、`canClaimIntendedDraw`、`halfmoveClock`、`repetitionCount`、`centerMoveCount`、`developmentMoveCount`、`isOpening`、`isEndgame` 等）。
- `botContract`：导出兼容平台 `parseBotProfile` / `compileStrategy` / `chooseBotAction` 的稳定策略合同，以纯字符串 ID 数组暴露 `signals` / `actions`，在独立字典中提供中文标签（`signalLabels` / `actionLabels`）、中文说明（`signalDescriptions` / `actionDescriptions`）与别名映射（`signalAliases` / `actionAliases`），内置合法的 v1 策略模板 `template`（`version: 1`、`intelligence: 5`、`fallback: 'tactical'`，含 `{ when: { signal: 'inCheck', op: 'eq', value: 1 }, action: 'evade_check' }` 等规则）；`legal(state, seat)` 将各语义动作标签绑定到当前局面最优合法着法，确保服务端 `chooseBotAction` 能按策略标签精准选着。
- `evaluate(view, actionList, budget)`：在正常路径与空输入/异常兜底路径均统一返回 `metric: 'expectedScore'`、`calibrated: false`、`evaluatorVersion` / `version: 'chess-alphabeta-qsearch-v1'`（同时在插件根对象暴露 `evaluatorVersion`），为开发者复盘面板提供全合法候选动作（含 `claim_draw` 与 `claim_draw:<uci>`）的未校准搜索预期分值 `values[id] ∈ [0, 1]` 与厘兵分值 `centipawns`，支持精准定位漏子与战术决策损失。
