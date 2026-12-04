# Neon 本机接力

这组工具在 Windows 分离进程中使用现有 Antigravity CLI 登录态。Python 3.12、Git、Node 24 与已安装的 `agy.exe` 即可运行。项目调度不依赖 Codex 聊天进程。

## 启动、续租与查看

在包含 `arena-lab`、`.arena-worktrees`、`.strength-runs` 的总目录运行。生产配置为 `.strength-runs/config.json`，保存本机实际绝对路径。

```powershell
$runner='.arena-worktrees/strength-runtime/scripts/neon-relay'
python -B "$runner/guardian.py" renew .strength-runs/config.json
& "$runner/service.ps1" -Config .strength-runs/config.json -Action start
& "$runner/service.ps1" -Config .strength-runs/config.json -Action status
Get-Content .strength-runs/heartbeat.json
Get-Content .strength-runs/guardian/heartbeat.json
```

主监工每 8 分钟运行一次 `renew`，租约有效 20 分钟。恢复续租会暂停 Guardian 的下一项任务；它在切换正式端口前再次核实租约。后台进程退出 Codex 后仍可工作。电脑重新启动后使用相同启动命令；租约到期后要接管时只运行 `start`。服务维护可用 `-Action restart -Service relay` 或 `guardian`。启动器先核对现有进程的 PID、解释器、脚本与配置路径。独立 exit watcher 保留每一项真实模型进程的操作系统退出码。Guardian 在调度心跳过期且调度锁已经释放时重启调度服务。

配置的路径键为 root、trees、agy、repository、staging、auditTree、baselineTree、blindCohorts 和 offlineEngines（分别指定 chess、xiangqi、gomoku 的已有本地可执行文件）。stageBranch 默认为 relay/strength-integration，authors 和 gameSlots 默认为 8，可各设为 9，保留最后一个全机会话供接棒，leagueSmoke 为 src/league/smoke.mjs。盲测凭据文件仅作为受信任评估器的命令参数，命令日志会隐去该参数。配置无需保存任何 API 密钥。

## 游戏作者与审查

将 UTF-8 JSON 以临时名写入，然后原子改名至 `.strength-runs/jobs/<id>.json`。每单含 id、绝对 directory、model、prompt、files。directory 必须指向本项目的独立 Git 工作树，model 为 `gemini-4-neon-xhigh`，files 包括本轮的实际模块、元数据、能力档和 Node 测试。调度器以凭据和进程锁限制每座游戏工作树一次在途任务，游戏作者与地区审查合用 8 个会话位，另留项目监工等容量；全机 agy 进程上限为 10。

每次尝试保存在 `attempts/<id>/NNN-author` 或 `NNN-review`。作者需提供成功的 CLI result、不同于审查的真实 conversation ID、操作系统 exit 0、非空声明产物、语法检查与可执行测试。每种尝试的 cli.jsonl 和 stderr.log 保存原始输出。审查使用包含全部规则的独立 Git 副本与已核验候选文件；读取相对路径并提交专用 verdict.submitted.json。文件判决必须对应同一次真实会话成功写入该文件的事件。判决给出 approve 或 repair、候选 SHA-256 及具体 evidence。空回复/格式错误只重试审查；明确指出问题的 repair 交回真实作者，重新出具不同的候选摘要。退避从 30 秒开始，配额或容量错误至少等 10 分钟。连续无输出默认 90 分钟、总时长默认 4 小时将被视为超时，仅可终止 PID、创建时间及唯一标记均匹配的受管 CLI。

`state/<id>.json` 保留 authorSession、reviewSession、digest、candidate 和 stagingCommit。staged 表示隔离集成成功。候选先在专用工作副本复测，成功后快进 `relay/strength-integration`，作者的工作树与正在使用的产品工作区不互相覆盖。复核证据可向 `repair-requests/<id>.json` 提交有 nonce、id 和 reason 的明确修订请求；每个 nonce 仅处理一次。历史版本回执保存在 superseded。

## 全项目接棒与本地发行

主租约过期后，Guardian 在独立 `relay/strength-supervision` 分支接棒，复用已登记的工作树。它收集 strength/integration、平台、比赛、独立审查、产品资料和已审游戏提交。真实 Neon 监工在专属分支完成平台/前端/评估修复，可向游戏作者回传具体反例。原作者与独立放行审查必须来自不同会话。机器检查并持久保存确认数据、赛果、日志、失败原因、候选 SHA 和发布状态。待审工作树中其他人的未提交文件会保留。

