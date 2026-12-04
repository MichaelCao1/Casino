import assert from "node:assert/strict";
import test from "node:test";
import { createShuffleRound, sampleIndex, verifyAndReplay } from "../../src/platform/shuffle.mjs";

test("public receipt contains only pre-deal audit data; replay exactly reproduces private draws", () => {
  const deck = Object.freeze(["red#0", "red#1", "2", "3", "4", "5", "6", "7", "8"]);
  const round = createShuffleRound("table-1/hand-1", deck);
  const published = JSON.parse(JSON.stringify(round.receipt));
  assert.deepEqual(Object.keys(published).sort(), ["commitment", "deckHash", "protocol", "roundId"]);
  assert.deepEqual(JSON.parse(JSON.stringify(round)), { receipt: published });
  assert.match(published.commitment, /^[a-f0-9]{64}$/);
  const drawn = deck.map(() => round.draw());
  assert.throws(() => round.draw());
  const reveal = round.finish();
  assert.deepEqual(verifyAndReplay(published, reveal, deck), drawn);
  assert.deepEqual([...drawn].sort(), [...deck].sort());
  assert.deepEqual(round.finish(), reveal);
});

test("a partially dealt round closes before revealing and rejects audit tampering", () => {
  const deck = ["A", "B", "C"];
  const round = createShuffleRound("R1", deck);
  const first = round.draw();
  const reveal = round.finish();
  assert.throws(() => round.draw());
  assert.equal(verifyAndReplay(round.receipt, reveal, deck)[0], first);
  const altered = hex => (hex.startsWith("a") ? "b" : "a") + hex.slice(1);
  assert.throws(() => verifyAndReplay(round.receipt, { seedHex: altered(reveal.seedHex) }, deck));
  assert.throws(() => verifyAndReplay({ ...round.receipt, commitment: altered(round.receipt.commitment) }, reveal, deck));
  assert.throws(() => verifyAndReplay({ ...round.receipt, roundId: "R2" }, reveal, deck));
  assert.throws(() => verifyAndReplay(round.receipt, reveal, ["C", "B", "A"]));
});

test("v1 replay matches an independently calculated Python fixture", () => {
  const receipt = {
    protocol: "arena-shuffle-v1", roundId: "golden-hand",
    deckHash: "4a0bcc85ad6db29b0c726a5833a1f4f51c0af49c2f6bec562b89ee53fa29c21c",
    commitment: "42f440a61ffef1a95a6330a33edc310aab2df67ce4582681f72b3906bda19fd9",
  };
  const reveal = { seedHex: "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f" };
  assert.equal(verifyAndReplay(receipt, reveal, [..."ABCDEFGHIJ"]).join(""), "DFAHGIJCEB");
});

test("non-divisor bounds reject biased high words before reducing the index", () => {
  const words = [0xffffffff, 0xfffffffe, 7];
  assert.equal(sampleIndex(10, () => words.shift()), 7);
  assert.deepEqual(words, []);
  assert.equal(sampleIndex(8, () => 0xffffffff), 7);
  assert.throws(() => sampleIndex(0, () => 0));
  assert.throws(() => sampleIndex(2, () => -1));
});

test("invalid round and deck values cannot be committed", () => {
  for (const deck of [[], [42], new Array(2), ["red#0", "red#0"]]) assert.throws(() => createShuffleRound("round", deck));
  assert.throws(() => createShuffleRound(" ", ["card"]));
});
