import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

const root = process.argv[2];
const { default: game } = await import(pathToFileURL(resolve(root, 'src/games/go/index.mjs')));
const letters = 'ABCDEFGHJKLMNOPQRST';
const adjacency = (n, i) => [i >= n ? i-n : -1, i+n < n*n ? i+n : -1,
  i%n ? i-1 : -1, i%n < n-1 ? i+1 : -1].filter(j => j >= 0);
const key = b => b.map(v => v === null ? '.' : String(v)).join('');

function region(board, n, start) {
  const value = board[start], stones = new Set([start]), boundary = new Set();
  const queue = [start];
  for (let head=0; head<queue.length; head++) for (const next of adjacency(n, queue[head])) {
    if (board[next] !== value) boundary.add(next);
    else if (!stones.has(next)) { stones.add(next); queue.push(next); }
  }
  return { stones, boundary };
}
function move(board, n, seat, i, visited) {
  if (board[i] !== null) return null;
  const next = [...board];
  next[i] = seat;
  for (const neighbor of adjacency(n, i)) {
    if (next[neighbor] !== 1-seat) continue;
    const opponent = region(next, n, neighbor);
    if (![...opponent.boundary].some(j => next[j] === null)) for (const j of opponent.stones) next[j] = null;
  }
  if (![...region(next, n, i).boundary].some(j => next[j] === null) || visited.has(key(next))) return null;
  return next;
}
function score(board, n) {
  const visited = new Set(), points = [0, 7.5];
  for (let i=0; i<board.length; i++) {
    if (board[i] !== null) { points[board[i]]++; continue; }
    if (visited.has(i)) continue;
    const empty = region(board, n, i);
    for (const j of empty.stones) visited.add(j);
    const borders = new Set([...empty.boundary].map(j => board[j]));
    if (borders.size === 1) points[[...borders][0]] += empty.stones.size;
  }
  return points;
}
test('every intersection, captured board, superko and final area agree with flood-fill oracle', () => {
  let moves = 0, candidates = 0;
  for (const n of [5, 9, 19]) for (let seed=1; seed<=3; seed++) {
    let random = seed;
    let state = game.create({ seats: 2, options: {boardSize: n} });
    let board = Array(n*n).fill(null);
    const visited = new Set([key(board)]);
    for (let ply=0; ply<Math.min(160, n*n*2); ply++) {
      const seat = game.actors(state)[0], movesById = new Map();
      for (let i=0; i<board.length; i++) {
        const next = move(board, n, seat, i, visited);
        if (next) movesById.set('play:' + letters[i%n] + (n-Math.floor(i/n)), next);
        candidates++;
      }
      assert.deepEqual(new Set(game.legal(state, seat).filter(a => a.type === 'play').map(a => a.id)), new Set(movesById.keys()));
      if (!movesById.size) break;
      random = (Math.imul(1664525, random) + 1013904223) >>> 0;
      const id = [...movesById.keys()][random % movesById.size];
      state = game.apply(state, seat, id);
      board = movesById.get(id);
      visited.add(key(board));
      assert.deepEqual(game.observe(state, null).board.flat(), board);
      moves++;
    }
    for (const id of ['pass', 'pass', 'agree_score', 'agree_score']) state = game.apply(state, game.actors(state)[0], id);
    assert.deepEqual(game.outcome(state).scores, score(board, n));
  }
  console.log(JSON.stringify({moves,candidates}));
});
test('seat selection uses the dedicated seat stream when one is provided', () => {
  const used = [];
  const rng = {int: () => { used.push('game'); return 0; },
    shuffle: list => { used.push('deal'); return [...list]; },
    forDomain: name => ({int: () => { used.push(name); return 1; }, shuffle: list => { used.push(name); return [...list].reverse(); }})};
  const state = game.create({seats: 2, rng, options: {randomFirst: true}});
  assert.equal(state.blackSeat, 1);
  assert.deepEqual(used, ['seats']);
});
