import assert from "node:assert/strict";
import { launchBrowser, startHost } from "./host.mjs";

const host = await startHost();
const browser = await launchBrowser();
try {
  for (const width of [360, 390, 768, 1440]) {
    const ctx = await browser.newContext({ viewport: { width, height: width < 768 ? 844 : 900 }, hasTouch: width < 768 });
    try {
      const page = await ctx.newPage(), errors = [], api = [];
      page.on("pageerror", e => errors.push(e.message));
      page.on("request", r => { if (new URL(r.url()).pathname.startsWith("/api/")) api.push(r.url()); });
      await page.goto(host.origin + "/examples/gomoku-cup.html");
      await page.locator(".goban").waitFor();
      const data = await (await page.request.get(host.origin + "/examples/gomoku-cup.json")).json();
      assert.equal(await page.locator("#standings tr").count(), 3);
      assert.equal(await page.locator("#results li").count(), 3);
      for (const [i, match] of data.matches.entries()) {
        await page.getByLabel("选择对局").selectOption(String(i));
        const slider = page.getByRole("slider", { name: "回放进度" });
        await slider.focus();
        await slider.press("Home");
        assert.equal(await page.locator(".goban .stone").count(), 0);
        await page.getByRole("button", { name: "下一手" }).click();
        assert.equal(await page.locator(".goban .stone").count(), 1);
        await slider.focus();
        await slider.press("End");
        const end = match.frames.at(-1);
        assert.equal(Number(await slider.inputValue()), end.sequence);
        assert.equal(await page.locator(".goban .stone").count(), end.sequence);
        assert.equal(await page.locator(".goban .win-line").count(), end.line ? 1 : 0);
        assert.match(await page.locator("#position").innerText(), /胜|和局/u);
      }
      await page.getByRole("button", { name: "播放" }).click();
      await page.waitForFunction(() => Number(document.querySelector("#step").value) > 0);
      await page.getByRole("button", { name: "暂停" }).click();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      assert.deepEqual(errors, []);
      assert.deepEqual(api, []);
      console.log(width, "passed all three first/final positions, playback, standings and static-only access");
    } finally { await ctx.close(); }
  }
} finally { await browser.close(); await host.stop(); }
