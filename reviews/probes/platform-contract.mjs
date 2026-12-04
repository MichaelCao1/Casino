import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

const root = resolve(process.argv[2] ?? ".");
const moduleURL = name => pathToFileURL(resolve(root, "src/platform", name)).href;
const { chooseBotAction, parseBotProfile } = await import(moduleURL("bot.mjs"));
const { createShuffleRound, verifyAndReplay } = await import(moduleURL("shuffle.mjs"));
const descriptors = [{ id: "wait", label: "等待" }, { id: "fire", label: "发射" }];
const ids = descriptors.map(action => action.id);
const profile = parseBotProfile(JSON.stringify({
  version: 1, name: "review", game: "fixture", intelligence: 10, fallback: "wait",
  rules: [{ when: { signal: "clear", op: "eq", value: 1 }, action: "fire" }],
}), { game: "fixture", signals: ["clear"], actions: ids });

test("contract action descriptors produce the matching action ID", () => {
  assert.equal(chooseBotAction(profile, { clear: 1 }, descriptors), "fire");
});

test("both fallback paths return string IDs for descriptor input", () => {
  assert.equal(chooseBotAction(profile, { clear: 0 }, [...descriptors].reverse()), "wait");
  assert.equal(chooseBotAction(profile, {}, [descriptors[1]]), "fire");
  assert.equal(chooseBotAction(profile, {}, []), null);
});

test("existing string-ID callers retain their rule and fallback behavior", () => {
  assert.equal(chooseBotAction(profile, { clear: 1 }, ids), "fire");
  assert.equal(chooseBotAction(profile, {}, ids), "wait");
});

test("two copies of a face cannot be dealt with indistinguishable entity IDs", () => {
  let round;
  try {
    round = createShuffleRound("duplicate-copies", ["S:A", "S:A"]);
  } catch (error) {
    assert.ok(error instanceof Error);
    return;
  }
  const physicalIds = [round.draw(), round.draw()].map(card => typeof card === "string" ? card : card?.id);
  assert.ok(physicalIds.every(id => typeof id === "string" && id.length));
  assert.equal(new Set(physicalIds).size, 2);
});

test("a 104-card shoe preserves each physical ID and replays in original order", () => {
  const deck = Object.freeze(Array.from({ length: 104 }, (_, i) => Math.floor(i / 52) + "/" + (i % 52)));
  const round = createShuffleRound("two-decks", deck);
  const published = JSON.parse(JSON.stringify(round.receipt));
  assert.deepEqual(Object.keys(published).sort(), ["commitment", "deckHash", "protocol", "roundId"]);
  const draws = deck.map(() => round.draw());
  assert.equal(new Set(draws).size, 104);
  assert.deepEqual([...draws].sort(), [...deck].sort());
  assert.throws(() => round.draw());
  assert.deepEqual(verifyAndReplay(published, round.finish(), deck), draws);
});
