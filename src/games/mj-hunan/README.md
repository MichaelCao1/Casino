# 湖南麻将（岳阳红中转转）规则卡 — `mj-hunan`

- **插件 ID**：`mj-hunan`
- **玩法名称**：湖南麻将（岳阳红中转转）
- **规则版本**：`1.0.0`
- **适用人数**：严格 4 人（席位编号 `0..3`，逆时针出牌，拒绝 3 人 / 5 人）
- **核心定位**：独立于长沙麻将（`mj-changsha`）的湖南具名地方规则，采用**岳阳乱将（任意对子做将）+ 严禁吃牌 + 112 张红中赖子（可切换 108 张纯数牌）+ 四红中自摸特例 + 抢杠包三家 + 抓鸟结算**。

---

## 一、来源依据与项目选桌划分

### 1. 地方规则参考来源（外部参考）
- 元游棋牌《岳阳麻将玩法规则》：<https://www.yyddz.com/game-news/mahjong/yueyang-majiang-wanfa-guize>
  - 采用该具名岳阳地方玩法的核心结构特征：**乱将（任意对子均可做将，无长沙 258 将牌限制）**、**不可吃牌**、**可碰可杠**、**可选红中赖子与抓鸟/扎码**。
- 项目内部接口与权威引擎规范：
  - [`CONTRACT.md`](../../../CONTRACT.md)（v1 插件接口、私有观察与零泄露合同）
  - [`src/games/mahjong-core/README.md`](../mahjong-core/README.md)（公共 4 席牌墙、实体 ID 守恒与钩子契约）

### 2. 本项目固化与选桌配置（项目自定条款）
由于湖南岳阳与各地红中转转线下/线上房卡桌规在底分倍率、鸟数、是否允许点炮与流局退杠等方面存在分支差异，本项目为保证联机公平、零和记账与确定性复盘，**明确固定以下项目桌规**（未把项目自定分值归为单一运营商原话）：

| 配置项 | 默认值 | 可选值（`publicOptions` 开放） | 说明 |
|---|---|---|---|
| `enableRedDragonWild` | `true` | `true` / `false` | `true` 为 112 张含 4 红中赖子；`false` 为 108 张纯万筒条岳阳乱将 |
| `allowFourRedDragons` | `true` | `true` / `false` | 是否启用“四红中特例自摸胡”（仅在开启红中赖子时生效） |
| `allowDianPao` | `false` | `false` / `true` | `false` 为经典“仅自摸 + 抢杠胡”；`true` 为岳阳可点炮（含同巡过水不胡） |
| `allowSevenPairs` | `true` | `true` / `false` | 是否允许门清七小对与豪华七对 |
| `birdCount` | `4` | `0` / `2` / `4` / `6` | 胡牌后从剩余牌墙翻出的鸟牌张数 |
| `birdMode` | `'159'` | `'159'` / `'seat_mod4'` | `'159'` 为 1/5/9 及红中均中鸟；`'seat_mod4'` 为庄家起算座次轮转中鸟 |

> **安全边界**：`plugin.publicOptions` **仅**开放上述 6 个安全桌规键，严禁向客户端开放 `wallSpec`、`seed`、`deal`、`dice`、`tileSet`、`dealer`、`initialScores` 等内部或测试参数。

---

## 二、牌集与红中赖子作用

1. **牌集构成**：
   - **默认模式（`enableRedDragonWild: true`）**：`112_red_dragon`，共 **112 张**（万 `1m–9m`、筒 `1p–9p`、条 `1s–9s` 各 4 张共 108 张 + **4 张红中 `7z`**）。无东南西北风、无白板发财、无花牌、无死墙（`deadWallSize: 0`）。
   - **纯数牌模式（`enableRedDragonWild: false`）**：`108`，共 **108 张**（仅万筒条序数牌，无红中）。
   - 每张物理牌持有唯一实体 ID（`0..111` 或 `0..107`），全对局严格满足牌张实体守恒。
