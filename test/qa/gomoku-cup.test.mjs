import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const cup = JSON.parse(readFileSync(new URL("../../public/examples/gomoku-cup.json", import.meta.url), "utf8"));

test("public sample contains only spectator positions and the official results of a complete three-player round robin", () => {
  assert.deepEqual(Object.keys(cup).sort(), ["engineVersion","format","game","matches","perspective","standings","tournamentId","version"]);
  assert.equal(cup.game, "gomoku");
  assert.equal(cup.perspective, "public-spectator");
  assert.equal(cup.format, "round-robin");
  assert.match(cup.engineVersion, /@[a-f\d]{64}$/);
  assert.deepEqual(cup.matches.map(g => g.round), [1,2,3]);
  assert.equal(new Set(cup.matches.map(g => g.matchId)).size, 3);
  assert.equal(new Set(cup.matches.map(g => g.participants.slice().sort().join(","))).size, 3);
  const scores = new Map(cup.standings.map(p => [p.id, { points: 0, wins: 0, games: 0, black: 0 }]));
  assert.equal(scores.size, 3);
  for (const game of cup.matches) {
    assert.deepEqual(Object.keys(game).sort(), ["colors","frames","matchId","outcome","participants","round"]);
    assert.deepEqual(Object.keys(game.outcome).sort(), ["reason","scores","winners"]);
    assert.deepEqual(game.colors.slice().sort(), ["black","white"]);
    const first = game.frames[0], last = game.frames.at(-1);
    assert.equal(first.board, ".".repeat(225));
    assert.equal(first.sequence, 0);
    for (const [i, f] of game.frames.entries()) {
      assert.ok(Object.keys(f).every(k => ["board","last","line","sequence"].includes(k)));
      assert.equal(f.sequence, i);
      assert.match(f.board, /^[.BW]{225}$/);
      if (!i) continue;
      const prev = game.frames[i - 1].board;
      const pos = f.last[0] * 15 + f.last[1];
      assert.equal(prev[pos], ".");
      assert.equal(f.board[pos], i % 2 ? "B" : "W");
      assert.equal(prev.slice(0,pos) + f.board[pos] + prev.slice(pos + 1), f.board);
    }
    const winnerSeat = game.outcome.winners[0];
    if (game.outcome.winners.length === 1) {
      assert.ok(last.line.length >= 5);
      const color = game.colors[winnerSeat] === "black" ? "B" : "W";
      for (const [r,c] of last.line) assert.equal(last.board[r * 15 + c], color);
    }
    for (const [seat, player] of game.participants.entries()) {
      const tally = scores.get(player);
      tally.games++;
      if (game.colors[seat] === "black") tally.black++;
      if (game.outcome.winners.length === 1) {
        if (winnerSeat === seat) { tally.points++; tally.wins++; }
      } else tally.points += 0.5;
    }
  }
  for (const row of cup.standings) {
    assert.deepEqual(Object.keys(row).sort(), ["id","name","points","rank","wins"]);
    const { points, wins, games, black } = scores.get(row.id);
    assert.deepEqual([row.points,row.wins,games,black], [points,wins,2,1]);
    assert.equal(row.rank, 1 + [...scores.values()].filter(p => p.points > points).length);
  }
});
