import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeHoldem, streetLabel } from '../js/models/holdem.mjs';
import { normalizeIntersection, normalizeGrid, colLabel } from '../js/models/grid.mjs';
import { normalizeTanks, normDir } from '../js/models/tanks.mjs';
test('权威坦克地图中的钢墙和砖块映射到实际单元格', () => {
  const view = { board: { width: 3, height: 2, tiles: [['steel', 'empty', 'steel'], ['empty', 'brick', 'empty']] } };
  const model = normalizeTanks(view, {});
  assert.deepEqual(model.cells, [['wall', 'empty', 'wall'], ['empty', 'brick', 'empty']]);
});
import { describeView, pieceOf } from '../js/models/generic.mjs';
test('象棋权威棋子对象按阵营显示中文棋名', () => {
  assert.equal(pieceOf('xiangqi', { type: 'general', side: 'red' }).text, '帅');
  assert.equal(pieceOf('xiangqi', { type: 'general', side: 'black' }).text, '将');
  for (const type of ['advisor', 'elephant', 'horse', 'chariot', 'cannon', 'soldier']) {
    assert.match(pieceOf('xiangqi', { type, side: 'red' }).text, /^\p{Script=Han}$/u);
  }
});
import { mySeatOf, seatName, outcomeSummary, turnText, describeEvent } from '../js/models/common.mjs';
import {
  actionCell, moveSquares, tankTags, pickTankAction, classifyBetActions, betKind, actionAmount, itemAction, mapCellActions,
} from '../js/actions.mjs';

test('德州视图：table 层字段、手牌注入、全下与弃牌状态', () => {
  const snap = { mode: 'pve', seats: 3, turn: 0, sequence: 4 };
  const view = {
    hand: ['As', 'Kd'],
    table: {
      players: [{ seat: 0, stack: 990, bet: 10 }, { seat: 1, stack: 980, bet: 20, status: 'allin' }, { seat: 2, chips: 1000, folded: true }],
      board: ['2c', '7h', 'Td'], pot: 30, button: 2, street: 'flop',
    },
  };
  const m = normalizeHoldem(view, snap);
  assert.equal(m.players.length, 3);
  assert.equal(m.mySeat, 0);
  assert.deepEqual(m.players[0].cards.map((c) => c.code), ['As', 'Kd']);
  assert.deepEqual(m.community.map((c) => c.code), ['2c', '7h', 'Td']);
  assert.equal(m.pot, 30);
  assert.equal(m.button, 2);
  assert.equal(m.players[1].allIn, true);
  assert.equal(m.players[2].folded, true);
  assert.equal(m.players[2].stack, 1000);
  assert.equal(streetLabel(m.street), '翻牌圈');
});

test('德州视图：玩家不足时按席位数补齐，边池求和', () => {
  const m = normalizeHoldem({ players: [{ seat: 0, stack: 100 }], pots: [{ amount: 40 }, 25] }, { mode: 'pve', seats: 6 });
  assert.equal(m.players.length, 6);
  assert.deepEqual(m.players.map((p) => p.seat), [0, 1, 2, 3, 4, 5]);
  assert.equal(m.pot, 65);
  assert.equal(m.pots[1].label, '边池 1');
});

test('下注动作分类与额度解析', () => {
  const legal = [
    { id: 'fold', label: '弃牌' }, { id: 'call', label: '跟注 20' },
    { id: 'raise:120', label: '加注到 120' }, { id: 'raise:60', label: '加注到 60' }, { id: 'allin', label: '全下 980' },
  ];
  const c = classifyBetActions(legal);
  assert.equal(c.fold.id, 'fold');
  assert.equal(c.call.id, 'call');
  assert.equal(c.allin.id, 'allin');
  assert.deepEqual(c.raises.map((r) => r.amount), [60, 120]);
  assert.equal(betKind({ id: 'x', type: 'check' }), 'check');
  assert.equal(actionAmount({ id: 'bet', amount: 50 }), 50);
});

test('交叉点棋盘：null/0/1 编码、坐标动作映射、最后一手与执色', () => {
  const board = Array.from({ length: 15 }, () => Array(15).fill(null));
  board[7][7] = 0;
  board[7][8] = 1;
  const legal = [{ id: '7,9', label: 'J8' }, { id: 'pass', label: '停一手' }];
  const m = normalizeIntersection({ board, lastMove: [7, 8] }, { mode: 'pve', seats: 2 }, legal, 'gomoku');
  assert.equal(m.stones[7][7], 'b');
  assert.equal(m.stones[7][8], 'w');
  assert.equal(m.stones[0][0], null);
  assert.equal(m.cells.get('7,9').id, '7,9');
  assert.equal(m.rest[0].id, 'pass');
  assert.deepEqual(m.last, { r: 7, c: 8 });
  assert.equal(m.myColor, 'b');
  assert.equal(m.count, 2);
});

