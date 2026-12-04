import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Chess } from "../../src/games/chess/vendor/chess.mjs";
import adapter from "../../src/games/chess/index.mjs";

const nodes = 32768,
  sha = (b) => createHash("sha256").update(b).digest("hex");
const inputs = await readFile(new URL("chess-positions.json", import.meta.url));
export const positions = JSON.parse(inputs).map(([title, line]) => {
  if (line.includes("/")) return { title, fen: new Chess(line).fen() };
  const board = new Chess();
  for (const move of line.split(" ")) board.move(move);
  return { title, fen: board.fen() };
});
export function mistake(best, played) {
  if (best.kind === "mate" && best.value > 0)
    return !(played.kind === "mate" && played.value > 0);
  if (played.kind === "mate" && played.value < 0)
    return !(best.kind === "mate" && best.value < 0);
  return (
    best.kind === "cp" &&
    played.kind === "cp" &&
    best.value - played.value >= 100
  );
}
class Reference {
  constructor(binary) {
    this.process = spawn(binary, [], {
      stdio: ["pipe", "pipe", "inherit"],
      windowsHide: true,
    });
    this.input = createInterface({ input: this.process.stdout })[
      Symbol.asyncIterator
    ]();
  }
  send(line) {
    this.process.stdin.write(line + "\n");
  }
  async until(predicate, onLine) {
    for (;;) {
      const { value, done } = await this.input.next();
      if (done) throw Error("UCI 引擎提前退出");
      onLine?.(value);
      if (predicate(value)) return value;
    }
  }
  async start() {
    this.send("uci");
    await this.until(
      (l) => l === "uciok",
      (l) => {
        if (l.startsWith("id name ")) this.name = l.slice(8);
      },
    );
    this.send("setoption name Threads value 1");
    this.send("setoption name Hash value 32");
  }
  async analyse(fen, restrict) {
    this.send("ucinewgame");
    this.send("setoption name Clear Hash");
    this.send("isready");
    await this.until((l) => l === "readyok");
    this.send("position fen " + fen);
    this.send(
      "go nodes " + nodes + (restrict ? " searchmoves " + restrict : ""),
    );
    let result;
    const terminal = await this.until(
      (l) => l.startsWith("bestmove "),
      (l) => {
        if (
          !l.startsWith("info depth") ||
          l.includes("lowerbound") ||
          l.includes("upperbound")
        )
          return;
        const match = l.match(/ score (cp|mate) (-?\d+)/),
          pv = l.match(/ pv (.+)$/);
        if (match && pv)
          result = {
            kind: match[1],
            value: Number(match[2]),
            depth: Number(l.match(/depth (\d+)/)[1]),
            nodes: Number(l.match(/ nodes (\d+)/)?.[1] ?? 0),
            pv: pv[1].split(" "),
          };
      },
    );
    assert.ok(result && result.nodes > 0, "缺少完整引擎输出");
    result.bestMove = terminal.split(" ")[1];
    if (restrict) assert.equal(result.bestMove, restrict);
    return result;
  }
  close() {
    this.send("quit");
    this.process.stdin.end();
  }
}
function select(position, choose) {
  const state = adapter.create({ seats: 2, options: { fen: position.fen } });
  const [seat] = adapter.actors(state),
    legal = adapter.legal(state, seat),
    v = adapter.observe(state, seat);
  const baseline = () => adapter.bot(v, legal, 10);
  const id = choose
    ? choose(v, legal, { game: "chess", level: 10, baseline })
    : baseline();
  assert.ok(
    /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(id) && legal.some((a) => a.id === id),
  );
  return id;
}
async function main() {
  const [mode, exe, cache, policy, output] = process.argv.slice(2);
  assert.ok(exe && cache && ["baseline", "final"].includes(mode));
  const ref = new Reference(exe);
  try {
    await ref.start();
    const binarySha256 = sha(await readFile(exe));
    const positionSha256 = sha(inputs);
    if (mode === "baseline") {
      for (const pos of positions)
        adapter.create({ seats: 2, options: { fen: pos.fen } });
      const partial = cache + ".partial.json";
      let rows = [];
      try {
        const saved = JSON.parse(await readFile(partial, "utf8"));
        assert.equal(saved.positionSha256, positionSha256);
        assert.equal(saved.binarySha256, binarySha256);
        rows = saved.rows;
        assert.deepEqual(
          rows.map((r) => r.fen),
          positions.slice(0, rows.length).map((p) => p.fen),
        );
      } catch (err) {
        if (err.code !== "ENOENT") throw err;
      }
      for (const pos of positions.slice(rows.length)) {
        const oldMove = select(pos);
        const best = await ref.analyse(pos.fen),
          old = await ref.analyse(pos.fen, oldMove);
        rows.push({
          ...pos,
          best,
          oldMove,
          old,
          oldMistake: mistake(best, old),
        });
        await writeFile(
          partial,
          JSON.stringify({ positionSha256, binarySha256, rows }),
        );
      }
      await writeFile(
        cache,
        JSON.stringify({
          nodes,
          positionSha256,
          binarySha256,
          engine: ref.name,
          rows,
        }) + "\n",
      );
      return;
    }
    assert.ok(policy && output);
    const base = JSON.parse(await readFile(cache, "utf8"));
    assert.equal(base.positionSha256, positionSha256);
    assert.equal(base.binarySha256, binarySha256);
    assert.equal(base.rows.length, positions.length);
    const { chooseChampion } = await import(pathToFileURL(resolve(policy)));
    let previous = 0,
      current = 0;
    for (const row of base.rows) {
      const action = select(row, chooseChampion),
        ev = await ref.analyse(row.fen, action);
      Object.assign(row, { action, ev, mistake: mistake(row.best, ev) });
      previous += Number(row.oldMistake);
      current += Number(row.mistake);
    }
    const summary = {
      positions: base.rows.length,
      oldBlunders: previous,
      championBlunders: current,
      improvement: previous ? 1 - current / previous : null,
      targetMet: previous - current >= 2 && current <= previous * 0.8,
    };
    await writeFile(
      output,
      JSON.stringify({
        ...base,
        baseline: "4aab833",
        policySha256: sha(
          (await readFile(policy, "utf8")).replace(/\r\n/g, "\n"),
        ),
        summary,
      }) + "\n",
    );
    console.log(summary);
  } finally {
    ref.close();
  }
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
)
  await main();
