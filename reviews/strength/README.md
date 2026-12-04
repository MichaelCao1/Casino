# 独立强度评测

[逐款积分、收益与证据](scorecard.json) · [预登记](protocol.md) · [种子承诺](cohort-commitments.json) · [离线参照与一手资料](sources.md)

十五款游戏使用同一个冻结对手版本 4aab833。确认集开始前，评审用[授权记录](approvals/)锁定具体冠军提交与规范化代码 SHA-256。主要样本见[确认与筛选原始账本](raw/)，公开实例的输入隔离、重复决策与战术检查见[逐款审查](inspection/)。参照引擎的完整着法见[离线棋谱](references/)。

两两得分回答“在这一组对阵里更经常领先吗”，原单位差回答“按本桌真正的计分规则，平均多得多少”。二者可能方向相反。例如德州的胜手多寡与净大盲是不同的量。表中的胜率区间用整组观测计算；重复局面和同组轮换无法增加独立样本数。台账另列单手分布、全部换座后的组间波动、部署执行器的超时/委托以及相同可见局面中实际改变的着法数。棋类固定开局只能描述该面板，无法换算世界 Elo。

## 如何复验

Node.js 启动于项目根目录。BASE 为 4aab833 的单独工作树，CANDIDATE 和 RUNTIME 分别指已冻结的策略与部署运行时工作树。COHORTS 是由独立评审持有的阶段种子文件。代码摘要按 UTF-8 文本先将 CRLF 规范为 LF，再计算 SHA-256。种子承诺按真实 32 字节秘密计算。

```text
node --test test/strength/evidence.test.mjs
node scripts/strength/inspect.mjs --game chinese-poker --candidate CANDIDATE --baseline BASE --output inspection.json
node scripts/strength/evaluate.mjs --game chinese-poker --phase confirm --candidate CANDIDATE --baseline BASE --runtime RUNTIME --cohorts COHORTS --output result.json
node scripts/strength/verify.mjs --game chinese-poker --phase confirm --candidate CANDIDATE --file result.json --cohorts COHORTS
node scripts/strength/verify.mjs --game chinese-poker --phase confirm --candidate CANDIDATE --file result.json --cohorts COHORTS --replay
node scripts/strength/scorecard.mjs
```

运行核验工具时省略 `--cohorts`，仍可复算胜负、资金、区间所用组数、换座、部署来源归因及策略指纹。传入该阶段的秘密可以重建每组种子承诺和开局。需要多人桌或大棋盘时传 `--scenario holdem6` 或 `--scenario go19`。慢棋可运行 `node scripts/strength/batch.mjs`，沿用 evaluate 的游戏、阶段、策略、运行时、种子与输出参数，另外指定 `--workers 4 --scratch TEMP_DIR`。可用 `--split-legs` 按席位并行。合并时核对同期开局、发牌承诺和整组席位轮换，再重算各组得分。正式能力册从集成树生成时传 `node scripts/strength/scorecard.mjs --edition EDITION`，使证据与该版本的代码及清单双重匹配。

联赛、旧策略复原、真人入榜与公开观战的独立走查见[平台核验记录](platform.md)。

十五款冻结原版都完成了[同策略对照](controls/)，每一款整组换座或同靴、同序列的平均得分都为0.5，原单位净差都为0。国际象棋原版对照有两个相同的127半回合着法摘要。

逐款公开能力题给出同一决策点上候选和原版的实际选择。例题包括两家全下时坚果河牌跟注、对庄双A分牌、十三水一条龙申报、六种麻将各自的合法和牌、坦克正前方相邻目标及方块的可消行落点。赛中计数另列每种实际机会与选择次数。公开例题只描述具体选择，评价整套策略仍使用独立对局的最终结算。

合并候选后，能力册汇总默认读取该树的 `reviews/strength/neon-receipts.json`，亦可指定 `--receipts PATH`。存在该回执时另核对四个作者文件的确切提交号。`rawHistory` 保留筛选、确认和后继尝试，正式认可的范围见该行 `raw` 与专项记录。

每局或每组的分布给出最小值、中位数、均值、最大值与样本标准差。`empiricalMiddle95` 在达到20个数值时给出观测样本的2.5%至97.5%分位，供判断单手波动。`metricConfidence95` 衡量跨独立组的平均净差。棋类各4组的保守主要检验即使全胜，其95%下界仍低于0.5，结论限于所测局面。

```text
node scripts/strength/reference.mjs --game chess --engine STOCKFISH_EXE --baseline BASE --nodes 100000 --openings 0,1 --output chess-frozen.json
node scripts/strength/reference.mjs --game xiangqi --engine PIKAFISH_EXE --baseline BASE --candidate CANDIDATE --runtime RUNTIME --nodes 100000 --openings 0,1 --output xiangqi-champion.json
node scripts/strength/reference.mjs --game gomoku --engine RAPFI_EXE --baseline BASE --turn-ms 600 --openings 0,1 --output gomoku-frozen.json
node scripts/strength/verify.mjs --reference --game gomoku --file reviews/strength/references/gomoku-frozen.json
```

外部可执行文件、模型和受保护的种子留在本地。公开棋谱的重放核验直接使用本仓库裁判，不需要安装参照引擎。重新生成外部棋谱需对应的官方发行包，Pikafish、Rapfi 需与原发行包的模型文件同目录。两种 UCI 运行以固定节点预算为主，Rapfi 的固定时间搜索和部署时间上限会受机器负载影响，复跑可能出现不同着法。

