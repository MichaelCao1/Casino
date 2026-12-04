import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import blackjack from "../../src/games/blackjack/index.mjs";

const [executable, policyPath, outFile] = process.argv.slice(2);
assert.ok(
  executable && policyPath && outFile,
  "请传入 v7.6 strategy.exe、冠军模块与输出 JSON 路径",
);
const engineHash = createHash("sha256")
  .update(await readFile(executable))
  .digest("hex");
assert.equal(
  engineHash,
  "48b0f45c3a2096c11487b4f1d7dd1e1dc0569ff18421971d648a2dfc6b464d6e",
);
const temp = await mkdtemp(join(tmpdir(), "arena-bj-oracle-"));
let table;
try {
  const answers = [
    "6",
    "n",
    "y",
    "y",
    "n",
    "y",
    "y",
    "n",
    "y",
    "n",
    "1.5",
    "table.txt",
    "0 0",
    "",
  ].join("\n");
  const p = spawnSync(resolve(executable), [], {
    cwd: temp,
    input: answers,
    encoding: "utf8",
    windowsHide: true,
    timeout: 120000,
  });
  assert.equal(p.status, 0, p.stderr);
  table = await readFile(join(temp, "table.txt"), "utf8");
} finally {
  await rm(temp, { recursive: true, force: true });
}
const lines = table.split(/\r?\n/);
assert.match(lines[0], /6 decks, S17, DOA, DAS, SPL3, NRSA, CDZ-/);
const output = [];
const choiceByCode = { S: "stand", H: "hit", D: "double", P: "split" };
const upcards = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "A"];
const { chooseChampion } = await import(pathToFileURL(resolve(policyPath)));
for (const line of lines) {
  const m = /^\s*(A|10|[2-9])-\s*(A|10|[2-9])\s*\|\s*(.+?)\s*$/.exec(line);
  if (!m) continue;
  const [, first, second, cells] = m,
    choices = cells.trim().split(/\s+/);
  assert.equal(choices.length, 10);
  for (let i = 0; i < upcards.length; i++) {
    const up = upcards[i],
      front = [first, up, second, "2"];
    const rng = {
      int: () => 0,
      shuffle(array) {
        const pool = [...array];
        const selected = front.map((rank) => {
          const k = pool.findIndex((c) => c.rank === rank);
          assert.ok(k >= 0);
          return pool.splice(k, 1)[0];
        });
        return [...selected, ...pool];
      },
    };
    let state = blackjack.create({
      seats: 1,
      rng,
      options: { decks: 6, hands: 1 },
    });
    const bet =
      blackjack.legal(state, 0).find((a) => a.id === "bet_min") ??
      blackjack.legal(state, 0)[0];
    state = blackjack.apply(state, 0, bet.id);
    assert.deepEqual(blackjack.actors(state), [0]);
    const visible = blackjack.observe(state, 0),
      legal = blackjack.legal(state, 0);
    assert.equal(visible.table.dealer.upcard.rank, up);
    assert.deepEqual(
      visible.table.seats[0].hands[0].cards.map((c) => c.rank),
      [first, second],
    );
    const expected = choiceByCode[choices[i][0].toUpperCase()];
    assert.ok(
      legal.some((a) => a.id === expected),
      [first, second, up, expected].join(" "),
    );
    const original = blackjack.bot(visible, legal, 10),
      champion = chooseChampion(visible, legal, {
        game: "blackjack",
        level: 10,
        baseline: () => original,
      });
    assert.ok(legal.some((a) => a.id === champion));
    output.push({ hand: [first, second], up, expected, original, champion });
  }
}
assert.equal(output.length, 540);
const summary = {
  positions: output.length,
  originalMatches: output.filter((r) => r.original === r.expected).length,
  championMatches: output.filter((r) => r.champion === r.expected).length,
};
const raw = await readFile(policyPath, "utf8");
const policySha256 = createHash("sha256")
  .update(raw.replace(/\r\n/g, "\n"))
  .digest("hex");
await writeFile(
  outFile,
  JSON.stringify({
    source: "https://github.com/possibly-wrong/blackjack/releases/tag/v7.6",
    executableSha256: engineHash,
    policySha256,
    rules: lines[0].trim(),
    summary,
    scope:
      "第一手两张牌，按点数组合等权；行动前庄家非天然，玩家有充分筹码。只比较首选动作一致率，不是胜率或长期收益。",
    rows: output,
  }) + "\n",
);
console.log(JSON.stringify(summary));