强度确认先检查候选是否已正式暂存，使用冻结规则与真实部署运行时跑开发筛选。确认集单独绑定预登记的承诺、游戏及代码 SHA。已经由独立审查员完成的同版本报告可以复核采用。接管模式下另开真实审查会话批准一次冻结候选确认；其输入只有筛选摘要和受审源码。盲测按游戏与阶段加锁、检查本机已运行评估进程，并支持从检查点续跑。结果包含每组实际轨迹、样本、区间与局限。Stockfish、Pikafish 和 Rapfi 使用预装本地二进制、固定预算和换座对阵。只认可原始棋谱、受测指纹和完成标志可核对的记录。已有确认集用于不同策略时须重新预登记独立样本。

本地发行核对全部十五个独立签准及能力档，检查真实确认集 raw、对手参照、十五行 scorecard 和 public/strength/edition.json。先在候选 SHA 与另一份干净 Git 副本分别运行 Node 全套测试，再启动单独数据库的 4338（占用时取空闲端口）试发行。实际 HTTP 烟测须完成六席策略上传、真实结算和回放，并验证幂等。正式端口为 127.0.0.1:4317，正式数据库始终位于原项目 .arena-local。替换进程前验证监听地址、PID、启动身份、Node 启动入口，并在原数据库只读派生一次性所有者证明，验证回环服务对随机不存在对局返回 403/404。保留可回滚版本，发布后再核对十五个生产指纹，并仅在 Git 可快进时推进 main。证据留在 `.strength-runs/guardian/rounds`。

```powershell
python -B "$runner/test_relay.py"
python -B "$runner/guardian.py" drill .strength-runs/config.json
```

演习使用单独的故障租约和只读真实 Neon 会话，核对随机挑战摘要、真实 conversation、exit 0 及具体门槛。结果在 guardian/drills 中，记录 productionChanged 为 false。它验证接管触发和 CLI 交接；真正产品发行须另有完整的候选、干净副本和生产端口记录。

## 保留集、外部校准和开季

接管与独立审计共用 `reviews/strength/approvals/<游戏>-<confirm或reserve>.json`。首次登记由 `scripts/strength/authorize.mjs` 绑定固定的候选 commit、策略摘要及该阶段的公开承诺。若不同候选已使用 confirm，独立监工可为新版本登记 reserve。每次导入历史文件、续跑及发版前，调用 `scripts/strength/verify.mjs`，逐组重建摊牌/开局承诺、审查组序和完整换座，并从原始腿重新计算样本与收益。运行器同时验证二进制同源的部署 worker、清单指纹和实际出招时限。

十五款各有主要场景。围棋追加十九路三组各两色，德州追加六人桌四十八组每组六席对五个冻结原版 10 级。二十一点另跑 Eric Farmer 7.6 的 540 个首着校准。校准原件保存在 `reviews/strength/calibration/blackjack.json`，同一文件也进入公开能力册的素材。校准按首着一致次数呈现。所有配对结果均可如实发布，包括持平、落后及区间跨零。

接管还会运行能力册的 Stockfish 十六个冻结局面、六人桌同牌与独立牌流的配对对照，以及 KataGo 两个固定开局各自换色。KataGo 分原版和冻结冠军各四盘。配置项 `katagoExecutable`、`katagoNetwork`、`blackjackReference` 和 `openBaselines` 指向经核验的本地文件；缺失公开实验的两份基线缓存时按原设计重算。候选完整验收要使用 `playwright` 和 `chrome` 配置运行真实桌面、手机及上传后的六人对局。

正式站点切换成功后，接管服务使用配置项 `season`（默认 `season-neon-01`）续跑十五款揭幕赛，循各规则的最低样本执行。相同赛季键复用已有桌和队列，独立 `src/league/season-audit.mjs` 对照官网榜单、两个正式 SQLite 和冻结参赛版本。仅在全部真实桌结算并取得排名后写入 `released: true`。每轮留存 `guardian/rounds/*-season/season.json`。

若独立留出集支持回选旧版，可在 `.strength-runs/selections/<游戏>.json` 写入 `{"candidate":"已签 40 位 commit","reason":"选择理由"}`。接管只在自己的工作树恢复该次已签的四个文件，通过 Git 原件、真实作者/独立审查的 CLI 初始化和退出、四件摘要及当前确认报告重复比对。十五款实际来源写入 `reviews/strength/neon-receipts.json`。同一游戏可同时保留对应两个不同版本的 confirm 与 reserve 原始报告。

