import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

const serverRoot = resolve(process.argv[2] ?? ".");
const eventsRoot = resolve(process.argv[3] ?? serverRoot);
const load = path => import(pathToFileURL(path).href);
const { createMatchService } = await load(join(serverRoot, "src/server/matches.mjs"));
const { openRandom } = await load(join(serverRoot, "src/server/random.mjs"));
const { openStorage } = await load(join(serverRoot, "src/server/storage.mjs"));
const eventsModule = await load(join(eventsRoot, "src/events/index.mjs"));

test("seat, strategy and evaluation draws leave the deal intact; the original v1 fixture survives", () => {
  const seed = "12".repeat(32), context = { id: "scope", game: "fixture", seats: 4 };
  const cards = Array.from({ length: 12 }, (_, i) => i);
  const original = openRandom(seed, context, "arena-match-rng-v1");
  assert.deepEqual(original.rng.shuffle(cards), [5, 11, 4, 7, 6, 0, 8, 3, 9, 10, 1, 2]);
  const plain = openRandom(seed, context), extra = openRandom(seed, context);
  extra.rng.int(4);
  for (const label of ["seats", "bot", "simulation"]) {
    const stream = extra.rng.forDomain?.(label) ?? extra.rng;
    for (let i = 0; i < 400; i++) stream.int(7);
  }
  assert.deepEqual(extra.rng.shuffle(cards), plain.rng.shuffle(cards));
});

test("same local seats retain their history and two players losing to the dealer record two losses", () => {
  const directory = mkdtempSync(join(tmpdir(), "arena-local-stats-review-"));
  const store = openStorage(directory);
  try {
    const adapter = {
      create: () => ({ complete: false }), actors: () => [0],
      observe: state => ({ complete: state.complete }), legal: () => [{ id: "stand", label: "停牌" }],
      apply: () => ({ complete: true }),
      outcome: state => state.complete ? { scores: [-1, -1], winners: [], reason: "庄家胜" } : null,
    };
    const catalog = { get: id => ({ adapter, row: { id, minSeats: 1, maxSeats: 7, version: "banker-fixture" } }) };
    const service = createMatchService({ catalog, store, eventsModule });
    const config = { game: "blackjack", seats: 2, mode: "pve" };
    const first = service.createMatch(config);
    service.act(first.id, first.token, "actions", { key: "stand", sequence: 0, action: "stand" });
    const second = service.createMatch(config);
    const report = service.analysis(second.id, second.token);
    for (const seat of report.historical) {
      assert.equal(seat.groups.length, 1);
      assert.equal(seat.groups[0].samples, 1);
      assert.equal(seat.groups[0].losses, 1);
      assert.equal(seat.groups[0].draws, 0);
    }
    assert.equal(JSON.stringify(report.historical).includes(first.id), false);
  } finally {
    store.close();
    for (const name of ["arena.sqlite", "arena.sqlite-wal", "arena.sqlite-shm"]) {
      const path = join(directory, name);
      if (existsSync(path)) unlinkSync(path);
    }
    rmdirSync(directory);
  }
});
