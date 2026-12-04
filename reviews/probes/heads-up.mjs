import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [mode, root = "."] = process.argv.slice(2);
assert.ok(["events", "plugin"].includes(mode));
const file = mode === "events" ? "src/events/index.mjs" : "src/games/holdem/index.mjs";
const api = await import(pathToFileURL(resolve(root, file)).href);
let checks = 0;

for (let n = 3; n <= 7; n++) {
  for (let button = 0; button < n; button++) {
    const priorBB = (button + 2) % n;
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
      const survivors = [a, b];
      const expected = survivors.find(seat => seat > priorBB) ?? a;
      const scores = Array(n).fill(0);
      scores[a] = 100;
      scores[b] = (n - 1) * 100;
      let actual;
      if (mode === "events") {
        let t = api.startTournament(api.createTournament({ game: "holdem", capacity: n, startingStack: 100 }));
        for (let round = 0; round <= button; round++) {
          t = api.prepareFixture(t);
          t = api.settleFixture(t, { fixtureId: t.pending.id, matchId: "m" + round,
            outcome: { scores: round === button ? scores : Array(n).fill(100), winners: [] } });
        }
        const f = api.prepareFixture(JSON.parse(JSON.stringify(t))).pending;
        actual = f.seats[(f.options.dealer + 1) % 2];
      } else {
        const t = api.createTournamentState({ seats: n, dealer: button, startingStack: 100 });
        const updated = api.recordHandOutcome(t, { scores, winners: [b] }, 1);
        const next = api.prepareNextHandOptions(JSON.parse(JSON.stringify(updated)));
        actual = survivors.find(seat => seat !== next.options.dealer);
      }
      assert.equal(actual, expected, JSON.stringify({ n, button, priorBB, survivors, expected, actual }));
      checks++;
    }
  }
}
console.log("Verified " + checks + " elimination-to-heads-up seat rotations in " + mode + ".");