## 主监工主动发布

从项目总目录运行以下命令。主监工保持每八分钟续租，`strength/integration` 工作树须干净并指向拟发行的完整 40 位提交。主监工与后台接管共用发行锁、完整门禁、正式库归属认证、失败回滚和开季实现。

1. 独立 Astra 审核员将预发签证放在 `.strength-runs/audit-signoffs/<sha>-preview.json`，填写 `sha`、`scope: "preview"`、`decision: "approve"`、`reviewer: "GPT 6.2 Astra Max"`、带时区的 `reviewedUtc` 和具体 `reason`。运行器只读该文件。
2. 执行 `verify-preview`。它在集成树与干净副本完成全套 Node 测试，通过实际桌面、手机和策略下载，再在独立 4339 端口及隔离数据库核验发行清单、完整六席上传、结算、回放和幂等。4339 继续提供该冻结副本给审核员。命令返回 `.strength-runs/primary-release/<sha>/preview.json` 的确切 `previewSha256`。
3. Astra 检查仍在运行的 4339 和每项证据，向同一独立目录提供 `<sha>-production.json`，将 `scope` 设为 `production`，额外包含该 `previewSha256`。执行 `publish` 后，会在原数据库的 4317 重新完成真实用户上传/六席结算和页面版本核验，成功后推进本地分支。它在 `production/signed-publication.json` 保留两个审核绑定和实测结果摘要。
4. 执行 `season`，以原赛季键续取十五款已经报名或完成的桌。退出或失败后，以相同 SHA 及命令重试。全部真实榜单及 SQLite 一致后，输出 `season/season.json`。

```powershell
$publisher='.arena-worktrees/strength-runtime/scripts/neon-relay/primary_release.py'
$cfg='.strength-runs/config.json'
$sha=git -C arena-lab rev-parse strength/integration
python -B $publisher verify-preview --config $cfg --sha $sha
python -B $publisher publish --config $cfg --sha $sha
python -B $publisher season --config $cfg --sha $sha
```

预发期间重复运行 `verify-preview` 可恢复相同冻结服务。端口被其他程序占用时会保留现状。旧预发检查结束后，可用 `close-preview --config $cfg --sha <旧提交>` 关闭已验明归属的 4339；它只使用该预发的服务路径、进程身份及隔离库证明。

切换监听前，发布器先把旧版与目标版固定在 publication-intents/<sha>/intent.json，并核实两个冻结 checkout。main 快进前失败会重新启动已核对的旧版。快进后即使正式收据写盘中断也保留已验新版；重跑相同发布命令会核对存档的实测结果，补全收据。

独立审查退稿后，调度器保留完整结构化结论、全部反例、原始日志摘要、模型会话和退出回执。作者下一轮从自己工作树下已被 Git 忽略的 `.arena-local/review/` 读取按 SHA-256 命名的 JSON。工单给出精确相对路径和摘要。复核必要时运行 `python -B scripts/neon-relay/repair_notes.py <本机配置>` 重建既有检查单。审查员须区分可验证的实现缺陷和公开披露的搜索预算取舍。收益结论通过独立盲测形成。

主租约过期期间，若第一版已完整使用 confirm，接管可安排尚未启用的 reserve。新候选须有独立作者及代码审查的真实四件套回执、相同提交的完整公开 screen、合法且可复现的 inspect。另一名真实 Neon 审查员在仅含这些公开材料和两版源码差异的目录里，书面选择保留原版或分配 reserve。后者须提供具体公开改善或已修缺陷、佐证文件和可复验描述。审批附实际模型、会话与输出摘要，按独立审计的 `authorize.mjs` 独占写入一次。发版时用原裁判和私有相位种子逐步重放记录，另复核离线棋谱。私有种子始终只交给审计程序。

调度器记录每项实际就绪时间。普通情况下优先派发指定的首次作者和独立审查；等待达到 12 分钟后，作者与审查按实际可派时刻由早及晚排在前面。执行中的工作树和未到退避期限的任务不占队列位置，heartbeat.json 的 readyOrder 提供当前顺序与等待秒数。
保留集审查使用 agy --sandbox --mode plan。接棒逐条核对真实工具日志，只接受确切公开文件的 read_file 和当前目录的列举，要求实际上读全冻结源码、诊断、作者/审核回执、screen 汇总及适用的两版差异；返回的根成绩册同时绑定独立作者四文件的精确提交。
