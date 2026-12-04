# 五子棋规则与 Bot · 通过

Gemini 4 Neon XHigh 候选 `2148cac8ade3358a45a58cb2b676aa1f3cb644c4`，父提交 `9ad1958`。GPT‑6.2 Astra Max 于 2026-12-02 独立复核，**准入 integration**。实际集成 SHA 为 `ec904758a83eb19305d2f3f3ddae130e11f8664a`。

在独立检出对照规则卡核对了合法坐标、先手、四个方向的胜负判定、满盘边界、观测拷贝与估值器的未校准标记。`node --test src/games/gomoku/index.test.mjs` 通过 9/9，含六连、七连、满盘 225 手与非法动作。`git diff --check HEAD^ HEAD` 通过。

监工运行 `node reviews/probes/gomoku-oracle.mjs ../review-2148cac`，独立重建棋盘、逐手计算四个方向，并交替指定先手。48 局累计 4,661 手，在每一步都核对了行动席、状态不可变性和终局。固定 Bot 序列 17 手，终态与整盘重放完全相同，动作记录 SHA‑256 为 `47e932be5dc819f1951e02aaa26198afbd24ea4129fce6de2212ea1e2b771054`。

真实 HTTP PVE/赛事完成 9 手，能读取本席分析、重进服务并恢复冠军。该运行用程序提交真人位动作。游戏上线的 2 分还需 Opus 界面通过实际浏览器从大厅进入并完成对局。
