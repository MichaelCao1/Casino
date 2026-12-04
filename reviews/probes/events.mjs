import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

const source = pathToFileURL(resolve(process.argv[2] ?? ".", "src/events/index.mjs"));
const { assessDecision, compareScenarios, createTournament, empiricalStats, forfeitTournament,
  prepareFixture, settleFixture, startTournament, summarizeDecisions } = await import(source.href);
const legal = [{ id: "fold", label: "弃牌" }, { id: "call", label: "跟注" }];
const plugin = { evaluate: () => ({ metric: "winProbability", version: "fixed", calibrated: true,
  samples: 1000, simultaneousIntervals: true, values: { fold: 0.48, call: 0.62 },
  intervals: { fold: [0.47, 0.49], call: [0.61, 0.63] } }) };
const decide = issue => assessDecision({ adapter: plugin, view: {}, legal, action: "fold",
  seat: 0, sequence: 3, matchId: "sample", issue });

test("same sample set is used across moves, and only own decisions are exposed live", () => {
  let count = 0;
  const paired = compareScenarios({ view: {}, legal, budget: 20, sample: () => ({ n: count++ }),
    score: (world, id) => { const n = world.n; world.n = -1; return id === "fold" ? n % 2 : 1; } });
  assert.equal(count, 20);
  assert.deepEqual(paired.values, { fold: 0.5, call: 1 });
  const row = decide();
  assert.ok(Math.abs(row.loss - 0.14) < 1e-10);
  const spectator = summarizeDecisions([row], { viewerSeat: null });
  assert.equal(spectator.ranking.length, 0);
  assert.doesNotMatch(JSON.stringify(spectator), /"fold"|"call"|0\.62/);
});

test("a forced timeout or Bot substitute is excluded from the strategy loss list", () => {
  for (const issue of ["timeout", "bot-fallback"]) {
    const row = decide(issue);
    assert.equal(row.loss, null);
    assert.equal(row.risk, "unknown");
    const old = { ...decide(), issue };
    assert.equal(summarizeDecisions([old], { viewerSeat: 0 }).ranking.length, 0);
  }
});

test("a withdrawn player receives no wins from a replacement Bot", () => {
  const active = startTournament(createTournament({ game: "chinese-poker", capacity: 3, rounds: 1 }));
  const t = prepareFixture(forfeitTournament(active, 1));
  const finished = settleFixture(t, { fixtureId: t.pending.id, matchId: "sample",
    outcome: { scores: [0, 5, -5], winners: [1] } });
  const withdrawn = finished.standings.find(p => p.id === 1);
  assert.equal(withdrawn.score, 0);
  assert.equal(withdrawn.wins, 0);
});

test("timestamp-less records cannot appear in a dated historical report", () => {
  const rows = ["invalid", undefined, "2025-01-15"].map((at, i) => ({
    matchId: "m" + i, seat: 0, game: "chess", at, result: "win",
  }));
  const report = empiricalStats(rows, { from: "2025-01-01", to: "2025-02-01" });
  assert.equal(report.groups[0].samples, 1);
});

test("Holdem fixtures from 2 through 7 seats conserve chips and accept identical settlement retries", () => {
  for (let seats = 2; seats <= 7; seats++) {
    const t = prepareFixture(startTournament(createTournament({ game: "holdem", capacity: seats, startingStack: 100 })));
    const settle = scores => ({ fixtureId: t.pending.id, matchId: "m/" + seats, outcome: { scores, winners: [0] } });
    const scores = Array(seats).fill(0);
    scores[0] = seats * 100;
    assert.throws(() => settleFixture(t, settle([scores[0] + 1, ...scores.slice(1)])));
    const result = settleFixture(t, settle(scores));
    assert.equal(result.status, "finished");
    assert.deepEqual(settleFixture(result, settle(scores)), result);
  }
});
