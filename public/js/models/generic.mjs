// 通用适配视图（纯函数）：把任意 observe() 结果拆成 消息 / 棋盘 / 手牌 / 表格 / 其他字段。
// 只依赖合同中的通用字段 kind、board、hand、table、message，其余字段按值类型自动归类。
import { normalizeGrid } from './grid.mjs';
import { parseHandItem } from '../cards.mjs';

export const KEY_LABELS = {
  pot: '底池', stack: '筹码', chips: '筹码', score: '得分', scores: '得分', points: '分数', dealer: '庄家',
  button: '按钮位', wall: '牌墙', wallCount: '牌墙余量', remaining: '剩余', round: '轮次', phase: '阶段',
  street: '阶段', stage: '阶段', turn: '回合', tick: '帧', level: '等级', lines: '消行', next: '下一块',
  hold: '暂存', queue: '预览', bet: '下注', total: '点数', value: '点数', hand: '手牌', hands: '各手牌',
  melds: '副露', discards: '弃牌', river: '牌河', dora: '宝牌指示', doraIndicators: '宝牌指示', riichi: '立直',
  wind: '场风', seatWind: '自风', honba: '本场', kyotaku: '供托', missing: '定缺', lack: '定缺', flowers: '花牌',
  exposed: '明牌', captures: '提子', komi: '贴目', check: '将军', inCheck: '被将军', moveNumber: '手数',
  move: '手数', fen: '局面 FEN', shoe: '牌靴', decks: '副数', penetration: '切牌位置', insurance: '保险',
  split: '分牌', doubled: '加倍', bust: '爆牌', front: '头墩', middle: '中墩', back: '尾墩', piles: '墩',
  gameOver: '终局', paused: '暂停', combo: '连击', speed: '速度', seat: '座位', players: '玩家', name: '名称',
  status: '状态', cards: '牌', tiles: '牌', result: '结果', winner: '胜者', draw: '和棋', side: '执方',
  color: '执色', toMove: '轮到', history: '记录', lastMove: '上一手', clock: '计时', time: '时间',
  deck: '牌堆', bag: '出块袋', garbage: '垃圾行', height: '高度', width: '宽度',
};

export function keyLabel(k) {
  return KEY_LABELS[k] ?? k;
}

const HAND_KEYS = ['melds', 'discards', 'river', 'dora', 'doraIndicators', 'flowers', 'exposed', 'dealer', 'hands', 'piles', 'front', 'middle', 'back', 'next', 'hold', 'queue'];

export function gridMode(game) {
  if (game === 'chess') return 'chess';
  if (game === 'xiangqi') return 'xiangqi';
  if (game === 'tetris') return 'blocks';
  if (game === 'go' || game === 'gomoku') return 'stones';
  return 'text';
}

const EMPTY_P = Object.freeze({ text: '', side: null, empty: true, label: '空' });
const EMPTY_TEXT = new Set(['', '.', '-', '_', ' ', '·', '0', 'empty', 'null']);
const CHESS_GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const CHESS_NAME = { k: '王', q: '后', r: '车', b: '象', n: '马', p: '兵' };
const XQ_RED = { k: '帅', a: '仕', b: '相', e: '相', n: '马', h: '马', r: '车', c: '炮', p: '兵' };
const XQ_BLACK = { k: '将', a: '士', b: '象', e: '象', n: '马', h: '马', r: '车', c: '炮', p: '卒' };
const XQ_RED_CHARS = new Set(['帅', '仕', '相', '兵', '俥', '傌', '炮']);
const XQ_BLACK_CHARS = new Set(['将', '士', '象', '卒', '車', '馬', '砲']);
const BLOCK_ORDER = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];
const XIANGQI_TYPES = { general: 'k', advisor: 'a', elephant: 'b', horse: 'n', chariot: 'r', cannon: 'c', soldier: 'p' };

function chessPiece(letter, side) {
  const l = letter.toLowerCase();
  return { text: CHESS_GLYPH[l], side, empty: false, label: `${side === 'white' ? '白' : '黑'}${CHESS_NAME[l]}` };
}

function xqPiece(letter, side) {
  const l = letter.toLowerCase();
  const text = side === 'red' ? XQ_RED[l] : XQ_BLACK[l];
  return { text, side, empty: false, label: `${side === 'red' ? '红' : '黑'}${text}` };
}

function blockKey(t) {
  const u = String(t).toUpperCase();
  if (BLOCK_ORDER.includes(u)) return u;
  if (/^[1-7]$/.test(u)) return BLOCK_ORDER[Number(u) - 1];
  if (u === '*' || u === 'GHOST') return 'ghost';
  return 'G';
}

