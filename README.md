# 百局会所

本地多人棋盘、牌桌与街机竞技场。完整开发任务见 [总 Prompt](MASTER_PROMPT.md)，逐个玩法和分支的验收结果见 [开发台账](PROGRESS.md)。运行时大厅从服务端读取已加载的玩法。

## 带自己的 Bot 参赛

在[策略联赛](http://127.0.0.1:4317/#/league)选游戏，建立本机访客身份，导入 JSON 或写入中文策略。点击“冻结策略版本”，再“派策略上场”。也可以选择“本人入座”。参赛页可公开旁观，此浏览器保存自己的席位身份。对局结束后，点榜上的名字查看该版本遇到的对手、收益和回放。[六人德州收益榜](http://127.0.0.1:4317/#/league?game=holdem) · [排名规则与计量方法](src/league/README.md)

在[Bot 能力册](http://127.0.0.1:4317/strength/index.html)选择游戏，可对照 Neon 作者的算法、每步预算、独立盲测样本、区间和已知弱点。公开联赛按本机服务器实际结算计分。能力册展示冻结对手及离线参照的独立结果。[本轮开发 Prompt](STRENGTH_PROMPT.md) · [离线复验](experiments/strength-v2/REPRODUCE.md)

## 本地启动

使用 Node.js 24 或更高版本，在项目根目录执行以下命令。当前运行时使用 Node 内置 HTTP 和 SQLite。

```powershell
npm start
```

打开 [本地大厅](http://127.0.0.1:4317/)，点任意游戏卡片，选择人数与座位后按「入座开局」。[引擎目录](http://127.0.0.1:4317/api/catalog) 显示每款玩法当前的 `ready` 状态。PowerShell 可用 `$env:PORT = '4320'` 设置其他端口。服务保存对局状态和事件，浏览器单独保存本机对局凭据，用同一浏览器恢复席位。默认数据目录是 `.arena-local`，可用 `ARENA_DATA_DIRECTORY` 指定其他目录。

## 配置自己的 Bot

想先看一场完整比赛，可以打开[五子棋三席循环赛回放](http://127.0.0.1:4317/examples/gomoku-cup.html)。示例有三场真实对局，可切换场次、逐手播放并查看最终排名。

[五子棋示例文件](examples/bots/gomoku-center.json) 声明一个可观察的开局偏好。中心为空时取中心，否则首选相邻交叉点。动作不合法时，解释器继续寻找可执行的规则，最后退回到引擎给出的合法动作。这个小样例适合验证文件是否生效。

在 Bot 工作台可以选择游戏并导入 JSON，也可在文本编辑器写入同款指令，预览后保存并分配到 Bot 席位。开发阶段可直接用 `POST /api/bots/compile` 与 `POST /api/bots/validate` 检查草案。标识符从该玩法的信号与动作列表选取，支持标签的玩法也可使用相应中文名称。

```text
如果 centerEmpty 等于 1，则 r7c7
否则 r7c8
```

每份版本 1 的文件包含 `game`、`name`、`intelligence`、`fallback` 与有序 `rules`。单文件上限为 32 KiB，最多 64 条规则，智能等级范围为 1–10。真人或 Bot 能看到的信息由服务端席位视图控制。

坦克支持 4 至 6 席。在工作台的文字编译区输入「前方阻挡则转向，可见对手且路径通畅则发射，否则巡逻」，检查编译后的条件和动作，再把策略配到指定的 Bot 席位。也可直接导入[一份完整的坦克策略](src/games/tanks/sample-profile.json)。

## 复验

```powershell
npm test
node scripts/certify-games.mjs gomoku
node src/events/verify-live.mjs gomoku
```

第一条运行仓库测试。第二条使用固定输入让真实 Bot 完赛并校验重放终态，省略游戏 ID 可测试全部 15 项。第三条通过 HTTP 创建真实赛事，操作真人席并推进 Bot，完成结算和服务重启后再比对结果。

## 开发者复盘

开发者可在完局后按行动席位查看当时可见的手牌或棋面、实选动作与备选。对局持有者先在同一浏览器打开自己的复盘，再使用本机开发者密钥切换席位。本机终端运行 `npm run --silent developer-key` 获取当前数据目录的密钥。密钥用于本机开发者访问，独立于洗牌种子审计凭据。

开发者接口 `GET /api/matches/:id/developer/analysis?seat=n` 与 `GET /api/matches/:id/developer/replay?seat=n` 同时验证本局 Bearer 凭据和 `X-Arena-Developer`。首帧是开局。普通动作按 `replaySequence` 定位行动前的帧。已获授权的麻将私有响应同时使用 `replaySequence` 与 `replaySubstep`，通过该子步的 `before` 和 `view` 对照响应前后。开发者面板还列出每席统计窗口、结算局数、胜和负、历史胜率和 Wilson 区间。

## 对比两份 Bot 策略

以下命令让示例 Bot 和内置 2 级 Bot 每组交换先后手，各打一局。每对复用同一初始随机流，输出两份策略的标识、每局结果、步数与样本平均得分。

```powershell
node scripts/compare-bots.mjs gomoku examples/bots/gomoku-center.json '@2' 4 first-study
```

对均为确定性开局与打法的棋类，不同组可能重复同一对局。纸牌游戏可用多个研究种子比较不同发牌下的表现。

## 接续开发

总监工从 [总 Prompt](MASTER_PROMPT.md) 接手，按 [接口合同](CONTRACT.md) 派发独占工作树。功能候选经独立审查后合入 `integration`，完成 80 分必交验收的集成版本才进入 `main`。项目内的 [审查资料](reviews/) 包含固定 SHA 和可复跑的反例。