test('交叉点棋盘：0/1/2 编码与字符串行', () => {
  const b = Array.from({ length: 9 }, () => Array(9).fill(0));
  b[0][0] = 1;
  b[0][1] = 2;
  const m = normalizeIntersection({ board: b }, {}, [], 'go');
  assert.equal(m.stones[0][0], 'b');
  assert.equal(m.stones[0][1], 'w');
  assert.equal(m.stones[1][1], null);
  const rows = ['X........', '.O.......', ...Array(7).fill('.........')];
  const m2 = normalizeIntersection({ board: rows }, {}, [], 'go');
  assert.equal(m2.stones[0][0], 'b');
  assert.equal(m2.stones[1][1], 'w');
  assert.equal(normalizeGrid([1, 2, 3, 4, 5, 6, 7, 8, 9]).rows, 3);
  assert.equal(colLabel(8, true), 'J');
});

test('坐标动作解析：x/y、字母坐标（围棋跳过 I）、行优先下标', () => {
  assert.deepEqual(actionCell({ id: 'p', x: 3, y: 5 }, 15, 15), { r: 5, c: 3 });
  assert.deepEqual(actionCell({ id: 'h8' }, 15, 15), { r: 7, c: 7 });
  assert.deepEqual(actionCell({ id: 'J10' }, 19, 19, { skipI: true }), { r: 9, c: 8 });
  assert.deepEqual(actionCell({ id: '17' }, 15, 15), { r: 1, c: 2 });
  assert.deepEqual(actionCell({ id: 'place:3-4' }, 15, 15), { r: 3, c: 4 });
  assert.deepEqual(actionCell({ id: 'a', point: [2, 6] }, 15, 15), { r: 2, c: 6 });
  assert.equal(actionCell({ id: 'pass' }, 15, 15), null);
  assert.equal(actionCell({ id: '99,1' }, 15, 15), null);
  const { cells, rest } = mapCellActions([{ id: '0,0' }, { id: 'resign' }], 15, 15);
  assert.equal(cells.size, 1);
  assert.equal(rest.length, 1);
});

test('走子动作：UCI、升变与象棋 ICCS', () => {
  assert.deepEqual(moveSquares({ id: 'e2e4' }, 8, 8), { from: { r: 6, c: 4 }, to: { r: 4, c: 4 }, promo: null });
  assert.equal(moveSquares({ id: 'e7e8q' }, 8, 8).promo, 'q');
  assert.deepEqual(moveSquares({ id: 'h2e2' }, 10, 9), { from: { r: 7, c: 7 }, to: { r: 7, c: 4 }, promo: null });
  assert.deepEqual(moveSquares({ id: 'x', from: [0, 1], to: [2, 2] }, 8, 8).to, { r: 2, c: 2 });
  assert.equal(moveSquares({ id: 'resign' }, 8, 8), null);
  assert.equal(actionCell({ id: 'e2e4' }, 8, 8), null);
});

test('坦克动作标签与最贴近匹配', () => {
  assert.ok(tankTags({ id: 'up' }).has('up'));
  assert.ok(tankTags({ id: 'shoot', label: '开火' }).has('fire'));
  const combo = tankTags({ id: 'move:left+fire' });
  assert.ok(combo.has('left') && combo.has('fire'));
  assert.ok(tankTags({ id: 'turn_left' }).has('turn-left'));
  assert.ok(!tankTags({ id: 'turn_left' }).has('left'));
  assert.ok(tankTags({ id: 'noop', label: '待命' }).has('stay'));
  const legal = [{ id: 'move:left+fire' }, { id: 'left' }, { id: 'fire' }, { id: 'stay' }];
  assert.equal(pickTankAction(legal, new Set(['left'])).id, 'left');
  assert.equal(pickTankAction(legal, new Set(['left', 'fire'])).id, 'move:left+fire');
  assert.equal(pickTankAction(legal, new Set(['up'])), null);
});

