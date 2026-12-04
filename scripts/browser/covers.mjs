import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { grantView, launchBrowser, publicDirectory, readJson, startHost, trackedCovers, uiSource, writeJson } from "./host.mjs";
import { coverMatch } from "./matches.mjs";

const args = process.argv.slice(2);
const viewport = { width: 1120, height: 780 };
const manifestPath = join(trackedCovers, "manifest.json");
const manifest = readJson(manifestPath, { version: 1, covers: {} });
assert.ok(existsSync(join(publicDirectory, "styles.css")), "Real application stylesheet is required for capture");
mkdirSync(trackedCovers, { recursive: true });
const host = await startHost();
let browser;
try {
  browser = await launchBrowser();
  const ids = args.length ? args : host.catalog.games.filter(r => r.ready).map(r => r.id);
  for (const id of ids) {
    let context;
    try {
      const row = host.catalog.get(id)?.row;
      assert.ok(row?.ready, id + " is not playable");
      const snap = await coverMatch(host, row);
      context = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: "zh-CN", reducedMotion: "reduce" });
      await grantView(context, host.origin, snap);
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      await page.goto(host.origin + "/?capture#/match/" + snap.id + "?paused=1", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("body[data-capture-ready='1'] .stage > *", { timeout: 20000 });
      const stage = page.locator(".stage");
      assert.equal(await stage.locator(".panel-error").count(), 0, "renderer rejected the real snapshot");
      if (id === "xiangqi" && await stage.locator(".gen-board").count()) {
        assert.match(await stage.locator(".gen-board").innerText(), /[帥帅將将車车馬马炮卒兵]/u,
          "xiangqi cover needs readable Chinese pieces");
      }
      if (id === "tanks" && snap.view.board?.tiles) {
        const expected = snap.view.board.tiles.flat().filter(tile => tile === "steel" || tile === "brick").length;
        const drawn = await page.evaluate(async snap => {
          const { normalizeTanks } = await import("/js/models/tanks.mjs");
          return normalizeTanks(snap.view, snap).cells.flat().filter(c => c === "wall" || c === "brick").length;
        }, { view: snap.view, seats: snap.seats, mode: snap.mode });
        assert.equal(drawn, expected, "tank renderer loses obstacles from the authority board");
      }
      await page.evaluate(() => document.fonts.ready);
      // Use the actual rendered board/table. Hiding an obsolete debug table or
      // inserting art into the DOM would invalidate the provenance of the image.
      const selector = id === "chinese-poker" && await stage.locator(".cp-reveal").count() ? ".stage .cp-reveal .cp-panel:first-child"
        : await stage.locator(".gen-board").count() ? ".stage .gen-board" : ".stage";
      let clip;
      if (id.startsWith("mj-") && await stage.locator(".mj-stage").count()) {
        const board = await stage.locator(".mj-stage").boundingBox();
        const bounds = await stage.boundingBox();
        const width = Math.min(bounds.width, Math.floor(board.height * 1.6));
        clip = { x: Math.floor(bounds.x + (bounds.width - width) / 2), y: Math.floor(board.y), width, height: Math.ceil(board.height) };
      }
      const bytes = clip ? await page.screenshot({ type: "png", clip, animations: "disabled" })
        : await page.locator(selector).screenshot({ type: "png", animations: "disabled" });
      const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
      assert.ok(width >= 300 && height >= 160, "capture surface is too small");
      assert.deepEqual(errors, []);
      const still = await host.request("/api/matches/" + snap.id, { token: snap.token });
      assert.equal(still.sequence, snap.sequence, "spectator advanced while the screenshot was being taken");
      const file = id + ".png";
      writeFileSync(join(trackedCovers, file), bytes);
      manifest.covers[id] = {
        status: "captured", file, width, height, replayId: snap.id, sequence: snap.sequence,
        perspective: "public-spectator", seats: snap.seats, viewport, selector, ...(clip ? { clip } : {}),
        engineVersion: row.version, uiSource: uiSource(publicDirectory),
        command: "node scripts/browser/covers.mjs " + id,
      };
      writeJson(manifestPath, manifest);
      console.log([id, snap.id, "seq=" + snap.sequence, width + "x" + height].join(" "));
    } catch (error) {
      console.error(id + ": " + error.message);
      process.exitCode = 1;
    } finally { await context?.close(); }
  }
} finally {
  await browser?.close();
  await host.stop();
}
