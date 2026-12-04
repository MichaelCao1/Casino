import assert from "node:assert/strict";
import { join } from "node:path";
import { local, readJson, writeJson } from "./host.mjs";

const midgame = {
  go: 28, gomoku: 12, tanks: 42, xiangqi: 10, chess: 12,
  blackjack: 2, "chinese-poker": 4, tetris: 11,
};
const preferredSeats = { holdem: 6, tanks: 6, blackjack: 3, "chinese-poker": 2 };
const vault = join(local, "cover-viewers.json");

function target(game, snapshot) {
  if (game === "holdem") return snapshot.view?.board?.length >= 3;
  if (game === "blackjack") {
    const table = snapshot.view.table;
    return !snapshot.outcome && table.dealer.upcard && table.seats.some(seat => seat.hands.some(hand => hand.cards.length >= 2));
  }
  if (game === "tetris") return !snapshot.outcome && snapshot.view.table.piecesLocked >= 8
    && snapshot.view.board.slice(0, 12).some(row => row.some(Boolean));
  if (game.startsWith("mj-")) return !snapshot.outcome && snapshot.sequence >= 20;
  if (["go", "gomoku", "chess", "xiangqi", "tanks"].includes(game)) return !snapshot.outcome && snapshot.sequence >= midgame[game];
  if (game === "chinese-poker") return Boolean(snapshot.outcome) && snapshot.seats === 2;
  return snapshot.sequence >= (midgame[game] ?? 24) || Boolean(snapshot.outcome && snapshot.sequence > 0);
}

/** Builds a real public position and records an owner credential solely in the
 * ignored QA data directory. A retained position can be rendered again exactly. */
export async function coverMatch(host, row) {
  const owners = readJson(vault, {});
  const saved = owners[row.id];
  if (saved && saved.version === row.version) {
    try {
      const snap = await host.request("/api/matches/" + saved.id, { token: saved.token });
      if (snap.sequence === saved.sequence && target(row.id, snap)) return { ...snap, token: saved.token };
    } catch { /* An external cleanup may have removed the old QA database. */ }
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const seats = Math.min(row.maxSeats, Math.max(row.minSeats, preferredSeats[row.id] ?? row.minSeats));
    const available = row.botContract?.actions ?? [];
    const passive = ["call", "check"].find(id => available.includes(id));
    const profiles = {};
    if (row.id === "tetris" && available.includes("hard_drop")) profiles[0] = {
      version: 1, game: row.id, name: "直落展示", intelligence: 2, fallback: "hard_drop", rules: [],
    };
    if (row.id === "holdem" && passive) {
      for (let seat = 0; seat < seats; seat++) profiles[seat] = { version: 1, game: row.id,
        name: "公共牌展示", intelligence: 2, fallback: passive, rules: [] };
    }
    let snapshot = await host.request("/api/matches", { data: { game: row.id, seats, mode: "bots", level: 2, profiles } });
    const { token } = snapshot;
    while (!snapshot.outcome && !target(row.id, snapshot) && snapshot.sequence < 256) {
      snapshot = await host.request(`/api/matches/${snapshot.id}/step`, { token,
        data: { sequence: snapshot.sequence, key: "cover-" + snapshot.sequence } });
    }
    if (!target(row.id, snapshot)) continue;
    assert.equal(snapshot.humanSeat, null);
    assert.deepEqual(snapshot.legal, []);
    if (row.id === "holdem") {
      assert.equal(snapshot.view.hand?.length ?? 0, 0);
      if (!snapshot.outcome) assert.ok(snapshot.view.table.players.every(p => p.cards === null));
    }
    if (row.id.startsWith("mj-")) {
      const players = snapshot.view.players ?? snapshot.view.table?.players ?? [];
      for (const player of players) assert.ok(player.hand == null && player.drawnTile == null);
    }
    owners[row.id] = { id: snapshot.id, token, version: snapshot.version, sequence: snapshot.sequence };
    writeJson(vault, owners);
    return { ...snapshot, token };
  }
  throw Error(row.id + " failed to reach a publishable spectator position in five matches");
}
