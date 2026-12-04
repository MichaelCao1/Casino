import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

const base = resolve(process.argv[2] ?? ".", "src/games/holdem");
const { default: game } = await import(pathToFileURL(resolve(base, "index.mjs")).href);
const { FULL_DECK } = await import(pathToFileURL(resolve(base, "evaluator.mjs")).href);

test("a two-seat fixed deck burns once before each board street and keeps all three burns private", () => {
  let state = game.create({ seats: 2, options: { deck: [...FULL_DECK] } });
  for (let i = 0; !game.outcome(state) && i < 30; i++) {
    const seat = game.actors(state)[0];
    const legal = game.legal(state, seat);
    const move = legal.find(a => a.id === "check") ?? legal.find(a => a.id === "call");
    state = game.apply(state, seat, move.id);
  }
  assert.ok(game.outcome(state));
  const expected = [5, 6, 7, 9, 11].map(i => FULL_DECK[i]);
  assert.deepEqual(game.observe(state, null).board, expected);
  const publicView = JSON.stringify(game.observe(state, null));
  for (const pos of [4, 8, 10]) assert.equal(publicView.includes(JSON.stringify(FULL_DECK[pos])), false);
});

test("2 through 7 seats conserve stacks in short-stack pots and deterministic replays", () => {
  for (let seats = 2; seats <= 7; seats++) for (let seed = 1; seed <= 12; seed++) {
    let n = seed;
    function random() { n = (Math.imul(n, 1664525) + 1013904223) >>> 0; return n; }
    const deck = [...FULL_DECK];
    for (let i = deck.length - 1; i > 0; i--) { const j = random() % (i + 1); [deck[i], deck[j]] = [deck[j], deck[i]]; }
    const stacks = Array.from({ length: seats }, (_, i) => 3 + ((7 * i + seed) % 37));
    const options = { deck, stacks, smallBlind: 1, bigBlind: 2, dealer: seed % seats };
    let state = game.create({ seats, options }), replay = game.create({ seats, options });
    const total = stacks.reduce((a, b) => a + b, 0);
    for (let i = 0; !game.outcome(state) && i < 150; i++) {
      const seat = game.actors(state)[0], legal = game.legal(state, seat);
      const move = legal[random() % legal.length];
      state = game.apply(state, seat, move.id);
      replay = game.apply(replay, seat, move.id);
    }
    const result = game.outcome(state);
    assert.ok(result);
    assert.ok(result.scores.every(s => Number.isSafeInteger(s) && s >= 0));
    assert.equal(result.scores.reduce((a, b) => a + b, 0), total);
    assert.deepEqual(replay, state);
  }
});
