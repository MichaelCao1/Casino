# 十三水（十三点）金标测试与复验说明

- **模块目录**：`src/games/chinese-poker/`
- **规则版本**：`chinese-poker.standard.v1`
- **估值器版本**：`chinese-poker.mc-eval.v1`
- **运行复验命令**：
  ```bash
  node --test src/games/chinese-poker/*.test.mjs
  ```

---

## 一、金标用例清单与预期结果

### 1. 2 人局金标 A：`GOLDEN_2P_TIE_AND_ROYALTY`（和墩 + 尾墩铁支加分 + 整局平局）
- **0 号位**：头墩 `KS,KH,7D`（一对 K） / 中墩 `TS,9D,8C,7H,6S`（10 高顺） / 尾墩 `AS,AC,AD,5S,5H`（葫芦 A 带 5）
- **1 号位**：头墩 `QS,QH,4D`（一对 Q） / 中墩 `TH,9C,8H,7S,6D`（10 高顺） / 尾墩 `JS,JH,JC,JD,2C`（尾墩铁支 J）
- **逐墩判定**：头墩 0 号位胜（+1）；中墩同点不同花**和墩**（0）；尾墩 1 号位铁支胜（含加分 +4，不含加分 +1）。
- **预期终局**：
  - 默认规则（`royalties: true`）：`scores = [-3, 3]`，`winners = [1]`。
  - 关闭加分（`royalties: false`）：`scores = [0, 0]`，`winners = [0, 1]`（全桌平局）。

### 2. 2 人局金标 B：`GOLDEN_2P_SCOOP_ROYALTIES`（冲三 + 中墩葫芦 + 尾墩同花顺 + 打枪 ×2）
- **0 号位**：头墩 `2S,2H,2D`（冲三 +2） / 中墩 `KS,KH,KD,3S,3H`（中墩葫芦 +1） / 尾墩 `QS,JS,TS,9S,8S`（尾墩同花顺 +4）
- **1 号位**：头墩 `AC,AD,7C`（一对 A） / 中墩 `QH,QD,JH,JD,6D`（两对 Q/J） / 尾墩 `AH,9H,7H,5H,4H`（同花 A 高）
- **预期终局**：
  - 三墩小计：`3 + 2 + 5 = +10` 水。
  - 开启打枪（`scoopBonus: true`）：`scores = [20, -20]`，`winners = [0]`（`lanePoints: 3, royaltyPoints: 7, scoopPoints: 10`）。
  - 关闭打枪（`scoopBonus: false`）：`scores = [10, -10]`，`winners = [0]`。

### 3. 4 人局金标 C：`GOLDEN_4P_HOMERUN_AND_FOUL`（全 52 张牌守恒 + 倒水 + 4 人全垒打 ×4）
- **4 席合计 52 张牌零重复**：
  - 0 号位：头墩一对 A / 中墩葫芦 Q 带 4（+1） / 尾墩铁支 K（+3）
  - 1 号位：头墩一对 J / 中墩 10 高顺 / 尾墩 A 高同花
  - 2 号位：头墩高牌 10 / 中墩两对 9/5 / 尾墩三条 7
  - 3 号位：
    - **场景 A（倒水）**：`3S,3C,3D | 8S,6H,6C,5D,4S | AC,QS,JC,TC,2C`（头墩冲三 > 中墩一对 6 > 尾墩高牌 A）。0 号位对 1/2/3 号位各得 +14，触发 4 人全垒打额外 +42，终局 `scores = [84, -16, -28, -40]`，和为 `0`，`winners = [0]`。
    - **场景 B（全合法）**：`QS,8S,5D | TC,6H,6C,4S,2C | AC,JC,3S,3C,3D`。0 号位仍通吃三家触发全垒打，终局 `scores = [84, -16, -33, -35]`，和为 `0`，`winners = [0]`。

### 4. 2 人局金标 D：`GOLDEN_2P_NATURALS`（特殊牌型报道）
- **0 号位**：一条龙（`DRAGON`，13 水）；**1 号位**：三同花（`THREE_FLUSHES`，3 水）。
- 0 号位报道对 1 号位常规摆牌：`scores = [13, -13]`；双方同时报道时高阶一条龙压制三同花：`scores = [13, -13]`。

### 5. 种子整局金标 E：`GOLDEN_SEEDS`（2 人局与 4 人局全自动对局与重放）
- 种子 `golden-chinese-poker-2p-seed-v1`（2 人局）与 `golden-chinese-poker-4p-seed-v1`（4 人局）执行完整发牌 → 逐席观察隔离校验 → JSON 序列化往返 → Bot 决策 → 亮牌零和清算，并验证同种子重复运行得到完全一致的发牌、动作与终局分数。

---

## 二、安全、公平与非全知性核验项

1. **牌张守恒**：2/3/4 人局各席 13 张牌互不重复，且 `rng.shuffle` 返回新数组不污染输入模板。
2. **信息隔离**：摆牌阶段 `observe(state, seat)` 绝不包含任何他家牌 ID、摆墩、倒水标记或特殊报道标记；旁观者 `observe(state, null)` 隐藏全部 4 家手牌，直到 `phase === "settled"` 才统一公开。
3. **非全知 Bot 与诚实估值**：固定 0 号位手牌、篡改 1–3 号位隐藏手牌后，0 号位的 `observe`、`legal`、`signals`、`evaluate` 与 `bot` 输出完全一致；`evaluate` 返回 `metric: "expectedScore"` 与 `calibrated: false`。
4. **非法输入负例**：覆盖非法席位数（1、5）、非 3/5/5 张数、重复牌、跨席盗牌、错误语法、未达标强报特殊牌型、重复提交与终局后提交。
