import assert from "node:assert/strict";
import { join } from "node:path";
import { grantView, launchBrowser, publicDirectory, root, startHost, uiSource, writeJson } from "./host.mjs";
import { coverMatch } from "./matches.mjs";

const host = await startHost();
const browser = await launchBrowser();
const cases = [];
const source = uiSource(publicDirectory);
const endpoint = (page, path) => page.waitForResponse(r => new URL(r.url()).pathname === path && r.request().method() === "POST", { timeout: 12000 });

async function open(page, route) {
  await page.goto(host.origin + "/#" + route, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#conn[data-state='online']");
}

async function responseAfter(page, path, trigger) {
  const [res] = await Promise.all([endpoint(page, path), trigger()]);
  const body = await res.json();
  assert.ok(res.ok(), path + " returned " + res.status() + ": " + (body.error || ""));
  return { body, sent: res.request().postDataJSON() };
}

async function compile(page) {
  await open(page, "/bots");
  await page.locator("#bench-game").selectOption("gomoku");
  await page.getByRole("tab", { name: "文字编译" }).click();
  const action = host.catalog.get("gomoku").row.botContract.actions[0];
  await page.getByRole("textbox", { name: "用一段中文描述 Bot 的打法" }).fill("否则 " + action);
  const compiled = await responseAfter(page, "/api/bots/compile", () => page.getByRole("button", { name: "编译为策略草稿" }).click());
  assert.equal(compiled.body.ready, true);
  const editor = page.getByRole("textbox", { name: "策略 JSON" });
  await editor.waitFor();
  assert.equal(JSON.parse(await editor.inputValue()).fallback, action);
  // Implementations may automatically validate the generated draft. The
  // explicit validation button exercises the same action the user can repeat.
  const validation = await responseAfter(page, "/api/bots/validate", () => page.getByRole("button", { name: "服务端校验" }).click());
  assert.ok(validation.body.hash);
  return { game: "gomoku", fingerprint: validation.body.hash };
}

async function importAndPlay(page) {
  await open(page, "/bots");
  await page.getByRole("tab", { name: "策略文件" }).click();
  const profile = { version: 1, game: "gomoku", name: "浏览器验收棋手", intelligence: 4,
    fallback: host.catalog.get("gomoku").row.botContract.actions.at(-1), rules: [] };
  const validation = await responseAfter(page, "/api/bots/validate", () =>
    page.locator("input[type=file]").setInputFiles({ name: "player.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(profile)) }));
  assert.ok(validation.body.hash);
  await page.getByRole("button", { name: "保存为新版本" }).click();
  await page.locator(".lib-list").getByText(profile.name, { exact: false }).first().waitFor();
  await page.reload();
  await page.locator(".lib-list").getByText(profile.name, { exact: false }).first().waitFor();
  await open(page, "/play/gomoku");
  await page.getByLabel("1 号位策略").selectOption({ label: profile.name + " v1" });
  const { body: match, sent } = await responseAfter(page, "/api/matches", () => page.getByRole("button", { name: "入座开局" }).click());
  assert.equal(match.humanSeat, 0);
  const chosen = sent.profiles["1"];
  assert.equal((typeof chosen === "string" ? JSON.parse(chosen) : chosen).name, profile.name);
  const board = page.locator(".stage [role='application']");
  const stepped = endpoint(page, "/api/matches/" + match.id + "/step").catch(() => null);
  await responseAfter(page, "/api/matches/" + match.id + "/actions", async () => { await board.focus(); await board.press("Enter"); });
  const turn = await stepped;
  assert.equal(turn?.status(), 200);
  const after = await turn.json();
  assert.ok(after.sequence >= 2 && after.legal.length > 0);
  return { game: "gomoku", replayId: match.id, sequence: after.sequence, fingerprint: validation.body.hash };
}

async function tournament(page) {
  await open(page, "/tournament");
  const form = page.locator(".tour-form");
  await form.getByLabel("游戏").selectOption("gomoku");
  await form.locator("label").filter({ hasText: /^全 Bot$/u }).click();
  await form.getByLabel(/人数/).fill("2");
  await form.getByRole("button", { name: "添加 Bot 选手" }).click();
  await form.getByLabel("第 1 位 Bot 名称").fill("竞赛验收");
  const { body: event } = await responseAfter(page, "/api/tournaments", () => form.getByRole("button", { name: "创建并报名" }).click());
  const url = "/api/tournaments/" + event.id;
  await page.getByRole("button", { name: /开赛（补齐 Bot）/ }).waitFor();
  const started = await responseAfter(page, url + "/start", () => page.getByRole("button", { name: /开赛（补齐 Bot）/ }).click());
  assert.equal(started.body.players.length, 2);
  assert.ok(started.body.players.some(p => p.name === "竞赛验收"));
  const settled = page.waitForResponse(r => new URL(r.url()).pathname === url + "/settle" && r.request().method() === "POST", { timeout: 60000 }).catch(() => null);
  const next = await responseAfter(page, url + "/next", () => page.getByRole("button", { name: "下一场" }).click());
  assert.ok(next.body.pending.matchId);
  const res = await settled;
  assert.equal(res?.status(), 200);
  const done = await res.json();
  assert.equal(done.status, "finished");
  const champion = page.locator(".champion");
  await champion.waitFor();
  const name = await champion.innerText();
  await page.reload();
  await champion.waitFor();
  assert.equal(await champion.innerText(), name);
  await page.locator(".tour-board a[href^='#/replay/']").first().click();
  await page.waitForSelector(".replay-stage > *");
  const href = new URL(page.url()).hash;
  assert.ok(href.includes(next.body.pending.matchId));
  return { game: "gomoku", tournamentId: event.id, childReplayId: next.body.pending.matchId, completed: done.results.length };
}

async function historical(page) {
  const match = await coverMatch(host, host.catalog.get("chinese-poker").row);
  assert.ok(match.outcome);
  await grantView(page.context(), host.origin, match);
  const url = "/api/matches/" + match.id + "/analysis";
  const [response] = await Promise.all([page.waitForResponse(r => new URL(r.url()).pathname === url), open(page, "/analysis/" + match.id)]);
  const analysis = await response.json();
  const expected = analysis.historical.flatMap(row => row.groups ?? []);
  assert.ok(expected.length > 0);
  const rows = page.locator(".an-hist tbody tr");
  await rows.first().waitFor();
  assert.ok(await rows.count() >= expected.length);
  for (const group of expected) {
    const row = rows.filter({ hasText: new RegExp(group.seat + " 号") }).first();
    const text = await row.innerText();
    assert.ok(!text.includes("无样本"), "completed cohort displayed as zero");
    const counts = new RegExp([group.wins,group.draws,group.losses].join("\\s*/\\s*"));
    assert.match(text, counts);
    assert.ok((text.match(/%/gu) ?? []).length >= 3, "expected win rate and both interval endpoints");
  }
  return { game: match.game, replayId: match.id, cohorts: expected.length,
    samples: expected.map(g => g.samples), reportedRates: expected.map(g => g.winRate) };
}

try {
  for (const [name, run] of Object.entries({ compile, importAndPlay, tournament, historical })) {
    for (const width of [360, 390, 768, 1440]) {
      const viewport = { width, height: { 360: 800, 390: 844, 768: 1024, 1440: 900 }[width] };
      const context = await browser.newContext({ viewport, hasTouch: width < 1000, locale: "zh-CN", reducedMotion: "reduce" });
      const page = await context.newPage();
      page.setDefaultTimeout(12000);
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      try {
        const details = await run(page);
        assert.deepEqual(errors, []);
        const total = await page.evaluate(() => document.documentElement.scrollWidth);
        assert.ok(total <= width + 2, "viewport overflow at " + total + "px");
        cases.push({ name, viewport, passed: true, ...details });
        console.log(name, width, "passed");
      } catch (error) {
        cases.push({ name, viewport, passed: false, error: error.message.slice(0, 440), pageErrors: errors });
        console.error(name, width, error.message.slice(0, 440));
        process.exitCode = 1;
      } finally { await context.close(); }
    }
  }
  writeJson(join(root, "reviews", "browser", "workspace.json"), { uiSource: source, cases });
} finally { await browser.close(); await host.stop(); }
