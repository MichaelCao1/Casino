# 长沙麻将（`mj-changsha`）审查修复说明与 Node 24 自测入口

> **范围限制**：全部改动严格位于 `src/games/mj-changsha/` 目录，未触碰共同依赖（签准基线 `7080d4c`）及任何其他变体目录；保留全部原有金标规则与完整 Bot/PVE 流程。

---

## 1. 修复项逐条说明

### 1.1 复核 `test/mj-changsha.test.mjs:584`（`FIXTURE_BOT_INTEL_258` 听牌陷阱）

- **局面复核**（Seat 0 手牌 14 张，首巡，无副露，无任何大胡豁免）：
  - 手牌：`1m 1m 2m 3m 4m 5m 5m 6m | 4p 5p 6p | 7s 8s 9s`
  - 含三门花色（非清一色）、含两副顺子（非碰碰胡/将将胡）、仅 2 个对子（非七小对）、非杠上/海底/全求人，因此任何长沙合法胡牌都**必须以 2/5/8 作将**（本手唯一 258 对子为 `5m5m`）。
  - **候选听牌出牌与本席可见进张逐一核对**：
    1. **打 `5m`**（拆掉唯一 258 将 `5m5m`，`breaksLast258Pair = true`）：留 `1m 1m 2m 3m 4m 5m 6m`，通用麻将下为 **3 面听 `1m / 4m / 7m`**（本席可见剩余 `2 + 3 + 4 = 9` 张），但 3 个听口全部只能以 `1m1m` 作将，**长沙合法听口为 0（死听陷阱）**。
    2. **打 `2m`**（表面保留 `5m5m`，`breaksLast258Pair = false`）：留 `1m 1m 3m 4m 5m 5m 6m`，通用麻将下为 **2 面听 `4m / 7m`**（本席可见剩余 `3 + 4 = 7` 张），但 `4m / 7m` 同样只能以 `1m1m` 作将，**长沙合法听口仍为 0（更隐蔽的死听陷阱）**。
    3. **打 `1m`**：留 `1m 2m 3m 4m 5m 5m 6m`，听 **`5m`**（本席可见剩余 **2 张**），组成 `123m + 456m + 5m5m`（258 将平胡），**长沙合法听口 1 个 / 2 张**。
    4. **打 `6m`**：留 `1m 1m 2m 3m 4m 5m 5m`，原始听 `1m / 5m`（4 张），其中仅 **`1m`**（本席可见剩余 **2 张**）组成 `111m + 234m + 5m5m` 为合法 258 将平胡（胡 `5m` 将变为 `1m1m` 不可胡），**长沙合法听口 1 个 / 2 张**。
    5. 其余出牌（`3m/4m/4p/5p/6p/7s/8s/9s`）均退向听（`postShanten = 1`）。
- **根因与修复**：
  - 原测试第 584 行误认为通用低档 Bot 会优先打 `2m`，但实际上打 `5m` 拥有更宽的 3 面原始听口（`1m/4m/7m` 共 9 张 > `2m` 的 `4m/7m` 共 7 张），因此不懂长沙 258 将规则的低档 Bot **自然打出 `5m`** 并跌入死听陷阱。
  - 同时移除了原 `bot.mjs` 低档分支中人为偏置拆 258 对子的代码（原 `copies === 2 && is258Tile(tile.code) => score += 1.5`），绝不为测试专门硬编码低档出牌。
  - 修复后，在同一合法固定局面 `FIXTURE_BOT_INTEL_258` 上形成完全自然的梯度差异：
    - **1 档（及 2 档）**：仅按通用向听/原始听口效率，自然打出 **`5m`**（追最宽 3 面死听并拆掉唯一 `5m5m` 将）；
    - **3 档 / 4 档**：启用基础 258 保将权重，避开拆将 `5m`，但尚未开启完整长沙合法听口验证，自然打出 **`2m`**（仍陷隐蔽死听）；
    - **5..10 档**：启用长沙合法听口前瞻（`evaluateChangshaLegalWaits`），识破 `5m` 与 `2m` 均为 0 合法听口死听，自然打出 **`1m`**（或 `6m` 合法 258 将听牌）。

### 1.2 前台与权威 API 接线：严格整数 `1..10` 档位单调映射与去歧义

