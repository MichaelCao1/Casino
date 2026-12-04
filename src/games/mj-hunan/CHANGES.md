# `mj-hunan` 复审修复改动说明与 Node 24 自测入口

- **作者**：Gemini 4 Neon XHigh
- **作用域**：仅限 `src/games/mj-hunan/`（未改动共同依赖 `7080d4c` 及本变体核心规则 `rules.mjs`）
- **保留规则**：四红中特例自摸与实体去重、岳阳乱将（与长沙 258 正反对照）、严禁吃牌、抢杠胡包三家、159 / 座次抓鸟、暗杠即时分 + 杠上开花、荒牌流局保留杠分、全部 11 项地区金标与完整 Bot/PVE 均保持不变。

---

## 一、修复项明细

### 1. 修复 `1..10` 智能档位非单调与多尺度歧义（`bot.mjs`、`index.mjs`）
- **原问题**：旧版 `bot.mjs:105` `parseNumericIntelligence()` 将裸数字混合猜测为 `0..1`、`1..5` 与 `0..100`，导致平台实际传入整数 `1..10` 时出现 `5 -> 96`、`6 -> 6`、`1 -> 20`、`10 -> 10` 的严重倒挂（高等级比低等级更弱）。
- **修复方案**：
  - 统一规范裸数字及 `strategy.intelligence` / `strategy.level` / `strategy.skill` 与数字字符串严格按平台 **`1..10`** 整数档位解析并钳制（`INTELLIGENCE_MIN = 1`、`INTELLIGENCE_MAX = 10`、`DEFAULT_INTELLIGENCE = 5`），彻底清除同一数字既代表 `0..1` 百分比又代表 `1..5` 档位的歧义。
  - 其他扩展尺度仅通过无歧义显式字段传入并单调映射至 `1..10`：
    - `intelligencePercent`（显式 `0..100`）
    - `intelligenceRatio`（显式 `0..1`）
    - `tier5`（显式 `1..5`）
  - 保留字符串预设并严格单调映射：`'easy'`=`2`、`'normal'`=`5`、`'hard'`=`8`、`'expert'`=`10`。
  - 将 `1..10` 逐级单调映射到真实的候选搜索预算与战术权重（`1` 最低、`10` 最高，`3 < 4`、`5 < 6` 全程无倒挂）：
    - `pongReplyBudget`: `[2, 4, 6, 8, 10, 11, 11, 11, 11, 11]`（碰牌后舍牌向前评估候选上限）
    - `ukeireCandidateBudget`: `[0, 0, 0, 3, 5, 8, 10, 12, 13, 14]`（公开牌进张效率搜索候选上限）
    - `liveWaitCandidateBudget`: `[0, 0, 0, 0, 0, 2, 5, 8, 11, 14]`（听牌精确活张计数候选上限）
    - `searchBudget = pongReplyBudget + ukeireCandidateBudget + liveWaitCandidateBudget`: `[2, 4, 6, 11, 15, 21, 26, 31, 35, 39]`（逐级严格递增）
    - 出牌评估按 `scoreDiscardCandidates()` 分三阶段执行：全候选基础向听/红中保护/静态张力/防守安全度 → 排名前 `ukeireCandidateBudget` 候选执行公开牌进张评估 → 听牌排名前 `liveWaitCandidateBudget` 候选执行精确活张计数与死听扣分。

### 2. 为变体自有 `evaluate()` 补充专属稳定 `evaluatorVersion`（`bot.mjs`、`index.mjs`）
- **原问题**：`evaluateHunanActions()` 在空合法动作列表与正常合法动作列表返回对象中均缺少稳定的变体专属版本标识。
- **修复方案**：
  - 定义并导出本变体专属常量 `HUNAN_EVALUATOR_VERSION = 'mj-hunan-eval/1.0.0'`（明确区分于通用库或插件基础版本）。
  - 无论 `legalActions` 为空（`[]` / 省略）还是正常合法动作列表，`evaluateHunanActions()` 与 `hunanPlugin.evaluate()` 均稳定返回：
    - `evaluatorVersion: 'mj-hunan-eval/1.0.0'`
    - `metric: 'expected_utility'`
    - `calibrated: false`（诚实声明为未校准启发式效用估值）
  - 统一 `evaluateHunanActions()` 的 `budget` 档位解析（支持 `intelligence` / `level` / `skill` 及显式扩展字段，未提供时默认使用高档位 `8`）。

