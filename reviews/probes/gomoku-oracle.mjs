import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const url = pathToFileURL(resolve(process.argv[2] ?? ".", "src/games/gomoku/index.mjs"));
const { default: game } = await import(url.href);
let moves = 0;
for (let seed = 1; seed <= 48; seed++) {
  let n = seed;
  const next = () => { n = (Math.imul(n, 1664525) + 1013904223) >>> 0; return n; };
  const order = Array.from({ length: 225 }, (_, i) => i);
  for (let i = 224; i > 0; i--) { const j = next() % (i + 1); [order[i], order[j]] = [order[j], order[i]]; }
  const grid = Array.from({ length: 15 }, () => Array(15).fill(null));
  let state = game.create({ seats: 2, options: { firstSeat: seed % 2 } });
  for (const [i, cell] of order.entries()) {
    const r = Math.floor(cell / 15), c = cell % 15, seat = (seed + i) % 2;
    grid[r][c] = seat;
    assert.deepEqual(game.actors(state), [seat]);
    const updated = game.apply(state, seat, "r" + r + "c" + c);
    assert.equal(state.board[r][c], null);
    state = updated;
    moves++;
    const won = [[0, 1], [1, 0], [1, 1], [1, -1]].some(([dr, dc]) => {
      let count = 1;
      for (const sign of [-1, 1]) {
        let y = r + sign * dr, x = c + sign * dc;
        while (grid[y]?.[x] === seat) { count++; y += sign * dr; x += sign * dc; }
      }
      return count >= 5;
    });
    if (won || i === 224) {
      assert.deepEqual(game.outcome(state).winners, won ? [seat] : []);
      assert.deepEqual(game.actors(state), []);
      break;
    }
    assert.equal(game.outcome(state), null);
  }
}
console.log("Independent board oracle verified 48 full rounds and " + moves + " legal moves.");
