# 复核强度与发布

正式站点只执行仓库内的规则、策略与受限上传文件。开源参照程序由独立命令从本机路径启动。Python 用于可选的 Antigravity 后台开发接力，网站仍由 Node 启动。

## 对照条件

公开联赛展示真实排位桌，独立能力册读取冻结后的版本、盲测和开源对手记录。留出集按换座或同序列分组；查看单手净差时请同时查看实际独立牌组数与区间。复现条件、首次注册和局面勘误可查[独立协议](../../reviews/strength/protocol.md)与[开放实验协议](PROTOCOL.md)。

六人德州实验需要同一组48次固定发牌流与各自的六席轮换。原版参考 CLI 可预先运行，final 阶段对相同组执行指定的冠军代码。国际象棋复核需要记录中指定的本机 Stockfish 19 版本。二十一点需要 [Eric Farmer Blackjack v7.6 的 strategy.exe](https://github.com/possibly-wrong/blackjack/releases/tag/v7.6)。该工具自动核对上游发布文件 SHA-256 并在临时目录运行；540 个起手决策均来自本站实际观察对象。

```powershell
node experiments/strength-v2/holdem-six.mjs baseline holdem-baseline.json
node experiments/strength-v2/holdem-six.mjs final holdem-baseline.json src/games/holdem/champion.mjs experiments/strength-v2/results/holdem-six.json
node experiments/strength-v2/chess-mistakes.mjs baseline $env:STOCKFISH_EXE chess-baseline.json
node experiments/strength-v2/chess-mistakes.mjs final $env:STOCKFISH_EXE chess-baseline.json src/games/chess/champion.mjs experiments/strength-v2/results/chess-mistakes.json
node scripts/strength-report/blackjack-oracle.mjs $env:BLACKJACK_STRATEGY_EXE src/games/blackjack/champion.mjs experiments/strength-v2/results/blackjack-oracle.json
node experiments/strength-v2/katago-match.mjs $env:KATAGO_EXE $env:KATAGO_MODEL experiments/strength-v2/results/katago-baseline.json baseline
node experiments/strength-v2/katago-match.mjs $env:KATAGO_EXE $env:KATAGO_MODEL experiments/strength-v2/results/katago-champion.json src/games/go/champion.mjs .
python -B scripts/strength-report/neon-receipts.py --root . --runs $env:ARENA_STRENGTH_RUNS --out reviews/strength/neon-receipts.json
node scripts/strength-report/publish.mjs
```

围棋采用 KataGo 1.16.4 Windows Eigen AVX2 和官方训练网络 `kata1-b10c128-s1141046784-d204142634`。两种 9 路开局分别换色，按本站裁判从首着重放到终局。基线与候选各四盘。确认二进制和权重摘要后使用发行包内的 `default_gtp.cfg`，每着最多 32 次访问。程序、DLL 与权重都留在站点目录之外。[KataGo 发行包](https://github.com/lightvector/KataGo/releases/tag/v1.16.4) · [官方网络目录](https://katagotraining.org/networks/)

环境变量 `ARENA_STRENGTH_RUNS` 指向实际 Antigravity 会话的持久工单目录。收据脚本逐款核对作者、独立复核者、模型 ID、退出状态，以及 Git 提交中的算法、结构化能力档、中文说明和测试四件文件。发布器会核对 15 个候选提交、盲测、离线全谱与补充测量。浏览器只读取公开数据。

## 本地桌面及手机复验

下面的命令启动临时独立数据库，逐款经过桌面与手机的开发者视图和能力页。浏览器下载每款游戏给玩家 AI 的提示词，将其中的样例直接交给服务器校验。最后上传策略报名六人德州，由另一个浏览器观战至终局并校验回放，原浏览器取回身份及排名记录。[浏览器环境说明](../../scripts/browser/README.md)

```powershell
node scripts/strength-report/verify-journey.mjs . browser-league-result.json
```

## 组织公开揭幕赛

以下命令在本机正式服务上报名并等待实际排名桌结算。每桌使用固定赛季报名键；以相同赛季名重跑会续取已创建的比赛。同一规则的首批比赛可使用每款游戏公布的最低样本数，或把最后一个参数改成每款实际希望举办的局数。开发者凭据由本机数据目录读取，命令行和输出只含公开桌号与结果。

```powershell
node scripts/strength-report/open-season.mjs http://127.0.0.1:4317 season-neon-01 all qualify
```
