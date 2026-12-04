# 本机排名联赛

启动站点后进入“排名联赛”，或从任一游戏开局页进入该玩法的开发者胜率榜。访客身份保存在当前浏览器。上传 Bot JSON、从工作台载入，或输入带默认动作的中文策略，冻结后选择“派策略上场”。“本人入座”保留自己手动操作的座位。公开观战链接可直接复制，访客凭据仅通过请求头传递。[联赛总览](http://127.0.0.1:4317/#/league) · [六人德州开发者排名](http://127.0.0.1:4317/#/league?game=holdem)

## 排名口径

榜单按游戏、引擎版本、赛制和单位隔离，使用本站实际终局的公开排名桌。规则、席位、参赛版本和选手身份在入桌时冻结。版本与作者榜分别显示已结算席次、胜和负、胜率 Wilson 95% 区间、平均收益及其近似 95% 区间，过样本门槛后按平均收益排名，同分并列。点名称可查看最近 30 场的终局时间、名次、对手与回放。所有窗口包括当前规则和赛制下的全部已结束桌。零样本与暂列选手在同页显示。

|玩法|每桌人数与比较单位|最低排名样本|
|---|---|---:|
|德州扑克|6 席，每手 1000 筹码，盲注 5/10。净筹码除大盲得 BB，另列 BB/百手。独赢底池计胜，共同赢家计和|100|
|围棋、五子棋、中国象棋、国际象棋|2 席，胜 / 和 / 负计 1 / 0.5 / 0|20|
|六种麻将|4 席，按终局相对初始分的净点数排序，独居第一为胜，并列第一为和，其余为负。单手胡牌与全桌净分冠军分别计量|20|
|二十一点|3 席各自对庄，每桌一手。按净筹码正、零、负记胜和负|50|
|十三水|4 席，使用结算墩分|20|
|坦克|4 席，固定 80 tick 的竞技分|20|
|俄罗斯方块|1 个参赛席与 2 级同序幽灵比赛，胜和负相对本局幽灵，跨桌按 60 块上限的平均游戏得分排名|20|

“按生成模型”将正式装载的官方冠军和访客自述来源分组，同名模型也保留两个来源。模型行给出不同脚本指纹数、作者数、桌数、席次数以及策略版本。多席共享生成模型时先求该桌平均，再对各桌等权计算收益和胜率。胜和负按席次计数。收益区间根据桌间波动作正态近似，胜率使用桌内获胜比例的 Hoeffding 95% 界，均以桌为观测单位。重复对手与相同场景会限制这些区间对其他对阵的解释力。未声明模型可查看成绩与脚本，不参加生成模型排名。

四种棋类使用经典固定开局。同一座序和策略可能逐手复演同一盘，因此这四种榜单显示实战比例、均分与不同座位阵容数，不推算独立试验的统计区间。棋类在达到 20 次结算且至少有两种有序阵容时列入名次。座位阵容按规则、桌规和有序策略计算，真人按其稳定访客身份区分。参与者的真实世界身份、对手分布及策略协同没有经过认证。全部榜单使用平均收益的小数点后八位判定同分，共享第一的十二名之后从第十三名排起。

麻将净点排名采用独立赛制 `league-mj-net-v2`。先前冻结于 `league-v1` 的旧记录保留原胡牌者口径和独立查询窗口。

## 接口

|操作|方法与路径|
|---|---|
|建立持久访客身份|POST `/api/league/visitors`，可选公开 `name`。返回值含 `visitorId` 与一次交付的随机 `token`|
|查询本人版本与可重进桌|GET `/api/league/me`，访客 Bearer|
|冻结脚本或中文指令|POST `/api/league/strategies`，访客 Bearer，提交 `game` 和 `profile` 或 `text`，可选 `selfReportedModel`|
|入场|POST `/api/league/tables`，访客 Bearer。真人传 `{game,mode:"human",key}`，策略传 `{game,strategyId,key}`。同键重试复用原桌|
|观察与行动|GET `/api/league/tables/:id` 公开投影。本人私有视图为 GET `/seat`，本人落子为 POST `/actions`，请求体含 `sequence,key,action`|
|历史与决策|GET `/api/league/tables/:id/replay` 或 `/analysis` 提供旁观版本。终局后 `/developer?seat=0` 与 `/developer-replay?seat=0` 同时要求本机开发者口令请求头|
|排名与历史|GET `/api/league/boards/:game`，可选 `rules,format,group=version/author/model,modelKey,entrant,author`。子路由 `/history` 按版本或作者查看最近 30 场及其所在样本窗口|
|正式揭幕赛|POST `/api/league/exhibitions`，请求头 `X-Arena-Developer`，JSON `{"game":"holdem","key":"opening-holdem-0001"}`。每键创建一桌，主赛者为目录内署名且冻结的冠军；尚无冠军返回 409。每手使用新键，旧键返回原桌|

服务器后台排队执行 Bot，关闭浏览器不会中止比赛。真人离开后为其保留行动权，重进可继续。正常对战与揭幕赛使用相同的权威引擎、随机承诺及结算路径。相同作者与相同脚本版本在一桌至多一席。德州固定庄位，报名者逐桌轮换物理席位。对局中的主密钥、随机种子与他人暗牌不进入公开联赛账本。

执行指纹纳入游戏、解释器在当前等级实际扫描的有序规则前缀及默认动作。更换名称或模型声明不会改变执行指纹。短文件在两个等级下若都能扫描全部规则，仍是同一打法。长文件在更高等级下可能执行更多规则，此时指纹会变。相同执行指纹不安排在同桌。每轮物理席位都坐完后才换下一批内置对手。双人揭幕赛对六档基线的一个完整周期为十二桌，包含每个基线对手的两个颜色。

批量揭幕使用同一个权威服务进程和相同的数据库目录，通过不同的管理幂等键依次报名。后台轮流推进未结束的各桌，只有真人待行动的桌会等待本人。环境变量 `ARENA_LEAGUE_TICK_MS` 决定后台检查间隔，默认 100 毫秒，允许 5 到 2000 毫秒。批量开赛可以从 10 至 20 毫秒开始，按实际每桌步数、冠军计算预算和交互延迟调整。六人德州每手单独结算，四种棋类与方块每局可能需要数百步。

## 复验

先执行 `node --test test/league/league.test.mjs`。端到端工具默认在独立临时数据库开局并清理。六人服务地址核验工具会在传入的本机测试服务上建立可识别的核验访客和真实排名局，按普通结算口径保留记录。

```sh
node src/league/verify-all.mjs
node src/league/verify-browser.mjs
node src/league/smoke.mjs --url http://127.0.0.1:4318 --output league-smoke.json
```

浏览器核验复用项目的本机 Chrome 与 Playwright Core 环境，覆盖 360 和 1440 像素。发行核验输出 JSON 含座位数、终局标记、冻结版本、芯片守恒、实选席净筹码与大盲收益，便于独立检查。

## 赛季部署核查

管理报名可附带预检时的 `version`。同一个幂等键在服务重启或升版后取回原桌；带有旧版本的新键返回 HTTP 409。开季工具以赛季名、玩法和四位轮序生成幂等键。服务的 SQLite 账本保留已创建的桌，使用原赛季名重跑可以接续。

以下命令中的 `$url`、`$db`、`$sha`、`$candidate`、`$season` 分别为目标本机服务、其已有数据目录、冻结提交、该版本仓库目录和实际开季报名使用的赛季名。预检及结算核对仅查询，输出公开桌号、聚合数值和版本。浏览器核验会真实建立一个标记为 QA 的上传席和一场管理测试赛，测试赛的键单独命名。

```powershell
node src/league/verify-preview.mjs --url $url --directory $db --release $sha --key release-qa --output release-qa.json --rollout release-qa.md --strict
node src/league/season-audit.mjs --url $url --directory $db --runtime $candidate --season $season --output preseason.json
node src/league/season-audit.mjs --url $url --directory $db --runtime $candidate --season $season --expected preseason.json --output season-result.json
```

开季前查看 `signed`、各游戏 `champion.fingerprint`、`officialAuthor`、`modelSource` 和 `issues`。结算后核查 `complete`、410 个唯一管理报名键、各款 `officialCredited`、席位轮换、三个排行榜资格、实际选招来源及决策耗时。历史表中的人数和名次按本桌赛制与冻结版本核验。与该赛季无关的公开桌可能增加总榜样本；对账只计本次管理报名键。`--workload` 可读入 `verify-all.mjs` 生成的一行一局 JSON 以估算发布期动作数。

`ARENA_LEAGUE_WORKERS` 可取 1 或 2，默认 1。每桌每次只推进一个序号，后台同时受真实冠军执行池限制。仅在隔离演练有收益时调至 2。下面的测量命令启动由操作系统分配端口的临时服务，分别以一个和两个调度线程跑所选真实冠军达到资格所需的轮数，在途最多六桌，中途重启并复用报名键。输出记录的计算时间只适用于该候选和当时的主机负载。

```powershell
node src/league/verify-opening.mjs --runtime $candidate --game chinese-poker --output opening-load.json
```

## 本局实况

公开排名桌 `/#/league/<桌号>` 的“本局公开局势”随公共行动序号刷新。公开 HTTP 路径为 `GET /api/league/tables/<桌号>/monitor`，本人和旁观者读取同一份结果。`from`、`sequence` 标明全桌覆盖的闭区间，`drops` 列出同席相邻公开帧的最大的 12 次下降。自 `peakFrom` 起，`seatPeaks` 另外为每席保留一次最大下降，即使该席从未进入全桌前 12 次。点击下降可复查该帧及其前帧。每帧只写一次，重连从已保存的结果恢复。旧版已完结桌逐批核验公开回放并补全历史，补全前会显示已有窗口。

德州给出所有未弃牌席在当前公共牌条件下，各自独赢、并列最优及平分摊牌权益。底牌假设均匀未知，将所有仍在局席留到摊牌；没有用注码推断底牌范围。席位可交换，平分权益精确等于存活人数的倒数。独赢与并列共用 512 次公共发牌抽样，显示独赢的名义 95% 抽样误差界。桌面皇家同花顺或仅一席存活可直接得到精确结果。筹码栏按当前已投入的各层底池与公开资格分摊；终局以真实胜席、平分和奇数筹码结算为准。

其他玩法采用本局可验证的公开盘面指标，如子力、当前数子估分、装甲、相对幽灵的比分或牌桌已结净分。未建模的胜率标为未知。指标下跌只表示局面变化，行动选择的风险由“开发者观察”另行展示。

```powershell
node --test test/league/public-estimate.test.mjs
node src/league/verify-monitor.mjs --output public-monitor-browser.json
node src/league/verify-all.mjs
```
