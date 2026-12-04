# 德州扑克（无限注）规则卡 · `holdem`

- **规则 ID**：`holdem`
- **中文名称**：德州扑克（无限注德州扑克 / No-Limit Texas Hold'em）
- **引擎版本**：`1.0.0`
- **规则依据与来源**：[Poker TDA Rules (2024)](https://www.pokertda.com/poker-tda-rules/)（世界扑克锦标赛总监协会规则）

---

## 1. 人数与牌具

- **席位范围**：2–7 席（座位号 `0` 至 `seats - 1`，顺时针方向为 `(seat + 1) % seats`）。
- **单局有效参与席位**：至少 2 席起始筹码大于 `0`；锦标赛中筹码为 `0` 的淘汰席位不发牌、不贴盲注、不参与行动，终局分数保持 `0`。
- **牌具**：标准 52 张无王扑克牌（四种花色 `s` ♠、`h` ♥、`d` ♦、`c` ♣；十三个点数 `2`–`A`），单局内严禁重牌。
- **洗牌与发牌**：由权威端提供的无偏随机源（`rng.shuffle` 或 `rng.int` 无模偏差 Fisher–Yates）在开局完成 52 张牌洗牌。自庄家位（Button）左侧顺时针首名有效玩家起逐张发两轮底牌，庄家位获得最后一张底牌；余牌保留在隐藏牌堆（`stub`）中。
- **销牌规则（Poker TDA Rules 2024 · Rules 38 / 39）**：
  - 每次发公共牌前均从牌堆顶部先**暗销 1 张牌**（Burn Card）：翻牌前暗销 1 张再翻 3 张翻牌、转牌前暗销 1 张再翻 1 张转牌、河牌前暗销 1 张再翻 1 张河牌，共 3 张暗销牌。
  - 全下自动直发剩余公共牌（All-In Runout）同样按街依次暗销 1 张后再翻牌，确保与常规逐街发牌完全一致的牌序与 52 张牌守恒（`底牌 + 已翻公共牌 + 已暗销牌 + 剩余牌堆 = 52`）。
  - 暗销牌在所有实时座位视图与旁观视图中均严格隐藏，绝不对外暴露。

---

## 2. 位置、盲注与行动顺序

### 多人局（3–7 名有效玩家）
- **庄家位（Button / Dealer）**：由 `options.dealer`（或 `options.button`）指定。
- **小盲位（SB）**：庄家位顺时针下一名有效玩家，强制投入 `min(smallBlind, stack)`。
- **大盲位（BB）**：小盲位顺时针下一名有效玩家，强制投入 `min(bigBlind, stack)`。
- **前注（Ante，可选）**：若 `ante > 0`，所有有效玩家按顺时针先投入 `min(ante, stack)`，前注计入底池但不计入翻牌前需跟注的当前注额。
- **翻牌前（Preflop）**：大盲位顺时针下一名需行动玩家（枪口位 UTG）率先行动；若无人加注，大盲位享有最后的过牌/加注权（BB Option）。
- **翻牌后（Flop / Turn / River）**：每轮均从庄家位顺时针第一位未弃牌且有筹码的玩家率先行动。

### 单挑局（Heads-Up，仅 2 名有效玩家）
- 遵循 **Poker TDA Rule 34B (2024)**：
  - **庄家位即小盲位（Button = SB）**，另一席为**大盲位（BB）**。
  - **三人局或多人局淘汰减员至两人单挑时**，须按上一手大盲位调整庄家按钮位置，确保**上一手大盲位不会连续两手缴纳大盲注**。例如 3 人局（BTN 0 / SB 1 / BB 2）中 BTN 0 淘汰、SB 1 与 BB 2 存活时，下一手单挑局由原大盲位（2 号位）担任庄家/小盲位（BTN/SB），原小盲位（1 号位）缴纳大盲注（BB）。
  - **翻牌前**：庄家/小盲位率先行动，大盲位后行动。
  - **翻牌圈、转牌圈、河牌圈**：大盲位（非庄家位）率先行动，庄家位最后行动。

---

## 3. 下注轮次与合法动作

单手牌包含四个下注街：`preflop`（0 张公共牌）→ `flop`（3 张公共牌）→ `turn`（4 张公共牌）→ `river`（5 张公共牌）→ `complete`（结算）。

### 合法动作与规范化动作 ID
- `fold`（弃牌）：仅当需跟注额 `toCall > 0` 时合法；可过牌时禁止免费弃牌。
- `check`（过牌）：仅当 `toCall === 0` 时合法。
- `call`（跟注）：仅当 `toCall > 0` 时合法，投入 `min(stack, toCall)`（若耗尽筹码则为全下跟注）。
- `raise:<toAmount>`（下注/加注至本街总注额 `toAmount`）：
  - 仅在同时满足以下条件时合法：
    1. 至少有一名未弃牌对手仍有可用筹码（全员全下时禁止加注）；
    2. 自身筹码大于 `toCall`；
    3. 自身拥有**加注权**（本街尚未主动行动，或自上次主动行动以来的累计加注幅度 `>= lastFullRaiseSize`）。
  - **最小下注 / 最小再加注（Poker TDA Rule 43）**：
    - 翻牌后首次下注下限为 `bigBlind`（除非全下）。
    - 已有下注时，最小完整再加注目标为 `currentBet + lastFullRaiseSize`；若加注幅度 `>= lastFullRaiseSize`，则更新 `lastFullRaiseSize` 为本次加注幅度。
    - `legal(state, seat)` 提供代表性档位按钮（最小加注、半池/3BB、满池、全下），`apply` 与 `resolveAction` 支持区间内任意合法整数金额。
  - **短码全下与重开行动权（Poker TDA Rule 47）**：
    - 筹码不足最小加注额但大于 `toCall` 时，玩家仍可全下至 `streetBet + stack`。
    - 未达完整加注幅度的短码全下**不更新** `lastFullRaiseSize`，且**不会**为本街已行动过的玩家重新开启加注权（已行动者仅可弃牌或跟注）；尚未在本街行动的玩家仍保留加注权，且其最小加注目标仍按 `currentBet + lastFullRaiseSize` 计算。
    - 连续多次短码全下若累计增幅达到或超过 `lastFullRaiseSize`，则为先前行动过的玩家重新开启加注权。

### 未被跟注筹码退还与全下直发
- 每街下注结束时，若仅有 1 名玩家的本街注额高于其余所有玩家，超出次高注额的部分作为未被跟注筹码（Uncalled Bet）立即退还其筹码堆。
- 若未弃牌玩家中至多 1 人仍有筹码且已补齐所有对手注额，引擎按街依次暗销 1 张牌并翻出剩余公共牌（Poker TDA Rules 38 / 39），全部 5 张公共牌就位后直接进入摊牌结算。

---

## 4. 牌型比较（7 选 5）

从 2 张私有底牌与 5 张公共牌组成的 7 张牌中，精确枚举全部 $\binom{7}{5} = 21$ 种 5 张组合，取最大牌型：

1. **皇家同花顺 / 同花顺**（Straight Flush，含 `A-2-3-4-5` 最小同花顺）
2. **四条**（Four of a Kind，按四条点数、单张踢脚比较）
3. **葫芦**（Full House，先比三条点数，再比对子点数）
4. **同花**（Flush，按 5 张点数由大到小逐张比较）
5. **顺子**（Straight，`A-K-Q-J-10` 最大，`5-4-3-2-A` 最小）
6. **三条**（Three of a Kind，按三条点数及两张踢脚比较）
7. **两对**（Two Pair，按高对、低对及单张踢脚比较）
8. **一对**（One Pair，按对子点数及三张踢脚比较）
9. **高牌**（High Card，按 5 张点数由大到小比较）

花色不决定大小；若最佳 5 张全部由公共牌构成（Playing the Board），则相关玩家平手。

---

## 5. 主池、边池、平分与余筹码

- **主池与边池构建**：按所有玩家本手总投入筹码（含前注、盲注及已弃牌玩家的死钱）的升序档位分层切片，将相邻且具备争夺资格集合完全相同的池合并；第 0 池为主池（`main`），其余依次为边池（`side-1`, `side-2`, ...）。
- **平局与余筹码规则（Poker TDA Rule 20）**：
  - 同一底池内最高牌型并列时，筹码按赢家人数整除平分。
  - 若存在无法整除的余筹码（`amount % winners.length`），按**庄家位左侧顺时针顺序**逐枚分配给最靠前的获胜席位（单挑局中庄家即小盲，故大盲位优先获得余筹码）。
- **筹码守恒**：每手牌结算后所有席位最终筹码之和恒等于开局起始筹码之和。

---

## 6. 可见信息与隐私隔离

- 公开视图 `observe(state, seat)` 严格隐藏：
  - 完整牌堆余牌（`stub`）、所有暗销牌（`burnCards`）以及任何 RNG 信息；
  - 其他席位的私有底牌（旁观者 `seat = null` 及已淘汰席位不可见任何人的未亮底牌）。
- **非摊牌终局（弃牌获胜）**：获胜者与其余所有已弃牌玩家的盖牌均保持隐藏，绝不向同桌对手或旁观者泄露。
- **摊牌终局**：仅公开到达摊牌的未弃牌席位底牌与最佳 5 张牌型；已弃牌席位的盖牌以及全部暗销牌继续保持隐藏。
- 非法座位号调用 `observe` 或越权调用 `apply` 一律抛出异常。

---

## 7. 终局、计分与单桌锦标赛接口

- **单手终局 `outcome(state)`**：
  - `winners`：赢得任意底池的席位升序数组；
  - `scores`：长度为 `seats` 的数组，直接返回各席位**最终筹码数**（`finalStacks`）；
  - `reason`：简体中文结算说明；
  - 附带 `pots`、`payouts`、`netChips`、`startingStacks`、`eliminated`、`newlyEliminated`、`showdown`、`handRanks`、`dealer`、`smallBlindSeat`、`bigBlindSeat`、`nextDealer`、`nextSmallBlindSeat`、`nextBigBlindSeat` 与权威下一手位置对象 `nextPosition`。
- **配置与锦标赛别名**：
  - `create({ seats, rng, options })` 同时支持 `options.stacks` / `options.startingStacks` / `options.startingStack`、`options.smallBlind` / `options.bigBlind` / `options.blinds`、`options.dealer` / `options.button` 与 `options.ante`；对外导出 `publicOptions` 供大厅与赛事表单校验消费。
- **单桌 Freezeout 锦标赛差异与钩子**：
  - 提供 `createTournamentState`、`prepareNextHandOptions`、`recordHandOutcome`、`getBlindLevel`、`computeNextHandPositions`、`nextDealerSeat` 与默认 10 级盲注升级表 `DEFAULT_BLIND_SCHEDULE`；
  - `outcome.nextPosition` 与 `computeNextHandPositions` 向赛事服务提供遵循 Poker TDA Rule 34B (2024) 的权威下一手庄家与大小盲位置（2–7 席全覆盖，确保单挑转换不发生连续大盲）；
  - 筹码归零即淘汰；同一手多人同时出局依据 Poker TDA 赛事同手淘汰排名规则，以开手前起始筹码大者排名靠前，起始筹码相同则并列；
  - `recordHandOutcome` 按手牌号幂等去重，支持断点续赛与最终冠军排名输出。

---

## 8. 声明式策略契约、信号、估值与默认 Bot

- `botContract`：
  - `botContract.actions` 与 `botContract.signals` 均为字符串 ID 数组（动作令牌：`fold`、`check`、`call`、`raise:min`、`raise:half-pot`、`raise:pot`、`raise:all-in`；41 个可见标量信号 ID）；
  - 中文名称分别通过 `botContract.actionLabels` 与 `botContract.signalLabels` 按 ID 键值字典暴露；完整字段类型、上下界与说明通过 `botContract.actionDescriptors` 与 `botContract.signalDescriptors` 独立暴露；
  - 平台 v1 操作符白名单为 `eq`、`gte`、`gt`、`lt`、`lte`，每条复合规则最多 4 条原子条件（`when: { signal, op, value }` 或 `when: { all: [1..4 atoms] }`）。
- 战术令牌到合法动作映射：`legal(state, seat)` 返回的每个合法动作均通过 `id`、`type`、`tag` 与 `tags` 标注所对应的声明式动作令牌（包含短码档位合并、平跟翻牌半池与最小下注重合及全下跟注匹配 `raise:all-in` 等边界情形），确保任意声明令牌均可被平台直接映射到具体合法动作。
- `bot-sample.json` 与 `SAMPLE_BOT_PROFILE`（`botContract.sampleProfile`）：严格遵循平台策略上传器 v1 规范 `{ version: 1, name, game: "holdem", intelligence: 1..10, rules: [{ when, action }], fallback }`（无额外 `id` / `style` / `level` 字段，保留紧凶基础战术并以真实合法动作 `check` 作为兜底）；原生扩展策略格式仍可由 `holdem.bot()` 本地直接执行。
- `signals(view, actionList)`：仅基于 `view` 与合法动作输出标量字典（位置、底池赔率、SPR、牌力、听牌、牌面湿润度、胜率与赔率优势、合法动作标志等），键集与 `botContract.signals` 严格一一对应。
- `evaluate(view, actionList, budget)`：
  - 基于可见信息做确定性蒙特卡洛抽样或单挑河牌 990 组合精确枚举，计算每个合法动作的期望筹码值（`evChips` / `evBB`）及归一化得分 `values[id] ∈ [0, 1]`；
  - 明确报告 `samples`、`calibrated`、`equityCalibrated`、`exact`、`lowConfidence`、`uncertainty`、`equityInterval` 与 `calibrationNote`：仅在河牌单挑均匀范围精确枚举且无启发式加注分支时标为 `calibrated: true`，其余如实标为未校准并给出不确定区间。
- `bot(stateView, legalActions, level)`：完全确定性的默认基线 Bot，仅消费自身可见视图与合法动作列表；同时支持难度等级 `1–4`（`easy` / `medium` / `hard` / `expert` 真实映射到模拟抽样预算与候选动作集宽度）、平台 v1 策略对象（含 `intelligence: 1..10`）与原生扩展策略对象。
