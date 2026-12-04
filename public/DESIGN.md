# 前端设计与集成说明（ui/arena）

负责人：前端 Opus。范围：`public/` 全部文件。引擎、服务端、规则均为只读依赖，本目录不含任何玩法引擎代码。

## 视觉方向（gemini-frontend-design + ui-ux-pro-max）

| 决策 | 做法 | 依据 |
|---|---|---|
| 主题 | “街机会所”：深玉墨底（#0f2622）配万寿菊金（#ffb627）单一强调色；牌桌毡绿、榧木棋盘、砖墙钢墙等材质色只出现在游戏表面 | 从棋牌室与街机厅的真实材质取色，避开米色与暗紫霓虹两种套路 |
| 字体 | 两套：站点标识与大标题用 ZCOOL QingKe HuangYou（招牌感），正文用系统中文无衬线；数字统一 `tabular-nums` | 最多两种字体；正文三档字号 1.375 / 1 / 0.875rem，首屏无小于 13px 的文字 |
| 首屏 | 大厅直接进入 15 张卡片网格，不放营销横幅；对局页直接是牌桌/棋盘 | 目录与工具类页面应立即呈现内容 |
| 控件 | 模式、赛制、速度用分段单选；每个区块至多一个主按钮；状态用文字加颜色，不用装饰徽章 | 非按钮选择控件、避免按钮墙 |
| 色觉 | 四色扑克（黑桃黑、红桃红、方块蓝、梅花绿）；座位色同时显示座位号；坦克车身印编号 | 颜色不作为唯一信息来源 |
| 触控 | 所有可点目标 ≥44px；触屏落子默认二次确认；坦克提供方向盘与大号开火键 | 触控目标与误触防护 |
| 键盘 | 数字键 1–9 对应行动按钮；德州 F/C/R/A；棋盘方向键移动光标、回车落子；坦克方向键/WASD + 空格；复盘左右键逐步 | 键盘可完成主流程 |
| 动效 | 140–240ms、`cubic-bezier(0.22,1,0.36,1)`，只动 transform/opacity；`prefers-reduced-motion` 全部关闭 | 低动态偏好 |
| 窄屏 | 360px 下德州桌改为竖向椭圆、手牌缩小；行动区吸底；侧栏落到主区下方 | 移动端单手可读 |

`ui-ux-pro-max` 的检索脚本需要 Python，本会话禁止执行命令，未能运行 `--design-system` 检索；上表依据该 skill 文档中的通用规则与检查清单手工落实。

## 与合同的对应

- 目录：`GET /api/catalog`，前端总是按合同顺序展示 15 项，服务端未登记或未就绪时卡片标明状态，不可开局。
- 开局：`POST /api/matches` 发送 `{game,seats,mode,level,profiles?,options?}`；`profiles` 键为座位字符串，值为策略 JSON 字符串。令牌只存 localStorage，不在前端指定观察席位。
- 推进：`js/runner.mjs`。PVE 下非真人行动时自动 `POST /step`，直到 `legal` 非空或终局；每个意图一个幂等 key，网络失败用同一 key 重试，409 时重新拉取快照。
- 复盘：`GET /analysis` 与 `GET /replay`，带 Bearer 令牌；401/403/404 分别提示。

## 视图字段假设（需集成时与各游戏负责人核对）

渲染器只读取 `observe()` 投影，字段名不确定处按下列别名容错，读取不到时退回通用适配视图，且行动区始终保留“全部合法动作”列表，保证能打到终局。

- 德州 `js/models/holdem.mjs`：`players|seats[]`（`seat,name,stack|chips,bet|committed,folded,allIn,cards|hand`）、`community|board`、`hand`、`pot|pots`、`button|dealer`、`street|phase`、`toCall`。加注额来自离散动作 ID（如 `raise:300`）或 `amount|to` 字段。
- 五子棋/围棋 `js/models/grid.mjs`：`board` 为二维数组或字符串行；棋子编码自动推断（-1/0/1、0/1/2、null/0/1、b/w/x/o）。动作坐标按 `row/col`、`x/y`、`point:[r,c]`、`"r,c"`、`"h8"`（列字母 + 自下而上行号）、行优先下标解析。
- 坦克 `js/models/tanks.mjs`：`map|board|grid`（`#`钢墙 `B`砖 `~`水 `*`草）或 `walls[]`；`tanks[]`（`seat,x,y,dir,hp,maxHp,alive,score`）；`bullets[]`；`tick`。方向数字约定 0 上 1 右 2 下 3 左。动作按 id/label 关键词识别方向、开火、待命，也支持相对操控（前进/后退/左转/右转）。
- 国际象棋/象棋：通用视图两步走子，识别 `from/to` 字段、UCI（`e2e4`、`e7e8q`）与 ICCS（`h2e2`）。
- 麻将与纸牌：手牌元素识别 `1m/5p/7s/1z/0m`、`一万`、`As/Td/10h` 等，点击手牌匹配 `tile|card|target` 字段或 ID 后缀的动作。

## 截图

`?capture=1` 进入截图模式；渲染完成后 `body[data-capture-ready="1"]`。流程见 `covers/README.md`。实机封面尚未截取。
