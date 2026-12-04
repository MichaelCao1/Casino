# 浏览器验收与真实封面

在项目根目录使用 Node 24 和 Chrome。浏览器脚本通过 Playwright Core 驱动 Chrome，应用与 HTTP 验收都使用本项目的权威服务。若本机没有可导入的 Playwright Core，可在单独的测试目录安装 `playwright-core@1.56.1`，用 `ARENA_QA_PLAYWRIGHT` 指向该包的 `index.mjs`。用 `ARENA_QA_CHROME` 指向 Chrome 可执行文件。

```powershell
node scripts/browser/verify-matches.mjs gomoku holdem tanks
node scripts/browser/responsive.mjs gomoku holdem tanks
node scripts/browser/covers.mjs gomoku holdem tanks
node scripts/browser/workspace.mjs
node scripts/browser/finish.mjs gomoku holdem tanks chinese-poker
node scripts/browser/templates.mjs
```

第一条命令验证一局 PVE 从开局到结算、策略选择、历史样本、脱敏回放及未授权请求。审计用的一次性凭据与私有发牌数据只在本机校验。第二条在 360、390、768、1440 四档视口从大厅开局，分别检查触控、鼠标或键盘操作与复盘。实际结果写入 `reviews/browser/`。

第三条打开全 Bot 真实对局的暂停旁观画面，将玩家看得到的棋盘或牌桌截到 `public/covers/`。清单记录回放 ID、步数、截图区域、视口、引擎版本和前端内容摘要。在同一台保留了验收数据的机器上，原命令默认复用对应对局。全新机器重新创建真实局面，随机牌形会变化。

`workspace.mjs` 在四档视口验证中文编译、文件导入后入局、真实赛事报名到冠军以及刷新续读。`finish.mjs` 通过 HTTP 创建真实 PVE 桌，使用浏览器可见控件完成真人席的每一步，再从终局打开全程回放与授权座位分析。十三水使用自己手牌生成一份推荐列表以外的自由摆牌并确认提交。

`templates.mjs` 对每款就绪游戏点击「填入示例」并经权威服务编译，然后通过真正的浏览器下载取得 JSON 模板，再原样导入并要求权威校验成功。报告保留逐款结果与服务端提交。独立审查中，`ARENA_QA_APP_ROOT` 可指向已冻结的应用代码检出目录以测试确切服务端版本。

需要复核固定界面版本时，执行 `node scripts/browser/prepare-ui.mjs <基础界面提交> [新增渲染器提交…]`，将输出路径赋给 `ARENA_QA_PUBLIC`。导出的页面、样式和模块都来自指定 Git 对象，报告随附内容摘要。

默认读取当前项目的游戏和前端。本地候选审查可通过 `ARENA_QA_PUBLIC` 指定前端目录，并通过 `ARENA_QA_WORKTREES` 指定按游戏 ID 命名的独立工作树父目录。截图与前端构建分属不同分支时，脚本在忽略目录中组合两者供真实 HTTP 请求使用。数据库与本机复用凭据默认保存在 `.arena-local/browser-qa/`，可用 `ARENA_QA_DATA` 指定另一私有目录。

并行开发麻将适配器时可同时指定 `ARENA_QA_MAHJONG_CORE`，指向已验证版本的 `src/games/mahjong-core`。脚本将它与各地区规则组合到临时目录，记录实际加载的引擎版本。发布验收直接对集成分支运行。
