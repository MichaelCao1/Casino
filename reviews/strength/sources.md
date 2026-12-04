# 离线参照、版本与研究依据

## 实际在本机执行的引擎

| 游戏 | 原项目发行版 | 本次设置 | 原始发行包 SHA-256 |
| --- | --- | --- | --- |
| 国际象棋 | [Stockfish 19，官方发行页](https://github.com/official-stockfish/Stockfish/releases/tag/sf_19) | Windows x86-64 universal，UCI，单线程、Hash 32 MiB、每着 100,000 节点、无强度限制。NNUE 来自发行包。 | 3c8bf1f9ea66a09350a40df4f632288285ac206d99f33ab5842c408fc30b48a7 |
| 中国象棋 | [Pikafish 2026-09-06，官方发行页](https://github.com/official-pikafish/Pikafish/releases/tag/Pikafish-2026-09-06) | Windows x86-64 universal，UCI，单线程、Hash 32 MiB、每着 100,000 节点。发行包内 pikafish.nnue 摘要为 7d13d73569a9b571ba0eb20cf1596247bc2a42738967e61afef6482b231e900e。 | 41952bbfe2520faceb5902c69e6ab4845cc999841d2b49a95cc1be7867a25e5b |
| 五子棋 | [Rapfi 250615，原项目发行页](https://github.com/dotb1ue/rapfi/releases/tag/250615) | Windows AVX2，Gomocup，15×15 自由五子棋，单线程，每着 600 毫秒。发行包配置摘要 32b9180c91247541d399ceef62906d5ffeb48e34eb5f261612987633820d5d3c，自由规则权重摘要 6bc0d1b0ff8e1d857f7f412923cd458f38f1a435087c91ae71fec3676c23ef62。 | 1a3e24024062a153ac079060ee9589a37c6bdd1ecc54fed3908793c519594e05 |

本机通过标准输入和输出逐手驱动发行版。每次换先重新启动进程，四种颜色与局面安排由两个开局各执一方构成。西洋棋与象棋在每次请求重发完整着法历史，数据库、网站和观众接口均不接收二进制或私下分析。五子棋首次用 BEGIN 或带历史次序的 BOARD，随后每次用 TURN。初步调试时曾试过连续 BOARD，按协议修正后从头重跑全部四局。每份原始记录列出实际可执行文件 SHA-256、引擎自报身份、每着、席位、终局原因及胜负。使用本机规则引擎逐着验证是否合法。[Gomocup 协议原作者文档](https://plastovicka.github.io/protocl2en.htm)

产品研究另运行 KataGo 1.16.4 Eigen 与官方 b10c128 模型做 9 路对局，以及 Eric Farmer blackjack v7.6 的组合分析器做 540 个不重复的两张起手动作校准。前者按整盘胜负记录，后者按首选动作一致率记录。KataGo 的中国面积规则、本地位置超级劫及 7.5 目逐项核对，32 visits、禁后台思考；二十一点固定六副牌、S17、DAS 与该分析器的 CDZ- 分牌模型。[KataGo 发行版](https://github.com/lightvector/KataGo/releases/tag/v1.16.4) · [KataGo 官方网络](https://katagotraining.org/networks/) · [Blackjack v7.6 发行版](https://github.com/possibly-wrong/blackjack/releases/tag/v7.6)

这些设置限定参照强度。外部引擎按轴心节点或时间运行，本地原版按自身 10 级预算运行。棋谱可以支持“在本开局、本预算下谁赢”，更换开局、节点、时限或程序版本后需要重新对局。四局同源换色总共只有两个开局条件。

## 各游戏采用的证据

- **围棋**。KataGo 的原作者在研究中使用神经网络、自我对弈和搜索。本站分别跑 9 路和 19 路空局/前缀；这两套记录只衡量本站候选与冻结对手的表现。[KataGo 作者论文](https://arxiv.org/abs/1902.10565)
- **德州**。六人研究的对手人数和多方博弈条件不可从单挑成绩推出，故另跑五个冻结 10 级的六人桌。AIVAT 研究解释单手波动及榨取可知随机过程信息的方差降低方法。本研究采用同牌换座和按组区间，未实现 AIVAT 的价值函数校正项。记录同时给出原始筹码和按桌面大盲折算的每百手净收益。[Pluribus 原论文](https://doi.org/10.1126/science.aay2400) · [AIVAT 作者论文](https://arxiv.org/abs/1612.06915)
- **二十一点**。Edward Thorp 的原始研究建立了需要根据牌与游戏规则衡量收益这一背景。本研究固定起始 200、单手平注 10 与相同初始牌靴，按实际对庄净筹码比较，有限结果只代表该桌规则。[Thorp 原论文](https://doi.org/10.1073/pnas.47.1.110)
- **麻将**。Suphx 论文研究不完全信息下的多方麻将。WRC 给出日麻比赛的具体规则。本站六种麻将各取一组独立种子、各自结算、在相同四张座位表轮换候选，再与该地方桌的原版 10 级比较。日麻模型或 WRC 的比赛结果不能直接验证四川、广东、太原、岳阳或长沙。[Suphx 研究团队](https://www.microsoft.com/en-us/research/publication/suphx-mastering-mahjong-with-deep-reinforcement-learning/) · [WRC 2025 官方规则](https://www.worldriichi.org/wrc-rules)
- **十三水、方块、坦克**。十三水按本仓库具名规则版的双人结算，方块按 classic 的 7-bag、60 块上限、实际得分处理，坦克按本地四人同地图与出生方位评分。这些实现参数直接决定研究中的动作与收益，文献中的其他环境分数不可直接套用。[十三水规则](../../src/games/chinese-poker/RULES.md) · [方块规则实现](../../src/games/tetris/index.mjs) · [坦克规则实现](../../src/games/tanks/index.mjs)

原单位配对区间对完整独立条件重抽，保留组内相关性。Bootstrap 估计的是在观测样本经验分布上重新抽组所得均值分布，有限样本中从未出现的罕见支付不会自动进入区间。[Bradley Efron 的原论文](https://doi.org/10.1214/aos/1176344552)

Gomocup 主办方的 2026 年结果把 RAPFI 列为 15 路自由规则组冠军。该项成绩说明选择这一引擎家族作为离线对手的依据。本站用公开发行包与本机每着 600 毫秒的测试条件，两次换色用的版本和每一步均见原始棋谱。[Gomocup 2026 主办方成绩](https://gomocup.org/results/gomocup-result-2026/) · [比赛规则与棋盘尺寸](https://gomocup.org/detail-information/)

六人德州增加了一个架构独立的公开对手。Fullhouse 作者公布了六人无限注比赛第 15 名及 v17 策略的训练、特征和权重。该次研究在本机校验提交 e504793d480b1b975f25258d25939b45c6dbd5a4，用相同的 v17 策略占五席，每席只看自己的两张底牌和公共信息。监工独立复跑原版十级的全部 32 副牌、192 手，逐手文件的 SHA-256 为 5c7397b9477fb9557c93c1d2c623319d94ab483e1c9cb243cde7bb8ca83fcc63。实际发生 1,596 次神经网络推理、8 次上游短筹码表选择和零次兜底。原版十级观测到每百手净赢 281.12 大盲，按完整牌组重抽的 95% 区间为 −58.46 至 +655.73 大盲。区间跨零。该结论仅涉及本地 100 大盲桌及该公开对手。[Fullhouse 原作者的固定版本](https://github.com/advitrocks9/fullhouse-bot/tree/e504793d480b1b975f25258d25939b45c6dbd5a4)

Thiery 与 Scherrer 在原始研究中用交叉熵法调节单块前瞻控制器的特征权重，并比较不同特征组的实际消行表现。本站每局限 60 块，研究目标为本地规则的终局积分，同时记录消行数、锁定块数和触顶。论文的长局消行量适用于其自身实验设置。[Thiery 与 Scherrer 的原文](https://doi.org/10.3233/ICG-2009-32104)

