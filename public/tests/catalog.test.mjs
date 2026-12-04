import test from 'node:test';
import assert from 'node:assert/strict';
import { GAME_IDS, mergeCatalog, normalizeCategory, seatsLabel, seatRange, modesLabel } from '../js/catalog.mjs';

test('离线回退目录按合同顺序列出 15 款且全部未就绪', () => {
  const c = mergeCatalog(null);
  assert.equal(c.length, 15);
  assert.deepEqual(c.map((g) => g.id), [...GAME_IDS]);
  assert.deepEqual(GAME_IDS, ['go', 'gomoku', 'mj-riichi', 'mj-sichuan', 'mj-guangdong', 'mj-tuidaohu', 'mj-hunan', 'mj-changsha', 'tanks', 'xiangqi', 'chess', 'holdem', 'blackjack', 'chinese-poker', 'tetris']);
  assert.ok(c.every((g) => g.ready === false && g.listed === false));
  const cats = new Set(c.map((g) => g.category));
  assert.deepEqual([...cats].sort(), ['arcade', 'board', 'cards', 'mahjong']);
});

test('服务端条目覆盖标题、席位与就绪状态，额外 ID 追加在末尾', () => {
  const c = mergeCatalog([
    { id: 'holdem', title: '德州', category: 'poker', minSeats: 2, maxSeats: 9, ready: true },
    { id: 'extra-game', title: '实验', minSeats: 1, maxSeats: 1, ready: true },
    { id: 'go', ready: 'yes' },
  ]);
  assert.equal(c.length, 16);
  const h = c.find((g) => g.id === 'holdem');
  assert.equal(h.title, '德州');
  assert.equal(h.maxSeats, 9);
  assert.equal(h.ready, true);
  assert.equal(h.category, 'cards');
  assert.equal(h.defaultSeats, 6);
  assert.equal(c[15].id, 'extra-game');
  assert.equal(c.find((g) => g.id === 'go').ready, false, 'ready 必须严格为 true');
});

test('坦克 4–6 席，非法席位回退到本地元数据', () => {
  const t = mergeCatalog([{ id: 'tanks', minSeats: 0, maxSeats: 'x', ready: true }]).find((g) => g.id === 'tanks');
  assert.deepEqual(seatRange(t), [4, 5, 6]);
  assert.equal(seatsLabel(t), '4–6 人');
  assert.equal(t.defaultSeats, 4);
});

test('类别别名归一', () => {
  assert.equal(normalizeCategory('麻将', 'x'), 'mahjong');
  assert.equal(normalizeCategory(undefined, 'mj-hunan'), 'mahjong');
  assert.equal(normalizeCategory('ARCADE', 'go'), 'arcade');
  assert.equal(normalizeCategory('unknown', 'chess'), 'board');
  assert.match(modesLabel({ minSeats: 1, maxSeats: 2 }), /单人/);
});
