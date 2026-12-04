# 山西太原推倒胡（`mj-tuidaohu`）本轮修复记录与 Node 24 自测入口

> 改动范围严格限定在 `src/games/mj-tuidaohu/` 目录内；未修改 `mahjong-core`（已签准基线 `7080d4c`）及任何目录外文件。保留全部有效黄金牌例（rules / 跨变体冲突 / 杠分 / 抢杠 / 过水不胡 / 荒庄退杠）与完整 Bot / PVE 流程。

---

## 1. 根因核实与修复摘要

### 1.1 `test/mj-tuidaohu.test.mjs:673` 高智能弃 `3s` 而非 `5s` 的实据与修复

在 `SCENARIO_BOT_INTELLIGENCE_SPLIT` 第 1 巡 Seat 0 摸进 `3s` 后，基于**本席脱敏真实观测（`view0`）**可见牌（暗手 `234m 55m 456p 789s 235s`，公开弃牌河为 S0 `1z`、S1/S2/S3 各一张 `4s`，绝不偷看他家暗手）：

| 候选弃牌 | 剩余 13 张手牌 | 弃后向听 `postShanten` | 本席可见牌有效进张（`calculateUkeire`） | 性质 |
|---|---|---:|---:|---|
| 弃 `5s` | `234m 55m 456p 789s 23s` | **0（听牌）** | **5 张**（`1s`×4 + `4s`×1） | 两面活听（高档位最优动作） |
| 弃 `2s` | `234m 55m 456p 789s 35s` | **0（听牌）** | **1 张**（`4s`×1） | 嵌张窄听（低档位浅层“丢边留中”直觉对照） |
| 弃 `3s` | `234m 55m 456p 789s 25s` | **1（退向听）** | 23 张（按本席可见牌计 1→0 向听进张，远大于 5 张，但 **0 张直接胡牌**） | **破坏活听牌的错误动作** |

- **原代码缺陷（`bot.mjs`）**：原评分公式 `score = -postShanten * shantenWeight + uke.totalRemaining * ukeireWeight` 使用**无上界的线性进张加分**（原高智商 `shantenWeight = 44.6`、`ukeireWeight = 3.18`），导致 1 向听的 23 张非胡牌进张产生 `+73.14` 加分，直接压过 `-44.6` 的退向听惩罚（`3s` 总分 `+34.99` > `5s` 总分 `+20.85`），使高智能 Bot 拆掉 5 进张两面活听误弃 `3s`。
- **修复方案（`src/games/mj-tuidaohu/bot.mjs`）**：
  - 确立向听主导量纲（`shantenWeight = 120..210`），并将有效进张改为**严格单调且有界饱和**函数：
    - 0 向听活听：`ukeireWeight * (uke / (uke + 5))`（`uke=5` 显著优于 `uke=1`，但上界 `< shantenWeight`）；
    - 0 向听空听（`uke === 0`）：施以 `-shantenWeight * 1.15` 惩罚，主动退听求活；
    - `>= 1` 向听：`ukeireWeight * 0.72 * (effectiveUke / (effectiveUke + 12))`（`effectiveUke = uke / (1 + 0.65 * postShanten)`），数学上永远不会压过活听牌的向听优势。
  - 修复后，低档位（整数 `1..3`）因浅层“丢边留中”偏置占优仍弃 `2s`，中高档位（整数 `4..10`）稳定弃 `5s` 维持 5 张进张两面听，全部 `1..10` 档位均绝不退向听弃 `3s`。夹具本身观测与规则无误，予以保留。

### 1.2 实际接线修复：整数 `1..10` 严格单调与候选搜索/行为预算映射

