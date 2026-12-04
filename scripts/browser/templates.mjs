import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { appRoot, launchBrowser, publicDirectory, root, startHost, uiSource, writeJson } from "./host.mjs";

const host = await startHost();
const browser = await launchBrowser();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "zh-CN", acceptDownloads: true });
const page = await context.newPage();
page.setDefaultTimeout(9000);
const rows = [];
try {
  await page.goto(host.origin + "/#/bots", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#conn[data-state='online']");
  for (const game of host.catalog.games.filter(g => g.ready)) {
    const row = { game: game.id, engineVersion: game.version };
    await page.locator("#bench-game").selectOption(game.id);
    for (const check of ["textExample", "downloadImport"]) {
      try {
        if (check === "textExample") {
          await page.getByRole("tab", { name: "文字编译" }).click();
          await page.getByRole("button", { name: "填入示例" }).click();
          const [res] = await Promise.all([page.waitForResponse(r => r.url().endsWith("/api/bots/compile")),
            page.getByRole("button", { name: "编译为策略草稿" }).click()]);
          const draft = await res.json();
          assert.equal(draft.ready, true, "compiler rejected the supplied example: " + (draft.diagnostics ?? []).map(d => d.message).join(" / "));
          assert.equal(draft.profile.game, game.id);
          assert.ok(draft.profile.rules.length > 0, "example must exercise at least one tactic");
          await page.waitForFunction(() => [...document.querySelectorAll("#panel-file button")].some(b => b.textContent.includes("保存为新版本") && !b.disabled));
          row.compiledRules = draft.profile.rules.length;
        } else {
          await page.getByRole("tab", { name: "策略文件" }).click();
          const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "下载模板" }).click()]);
          const chunks = [];
          for await (const chunk of await download.createReadStream()) chunks.push(chunk);
          const bytes = Buffer.concat(chunks);
          assert.equal(JSON.parse(bytes).game, game.id);
          const [res] = await Promise.all([page.waitForResponse(r => r.url().endsWith("/api/bots/validate") && r.request().postDataJSON()?.game === game.id),
            page.locator("input[type='file']").setInputFiles({ name: download.suggestedFilename(), mimeType: "application/json", buffer: bytes })]);
          const data = await res.json();
          assert.equal(res.status(), 200, data.error ?? "downloaded file failed the authority validator");
          assert.equal(data.profile.game, game.id);
          row.profileHash = data.hash;
        }
        row[check] = true;
      } catch (e) {
        row[check] = false;
        row[check + "Error"] = e.message.slice(0, 260);
        process.exitCode = 1;
      }
    }
    row.passed = row.textExample && row.downloadImport;
    rows.push(row);
    console.log(row.game, row.passed ? "passed" : JSON.stringify({ text: row.textExampleError, file: row.downloadImportError }));
  }
  const serverCommit = execFileSync("git", ["-C", appRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  writeJson(join(root, "reviews", "browser", "templates.json"), { uiSource: uiSource(publicDirectory), serverCommit, tests: rows });
} finally { await context.close(); await browser.close(); await host.stop(); }