2. **红中（`7z`）的具体作用（开启红中赖子时）**：
   - **万能赖子（鬼牌凑组）**：胡牌拆解时，每张红中可替代任意一张序数牌，用于凑齐顺子（如 `8m 9m + 7z -> 7m8m9m`）、刻子、乱将对子或七小对配对；若全手非赖子牌同属单一花色，红中自动归入该花色以成就**清一色**。
   - **严禁碰、杠、吃红中**：红中不可被碰、明杠、暗杠或补杠；即使手持 4 张红中，也不得申报 `ankan:7z`。
   - **可作为单牌打出，但他人不可点炮或鸣牌**：玩家在自己回合可合法打出红中，但即使处于 `allowDianPao: true` 桌规，他人也不可对打出的红中碰、杠或荣和。
   - **无红中硬胡加赏**：在开启红中赖子的牌局中，若胡牌时手中不含任何红中（硬胡），单家底分额外 `+2` 分；关闭红中（108 张纯数牌）局不计此项。

---

## 三、行动顺序、吃碰杠与合法动作

1. **发牌与回合顺序**：
   - 庄家（默认 0 号位）起手 14 张（13 张立牌 + 1 张摸牌），其余三家各 13 张。
   - 按席位 `0 → 1 → 2 → 3 → 0` 逆时针轮转；碰牌或明杠后由鸣牌席接续行动。
   - 合法动作类型仅包含 `tsumo`（自摸胡）、`ron`（荣和 / 抢杠胡）、`discard`（出牌）、`pong`（碰）、`kong`（明杠）、`ankan`（暗杠）、`kakan`（补杠）、`pass`（过）。
2. **吃、碰、杠限制**：
   - **严禁吃牌（`allowChow: false`）**：无论上下家组合如何，均不可吃牌。
   - **碰与杠**：序数牌可碰、明杠（点杠）、暗杠、补杠（回头杠）；开杠需牌墙余牌 ≥ 1 张，杠后从牌墙尾端补 1 张牌。
   - **抢杠规则**：仅**补杠（回头杠）**会打开 `rob_kong_window`，允许听该牌的对手抢杠胡（即便默认 `allowDianPao: false` 时亦允许抢杠胡）；**暗杠不可抢杠**。
   - **响应优先权**：`胡（荣和/抢杠） > 明杠 = 碰 > 过`，与各席提交顺序无关；开启点炮时支持**一炮多响（`multiWinMode: 'all'`）**。
3. **同巡过水不胡**：
   - 在 `allowDianPao: true` 或 `rob_kong_window` 下，若某席对可胡牌选择了 `pass`，则激活同巡漏胡锁（`tempFuriten`）：轮到自己下次摸牌或成功鸣牌前，不可再点炮荣和或抢杠胡；轮到自己摸牌后自动解除，且**自摸始终不受过水限制**。

---

## 四、岳阳乱将与长沙 258 将牌法正反对照

| 对比维度 | 湖南岳阳红中转转（`mj-hunan`） | 长沙麻将（`mj-changsha`） |
|---|---|---|
| **平胡将牌要求** | **乱将**：任意万/筒/条对子（含 `1m1m`、`3p3p`、`9s9s`、单牌+红中、双红中）均可做将 | 平胡必须 **2/5/8 做将**（仅大胡可豁免将牌限制） |
| **正例对照** | `1m1m + 234m + 456p + 789s + 345s`：在 `mj-hunan` 为合法平胡（无红中硬胡） | 完全相同手牌在长沙 258 平胡规则下**不可胡** |
| **吃牌规则** | **严禁吃牌**（下家持 `4m,6m` 面对上家 `5m` 不可吃） | 允许下家吃上家弃牌 |
| **默认胡牌途径** | 默认**自摸 + 抢杠胡**（`allowDianPao: false`），可选开启点炮 | 默认允许点炮平胡及多种起手胡（板板胡、大四喜等） |
| **红中赖子** | 默认 112 张含 4 红中赖子，支持四红中特例自摸 | 108 张纯数牌，无红中赖子 |

### 四红中特例胡（实体去重与鬼牌凑组）
当 `enableRedDragonWild: true` 且 `allowFourRedDragons: true` 时：
- **实体去重核验**：必须由 **4 张不同物理实体 ID 的红中（`7z`）** 构成且全部位于己方暗手牌（含刚摸入之牌）、副露不含红中、全手实体无重复且任意牌面不超过 4 张，方可触发 `four_red_dragons`。
- **仅限自摸**：支持起手 14 张直接自摸（庄家首巡或闲家首摸）与中盘摸进第 4 张红中直接自摸；**不可通过他家弃牌点炮或抢杠触发四红中**。
- **与鬼牌凑组的关系**：
  - 若其余 10 张为完全孤立散牌，开启 `allowFourRedDragons: true` 可按四红中特例 6 分自摸；若关闭 `allowFourRedDragons: false`，则 4 张红中仅按普通赖子参与鬼牌凑组，凑不成 4 面子 1 将或七对时判为**不可胡**。
  - 若手牌含 4 张红中且同时构成更高分复合牌型（如豪华七对 + 清一色 = 8 分），系统自动按最高收益计分并保留 `四红中特例胡` 标识。