- **原代码缺陷**：原 `parseScalarLevel` 对 `<= 1` 走 `0..1` 百分比、对 `> 1` 走 `/ 100`，导致接入前台与权威 API 的整数 `1..10` 时，`1` 变成最高档 `1.0`，而 `2..10` 全部跌入 `0.02..0.10`（全部关闭 `ukeire`）。
- **修复方案（`src/games/mj-tuidaohu/bot.mjs`、`src/games/mj-tuidaohu/index.mjs`）**：
  - `level`、`intelligence`、`strategy.intelligence`、`budget.level`、`budget.intelligence` **仅接受整数 `1..10`**（`MIN_BOT_LEVEL = 1`、`MAX_BOT_LEVEL = 10`、`bot` 默认 `6`、`evaluate` 默认 `10`）。
  - 彻底清除同一个数同时表示 `0..1`、`1..5` 或 `0..100` 的歧义：任何浮点数（如 `0.5`）、越界整数（如 `0`、`11`、`95`）、裸字符串或模糊字段 `difficulty` 均直接抛出 `RangeError`。
  - 其他扩展尺度仅允许通过**无歧义显式字段**传入：`{ strengthRatio: 0..1 }`、`{ strengthPercent: 0..100 }` 或 `{ preset: 'easy' | 'normal' | 'hard' | 'expert' }`，且禁止与整数 `level` / `intelligence` 冲突混用。
  - 固化 10 级严格单调配置表 `LEVEL_CONFIGS[1..10]`（确保 `1` 最低、`10` 最高，`3 < 4`、`5 < 6` 及每一级 `L < L+1` 全维度单调），真实映射到分级候选搜索与行为预算：
    - `searchBudget.evalBudget`: `4, 6, 10, 14, 18, 22, 28, 36, 46, 60`（严格递增）
    - `searchBudget.maxCandidates`: `4, 6, 8, 10, 12, 14, 14, 14, 14, 14`（大牌胚子保护与公开安全度评估候选上限）
    - `searchBudget.ukeireCandidates`: `0, 0, 2, 4, 6, 8, 10, 12, 14, 14`（本席可见牌有效进张评估候选上限）
    - `searchBudget.lookaheadDepth`: `0, 0, 1, 1, 1, 1, 2, 2, 2, 2`
    - `searchBudget.lookaheadCandidates × lookaheadDrawBranches`: `L1..L6: 0×0`、`L7: 2×2`、`L8: 4×3`、`L9: 6×4`、`L10: 8×6`（听牌期望倍率价值分析 + 1 向听二步好形听牌前瞻，带向听记忆化缓存，零信息泄露、完全确定性）
    - 同步将 `ankan` / `kakan` / `pong` / `kong` 评分统一到同一向听量纲与单调递增的 `callDiscipline` 上。
  - 在同一合法局面（`SCENARIO_BOT_INTELLIGENCE_SPLIT`）验证实际档位 `1` vs `10`、`2` vs `9`、`3` vs `4` 均产生不同有效合法动作（`2s` vs `5s`），且 `5s` 相对 `2s` 的估值优势从 `L1` 到 `L10` 每一级严格单调递增。

### 1.3 变体专属 `evaluate()` 版本标识与未校准诚实披露

- 在 `src/games/mj-tuidaohu/bot.mjs` 定义并导出 `EVALUATOR_VERSION = 'mj-tuidaohu-eval/1.1.0'`（同时经 `index.mjs` 导出并挂于插件对象 `mjTuidaohu.evaluatorVersion`），绝不使用规则集版本（`1.0.0`）或通用 `mahjong-core` 版本冒充。
- `evaluate(stateView, legalActions, budget)` 在**空合法动作列表**与**正常合法动作列表**下均稳定返回：
  - `evaluatorVersion: 'mj-tuidaohu-eval/1.1.0'`
  - `version: 'mj-tuidaohu-eval/1.1.0'`
  - `calibrated: false`
  - `calibrationStatus: 'uncalibrated'`
  - `calibrationNote`（中文明确说明为未校准启发式相对期望效用，非校准概率）
  - `level`（本次估值生效的整数 `1..10` 档位）

### 1.4 文档与测试同步