### 3. 补充针对性单元测试与同步文档（`test/mj-hunan.test.mjs`、`README.md`、`test/fixtures.mjs`）
- 新增 `1..10` 全档位严格单调、预算递增、`3 < 4` / `5 < 6` 回归守卫、裸数字去歧义及显式扩展尺度测试。
- 新增同一合法局面（`FIXTURE_BOT_INTELLIGENCE_DEAD_VS_LIVE`）下插件 `bot()` 真实 `1` 档 vs `10` 档产生不同合法动作（`discard:9p` vs `discard:5m`）、`1..10` 全档位无退化反转及零偷看验证测试。
- 新增变体 `evaluate()` 在空列表（`[]` 与省略参数）及正常列表（默认 / `1` 档 / `10` 档）下的 `evaluatorVersion` 与 `calibrated: false` 校验测试。
- 更新全程 PVE / 全 Bot 对局测试的席位档位为平台真实 `1..10` 整数配置。
- 同步更新 `README.md` 与 `test/fixtures.mjs` 中关于 `1..10` 智能映射、搜索预算、`evaluatorVersion` 与 `calibrated: false` 的全部说明，确保文本描述与代码行为完全一致。

---

## 二、改动文件清单

| 文件 | 改动内容 |
|---|---|
| `src/games/mj-hunan/bot.mjs` | 重构 `1..10` 单调档位解析与无歧义显式字段、实现三阶段候选预算搜索、为 `evaluateHunanActions()` 增加 `HUNAN_EVALUATOR_VERSION` 并保持 `calibrated: false` |
| `src/games/mj-hunan/index.mjs` | 导出 `HUNAN_EVALUATOR_VERSION`、`INTELLIGENCE_MIN`、`INTELLIGENCE_MAX`、`DEFAULT_INTELLIGENCE`，更新 `bot()` 默认档位为 `DEFAULT_INTELLIGENCE`（`5`） |
| `src/games/mj-hunan/test/mj-hunan.test.mjs` | 新增 `1..10` 单调/去歧义测试、真实 `1` vs `10` Bot 行为分化测试、空/正常 `evaluatorVersion` + `calibrated: false` 测试，并同步 PVE/全 Bot 对局档位 |
| `src/games/mj-hunan/test/fixtures.mjs` | 更新夹具 10 注释中的示例档位为 `1` / `10`（未改夹具牌墙数据） |
| `src/games/mj-hunan/README.md` | 同步第六节 `1..10` 智能档位与搜索预算说明、`evaluate()` 的 `evaluatorVersion` 与未校准说明，以及第八节 Node 24 自测入口 |
| `src/games/mj-hunan/CHANGES.md` | 本收尾改动记录与自测入口说明 |

> 未修改文件：`src/games/mj-hunan/rules.mjs`（全部地区规则、四红中、乱将、禁吃、抓鸟与零和结算逻辑保持原样）。

---

## 三、Node 24 自测入口（供协调者实际运行）

在工作树根目录（`D:\Antigravity Ultra 11.30\.arena-worktrees\mj-hunan`）使用 Node 24 执行：

```bash
node --test src/games/mj-hunan/test/mj-hunan.test.mjs
```

### 预期测试覆盖（共 13 个测试用例）
1. 插件元数据、`publicOptions` 安全白名单、`botContract` 对应与非法席位/动作守卫
2. 旁观者与单席视角零信息泄露（含 `PLAY_TURN` 与 `CLAIM_WINDOW`）
3. 岳阳乱将（非 258 将牌）vs 长沙 258 正反对照、无红中硬胡、108/112 牌集与 159 抓鸟
4. `birdMode` `'159'` vs `'seat_mod4'` 非庄家差异结算
5. 红中赖子鬼牌凑组、豪华七对清一色、`allowSevenPairs` 开关与散牌不可胡反例
6. 四红中特例自摸胡、实体去重、严禁 `ankan:7z` 及开关控制
7. 禁吃、禁碰杠/点炮红中、默认禁点炮 vs 开启点炮（优先权、一炮多响、同巡过水不胡）
8. 抢补杠胡包三家零和结算（无需点炮）
9. 暗杠即时分 + 杠上开花叠加、荒牌流局保留杠分不查叫
10. `1..10` 智能档位严格单调、搜索预算递增、`3 < 4` & `5 < 6` 守卫与清除多尺度歧义（新增）
11. 插件 Bot 真实 `1` 档 vs `10` 档同合法局面不同动作与 `1..10` 无退化零偷看（新增）
12. 变体自有 `evaluate()` 空列表与正常列表均返回稳定 `evaluatorVersion: 'mj-hunan-eval/1.0.0'` 与 `calibrated: false`（新增）
13. 全程 PVE 与多配置全 Bot 对局零和结算、牌张守恒与确定性复演
