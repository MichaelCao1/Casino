import assert from "node:assert/strict";
import { join } from "node:path";
import { grantView, launchBrowser, publicDirectory, root, startHost, uiSource, writeJson } from "./host.mjs";
import { coverMatch } from "./matches.mjs";

const selections = { holdem: 360, "mj-riichi": 390, blackjack: 390, "chinese-poker": 360, tetris: 390 };
const host = await startHost();
const browser = await launchBrowser();
const source = uiSource(publicDirectory);
const captures = [];
try {
  for (const [game, width] of Object.entries(selections)) {
    const viewport = { width, height: width === 360 ? 800 : 844 };
    const row = host.catalog.get(game)?.row;
    if (!row) continue;
    const snap = await coverMatch(host, row);
    const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 1, locale: "zh-CN", reducedMotion: "reduce" });
    try {
      await grantView(ctx, host.origin, snap);
      const page = await ctx.newPage();
      await page.goto(host.origin + "/#/match/" + snap.id + "?paused=1", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("body[data-capture-ready='1'] .stage > *");
      await page.evaluate(() => document.fonts.ready);
      assert.equal(await page.locator(".stage .panel-error").count(), 0);
      const info = await page.evaluate(async game => {
        const { rendererName } = await import("/js/render/index.mjs");
        const styles = [...document.styleSheets].filter(s => s.href && !s.disabled).map(s => new URL(s.href).pathname);
        return { renderer: rendererName(game), totalWidth: document.documentElement.scrollWidth, styles };
      }, game);
      if (game.startsWith("mj-")) {
        assert.ok(info.styles.includes("/css/mahjong.css"));
        assert.ok(await page.locator(".stage .mj-table").count());
      } else if (["chinese-poker", "blackjack"].includes(game)) {
        assert.ok(info.styles.includes("/css/card-tables.css"));
        assert.equal(await page.locator(".stage .gen").count(), 0);
      }
      await page.locator(".stage").evaluate(el => {
        el.scrollIntoView({ block: "start" });
        const sticky = [...document.querySelectorAll("header")].find(h => ["sticky", "fixed"].includes(getComputedStyle(h).position));
        if (sticky) scrollBy(0, -sticky.getBoundingClientRect().height - 8);
      });
      const file = "mobile-" + game + "-" + width + ".png";
      await page.screenshot({ path: join(root, "reviews", "browser", file), animations: "disabled" });
      const again = await host.request("/api/matches/" + snap.id, { token: snap.token });
      assert.equal(again.sequence, snap.sequence);
      captures.push({ file, game, viewport, replayId: snap.id, sequence: snap.sequence, perspective: "public-spectator",
        engineVersion: row.version, renderer: info.renderer, layoutWidth: info.totalWidth });
      console.log(game, info.renderer, width, info.totalWidth);
    } finally { await ctx.close(); }
  }
  writeJson(join(root, "reviews", "browser", "mobile-captures.json"), { uiSource: source, captures });
} finally { await browser.close(); await host.stop(); }
