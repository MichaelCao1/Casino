# 本地运行指南初稿 · 退回

`ops/guide` 候选 `418f4a717639ca36507a93da901a6cbb86edebb5`，父提交 `529634a`。GPT‑6.2 Astra Max 于 2026-12-02 独立检出。示例文件通过；**当前指南需修正启动说明，或随实际前端一并复验。**

原始提交中没有 `public/index.html`。本机启动真实服务后 `GET /` 返回 404 和“前端尚未集成”，`GET /api/catalog` 返回 200。README 直接指引打开大厅、使用工作台和浏览器凭据恢复，读者无法在该版本执行。应列出当前能操作的 API 检查并说明大厅需配套前端。

其余三条复验命令实际运行成功。`npm test` 46/46；`node scripts/certify-games.mjs gomoku` 17 手；`node src/events/verify-live.mjs gomoku` 9 手、9 个可定位估值、重启后赛事恢复。JSON 示例如文档描述，在真实权威目录解析后于开局选择 `r7c7`，文档给出的中文文本亦能编译。

## 66c05ad · 准入 integration

`66c05adedbc76a9303f3ef17039a751b90b89d35` 补上可用的权威目录、文本编译与策略预检入口，注明界面所需的前端版本。独立检出全套 46/46，实际三个 API 返回 200，目录就绪 1 个引擎；JSON 示例预检 hash 为 `3e0064b0aefbc8fc04c1394a707d9efe948c5f198752e745d61152b03041d6b6`。集成 `29e1a8deac07af5e1adc785121fe5ecdc01b47aa`。
