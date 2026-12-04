// Run after merging game candidates: node scripts/certify-games.mjs [game-id ...]
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const seatsByGame = {
  go: [2,2], gomoku: [2,2], 'mj-riichi': [4,4], 'mj-sichuan': [4,4],
  'mj-guangdong': [4,4], 'mj-tuidaohu': [4,4], 'mj-hunan': [4,4], 'mj-changsha': [4,4],
  tanks: [4,6], xiangqi: [2,2], chess: [2,2], holdem: [2,7], blackjack: [1,7],
  'chinese-poker': [2,4], tetris: [1,1],
};
const catalog = Object.keys(seatsByGame);
const selected = process.argv.slice(2);
const targets = selected.length ? selected : catalog;
const gamesDirectory = process.env.ARENA_CANDIDATE
  ? pathToFileURL(resolve(process.env.ARENA_CANDIDATE, 'src/games') + '/')
  : new URL('../src/games/', import.meta.url);

function fixtureRandom(key) {
  let index = 0;
  function int(n) {
    assert(Number.isSafeInteger(n) && n > 0 && n <= 2 ** 32);
    const limit = 2 ** 32 - (2 ** 32 % n);
    let value;
    do { value = createHmac('sha256', key).update(String(index++)).digest().readUInt32BE(); }
    while (value >= limit);
    return value % n;
  }
  return { int, shuffle(items) {
    const result = [...items];
    for (let i = result.length - 1; i > 0; i--) {
      const j = int(i + 1);
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }};
}

function run(plugin, seats, attempt) {
  const seed = 'arena-qa-v1/' + plugin.id + '/' + seats + (attempt ? '/' + attempt : '');
  const config = () => ({ seats, rng: fixtureRandom(seed), options: {} });
  const initial = plugin.create(config());
  let live = JSON.parse(JSON.stringify(initial));
  const journal = [];
  while (!plugin.outcome(live)) {
    assert(journal.length < 25000, 'bounded Bot match did not reach an outcome');
    const actors = plugin.actors(live);
    assert(actors.length && actors.every(s => Number.isInteger(s) && s >= 0 && s < seats), 'active seats');
    const seat = actors[0];
    const list = plugin.legal(live, seat);
    assert(list.length && list.every(a => typeof a.id === 'string' && a.id && typeof a.label === 'string'), 'legal action contract');
    assert.equal(new Set(list.map(a => a.id)).size, list.length, 'duplicate action IDs');
    const view = structuredClone(plugin.observe(live, seat));
    const chosen = plugin.bot(view, structuredClone(list), 2);
    assert(list.some(a => a.id === chosen), 'Bot chose an illegal action: ' + chosen);
    live = plugin.apply(live, seat, chosen);
    journal.push([seat, chosen]);
  }
  const outcome = plugin.outcome(live);
  assert.equal(outcome.scores.length, seats);
  assert(outcome.scores.every(Number.isFinite));
  assert(Array.isArray(outcome.winners) && outcome.winners.every(s => Number.isInteger(s) && s >= 0 && s < seats));
  let replay = plugin.create(config());
  for (const [seat, action] of journal) replay = plugin.apply(replay, seat, action);
  assert.deepEqual(replay, live, 'replay must reproduce the authority state');
  assert.deepEqual(plugin.outcome(replay), outcome);
  return { id: plugin.id, seats, seed, steps: journal.length, outcome,
    transcriptSha256: createHash('sha256').update(JSON.stringify(journal)).digest('hex') };
}

for (const id of targets) {
  try {
    if (!catalog.includes(id)) throw new Error('Unknown catalog ID ' + id);
    const {default: plugin} = await import(new URL(id + '/index.mjs', gamesDirectory));
    assert.equal(plugin.id, id);
    for (const method of ['create','actors','observe','legal','apply','outcome','bot']) {
      assert.equal(typeof plugin[method], 'function', 'missing adapter method ' + method);
    }
    const [min, max] = seatsByGame[id];
    assert.deepEqual([plugin.minSeats,plugin.maxSeats], [min,max], 'catalog seat limits');
    for (const seats of [min-1,max+1]) {
      assert.throws(() => plugin.create({ seats, rng: fixtureRandom('invalid'), options: {} }), 'invalid seat count accepted: ' + seats);
    }
    for (const seats of new Set([min,max])) {
      let result;
      for (let attempt=0; attempt<6; attempt++) {
        result=run(plugin,seats,attempt);
        if (result.steps) break;
      }
      assert(result.steps>0,'no playable fixture reached a genuine action');
      console.log(JSON.stringify(result));
    }
  } catch (error) {
    console.error(id, error.message);
    process.exitCode = 1;
  }
}