function sideName(side) {
  if (side == null) return null;
  const s = String(side).toLowerCase();
  if (['w', 'white', '白', '0'].includes(s)) return 'white';
  if (['b', 'black', '黑', '1'].includes(s)) return 'black';
  if (['r', 'red', '红'].includes(s)) return 'red';
  return null;
}

export function pieceOf(mode, v) {
  if (v == null || v === '' || v === 0 || v === false) return EMPTY_P;
  if (typeof v === 'object') {
    const t = v.piece ?? v.type ?? v.kind ?? v.code ?? null;
    if (t == null) return EMPTY_P;
    const side = sideName(v.color ?? v.side ?? v.owner);
    if (mode === 'xiangqi' && side && Object.hasOwn(XIANGQI_TYPES, t)) {
      return xqPiece(XIANGQI_TYPES[t], side === 'white' ? 'red' : side);
    }
    const base = pieceOf(mode, String(t));
    if (side && !base.empty) {
      if (mode === 'chess' && /^[kqrbnp]$/i.test(String(t))) return chessPiece(String(t), side === 'red' ? 'white' : side);
      if (mode === 'xiangqi' && /^[kabenhrcp]$/i.test(String(t))) return xqPiece(String(t), side === 'red' || side === 'white' ? 'red' : 'black');
      return { ...base, side };
    }
    return base;
  }
  if (typeof v === 'number' && mode === 'blocks') return { text: '', block: blockKey(v), side: null, empty: false, label: `方块 ${v}` };
  const t = String(v).trim();
  if (EMPTY_TEXT.has(t.toLowerCase())) return EMPTY_P;
  if (mode === 'chess') {
    const m = t.match(/^([wb])([kqrbnp])$/i);
    if (m) return chessPiece(m[2], m[1].toLowerCase() === 'w' ? 'white' : 'black');
    if (/^[kqrbnp]$/i.test(t)) return chessPiece(t, t === t.toUpperCase() ? 'white' : 'black');
  }
  if (mode === 'xiangqi') {
    const m = t.match(/^([rb])([kabenhrcp])$/);
    if (m) return xqPiece(m[2], m[1] === 'r' ? 'red' : 'black');
    if (/^[kabenhrcp]$/i.test(t)) return xqPiece(t, t === t.toUpperCase() ? 'red' : 'black');
    if (XQ_RED_CHARS.has(t)) return { text: t, side: 'red', empty: false, label: `红${t}` };
    if (XQ_BLACK_CHARS.has(t)) return { text: t, side: 'black', empty: false, label: `黑${t}` };
  }
  if (mode === 'blocks') return { text: '', block: blockKey(t), side: null, empty: false, label: `方块 ${t}` };
  return { text: t.slice(0, 3), side: null, empty: false, label: t };
}

export function formatValue(v) {
  if (v == null) return '无';
  if (typeof v === 'boolean') return v ? '是' : '否';
  if (typeof v === 'number') return Number.isFinite(v) ? v.toLocaleString('zh-CN') : String(v);
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.length ? v.slice(0, 30).map(formatValue).join('、') : '无';
  try { return JSON.stringify(v).slice(0, 120); } catch { return String(v); }
}

function handArray(o) {
  if (!o || typeof o !== 'object') return null;
  for (const k of ['cards', 'hand', 'tiles']) if (Array.isArray(o[k])) return o[k];
  return null;
}

function itemsOf(arr, category) {
  return arr.slice(0, 40).map((x) => parseHandItem(x, category));
}

function addHandObject(list, label, o, category) {
  const notes = [];
  for (const k of ['total', 'value', 'points', 'bet', 'status', 'result']) {
    if (o[k] != null && typeof o[k] !== 'object') notes.push(`${keyLabel(k)} ${formatValue(o[k])}`);
  }
  list.push({ label, items: itemsOf(handArray(o), category), note: notes.join(' · ') });
}

function addHands(list, label, value, category) {
  if (value == null) return;
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) {
    list.push({ label, items: Array.from({ length: Math.min(value, 20) }, () => ({ type: 'hidden' })), note: `${value} 张` });
    return;
  }
  if (typeof value === 'string') {
    list.push({ label, items: value.trim().split(/[\s,]+/).filter(Boolean).map((x) => parseHandItem(x, category)) });
    return;
  }
  if (Array.isArray(value)) {
    if (value.length && value.every(Array.isArray)) {
      value.forEach((sub, i) => list.push({ label: `${label} ${i + 1}`, items: itemsOf(sub, category) }));
      return;
    }
    if (value.length && value.every((x) => x && typeof x === 'object' && handArray(x))) {
      value.forEach((o, i) => addHandObject(list, String(o.name ?? o.label ?? `${label} ${i + 1}`), o, category));
      return;
    }
    list.push({ label, items: itemsOf(value, category) });
    return;
  }
  if (typeof value === 'object') {
    if (handArray(value)) addHandObject(list, label, value, category);
    else {
      for (const [k, sub] of Object.entries(value)) {
        if (Array.isArray(sub)) list.push({ label: `${label} · ${keyLabel(k)}`, items: itemsOf(sub, category) });
      }
    }
  }
}