- `src/games/mj-tuidaohu/README.md`：更新 7.2 与 8.2 节，如实记载整数 `1..10` 契约、歧义拒绝、显式扩展尺度字段、10 级候选搜索预算表、`evaluatorVersion: 'mj-tuidaohu-eval/1.1.0'` 与未校准诚实披露，与代码行为完全一致。
- `src/games/mj-tuidaohu/test/fixtures.mjs`：更新 `SCENARIO_BOT_INTELLIGENCE_SPLIT` 注释与可见牌进张说明，保留全部黄金夹具不变。
- `src/games/mj-tuidaohu/test/mj-tuidaohu.test.mjs`：保留全部 10 个核心测试与完整 PVE/Bot 对局测试，升级第 9、10 个测试覆盖可见牌进张验证、`1..10` 全级单调性（含 `3 < 4`、`5 < 6`）、歧义输入拒绝、显式扩展字段、同局面实际档位动作分歧、以及空/正常 `evaluate()` 版本与未校准断言。
- `src/games/mj-tuidaohu/test/selftest.mjs`：新增 Node 24 独立聚焦自测脚本。

---

## 2. 本轮变更文件清单

| 文件 | 操作 | 说明 |
|---|---|---|
| `src/games/mj-tuidaohu/bot.mjs` | 修改 | 修复有界进张防退向听、实现严格整数 `1..10` 档位与三级候选搜索预算、二步前瞻、`EVALUATOR_VERSION` 与未校准估值输出 |
| `src/games/mj-tuidaohu/index.mjs` | 修改 | 导出 `MIN_BOT_LEVEL` / `MAX_BOT_LEVEL` / `DEFAULT_BOT_LEVEL` / `DEFAULT_EVALUATE_LEVEL` / `EVALUATOR_VERSION` / `BOT_PRESET_LEVELS`，更新默认 `bot` 档位为 `6` |
| `src/games/mj-tuidaohu/README.md` | 修改 | 同步 7.2 与 8.2 节描述，使文本与实际行为 100% 一致 |
| `src/games/mj-tuidaohu/test/fixtures.mjs` | 修改 | 同步 `SCENARIO_BOT_INTELLIGENCE_SPLIT` 注释说明，保留原有效夹具数据 |
| `src/games/mj-tuidaohu/test/mj-tuidaohu.test.mjs` | 修改 | 升级测试 9 与测试 10 以实据核验可见牌进张、`1..10` 单调预算、歧义拒绝、同局面动作分歧与 `evaluate` 版本/未校准字段 |
| `src/games/mj-tuidaohu/test/selftest.mjs` | 新增 | Node 24 独立自测入口，输出结构化 JSON 核验报告 |
| `src/games/mj-tuidaohu/CHANGES.md` | 新增 | 本改动说明与协调者运行指南 |

---

## 3. Node 24 自测入口（协调者直接运行）

在工作树根目录（`D:\Antigravity Ultra 11.30\.arena-worktrees\mj-tuidaohu`）下使用 Node 24 执行：

```bash
# 1. 运行完整 10 项黄金规则 + 跨变体冲突 + 整数 1..10 档位 + 全程 PVE/Bot 测试套件
node --test src/games/mj-tuidaohu/test/mj-tuidaohu.test.mjs

# 2. 运行聚焦专项自测脚本（打印可见牌进张、1..10 预算与单调表、空/正常 evaluate 版本与 PVE 冒烟 JSON）
node src/games/mj-tuidaohu/test/selftest.mjs
```

### 预期通过判定标准

1. `node --test src/games/mj-tuidaohu/test/mj-tuidaohu.test.mjs`：10/10 全部通过（exit code `0`）。
2. `node src/games/mj-tuidaohu/test/selftest.mjs`：exit code `0`，输出 `"ok": true`，其中：
   - `ukeAudit`：`discard5s` (`postShanten: 0, visibleUkeire: 5`)、`discard2s` (`postShanten: 0, visibleUkeire: 1`)、`discard3s` (`postShanten: 1, visibleUkeire >= 18` 且大于 5)；
   - `levelAudit`：1..10 每一级 `strengthRatio`、`evalBudget`、`margin5sOver2s` 均严格单调递增，`L1..L3` 弃 `2s`，`L4..L10` 弃 `5s`，无任何档位弃 `3s`；
   - `evaluatorVersion` 与 `emptyEvaluate.evaluatorVersion` / `emptyEvaluate.version` 均为 `'mj-tuidaohu-eval/1.1.0'`，且 `calibrated: false`、`calibrationStatus: 'uncalibrated'`；
   - `pveSmokeMatch` 零和守恒、物理牌守恒、零信息泄露正常完局。
