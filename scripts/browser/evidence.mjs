import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readJson, root } from "./host.mjs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const folder = join(root, "reviews", "browser");
const covers = readJson(join(root, "public", "covers", "manifest.json"), {}).covers;
assert.equal(Object.keys(covers).length, 15);
const lines = ["# 实机封面来源与验收文件摘要", "",
  "封面截自普通旁观者的真实对局。文件摘要使用 SHA-256，源 UI 和引擎的完整版本记录在 [封面清单](../../public/covers/manifest.json)。", "",
  "| 游戏 | 对局编号 | 帧 | 源 UI 提交 | PNG SHA-256 |", "| --- | --- | ---: | --- | --- |"];
for (const [game, c] of Object.entries(covers).sort(([a], [b]) => a.localeCompare(b, "en"))) {
  assert.equal(c.perspective, "public-spectator");
  assert.match(c.file, /^[a-z-]+\.png$/);
  const data = readFileSync(join(root, "public", "covers", c.file));
  assert.equal(data.readUInt32BE(16), c.width);
  assert.equal(data.readUInt32BE(20), c.height);
  lines.push(`| [${game}](../../public/covers/${c.file}) | ${c.replayId} | ${c.sequence} | ${c.uiSource.baseCommit} | ${hash(data)} |`);
}
lines.push("", "## 验收结果与 SHA-256", "", "JSON 按 UTF-8 与 LF 计算摘要，以便在 Windows 和 Linux 检出后复核。PNG 按原始字节计算。", "",
  "| 检查 | 通过 / 总数 | 结果文件 SHA-256 |", "| --- | ---: | --- |");
for (const file of ["terminal.json", "match-flows.json", "responsive.json", "workspace.json", "templates.json", "mobile-captures.json"]) {
  const data = readFileSync(join(folder, file));
  const report = JSON.parse(data);
  const rows = report.games ? Object.values(report.games) : report.tests ?? report.cases ?? report.captures;
  const passed = rows.filter(r => r.passed === true || Number.isFinite(r.layoutWidth) && r.layoutWidth === r.viewport.width).length;
  lines.push(`| [${file}](./${file}) | ${passed} / ${rows.length} | ${hash(data.toString("utf8").replaceAll("\r\n", "\n"))} |`);
}
const matches = Object.values(readJson(join(folder, "match-flows.json")).games);
const runs = matches.flatMap(m => m.runs ?? []);
const compared = runs.reduce((total, r) => total + r.checkedProfileChoices, 0);
const different = runs.reduce((total, r) => total + r.distinctFromDefault, 0);
const affected = matches.filter(m => m.runs?.some(r => r.distinctFromDefault > 0)).length;
lines.push("", `逐步审计共核对 ${compared} 次文件策略操作。其中 ${different} 次与内置 Bot 在相同可见局面下的选择不同，涉及 ${affected} 款游戏。`);
lines.push("", "运行 `node scripts/browser/evidence.mjs` 可重新计算这些摘要。", "");
writeFileSync(join(folder, "evidence.md"), lines.join("\n"));
