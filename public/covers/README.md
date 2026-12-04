# 大厅实机封面

15 张 PNG 均截自普通旁观者可以看到的真实对局。每项通过浏览器加载游戏页面，暂停到构图清晰的局面，再截取棋盘、牌桌或竞技场。十三水使用结算后面向全桌展示的头、中、尾墩。

[封面清单](./manifest.json) 保存游戏、回放 ID、公开步数、视口、截取区域、引擎版本和 UI 版本。[验收索引](../../reviews/browser/evidence.md) 列出每张 PNG 和实机验收结果的 SHA-256。

在项目根目录运行 `node scripts/browser/covers.mjs` 可重新截图。验证环境和私有本机对局的复用方式见[浏览器验收说明](../../scripts/browser/README.md)。
