// 牌面与麻将牌解析（纯函数）。四色牌组照顾色觉差异：黑桃黑、红桃红、方块蓝、梅花绿。

export const SUITS = Object.freeze({
  s: { symbol: '♠', name: '黑桃', tone: 'spade' },
  h: { symbol: '♥', name: '红桃', tone: 'heart' },
  d: { symbol: '♦', name: '方块', tone: 'diamond' },
  c: { symbol: '♣', name: '梅花', tone: 'club' },
});

const SUIT_ALIASES = {
  s: 's', spade: 's', spades: 's', '♠': 's', '♤': 's',
  h: 'h', heart: 'h', hearts: 'h', '♥': 'h', '♡': 'h',
  d: 'd', diamond: 'd', diamonds: 'd', '♦': 'd', '♢': 'd',
  c: 'c', club: 'c', clubs: 'c', '♣': 'c', '♧': 'c',
};

const RANKS = {
  2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9', 10: '10',
  T: '10', J: 'J', Q: 'Q', K: 'K', A: 'A', ACE: 'A', KING: 'K', QUEEN: 'Q', JACK: 'J', TEN: '10',
};

function buildCard(rank, suit) {
  const rk = RANKS[String(rank).trim().toUpperCase()];
  const sk = SUIT_ALIASES[String(suit).trim().toLowerCase()] || SUIT_ALIASES[String(suit).trim()];
  if (!rk || !sk) return null;
  const su = SUITS[sk];
  return {
    rank: rk,
    suit: sk,
    symbol: su.symbol,
    tone: su.tone,
    label: `${su.name} ${rk}`,
    code: `${rk === '10' ? 'T' : rk}${sk}`,
  };
}

export function parseCard(x) {
  if (x == null) return null;
  if (typeof x === 'object') {
    if (x.hidden || x.faceDown || x.back) return { hidden: true };
    const r = x.rank ?? x.r ?? x.value;
    const su = x.suit ?? x.s;
    if (r != null && su != null) return buildCard(r, su);
    if (typeof x.code === 'string') return parseCard(x.code);
    if (typeof x.card === 'string') return parseCard(x.card);
    return null;
  }
  if (typeof x !== 'string') return null;
  const t = x.trim();
  if (!t) return null;
  if (/^(\?\?|\?|xx|\*\*|back|hidden|##)$/i.test(t)) return { hidden: true };
  let m = t.match(/^(10|[2-9tjqka])\s*([shdc♠♤♥♡♦♢♣♧])$/i);
  if (m) return buildCard(m[1], m[2]);
  m = t.match(/^([♠♤♥♡♦♢♣♧])\s*(10|[2-9tjqka])$/i);
  if (m) return buildCard(m[2], m[1]);
  return null;
}

export function isCardLike(x) {
  const c = parseCard(x);
  return Boolean(c);
}

const NUM_CN = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const HONORS = ['东', '南', '西', '北', '白', '发', '中'];
const HONOR_LABEL = { 东: '东风', 南: '南风', 西: '西风', 北: '北风', 白: '白板', 发: '发财', 中: '红中' };
const TILE_SUITS = {
  m: { name: '万', tone: 'man' },
  p: { name: '筒', tone: 'pin' },
  s: { name: '条', tone: 'sou' },
};
const CN_SUIT = { 万: 'm', 筒: 'p', 饼: 'p', 条: 's', 索: 's' };
const FLOWERS = new Set(['梅', '兰', '竹', '菊', '春', '夏', '秋', '冬']);

function suitTile(n, s, code) {
  const num = n === 0 ? 5 : n;
  const su = TILE_SUITS[s];
  return {
    kind: 'suit', suit: s, num, red: n === 0,
    top: NUM_CN[num], bottom: su.name, tone: su.tone,
    label: `${n === 0 ? '赤' : ''}${NUM_CN[num]}${su.name}`,
    code,
  };
}

function honorTile(name, code) {
  const idx = HONORS.indexOf(name);
  const tone = name === '中' ? 'dragon-red' : name === '发' ? 'dragon-green' : name === '白' ? 'dragon-white' : 'wind';
  return { kind: 'honor', top: name, bottom: '', tone, label: HONOR_LABEL[name] || name, code: code || `${idx + 1}z` };
}

export function parseTile(x) {
  if (x == null) return null;
  if (typeof x === 'object') {
    if (x.hidden || x.back) return { hidden: true };
    if (typeof x.code === 'string') return parseTile(x.code);
    if (typeof x.tile === 'string') return parseTile(x.tile);
    if (x.suit != null && x.rank != null) return parseTile(`${x.rank}${String(x.suit)[0]}`);
    return null;
  }
  if (typeof x !== 'string') return null;
  const t = x.trim();
  if (!t) return null;
  if (/^(\?|\?\?|back|hidden|xx)$/i.test(t)) return { hidden: true };
  let m = t.match(/^([0-9])([mps])$/i);
  if (m) return suitTile(Number(m[1]), m[2].toLowerCase(), t);
  m = t.match(/^([1-7])z$/i);
  if (m) return honorTile(HONORS[Number(m[1]) - 1], t);
  m = t.match(/^([一二三四五六七八九])([万筒饼条索])$/);
  if (m) return suitTile(NUM_CN.indexOf(m[1]), CN_SUIT[m[2]], t);
  const norm = t === '東' ? '东' : t === '發' ? '发' : t === '红中' ? '中' : t === '白板' ? '白' : t === '发财' ? '发' : t.replace(/风$/, '');
  if (HONORS.includes(norm)) return honorTile(norm, t);
  if (FLOWERS.has(t)) return { kind: 'flower', top: t, bottom: '花', tone: 'flower', label: `花牌 ${t}`, code: t };
  return null;
}

/** 按游戏类别解析手牌元素：麻将优先当作牌张，其他优先当作扑克。 */
export function parseHandItem(x, category) {
  const tryTile = () => { const t = parseTile(x); return t ? (t.hidden ? { type: 'hidden', raw: x } : { type: 'tile', tile: t, raw: x }) : null; };
  const tryCard = () => { const c = parseCard(x); return c ? (c.hidden ? { type: 'hidden', raw: x } : { type: 'card', card: c, raw: x }) : null; };
  const first = category === 'mahjong' ? tryTile() || tryCard() : tryCard() || tryTile();
  if (first) return first;
  if (x != null && typeof x === 'object') {
    const label = x.label ?? x.name ?? x.id ?? JSON.stringify(x);
    return { type: 'text', text: String(label).slice(0, 24), raw: x };
  }
  return { type: 'text', text: String(x ?? '').slice(0, 24), raw: x };
}
