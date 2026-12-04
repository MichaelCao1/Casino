import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createArenaServer } from "../src/server/index.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = process.argv[2] ? resolve(process.argv[2]) : join(root, "public/examples/gomoku-cup.json");
const directory = await mkdtemp(join(tmpdir(), "arena-public-cup-"));
const server = await createArenaServer({ directory });
server.listen(0, "127.0.0.1");
await once(server, "listening");

async function request(path, token, body) {
  const res = await fetch("http://127.0.0.1:" + server.address().port + path, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = await res.json();
  assert.ok(res.ok, path + " failed: " + (result.error ?? res.status));
  return result;
}

function publicFrame(view, sequence) {
  assert.equal(view.seat, null);
  assert.equal(view.moveCount, sequence);
  const board = view.board.flat().map(seat => {
    if (seat === null) return ".";
    assert.ok(seat === 0 || seat === 1);
    return view.colors[seat] === "black" ? "B" : "W";
  }).join("");
  assert.equal(board.length, 225);
  assert.equal(board.replaceAll(".", "").length, sequence);
  const frame = { sequence, board };
  if (view.lastMove) frame.last = [view.lastMove.row, view.lastMove.col];
  if (view.winningLine) frame.line = view.winningLine.map(p => [p.row, p.col]);
  return frame;
}

try {
  const created = await request("/api/tournaments", null, { game: "gomoku", capacity: 3, mode: "bots" });
  const url = "/api/tournaments/" + created.id;
  const addBot = (name, profile) => request(url + "/join", created.token, { name, ...(profile ? { profile } : {}) });
  await addBot("松石");
  for (const [name, moves] of [["星野", ["r7c7", "r7c6", "r7c8", "r7c5", "r7c9"]], ["青竹", ["r3c3", "r4c4", "r5c5", "r6c6", "r7c7"]]]) {
    await addBot(name, { version: 1, name, game: "gomoku", intelligence: 8, fallback: moves[0],
      rules: moves.map(action => ({ when: { signal: "moveCount", op: "gte", value: 0 }, action })) });
  }
  let t = await request(url + "/start", created.token, { fillBots: false });
  const matches = [];
  let engineVersion;
  while (t.status !== "finished") {
    t = await request(url + "/next", created.token, {});
    assert.ok(t.pending && matches.length < 3);
    const { id, round, seats, matchId, matchToken } = t.pending;
    const child = "/api/matches/" + matchId;
    let s = await request(child, matchToken);
    assert.equal(s.humanSeat, null);
    while (!s.outcome) s = await request(child + "/step", matchToken, { sequence: s.sequence, key: "cup-" + s.sequence });
    const replay = await request(child + "/replay?from=1&limit=256", matchToken);
    assert.equal(replay.nextSequence, null);
    const frames = [publicFrame(replay.initial, 0), ...replay.events.map(e => publicFrame(e.view, e.sequence))];
    assert.deepEqual(frames.at(-1), publicFrame(s.view, s.sequence));
    assert.ok(frames.length === s.sequence + 1 && s.sequence > 0);
    if (engineVersion) assert.equal(s.version, engineVersion);
    engineVersion = s.version;
    matches.push({ round, matchId, participants: seats, colors: replay.initial.colors, frames,
      outcome: { winners: s.outcome.winners, scores: s.outcome.scores, reason: s.outcome.reason } });
    t = await request(url + "/settle", created.token, { fixtureId: id, matchId });
  }
  assert.equal(t.results.length, 3);
  assert.equal(new Set(matches.map(m => m.participants.slice().sort().join("-"))).size, 3);
  const standings = t.standings.map(({ id, name, rank, points, wins }) => ({ id, name, rank, points, wins }));
  const data = { version: 1, game: "gomoku", format: t.format, perspective: "public-spectator",
    tournamentId: t.id, engineVersion, standings, matches };
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(data) + "\n");
  console.log(t.id, "3 official matches", matches.map(m => m.frames.length - 1).join("/"), "moves");
} finally {
  server.close();
  await once(server, "close");
  await rm(directory, { recursive: true, force: true });
}
