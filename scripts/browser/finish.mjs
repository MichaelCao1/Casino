import assert from "node:assert/strict";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { openStorage } from "../../src/server/storage.mjs";
import { grantView, launchBrowser, local, publicDirectory, readJson, root, startHost, uiSource, writeJson } from "./host.mjs";

const host = await startHost();
const browser = await launchBrowser();
const store = openStorage(local);
const devKey = store.derive("developer", "postgame-inspection-v1");
store.close();
const file = join(root, "reviews", "browser", "terminal.json");
const reports = readJson(file, { games: {} });
const source = uiSource(publicDirectory);
const requested = process.argv.slice(2);
const queue = requested.length ? [...requested] : host.catalog.games.filter(x => x.ready).map(x => x.id);
const viewport = { width: 768, height: 1024 };

async function checkPrivateJump(page, data, events, scrub) {
  const rank = data.ranking?.slice(0, 80).findIndex(r => Number.isSafeInteger(r.replaySubstep)) ?? -1;
  if (rank < 0) return null;
  const row = data.ranking[rank];
  // Derive expected slider positions independently from the UI's lookup.
  let index = 1, before;
  for (const event of events) {
    for (const step of event.privateResponses ?? []) {
      if (step.sequence === row.replaySequence && step.substep === row.replaySubstep && step.seat === row.seat) before = index;
      index += 2;
    }
    index++;
  }
  assert.ok(Number.isSafeInteger(before), "a private decision has no authorized before/after pair");
  const button = page.locator(".loss-btn").nth(rank);
  await button.click();
  assert.equal(Number(await scrub.inputValue()), before);
  assert.match(await scrub.getAttribute("aria-valuetext"), /行动前/u);
  await page.getByRole("checkbox", { name: "跳到行动后的局面" }).check();
  await button.click();
  assert.equal(Number(await scrub.inputValue()), before + 1);
  assert.match(await scrub.getAttribute("aria-valuetext"), /行动后/u);
  return { sequence: row.replaySequence, substep: row.replaySubstep, beforeFrame: before, afterFrame: before + 1 };
}

function choose(id, snap, adapter) {
  const available = new Set(snap.legal.map(a => a.id));
  const preferred = id === "go" && snap.sequence >= 8 ? ["agree_score", "pass"]
    : id === "holdem" ? ["fold", "check", "call"]
    : id === "tetris" ? ["hard_drop", "hard-drop", "drop"]
    : id === "blackjack" ? ["stand", "bet:min"] : [];
  const chosen = preferred.find(a => available.has(a)) || adapter.bot(snap.view, snap.legal, 2);
  return available.has(chosen) ? chosen : snap.legal[0].id;
}

async function submit(page, game, wanted) {
  const dock = page.locator(".dock");
  if (game === "chinese-poker" && await dock.locator(".cp-preset").count()) {
    const presets = await dock.locator(".cp-preset input").evaluateAll(inputs => inputs.map(i => i.value));
    const lanes = presets[0].slice(4).split("|").map(lane => lane.split(","));
    assert.deepEqual(lanes.map(l => l.length), [3, 5, 5]);
    let custom;
    for (const head of lanes[0]) {
      for (const tail of lanes[2]) {
        const trial = [lanes[0].map(id => id === head ? tail : id), lanes[1], lanes[2].map(id => id === tail ? head : id)];
        const sameMembers = p => p.slice(4).split("|").every((lane, n) => lane.split(",").every(id => trial[n].includes(id)));
        if (!presets.some(sameMembers)) { custom = trial; break; }
      }
      if (custom) break;
    }
    assert.ok(custom, "a thirteen-water free arrangement is required for this check");
    await dock.locator(".cp-io summary").click();
    await dock.locator("#cp-import").fill(JSON.stringify({ front: custom[0], middle: custom[1], back: custom[2] }));
    await dock.locator("[data-cp-cmd='import']").click();
    await dock.getByRole("button", { name: "提交自定义摆法", exact: true }).click();
    await dock.locator("[data-cp-cmd='submit']").click();
    return;
  }
  // Canonical action IDs are commonly represented by both a direct button
  // and a complete legal-action list. Exercise the real widgets in that order.
  const escaped = await page.evaluate(value => CSS.escape(value), wanted);
  const exact = dock.locator("[data-action-id=" + escaped + "]:visible:not(:disabled)").first();
  if (await exact.count()) { await exact.click(); return; }
  const collapsed = dock.locator("details.all-actions:not([open]) summary").first();
  if (await collapsed.count()) await collapsed.click();
  const options = dock.locator("select.action-select:visible");
  for (const selector of await options.all()) {
    if (await selector.locator("option[value=" + escaped + "]").count()) {
      await selector.selectOption(wanted);
      await selector.locator("..").getByRole("button", { name: "执行所选动作" }).click();
      return;
    }
  }
  const first = dock.locator("button[data-action-id]:visible:not(:disabled), button.pad-fire:visible:not(:disabled)").first();
  assert.ok(await first.count(), "No on-screen legal control for this position.");
  await first.click();
}

