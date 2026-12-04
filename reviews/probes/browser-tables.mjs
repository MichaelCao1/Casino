import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const qa = process.argv[2];
const { startHost, launchBrowser } = await import(pathToFileURL(resolve(qa, 'scripts/browser/host.mjs')));
const host = await startHost();
const browser = await launchBrowser();
const getAction = page => page.waitForResponse(response =>
  response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/actions'));

async function openTable(game, selector) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(10000);
  await page.goto(host.origin);
  await page.waitForSelector('#conn[data-state="online"]');
  await page.locator('.game-card[href="#/play/' + game + '"]').click();
  if (game === 'blackjack') {
    await page.getByText('桌规选项', { exact: true }).click();
    await page.locator('textarea').fill('{"hands":1}');
  }
  const creating = page.waitForResponse(r => r.request().method() === 'POST' &&
    new URL(r.url()).pathname === '/api/matches');
  await page.locator('button[type=submit]').click();
  const opened = await (await creating).json();
  await page.locator('.stage ' + selector).first().waitFor();
  const sheets = await page.evaluate(() => [...document.styleSheets]
    .filter(sheet => sheet.href?.startsWith(location.origin) && sheet.cssRules.length)
    .map(sheet => new URL(sheet.href).pathname));
  for (const name of ['/css/mahjong.css', '/css/card-tables.css']) assert.ok(sheets.includes(name));
  return { page, opened };
}

try {
  const { page, opened } = await openTable('chinese-poker', '.cp');
  const presets = opened.legal.map(x => x.id).filter(id => id.startsWith('set:'));
  assert.ok(presets.length);
  const [front, middle, back] = presets[0].slice(4).split('|').map(lane => lane.split(','));
  const desired = { front: front.slice(), middle: middle.slice(), back: back.slice() };
  [desired.front[0], desired.back[0]] = [desired.back[0], desired.front[0]];
  await page.locator('.cp-io summary').click();
  await page.locator('#cp-import').fill(JSON.stringify(desired));
  await page.locator('[data-cp-cmd="import"]').click();
  const submit = page.locator('[data-cp-cmd="submit"]');
  assert.match(await submit.textContent(), /自定义/);
  await submit.click();
  const cpResponse = getAction(page);
  await submit.click();
  const result = await cpResponse;
  assert.equal(result.status(), 200);
  const submitted = result.request().postDataJSON().action;
  assert.ok(typeof submitted === 'string' && !presets.includes(submitted));
  await page.locator('.stage .cp.is-settled').waitFor();
  await page.getByRole('link', {name:'复盘与分析'}).first().click();
  await page.locator('.replay-stage .cp').first().waitFor();
  console.log(JSON.stringify({game: 'chinese-poker', replayId: opened.id, nonPreset: true, replayTable: true}));
  await page.close();

  const bj = await openTable('blackjack', '.bj-table');
  const bet = bj.page.locator('.bj-dock [data-action-id]').first();
  const placed = getAction(bj.page);
  await bet.click();
  assert.equal((await placed).status(), 200);
  const bjPath = '/api/matches/' + bj.opened.id;
  let state = await host.request(bjPath, {token: bj.opened.token});
  const deadline = Date.now() + 25000;
  while (!state.outcome && Date.now() < deadline) {
    if (state.legal.length) {
      const id = state.legal.find(action => action.id === 'stand')?.id ?? state.legal[0].id;
      const response = getAction(bj.page);
      await bj.page.locator('.bj-dock [data-action-id="' + id + '"]').click();
      assert.equal((await response).status(), 200);
    }
    await new Promise(done => setTimeout(done, 175));
    state = await host.request(bjPath, {token: bj.opened.token});
  }
  assert.ok(state.outcome);
  await bj.page.locator('#outcome-title:visible').waitFor();
  console.log(JSON.stringify({game:'blackjack',replayId: bj.opened.id, steps: state.sequence, seatResults:state.outcome.seatResults}));
  await bj.page.close();

  const mj = await openTable('mj-riichi', '.mj-table');
  const tile = mj.page.locator('.mj-hand button[data-tile-id]').first();
  const tileId = await tile.getAttribute('data-tile-id');
  await tile.click();
  const discard = mj.page.locator('[data-action-id="discard:' + tileId + '"]');
  await discard.waitFor();
  const discarded = getAction(mj.page);
  await discard.click();
  const receipt = await discarded;
  assert.equal(receipt.status(), 200);
  assert.equal(receipt.request().postDataJSON().action, 'discard:' + tileId);
  console.log(JSON.stringify({game:'mj-riichi',replayId:mj.opened.id,normalDiscard:true}));
  await mj.page.close();
} finally {
  await browser.close();
  await host.stop();
}
