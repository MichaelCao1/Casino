import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createArenaServer } from '../../src/server/index.mjs';
import { launchBrowser } from './host.mjs';

// Run against a new local database using the real web UI, referee and tournament API.
const directory = await mkdtemp(join(tmpdir(), 'arena-holdem-freezeout-'));
const server = await createArenaServer({ directory });
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const browser = await launchBrowser();
const errors = [];

async function request(path, token, body) {
  const response = await fetch(origin + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  const value = await response.json();
  assert.ok(response.ok, response.status + ' ' + path + ' ' + (value.error || ''));
  return value;
}

async function readOwner(page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('arena.tournaments'))[0]);
}

async function playRemaining(t, token) {
  const url = 'tournaments/' + t.id;
  while (t.status === 'active') {
    assert.ok(t.completed < 64, 'Tournament did not converge after 64 hands');
    if (!t.pending) t = await request(url + '/next', token, {});
    const f = t.pending, match = 'matches/' + f.matchId;
    assert.deepEqual(f.options.stacks, f.seats.map(id => t.players.find(p => p.id === id).stack));
    let snapshot = await request(match, f.matchToken);
    while (!snapshot.outcome) {
      assert.ok(snapshot.sequence < 150, 'Unfinished hand exceeded action bound');
      const cmd = { sequence: snapshot.sequence, key: 'ui-check-' + snapshot.sequence };
      const legal = snapshot.legal;
      if (legal.length) {
        const action = legal.find(a => a.allIn) ?? legal.find(a => a.id === 'call' || a.id === 'check');
        assert.ok(action);
        snapshot = await request(match + '/actions', f.matchToken, { ...cmd, action: action.id });
      } else snapshot = await request(match + '/step', f.matchToken, cmd);
    }
    t = await request(url + '/settle', token, { fixtureId: f.id, matchId: f.matchId });
    assert.equal(t.players.reduce((a, p) => a + p.stack, 0), t.capacity * t.startingStack);
    assert.deepEqual(f.seats.map(id => t.players.find(p => p.id === id).stack), snapshot.outcome.scores);
  }
  return t;
}

try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(12000);
  await page.goto(origin + '/#/play/holdem');
  const freezeout = page.getByRole('radio', { name: '单桌淘汰锦标赛' });
  await freezeout.waitFor({ state: 'attached' });
  assert.ok(await freezeout.isChecked());
  const seats = page.getByRole('combobox', { name: /^人数/ });
  await seats.waitFor();
  assert.deepEqual(await seats.locator('option').evaluateAll(opts => opts.map(o => Number(o.value))), [2, 3, 4, 5, 6, 7]);
  await seats.selectOption('2');
  await page.getByLabel('每人初始筹码').fill('100');
  await page.getByLabel('每级盲注手数').fill('1');
  await page.getByRole('button', { name: '入座锦标赛' }).click();
  await page.waitForURL('**/#/match/*');
  const owner = await readOwner(page), url = 'tournaments/' + owner.id;
  let t = await request(url, owner.token);
  const first = t.pending;
  assert.equal(first.id, 1);
  assert.deepEqual(first.options.stacks, [100, 100]);
  assert.equal(first.options.bigBlind, 10);
  assert.equal(t.players.filter(p => p.human).length, 1);
  const fold = page.locator('button[data-action-id="fold"]');
  await fold.click();
  const next = page.getByRole('button', { name: /下一手/ });
  await next.waitFor();
  t = await request(url, owner.token);
  assert.equal(t.status, 'active');
  assert.equal(t.completed, 1);
  assert.deepEqual(t.players.map(p => p.stack), [95, 105]);
  await page.reload();
  await next.click();
  await page.waitForURL(u => u.hash.startsWith('#/match/') && !u.hash.endsWith(first.matchId));
  t = await request(url, owner.token);
  const second = t.pending;
  assert.equal(second.id, 2);
  assert.deepEqual(second.options.stacks, [95, 105]);
  assert.equal(second.options.bigBlind, 20);
  assert.notEqual(first.dealerId, second.dealerId);
  const secondUrl = page.url();
  await page.reload();
  await page.locator('.match.game-holdem').waitFor();
  assert.equal(page.url(), secondUrl);
  assert.equal((await request(url, owner.token)).pending.matchId, second.matchId);

  // Leave the table before driving subsequent hands so there is only one actor at a time.
  await page.goto('about:blank');
  t = await playRemaining(await request(url, owner.token), owner.token);
  assert.equal(t.status, 'finished');
  const survivors = t.players.filter(p => p.stack > 0);
  assert.equal(survivors.length, 1);
  assert.equal(survivors[0].stack, 200);
  assert.equal(t.standings[0].id, survivors[0].id);
  await page.goto(origin + '/#/tournament?id=' + t.id);
  const banner = page.locator('.champion');
  await banner.waitFor();
  assert.ok((await banner.innerText()).includes(survivors[0].name));
  await page.goto(origin + '/#/match/' + t.results.at(-1).matchId);
  await page.locator('.outcome').getByText(/冠军/).first().waitFor();
  assert.equal(await page.getByRole('button', { name: /下一手/ }).count(), 0);

  await page.goto(origin + '/#/play/holdem');
  await page.getByRole('radio', { name: '单手练习' }).check();
  await page.getByRole('button', { name: '入座开局' }).click();
  await page.waitForURL('**/#/match/*');
  await fold.click();
  await page.getByRole('button', { name: '再练一手' }).waitFor();
  assert.equal(await page.getByRole('button', { name: /下一手/ }).count(), 0);
  await page.goto(origin + '/#/play/holdem');
  await seats.selectOption('7');
  await page.getByRole('combobox', { name: /^你的座位/ }).selectOption('5');
  await page.getByRole('button', { name: '入座锦标赛' }).click();
  await page.waitForURL('**/#/match/*');
  const sevenOwner = await readOwner(page);
  const seven = await request('tournaments/' + sevenOwner.id, sevenOwner.token);
  assert.equal(seven.players.length, 7);
  assert.equal(seven.players.find(p => p.human).id, 5);
  const sevenHand = await request('matches/' + seven.pending.matchId, seven.pending.matchToken);
  assert.equal(sevenHand.humanSeat, 5);
  assert.equal(seven.pending.seats[sevenHand.humanSeat], 5);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ seats: [2, 7], sevenSeatHuman: sevenHand.humanSeat, hands: t.completed, secondStack: second.options.stacks,
    bigBlinds: [first.options.bigBlind, second.options.bigBlind], champion: survivors[0].name,
    championStack: survivors[0].stack, resumed: true, practice: true }));
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
  await rm(directory, { recursive: true, force: true });
}