test('坦克视图：字符地图、坐标数组、数字朝向与阵亡', () => {
  const view = {
    map: ['#####', '#..B#', '#.~.#', '#####'],
    tanks: [{ seat: 0, x: 1, y: 1, dir: 'right', hp: 2, maxHp: 3 }, { seat: 1, pos: [3, 2], facing: 2, hp: 0 }],
    bullets: [{ x: 2, y: 1, dir: 'right', owner: 0 }],
    tick: 12,
  };
  const m = normalizeTanks(view, { mode: 'pve', seats: 4 });
  assert.equal(m.width, 5);
  assert.equal(m.height, 4);
  assert.equal(m.cells[0][0], 'wall');
  assert.equal(m.cells[1][3], 'brick');
  assert.equal(m.cells[2][2], 'water');
  assert.equal(m.cells[1][1], 'empty');
  assert.equal(m.tanks[0].dir, 'right');
  assert.equal(m.tanks[1].x, 3);
  assert.equal(m.tanks[1].y, 2);
  assert.equal(m.tanks[1].dir, 'down');
  assert.equal(m.tanks[1].alive, false);
  assert.equal(m.bullets.length, 1);
  assert.equal(m.tick, 12);
  assert.equal(m.mySeat, 0);
  assert.equal(normDir({ dx: -1, dy: 0 }), 'left');
  const walls = normalizeTanks({ width: 6, height: 6, walls: [[2, 3], { x: 4, y: 1, kind: 'brick' }], tanks: [] }, {});
  assert.equal(walls.cells[3][2], 'wall');
  assert.equal(walls.cells[1][4], 'brick');
});

test('通用视图：麻将手牌、牌河分组、标量与对象数组表格', () => {
  const d = describeView({
    kind: 'mahjong', message: '轮到你出牌', hand: ['1m', '5p', '7z'], discards: [['1s'], ['9m']], wall: 70,
    players: [{ seat: 0, score: 25000 }, { seat: 1, score: 25000 }],
  }, 'mj-riichi', 'mahjong');
  assert.equal(d.message, '轮到你出牌');
  assert.equal(d.hands[0].label, '你的手牌');
  assert.ok(d.hands[0].items.every((x) => x.type === 'tile'));
  assert.deepEqual(d.hands.slice(1).map((x) => x.label), ['弃牌 1', '弃牌 2']);
  assert.ok(d.table.some((e) => e.label === '牌墙' && e.value === '70'));
  const players = d.table.find((e) => e.key === 'players');
  assert.deepEqual(players.columns.map((c) => c.key), ['seat', 'score']);
  assert.equal(d.grid, null);
});

test('通用视图：国际象棋棋盘、象棋棋子、方块与牌面公共区', () => {
  const d = describeView({ board: ['rnbqkbnr', 'pppppppp', '........', '........', '........', '........', 'PPPPPPPP', 'RNBQKBNR'] }, 'chess', 'board');
  assert.equal(d.grid.rows, 8);
  assert.equal(d.mode, 'chess');
  assert.deepEqual(pieceOf('chess', 'K'), { text: '♚', side: 'white', empty: false, label: '白王' });
  assert.equal(pieceOf('chess', '.').empty, true);
  assert.equal(pieceOf('xiangqi', 'C').text, '炮');
  assert.equal(pieceOf('xiangqi', 'C').side, 'red');
  assert.equal(pieceOf('xiangqi', 'p').text, '卒');
  assert.equal(pieceOf('blocks', 3).block, 'T');
  const bj = describeView({ board: ['As', 'Kd'], dealer: { cards: ['9c', '??'], total: 9 } }, 'blackjack', 'cards');
  assert.equal(bj.grid, null);
  assert.equal(bj.hands[0].label, '公共区');
  assert.equal(bj.hands[1].label, '庄家');
  assert.match(bj.hands[1].note, /点数 9/);
});

test('手牌元素与动作对应', () => {
  const legal = [{ id: 'discard:5p', label: '打出 五筒' }, { id: 'riichi' }];
  assert.equal(itemAction(legal, '5p').id, 'discard:5p');
  assert.equal(itemAction(legal, '1m'), null);
  assert.equal(itemAction([{ id: 'x', tile: '7z' }], '7z').id, 'x');
});

test('通用快照字段：观察席位、座位名称、终局摘要与事件描述', () => {
  const snap = { mode: 'pve', seats: 3, turn: 1, legal: [], outcome: null };
  assert.equal(mySeatOf(snap), 0);
  assert.equal(mySeatOf({ mode: 'bots' }), null);
  assert.equal(mySeatOf({ mode: 'pve', seat: 2 }), 2);
  assert.equal(seatName(snap, 0), '你');
  assert.equal(seatName(snap, 1), 'Bot 1 号');
  assert.match(turnText(snap), /等待 Bot 1 号/);
  const o = outcomeSummary({ winners: [0], scores: [3, -1, -2], reason: '摊牌' }, snap);
  assert.equal(o.headline, '你赢了');
  assert.equal(o.rows.length, 3);
  assert.equal(outcomeSummary({ winners: [], scores: [0, 0], reason: '满盘' }, { mode: 'pve', seats: 2 }).headline, '平局');
  assert.equal(describeEvent({ seat: 1, label: '加注', amount: 40 }, snap), 'Bot 1 号 · 加注 · 40');
  assert.equal(describeEvent('发牌', snap), '发牌');
});
