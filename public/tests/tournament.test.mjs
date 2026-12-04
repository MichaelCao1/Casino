import test from 'node:test';
import assert from 'node:assert/strict';
import {
  roundRobin, swissPairings, tableRotation, scoreTable, standings, validateRegistration, fillWithBots,
  createTournament, advance, nextPendingTable, recordResult, progress, isComplete, champions, allTables, formatsFor,
} from '../js/tournament-core.mjs';
import { mergeCatalog } from '../js/catalog.mjs';

const catalog = mergeCatalog(null);
const G = (id) => catalog.find((g) => g.id === id);
const key = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);

test('循环赛：偶数人每对恰好一次，每轮每人一次', () => {
  const rounds = roundRobin(4);
  assert.equal(rounds.length, 3);
  const pairs = new Set();
  for (const r of rounds) {
    const seen = r.flatMap((t) => t.seats);
    assert.equal(new Set(seen).size, 4);
    for (const t of r) pairs.add(key(...t.seats));
  }
  assert.equal(pairs.size, 6);
});

test('循环赛：奇数人每人轮空恰好一次', () => {
  const rounds = roundRobin(5);
  assert.equal(rounds.length, 5);
  const byes = rounds.flatMap((r) => r.filter((t) => t.bye).map((t) => t.seats[0]));
  assert.deepEqual(byes.slice().sort(), [0, 1, 2, 3, 4]);
  const pairs = new Set(rounds.flatMap((r) => r.filter((t) => !t.bye).map((t) => key(...t.seats))));
  assert.equal(pairs.size, 10);
});

test('瑞士制避免重复交手，轮空给未轮空过的末位', () => {
  const t = createTournament({ game: G('gomoku'), format: 'swiss', entrants: Array.from({ length: 5 }, (_, i) => ({ name: `P${i}` })), rounds: 3, level: 3 });
  const played = new Set();
  const byes = [];
  for (let r = 0; r < 3; r++) {
    for (const tb of t.rounds[r]) {
      if (tb.bye) byes.push(tb.seats[0]);
      else {
        assert.ok(!played.has(key(...tb.seats)), `第 ${r + 1} 轮重复交手 ${tb.seats}`);
        played.add(key(...tb.seats));
      }
      recordResult(t, tb.id, tb.bye ? null : { winners: [0], scores: [1, 0] });
    }
    advance(t);
  }
  assert.equal(t.rounds.length, 3);
  assert.equal(new Set(byes).size, byes.length, '轮空不重复');
  assert.ok(isComplete(t));
});

test('多人桌按固定种子分桌并轮换座次', () => {
  const r = tableRotation(8, 4, 3);
  assert.equal(r.length, 3);
  for (const round of r) {
    assert.equal(round.length, 2);
    assert.deepEqual(round.flatMap((t) => t.seats).sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7]);
  }
  assert.deepEqual(tableRotation(8, 4, 3), r, '同参数可复现');
});

test('记分：两人和棋、胜负与多人桌名次分', () => {
  const draw = scoreTable({ seats: [3, 5], bye: false }, { winners: [], scores: [0, 0] });
  assert.equal(draw[3].points, 0.5);
  assert.equal(draw[5].result, 'draw');
  const both = scoreTable({ seats: [3, 5], bye: false }, { winners: [0, 1], scores: [1, 1] });
  assert.equal(both[3].result, 'draw');
  const win = scoreTable({ seats: [3, 5], bye: false }, { winners: [1], scores: [-1, 1] });
  assert.equal(win[5].points, 1);
  assert.equal(win[3].points, 0);
  const multi = scoreTable({ seats: [3, 1, 0, 2], bye: false }, { winners: [1], scores: [10, 40, 40, -5] });
  assert.equal(multi[1].points, 3);
  assert.equal(multi[0].points, 2);
  assert.equal(multi[3].points, 1);
  assert.equal(multi[2].points, 0);
  const tie = scoreTable({ seats: [0, 1, 2, 3], bye: false }, { winners: [], scores: [5, 5, 0, -10] });
  assert.equal(tie[0].points, 2.5);
  assert.equal(tie[1].points, 2.5);
  assert.equal(scoreTable({ seats: [4], bye: true }, null)[4].points, 1);
});

test('完全同分并列名次；重复提交不改变榜单', () => {
  const t = createTournament({ game: G('gomoku'), format: 'rr', entrants: [{ name: 'A' }, { name: 'B' }], level: 3 });
  const tb = nextPendingTable(t);
  assert.equal(recordResult(t, tb.id, { winners: [], scores: [0, 0] }), true);
  const before = JSON.stringify(standings(2, allTables(t)));
  assert.equal(recordResult(t, tb.id, { winners: [0], scores: [1, 0] }), false);
  assert.equal(JSON.stringify(standings(2, allTables(t))), before);
  const st = standings(2, allTables(t));
  assert.deepEqual(st.map((r) => r.rank), [1, 1]);
  assert.ok(isComplete(t));
  assert.deepEqual(champions(t).sort(), [0, 1]);
});

test('循环赛从报名到冠军，含轮空', () => {
  const t = createTournament({ game: G('xiangqi'), format: 'rr', entrants: ['甲', '乙', '丙'].map((name) => ({ name })), level: 2 });
  assert.equal(t.rounds.length, 3);
  let guard = 0;
  for (let tb = nextPendingTable(t); tb; tb = nextPendingTable(t)) {
    recordResult(t, tb.id, tb.bye ? null : { winners: [tb.seats[0] < tb.seats[1] ? 0 : 1], scores: [0, 0] });
    if (++guard > 20) throw new Error('死循环');
  }
  const p = progress(t);
  assert.equal(p.done, p.total);
  assert.ok(t.finishedAt);
  assert.deepEqual(champions(t), [0], '编号最小者全胜');
  const st = standings(3, allTables(t));
  assert.equal(st[0].wins, 2);
  assert.equal(st[0].byes, 1);
});

test('报名校验与自动补 Bot', () => {
  const mj = G('mj-sichuan');
  assert.ok(validateRegistration({ game: mj, format: 'rr', entrants: [{ name: 'a' }, { name: 'b' }] }).length > 0);
  assert.ok(validateRegistration({ game: mj, format: 'tables', entrants: [{ name: 'a' }], seatsPerTable: 3, rounds: 2 }).some((e) => /每桌人数/.test(e)));
  assert.ok(validateRegistration({ game: G('go'), format: 'rr', entrants: [{ name: 'a' }, { name: 'a' }] }).some((e) => /重复/.test(e)));
  assert.deepEqual(validateRegistration({ game: G('go'), format: 'swiss', entrants: [{ name: 'a' }, { name: 'b' }], rounds: 3 }), []);
  const filled = fillWithBots([{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }, { name: 'e' }], { minimum: 4, multiple: 4 });
  assert.equal(filled.length, 8);
  assert.ok(filled.slice(5).every((e) => e.auto));
  assert.deepEqual(formatsFor(mj).map((f) => f.id), ['tables']);
  assert.deepEqual(formatsFor(G('chess')).map((f) => f.id), ['rr', 'swiss']);
});

test('瑞士制首轮配对覆盖全部选手', () => {
  const pairs = swissPairings(6, []);
  assert.equal(pairs.length, 3);
  assert.deepEqual(pairs.flatMap((p) => p.seats).sort(), [0, 1, 2, 3, 4, 5]);
});