function looksLikeHand(v, category) {
  const isItem = (x) => parseHandItem(x, category).type !== 'text';
  if (Array.isArray(v)) {
    if (!v.length) return false;
    if (v.every(Array.isArray)) return v.some((sub) => sub.length) && v.every((sub) => sub.every(isItem));
    if (v.every((x) => x && typeof x === 'object' && handArray(x))) return true;
    return v.every(isItem);
  }
  if (v && typeof v === 'object') return Boolean(handArray(v));
  return false;
}

function isScalar(v) {
  return v == null || ['string', 'number', 'boolean'].includes(typeof v);
}

function collect(out, obj, category, skip) {
  for (const [k, val] of Object.entries(obj)) {
    if (skip.has(k) || val === undefined) continue;
    const label = keyLabel(k);
    if (isScalar(val)) {
      if (val === null) continue;
      out.table.push({ key: k, label, value: formatValue(val) });
    } else if (Array.isArray(val)) {
      if (!val.length) out.table.push({ key: k, label, value: '无' });
      else if (looksLikeHand(val, category)) addHands(out.hands, label, val, category);
      else if (val.every(isScalar)) out.table.push({ key: k, label, value: formatValue(val) });
      else if (val.every((x) => x && typeof x === 'object' && !Array.isArray(x))) {
        const cols = [];
        for (const row of val.slice(0, 30)) for (const ck of Object.keys(row)) if (!cols.includes(ck) && cols.length < 8) cols.push(ck);
        out.table.push({
          key: k, label,
          columns: cols.map((c) => ({ key: c, label: keyLabel(c) })),
          rows: val.slice(0, 30).map((row) => cols.map((c) => formatValue(row[c]))),
        });
      } else out.extra.push({ key: k, label, json: safeJson(val) });
    } else if (typeof val === 'object') {
      if (handArray(val)) addHands(out.hands, label, val, category);
      else {
        const entries = Object.entries(val);
        if (entries.length && entries.length <= 12 && entries.every(([, x]) => isScalar(x))) {
          out.table.push({ key: k, label, pairs: entries.map(([pk, pv]) => [keyLabel(pk), formatValue(pv)]) });
        } else out.extra.push({ key: k, label, json: safeJson(val) });
      }
    }
  }
}

function safeJson(v) {
  try {
    const t = JSON.stringify(v, null, 2);
    return t.length > 4000 ? `${t.slice(0, 4000)}\n…（已截断）` : t;
  } catch {
    return String(v);
  }
}

export function describeView(view, game, category) {
  const v = view && typeof view === 'object' && !Array.isArray(view) ? view : {};
  const out = { message: null, grid: null, mode: 'text', hands: [], table: [], extra: [] };
  const used = new Set(['kind', 'seat']);
  for (const k of ['message', 'prompt', 'status']) {
    if (typeof v[k] === 'string' && v[k]) {
      if (!out.message) out.message = v[k];
      used.add(k);
    }
  }
  const tbl = v.table && typeof v.table === 'object' && !Array.isArray(v.table) ? v.table : null;
  const boardSrc = v.board ?? v.grid ?? (tbl ? tbl.board : undefined);
  const boardIsCards = boardSrc != null && looksLikeHand(boardSrc, category);
  if (boardIsCards) {
    addHands(out.hands, '公共区', boardSrc, category);
    used.add('board');
    used.add('grid');
  }
  const grid = boardIsCards ? null : normalizeGrid(boardSrc);
  if (grid) {
    out.grid = grid;
    out.mode = gridMode(game);
    used.add('board');
    used.add('grid');
  }
  if ('hand' in v) {
    addHands(out.hands, '你的手牌', v.hand, category);
    used.add('hand');
  }
  for (const k of HAND_KEYS) {
    if (used.has(k) || !(k in v)) continue;
    if (looksLikeHand(v[k], category)) {
      addHands(out.hands, keyLabel(k), v[k], category);
      used.add(k);
    }
  }
  if (tbl) {
    used.add('table');
    collect(out, tbl, category, new Set(['board']));
  }
  collect(out, v, category, used);
  return out;
}