---

## 五、计分、抓鸟、支付与流局清算

全桌初始分均为 `0`，所有记账（杠分、胡牌分、鸟分）严格满足四家**零和守恒**（`sum(scores) === 0`）。

### 1. 杠牌即时结算（落袋为安）
| 杠牌类型 | 支付方式 | 单次分值变化 |
|---|---|---|
| 明杠（点杠） | 放杠者单独支付 3 分 | 杠家 `+3`，放杠者 `-3` |
| 补杠（回头杠，未被抢杠） | 其余三家各付 1 分 | 杠家 `+3`，其余三家各 `-1` |
| 暗杠 | 其余三家各付 2 分 | 杠家 `+6`，其余三家各 `-2` |

> 若补杠被对手**抢杠胡**，该补杠未成立，**不产生补杠分**，直接按抢杠胡包三家结算。

### 2. 胡牌单家基础分（未含鸟分）
| 项目 | 分值 | 说明 |
|---|---|---|
| 平胡（乱将） | `2` 分 | 4 面子 + 任意乱将对子 |
| 七小对 | `4` 分（`2 + 2`） | 门清 7 对（支持红中补对） |
| 碰碰胡 | `4` 分（`2 + 2`） | 四刻/杠 + 任意乱将对子 |
| 豪华七对 | `6` 分（`2 + 4`） | 七小对且含自然 4 张或 3 张+赖子根 |
| 四红中特例胡 | `6` 分 | 4 张实体红中自摸特例（免基本牌型限制） |
| 清一色 | `+2` 分 | 全手非赖子牌同属单一花色（可与七对/碰碰胡叠加） |
| 无红中硬胡 | `+2` 分 | 仅开启红中赖子局生效，手牌含 0 张红中 |
| 杠上开花 | `+2` 分 | 开杠补牌后自摸成胡 |
| 抢杠胡 | `+2` 分 | 抢他家补杠成胡 |

### 3. 抓鸟（扎码）与支付规则
- 胡牌时从剩余牌墙首端按顺序只读拷贝 `min(birdCount, wallRemaining)` 张作为鸟牌（若牌墙余牌不足则按实有张数翻鸟，绝不破坏物理牌墙守恒）。
- **中鸟判定**：
  - `birdMode: '159'`（默认）：鸟牌点数为 **1、5、9** 或 **红中（`7z`）** 即中鸟。
  - `birdMode: 'seat_mod4'`（可选）：以庄家为 0 号偏移（1/5/9 及红中 -> 庄家，2/6 -> 庄下家，3/7 -> 庄对家，4/8 -> 庄上家），鸟落胡牌者座次即中鸟。
- **每中 1 鸟加分**：单家应付分 `+2` 分，即 `perPayer = handUnitScore + hitBirds × 2`。
- **具体支付**：
  - **自摸（含四红中自摸、杠上开花）**：其余三家各付 `perPayer`，胡牌者收 `3 × perPayer`。
  - **抢杠胡（包三家）**：被抢杠者一人包付 `3 × perPayer`，胡牌者收 `3 × perPayer`，其余两家 `0` 分。
  - **点炮荣和（仅 `allowDianPao: true`）**：点炮者单付 `perPayer`，胡牌者收 `perPayer`；一炮多响时点炮者分别向每位胡家赔付。

### 4. 流局规则（荒牌流局）
- 当牌墙摸空且无人胡牌时进入 `exhaustive_draw`。
- **荒牌流局不查叫、不罚分**（`settlement.scoreDeltas = [0, 0, 0, 0]`，`outcome.winners = []`），本局已成立的杠牌即时分保留不退，`outcome.seatResults` 逐席拆列 `winDelta` 与 `kongDelta`。

---

## 六、可见信息、Bot 契约与数值 `intelligence` 映射

