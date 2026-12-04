import assert from 'node:assert/strict';
import { launchBrowser, startHost } from './host.mjs';

const host = await startHost();
const browser = await launchBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' });
  const faults = [];
  page.on('pageerror', e => faults.push(e.message));
  const requests = [];
  page.on('response', r => {
    if (r.request().method() === 'POST' && /\/actions$/.test(r.url())) requests.push(r.status());
  });
  let tabs = 0;
  async function tabTo(element) {
    await element.waitFor({ state: 'visible' });
    for (let i = 0; i < 300; i++) {
      if (await element.evaluate(el => document.activeElement === el)) return;
      await page.keyboard.press('Tab');
      tabs++;
    }
    throw Error('键盘焦点不可达：' + await element.textContent());
  }
  async function activate(element) {
    await tabTo(element);
    await page.keyboard.press('Enter');
  }
  await page.goto(host.origin);
  await activate(page.locator('.game-card[href="#/play/blackjack"]'));
  const seats = page.getByRole('combobox', { name: '人数', exact: true });
  await tabTo(seats);
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  assert.equal(await seats.inputValue(), '1');
  await activate(page.getByRole('button', { name: '入座开局' }));
  const done = page.locator('#outcome-title');
  // A standard table runs ten hands. Naturals can return straight to betting.
  for (let i = 0; i < 32 && !await done.isVisible(); i++) {
    const actions = page.locator('.bj-dock .act:not(:disabled)');
    await page.waitForFunction(() => document.querySelector('#outcome-title, .bj-dock .act:not(:disabled)'), null, { timeout: 10000 });
    if (await done.isVisible()) break;
    const stand = actions.filter({hasText: /停牌/});
    const next = await stand.count() ? stand.first() : actions.first();
    const response = page.waitForResponse(r => r.request().method() === 'POST' && /\/actions$/.test(r.url()));
    await activate(next);
    assert.equal((await response).status(), 200);
  }
  await done.waitFor();
  await activate(page.getByRole('link', { name: '复盘分析', exact: true }));
  const range = page.getByRole('slider', { name: '回放进度' });
  await tabTo(range);
  await page.keyboard.press('Home');
  assert.equal(await range.inputValue(), '0');
  await page.keyboard.press('End');
  const end = await range.inputValue();
  assert.ok(Number(end) > 0);
  assert.equal(end, await range.getAttribute('max'));
  assert.ok(requests.length && requests.every(s => s === 200));
  assert.deepEqual(faults, []);
  const match = new URL(page.url()).hash.split('/')[2];
  assert.match(match, /^[a-f0-9-]{36}$/i);
  console.log(JSON.stringify({ game: 'blackjack', match, tabs,
    humanActions: requests.length, lastReplayFrame: Number(end), runtimeErrors: faults.length }));
} finally {
  await browser.close();
  await host.stop();
}
