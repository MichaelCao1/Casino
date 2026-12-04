import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { launchBrowser, publicDirectory, readJson, root, startHost, uiSource, writeJson } from "./host.mjs";

const requested = process.argv.slice(2);
const games = requested.length ? requested : ["gomoku", "holdem", "tanks"];
const viewports = [{ width: 360, height: 800 }, { width: 390, height: 844 },
  { width: 768, height: 1024 }, { width: 1440, height: 900 }];
const evidence = [];
const host = await startHost();
const source = uiSource(publicDirectory);
let browser;

async function checkWidth(page, name) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const layout = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const total = document.documentElement.scrollWidth;
    const offenders = total > width + 2 ? [...document.querySelectorAll("main *, header *")]
      .filter(e => e.getBoundingClientRect().right > width + 2)
      .slice(0, 6).map(e => e.tagName + "." + (e.classList?.value ?? "")) : [];
    return { width, total, offenders };
  });
  assert.ok(layout.total <= layout.width + 2, name + " overflows horizontally: " + JSON.stringify(layout));
}

async function click(locator, touch) {
  if (touch) await locator.tap();
  else await locator.click();
}

async function flow(viewport, game) {
  const touch = viewport.width < 1000;
  const context = await browser.newContext({ viewport, hasTouch: touch, deviceScaleFactor: 1, locale: "zh-CN", reducedMotion: "reduce" });
  const page = await context.newPage();
  const issues = [];
  page.on("pageerror", e => issues.push(e.message));
  page.setDefaultTimeout(8000);
  page.setDefaultNavigationTimeout(30000);
  try {
    await page.goto(host.origin, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#conn[data-state='online']");
    assert.equal(await page.locator(".game-card").count(), 15);
    await checkWidth(page, "lobby");
    if (game === games[0]) {
      const directory = join(root, "reviews", "browser");
      mkdirSync(directory, { recursive: true });
      await page.screenshot({ path: join(directory, "lobby-" + viewport.width + ".png"), animations: "disabled" });
    }
    await click(page.locator(`.game-card[href="#/play/${game}"]`), touch);
    if (game === "holdem") await page.getByText("单手练习", { exact: true }).click();
    await page.getByRole("button", { name: "入座开局" }).waitFor();
    await checkWidth(page, "setup");
    if (game === "holdem") await page.getByLabel("人数").first().selectOption("2");
    const creating = page.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/matches");
    await click(page.getByRole("button", { name: "入座开局" }), touch);
    const startResponse = await creating;
    assert.equal(startResponse.status(), 201);
    const snap = await startResponse.json();
    assert.equal(snap.game, game);
    await host.request("/api/matches/" + snap.id, { status: 401 });
    await host.request("/api/matches/" + snap.id + "/analysis", { token: "invalid-test-viewer", status: 403 });
    await page.waitForSelector("body[data-capture-ready='1'] .stage > *");
    await checkWidth(page, "match");
    await page.locator(".my-turn .dock").waitFor();
    const actionRequest = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/actions"),
      { timeout: 10000 }).catch(() => null);
    if (game === "gomoku" || game === "go") {
      const board = page.locator(".stage [role='application']");
      if (touch) {
        await board.tap();
        if (await page.locator(".goban .preview").count()) await board.tap();
      }
      else { await board.focus(); await board.press("Enter"); }
    } else if (game === "holdem") {
      await click(page.locator(".dock button").filter({ hasText: "弃牌" }).first(), touch);
    } else if (game === "tanks") {
      await click(page.locator(".dock button.pad-fire:not(:disabled), .dock button.act:not(:disabled)").first(), touch);
    } else if (game === "chinese-poker" && await page.locator(".dock .cp-preset").count()) {
      await click(page.locator(".dock .cp-preset").first(), touch);
      await click(page.locator(".dock [data-cp-cmd='submit']"), touch);
    } else if (game.startsWith("mj-") && await page.locator(".dock details.all-actions").count()) {
      const details = page.locator(".dock details.all-actions");
      if (await details.getAttribute("open") === null) await click(details.locator("summary"), touch);
      await details.locator("select").selectOption({ index: 0 });
      await click(details.getByRole("button", { name: "执行所选动作" }), touch);
    } else {
      const action = page.locator(".dock button[data-action-id]:visible:not(:disabled)").first();
      if (await action.count()) await click(action, touch);
      else {
        const all = page.locator(".dock details:not([open]) summary").first();
        if (await all.count()) await click(all, touch);
        const select = page.locator(".dock select.action-select:visible").first();
        if (await select.count()) {
          await select.selectOption({ index: 0 });
          await click(page.getByRole("button", { name: "执行所选动作" }), touch);
        } else await click(page.locator(".stage button:not(:disabled), .dock button.btn-primary:not(:disabled)").first(), touch);
      }
    }
    const response = await actionRequest;
    assert.equal(response?.status(), 200, "human input did not reach the authoritative server");
    const after = await response.json();
    assert.ok(after.sequence > snap.sequence);
    if (game === "holdem") assert.ok(after.outcome, "heads-up fold must end the hand");
    await click(page.getByRole("link", { name: "复盘与分析" }), touch);
    await page.waitForSelector(".replay-stage > *");
    await checkWidth(page, "replay");
    const scrub = page.getByRole("slider", { name: "回放进度" });
    await page.locator(".event-btn").first().waitFor();
    const replay = await host.request("/api/matches/" + snap.id + "/replay", { token: snap.token });
    const initialSelectable = !!replay.initial && Number(await scrub.getAttribute("max")) >= replay.events.length;
    assert.ok(initialSelectable, "initial replay frame is missing");
    assert.deepEqual(issues, []);
    return { game, viewport, replayId: snap.id, humanActionSequence: after.sequence,
      terminal: Boolean(after.outcome), input: touch ? "touch" : game === "gomoku" || game === "go" ? "keyboard" : "mouse",
      initialSelectable, checks: ["catalog", "setup", "pve", "authoritative-action", "access-control", "replay", "horizontal-layout"] };
  } finally { await context.close(); }
}

try {
  browser = await launchBrowser();
  const queue = [...games];
  async function worker() {
    while (queue.length) {
      const game = queue.shift();
      assert.ok(host.catalog.get(game), "game is unavailable: " + game);
      for (const viewport of viewports) {
        try {
          const row = await flow(viewport, game);
          evidence.push({ ...row, passed: true });
          console.log(game, viewport.width, "passed", row.input);
        } catch (error) {
          evidence.push({ game, viewport, passed: false, error: error.message.slice(0, 700) });
          console.error(game, viewport.width, error.message.slice(0, 700));
          process.exitCode = 1;
        }
      }
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  evidence.sort((a, b) => games.indexOf(a.game) - games.indexOf(b.game) || a.viewport.width - b.viewport.width);
  const file = join(root, "reviews", "browser", "responsive.json");
  const prior = readJson(file, { tests: [] });
  const retained = prior.tests.filter(r => !games.includes(r.game)).map(r => ({ ...r, uiSource: r.uiSource ?? prior.uiSource }));
  writeJson(file, { tests: [...retained, ...evidence.map(r => ({ ...r, uiSource: source }))] });
} finally { await browser?.close(); await host.stop(); }