- **私有视图与旁观者隔离**：`observe(state, seat)` 严格隐藏牌墙余牌及他家暗手牌；旁观视角（`seat === null`）下 `hand`、`drawnTile`、`variantMeta.selfWildCount` 及四家 `players[*].hand` 均为 `null`。
- **标量信号与 `botContract`**：`plugin.botContract.signals` 与 `plugin.signals(view, legal)` 逐键一一对应，涵盖通用麻将信号与本变体可见信号（如 `wildCount`、`visibleWildCount`、`remainingWildEstimate`、`canRobKong`、`canFourRedDragons`、`hardWinPotential`、`birdBudget`、`tableKongCount`、`sevenPairsPairs`、`dominantSuitCount` 等），且全部仅来自脱敏投影 `stateView` 与 `legalActions`，绝不读取他家手牌。
- **动作元数据**：`legal(state, seat)` 为动作附加 `isWildTile`、`isBirdRank`、`isFourRedDragons`、`isHardWin`、`wildCountUsed`、`handUnitScore`、`handTags`、`birdDrawsPlanned`、`robKongCoverAll`、`kongPayoutTotal`、`robKongRisk`、`isNoChowVariant`、`forfeitsWin` 等安全元数据。
- **整数 `1..10` 智能档位与候选搜索预算映射**（前台与权威 API 的 `level` / `strategy.intelligence` / `strategy.level` / `strategy.skill` 均严格按整数 `1..10` 解析并钳制，`1` 最低、`10` 最高，每一级单调递增，杜绝同一裸数字同时代表 `0..1` 百分比或 `1..5` 档位的歧义；其他扩展尺度仅通过无歧义显式字段 `intelligencePercent`（`0..100`）、`intelligenceRatio`（`0..1`）、`tier5`（`1..5`）传入，并兼容 `'easy'`=`2`、`'normal'`=`5`、`'hard'`=`8`、`'expert'`=`10` 字符串预设）：
  - **低档（`1–3`，如 `1` / `'easy'`=`2`）**：仅看基础向听与静态张力，`ukeireCandidateBudget = 0`、`liveWaitCandidateBudget = 0`，`pongReplyBudget` 依次为 `2 / 4 / 6`（`searchBudget = 2 / 4 / 6`）；不计算公开牌进张效率与听牌活张，忽略抢杠包三家风险与七对保护（`1` 档会贪碰不进向听的对子）。
  - **中档（`4–6`，如 `'normal'`=`5`）**：逐步扩大公开牌进张搜索预算（`ukeireCandidateBudget = 3 / 5 / 8`、`pongReplyBudget = 8 / 10 / 11`），启用防守安全度；`5` 档起开启七小对保护与补杠防抢杠避险；`6` 档起开启清一色导向及首批听牌精确活张搜索（`liveWaitCandidateBudget = 2`，`searchBudget = 11 / 15 / 21`）。
  - **高档（`7–10`，如 `'hard'`=`8`、`10` / `'expert'`）**：持续扩大进张与听牌活张候选预算（`ukeireCandidateBudget = 10 / 12 / 13 / 14`、`liveWaitCandidateBudget = 5 / 8 / 11 / 14`、`pongReplyBudget = 11`，`searchBudget = 26 / 31 / 35 / 39`），自动规避桌面已绝张的死听、强化清一色与七对协同，并在对手高副露/残局阶段主动回避高危补杠（防抢杠包三家）。
- **动作估值器（`evaluate(view, legalActions, budget)`）**：无论 `legalActions` 为空列表还是正常合法动作列表，均稳定返回本变体算法专属版本标识 `evaluatorVersion: 'mj-hunan-eval/1.0.0'`（`HUNAN_EVALUATOR_VERSION`）、`metric: 'expected_utility'`，并诚实标注 **`calibrated: false`**（启发式效用估值，未经实盘胜率校准）。

---

## 七、赛事与复盘说明

- 锦标赛/多局轮桌可累加每局 `outcome.scores` 与 `outcome.seatResults`（含 `winDelta`、`kongDelta`、`hitBirds`、`handTags`）。
- 全部引擎状态、事件与 `variantState.kongLedger` 均为纯 JSON，相同随机种子与动作序列保证逐字段确定性重放一致。

---

## 八、验证与复现命令（Node 24 自测入口，供协调者执行）

```bash
node --test src/games/mj-hunan/test/mj-hunan.test.mjs
```

详细改动记录见 [`CHANGES.md`](./CHANGES.md)。
