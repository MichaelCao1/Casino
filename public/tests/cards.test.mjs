import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCard, parseTile, parseHandItem } from '../js/cards.mjs';

test('扑克牌解析：常见写法与四色花色', () => {
  const a = parseCard('As');
  assert.equal(a.rank, 'A');
  assert.equal(a.suit, 's');
  assert.equal(a.symbol, '♠');
  assert.equal(a.label, '黑桃 A');
  assert.equal(parseCard('Td').rank, '10');
  assert.equal(parseCard('10h').code, 'Th');
  assert.equal(parseCard('♣7').suit, 'c');
  assert.equal(parseCard({ rank: 'Q', suit: 'hearts' }).tone, 'heart');
  assert.equal(parseCard({ code: 'Kd' }).tone, 'diamond');
  assert.deepEqual(parseCard('??'), { hidden: true });
  assert.equal(parseCard('1m'), null);
  assert.equal(parseCard('zz'), null);
  assert.equal(parseCard(42), null);
});

test('麻将牌解析：数牌、赤五、字牌、中文写法与花牌', () => {
  const r = parseTile('0m');
  assert.equal(r.red, true);
  assert.equal(r.num, 5);
  assert.equal(r.label, '赤五万');
  assert.equal(parseTile('7z').top, '中');
  assert.equal(parseTile('5z').label, '白板');
  assert.equal(parseTile('一万').label, '一万');
  assert.equal(parseTile('九索').suit, 's');
  assert.equal(parseTile('東').top, '东');
  assert.equal(parseTile('梅').kind, 'flower');
  assert.equal(parseTile('As'), null);
});

test('同一写法按游戏类别区分扑克与麻将', () => {
  assert.equal(parseHandItem('5s', 'mahjong').type, 'tile');
  assert.equal(parseHandItem('5s', 'cards').type, 'card');
  assert.equal(parseHandItem('xx', 'cards').type, 'hidden');
  assert.equal(parseHandItem({ label: '摆墩' }, 'cards').type, 'text');
});