async function finish(id) {
  const entry = host.catalog.get(id);
  assert.ok(entry, "Game is unavailable.");
  const { adapter, row } = entry;
  const profiles = {};
  if (id === "go") profiles[1] = { version: 1, game: id, name: "验收数子", intelligence: 2, fallback: "play", rules: [
    { when: { signal: "phase_scoring", op: "eq", value: 1 }, action: "agree_score" },
    { when: { signal: "move_count", op: "gte", value: 8 }, action: "pass" },
  ] };
  const snap = await host.request("/api/matches", { data: { game: id, seats: row.minSeats, mode: "pve", level: 2, profiles } });
  const url = "/api/matches/" + snap.id;
  const context = await browser.newContext({ viewport, hasTouch: true, locale: "zh-CN", reducedMotion: "reduce" });
  let human = 0;
  try {
    await grantView(context, host.origin, snap);
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    const errors = [];
    page.on("pageerror", err => errors.push(err.message));
    await page.goto(host.origin + "/#/match/" + snap.id, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("body[data-capture-ready='1'] .stage > *");
    await page.locator("label.seg-opt").filter({ hasText: /^即时$/u }).click();
    const end = Date.now() + 240000;
    let s = snap;
    while (!s.outcome && Date.now() < end && human < 600) {
      if (s.legal.length) {
        await page.waitForSelector(".my-turn .dock");
        const name = choose(id, s, adapter);
        const [response] = await Promise.all([page.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname === url + "/actions", { timeout: 12000 }), submit(page, id, name)]);
        assert.equal(response.status(), 200);
        human++;
      } else await delay(110);
      s = await host.request(url, { token: snap.token });
    }
    assert.ok(s.outcome, "UI did not reach a terminal state within the budget.");
    await page.locator("#outcome-title").waitFor();
    await page.getByRole("link", { name: "复盘与分析" }).first().click();
    await page.locator(".event-btn").first().waitFor();
    const scrub = page.getByRole("slider", { name: "回放进度" });
    assert.equal(Number(await scrub.getAttribute("max")), s.sequence, "replay is missing initial or paged frames");
    let selection = Math.min(1, s.seats - 1), privateJump = null, data;
    await page.locator(".dev-details summary").click();
    const seats = id.startsWith("mj-") ? [1, 2, 3, 0] : [selection];
    for (selection of seats) {
      await page.getByLabel("开发者口令", { exact: true }).fill(devKey);
      await page.getByLabel("查看座位").selectOption(String(selection));
      const [analysis, replay] = await Promise.all([page.waitForResponse(r => new URL(r.url()).pathname === url + "/developer/analysis"),
        page.waitForResponse(r => new URL(r.url()).pathname === url + "/developer/replay"),
        page.getByRole("button", { name: "读取座位视角" }).click()]);
      assert.equal(analysis.status(), 200);
      await page.getByText("开发者视图 · " + selection + " 号位视角", { exact: true }).waitFor();
      data = await analysis.json();
      if (!id.startsWith("mj-")) break;
      const first = await replay.json();
      if (first.nextSequence === null) privateJump = await checkPrivateJump(page, data, first.events, scrub);
      if (privateJump) break;
    }
    const savedKey = await page.evaluate(key => [sessionStorage, localStorage].some(store => Object.values(store).some(v => v.includes(key))), devKey);
    assert.equal(savedKey, false);
    assert.deepEqual(errors, []);
    return { passed: true, viewport, replayId: s.id, humanActionsInBrowser: human, publicFrames: s.sequence + 1,
      developerSeat: selection, decisionRows: data.decisions.length, ...(privateJump ? { privateJump } : {}), engineVersion: row.version, uiSource: source };
  } finally { await context.close(); }
}

async function worker() {
  for (;;) {
    const game = queue.shift();
    if (!game) return;
    try {
      const result = await finish(game);
      reports.games[game] = result;
      console.log(game, "passed", result.humanActionsInBrowser, "human inputs,", result.publicFrames, "frames");
    } catch (error) {
      const message = error.message.slice(0, 420);
      reports.games[game] = { passed: false, viewport, uiSource: source, error: message };
      console.error(game, message);
      process.exitCode = 1;
    }
    writeJson(file, reports);
  }
}
try { await Promise.all([worker(), worker(), worker()]); }
finally { await browser.close(); await host.stop(); }
