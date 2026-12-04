import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { digest, openRandom } from "../../src/server/random.mjs";

const [runtimeRoot, candidateRoot, game, reportPath] = process.argv.slice(2);
if (!reportPath)
  throw Error(
    "用法：node probe-budget.mjs <含运行时的仓库> <含冠军的仓库> <game> <结果.json>",
  );
const idPattern =
  /^(go|gomoku|chess|xiangqi|holdem|blackjack|chinese-poker|tetris|tanks|mj-(?:riichi|sichuan|guangdong|tuidaohu|hunan|changsha))$/;
if (!idPattern.test(game)) throw Error("游戏 ID 无效");
const fileURL = (...parts) => pathToFileURL(join(...parts)).href;
const engineURL = fileURL(
  resolve(candidateRoot),
  "src/games",
  game,
  "index.mjs",
);
const src = join(resolve(candidateRoot), "src/games", game, "champion.mjs");
if (!existsSync(src)) throw Error("尚未提供冠军源码");
const { default: engine } = await import(engineURL);
const { championAdapter } = await import(
  fileURL(resolve(runtimeRoot), "src/platform/champion.mjs")
);
const wrapped = championAdapter(engine, pathToFileURL(src).href, engineURL);
const cycle =
  game === "holdem"
    ? 6
    : game === "chinese-poker"
      ? 4
      : game === "blackjack"
        ? 3
        : engine.minSeats;
const tests = [];
for (let group = 0; group < 4; group++) {
  const { rng } = openRandom(digest(["budget-check", game, group]), {
    game,
    study: "budget-v1",
  });
  let state = engine.create({ seats: cycle, rng, options: {} });
  const targets = new Set([
    0,
    2 + group,
    7 + group * 2,
    15 + group * 3,
    27 + group * 3,
  ]);
  for (
    let step = 0;
    step <= Math.max(...targets) && !engine.outcome(state);
    step++
  ) {
    const [seat] = engine.actors(state);
    const view = engine.observe(state, seat),
      legal = engine.legal(state, seat);
    if (targets.has(step)) {
      const frozen = JSON.stringify([view, legal]);
      const chosen = await wrapped.chooseChampionAsync(view, legal, 10);
      if (
        !legal.some((a) => a.id === chosen.action) ||
        JSON.stringify([view, legal]) !== frozen
      )
        throw Error("非法或修改公开状态");
      tests.push({ group, step, seat, options: legal.length, ...chosen });
    }
    const move = engine.bot(view, legal, 1);
    state = engine.apply(state, seat, move);
  }
}
const ascending = tests
  .map((t) => t.elapsedMs)
  .filter(Number.isFinite)
  .sort((a, b) => a - b);
const source = await readFile(src, "utf8");
const result = {
  game,
  seats: cycle,
  policySha256: createHash("sha256")
    .update(source.replace(/\r\n/g, "\n"))
    .digest("hex"),
  groups: 4,
  decisions: tests.length,
  counters: wrapped.championStats(),
  latencyMs: {
    median: ascending[Math.floor(ascending.length * 0.5)],
    p95: ascending[
      Math.min(ascending.length - 1, Math.floor(ascending.length * 0.95))
    ],
  },
  tests,
};
await writeFile(reportPath, JSON.stringify(result, null, 2) + "\n");
console.log(
  JSON.stringify({
    game,
    groups: 4,
    decisions: tests.length,
    counters: result.counters,
    latencyMs: result.latencyMs,
  }),
);