- **问题根因**：旧 `normalizeIntelligence` 在同一数字参数上混用 `0..1`、`1..5`、`0..100` 三套尺度，导致接入真实 `1..10` 整数时发生严重倒挂：`5 -> 0.92`，`6 -> 0.06`（5 档远强于 6 档），`10 -> 0.10`（10 档弱于 1 档 `0.12`）。
- **修复内容**（`src/games/mj-changsha/bot.mjs`、`src/games/mj-changsha/index.mjs`）：
  - 新增并导出 `CHANGSHA_LEVEL_MIN = 1`、`CHANGSHA_LEVEL_MAX = 10`、`resolveChangshaLevel`。
  - `level`、`strategy.intelligence`、`{ strategy: { intelligence } }` 及 `normalizeIntelligence(number)` **仅接受整数 `1..10`**（非整数或越界值如 `0`、`0.5`、`3.5`、`11`、`50`、`90`、`NaN` 一律抛出 `RangeError`），彻底消除同一数字同时代表 `0..1` 百分比或 `1..5` 档位的歧义。
  - 字符串预设 `'easy' | 'normal' | 'hard' | 'expert'` 无歧义映射到整数 `2 / 5 / 8 / 10`（默认 `5`）。
  - 其他扩展尺度仅通过无歧义显式字段传入：`intelligenceRatio`（`0..1`）、`intelligencePercent`（`0..100`）、`tier5`（整数 `1..5`），且各自做严格边界校验。
  - 建立显式 10 级单调表 `CHANGSHA_LEVEL_TABLE[1..10]`，确保 **1 最低、10 最高，每一相邻级（含 `3 < 4`、`5 < 6`）在搜索与行为预算上全面单调**：
    - `intelligence`: `0 -> 0.1111 -> 0.2222 -> 0.3333 -> 0.4444 -> 0.5556 -> 0.6667 -> 0.7778 -> 0.8889 -> 1`
    - `searchDepth`: `0 -> 0 -> 1 -> 1 -> 1 -> 2 -> 2 -> 2 -> 3 -> 3`
    - `candidateBudget`（候选出牌深度搜索预算）: `0 -> 4 -> 5 -> 6 -> 8 -> 10 -> 11 -> 12 -> 13 -> 14`
    - `claimSearchBudget`（鸣牌后候选出牌搜索预算）: `2 -> 4 -> 5 -> 6 -> 8 -> 9 -> 10 -> 11 -> 13 -> 14`
    - `ukeireWeight` / `pair258Weight` / `validWaitWeight` / `bigWinWeight` / `defenseWeight` / `callDiscipline` 全部逐级单调不降（其中多维严格递增）。
  - 在同一合法局面验证实际档位差异：`FIXTURE_BOT_INTEL_258` 上比较实际档位 `1` vs `10`（以及 `3` / `4` vs `6` / `10`），`FIXTURE_BOT_INTEL_CHOW` 上比较实际档位 `2` vs `9`，均产生清晰且符合长沙策略的不同动作。

### 1.3 变体自有 `evaluate()` 专属版本与诚实未校准声明

- 新增并导出稳定变体算法版本常量：`CHANGSHA_EVALUATOR_VERSION = 'mj-changsha-eval-1.1.0'`（专属于 `mj-changsha` 评估器，绝不冒充通用库版本）。
- `evaluateChangshaActions(stateView, legalActions, budget)` 无论 `legalActions` 为空列表 `[]` 还是正常合法动作列表，均返回一致的纯 JSON 结构：
  - `evaluatorVersion: 'mj-changsha-eval-1.1.0'`
  - `version: 'mj-changsha-eval-1.1.0'`
  - `metric: 'expected_utility'`
  - `calibrated: false`（诚实标注未校准启发式相对效用）
  - `level`: 解析后的整数档位 `1..10`（空预算默认 `10`）
  - `samples`: `0` 或 `legalActions.length`
  - `values` / `bestAction`

### 1.4 文档与测试一致性

- 更新 `src/games/mj-changsha/rules.mjs`：`RULE_SUMMARY.birds` 可配范围文案与 `resolveChangshaConfig` 及 `README.md` 对齐为 `0..6`。
- 更新 `src/games/mj-changsha/README.md`：准确描述整数 `1..10` 档位、无歧义显式扩展字段、候选搜索/行为预算映射、`evaluatorVersion`（`mj-changsha-eval-1.1.0`）与 `calibrated: false` 未校准语义。
- 更新 `src/games/mj-changsha/test/fixtures.mjs`：同步 `FIXTURE_BOT_INTEL_258` 与 `FIXTURE_BOT_INTEL_CHOW` 注释，保留全部 108 张物理牌守恒金标局面不变。
- 更新 `src/games/mj-changsha/test/mj-changsha.test.mjs`：修复并增强全部测试（现共 10 个测试），保留原有 8 个通过测试及完整 PVE / 4-Bot 确定性回放验证，并将对局档位统一为合法整数 `1..10`，新增专用测试校验 `evaluate()` 空/非空版本与 `calibrated: false` 契约。

---

## 2. 修改文件清单

- `src/games/mj-changsha/bot.mjs`
- `src/games/mj-changsha/index.mjs`
- `src/games/mj-changsha/rules.mjs`
- `src/games/mj-changsha/test/fixtures.mjs`
- `src/games/mj-changsha/test/mj-changsha.test.mjs`
- `src/games/mj-changsha/README.md`
- `src/games/mj-changsha/FIX_REPORT.md`（本文件）

---

## 3. Node 24 自测入口（供协调者直接执行）

在工作树根目录使用 Node 24 运行：

```bash
node --test src/games/mj-changsha/test/mj-changsha.test.mjs
```

或运行本变体目录全部测试：

```bash
node --test src/games/mj-changsha/test/*.test.mjs
```

预期结果：共 10 个测试（含 108 张纯序数牌守恒、起手小胡四牌型与继续行牌、258 将与全部大胡免将、一炮多响与扎鸟各模式、过水不胡、`1..10` 严格单调与去歧义、同一合法局面低/中/高实际档位差异、`evaluate()` 空/非空专属版本与未校准契约、完整 PVE + 4-Bot 确定性回放与零泄露）全部通过。
