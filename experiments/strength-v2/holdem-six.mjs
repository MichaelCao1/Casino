import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import adapter from "../../src/games/holdem/index.mjs";
import { digest, openRandom } from "../../src/server/random.mjs";

const study = "six-seat-paired-v1";
const groups = 48,
  seats = 6,
  stack = 1000,
  bb = 20;
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const seedFor = (group, stream) => digest([study, group, stream]);
function round(seed, focal, policy) {
  const { rng } = openRandom(seed, { study, game: "holdem" });
  let state = adapter.create({
    seats,
    rng,
    options: { startingStack: stack, smallBlind: 10, bigBlind: bb, ante: 0 },
  });
  const trace = [];
  while (!adapter.outcome(state)) {
    assert.ok(trace.length < 300, "手牌超过操作上限");
    const [seat] = adapter.actors(state),
      legal = adapter.legal(state, seat),
      visible = adapter.observe(state, seat);
    const baseline = () => adapter.bot(visible, legal, 10);
    const id =
      seat === focal
        ? policy
          ? policy(visible, legal, { game: "holdem", level: 10, baseline })
          : baseline()
        : adapter.bot(visible, legal, 5);
    assert.ok(
      legal.some((a) => a.id === id),
      "策略选择了非法动作 " + id,
    );
    trace.push([seat, id]);
    state = adapter.apply(state, seat, id);
  }
  const { scores } = adapter.outcome(state);
  assert.equal(
    scores.reduce((a, b) => a + b, 0),
    seats * stack,
  );
  return {
    seat: focal,
    netBB: (scores[focal] - stack) / bb,
    steps: trace.length,
    trace: digest(trace),
  };
}
function interval(xs, draws) {
  const statistics = [];
  for (const indices of draws) statistics.push(mean(indices.map((i) => xs[i])));
  statistics.sort((a, b) => a - b);
  return [
    statistics[Math.floor(0.025 * (statistics.length - 1))],
    statistics[Math.ceil(0.975 * (statistics.length - 1))],
  ];
}
export function score(rows) {
  assert.equal(rows.length, groups);
  const rng = openRandom(digest([study, "bootstrap"]), { study }).rng;
  const draws = Array.from({ length: 5000 }, () =>
    Array.from({ length: groups }, () => rng.int(groups)),
  );
  const diff = (key) =>
    rows.map((r) =>
      mean(r.candidate.map((leg, i) => leg.netBB - r[key][i].netBB)),
    );
  const a = diff("paired"),
    b = diff("independent"),
    pa = interval(a, draws),
    un = interval(b, draws);
  const widthChange =
    un[1] > un[0] ? 1 - (pa[1] - pa[0]) / (un[1] - un[0]) : null;
  const different = rows
    .flatMap((r) =>
      r.candidate.map((leg, i) => leg.trace !== r.paired[i].trace),
    )
    .filter(Boolean).length;
  return {
    groups,
    rotations: seats,
    hands: groups * seats * 3,
    unit: "net big blinds per hand",
    pairedMean: mean(a),
    independentMean: mean(b),
    paired95: pa,
    independent95: un,
    widthReduction: widthChange,
    nonidenticalGames: different,
    targetMet:
      different > 0 &&
      widthChange !== null &&
      widthChange >= 0.2 &&
      Math.max(pa[0], un[0]) <= Math.min(pa[1], un[1]),
  };
}
async function main() {
  const [mode, cacheFile, policyFile, reportFile] = process.argv.slice(2);
  if (!cacheFile || !["baseline", "final"].includes(mode))
    throw Error(
      "baseline cache.json 或 final cache.json champion.mjs results.json",
    );
  if (mode === "baseline") {
    const rows = [];
    for (let group = 0; group < groups; group++) {
      const collect = (stream) =>
        Array.from({ length: seats }, (_, seat) =>
          round(seedFor(group, stream), seat, null),
        );
      rows.push({
        group,
        paired: collect("paired"),
        independent: collect("independent"),
      });
    }
    await writeFile(cacheFile, JSON.stringify({ study, groups, rows }) + "\n");
    return;
  }
  const existing = JSON.parse(await readFile(cacheFile, "utf8"));
  assert.equal(existing.study, study);
  assert.equal(existing.rows.length, groups);
  assert.ok(policyFile && reportFile);
  const bytes = await readFile(policyFile),
    { chooseChampion } = await import(pathToFileURL(resolve(policyFile)));
  for (const row of existing.rows)
    row.candidate = Array.from({ length: seats }, (_, seat) =>
      round(seedFor(row.group, "paired"), seat, chooseChampion),
    );
  const report = {
    study,
    baseline: "4aab833",
    policySha256: createHash("sha256")
      .update(bytes.toString("utf8").replace(/\r\n/g, "\n"))
      .digest("hex"),
    summary: score(existing.rows),
    rows: existing.rows,
  };
  await writeFile(reportFile, JSON.stringify(report) + "\n");
  console.log(report.summary);
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
)
  await main();
