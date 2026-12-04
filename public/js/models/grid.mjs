// 网格棋盘归一化（纯函数）：通用二维棋盘、围棋/五子棋交叉点棋子解码、坐标标注。
import { mapCellActions, parseCellText } from '../actions.mjs';
import { mySeatOf } from './common.mjs';

function chunk(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

export function normalizeGrid(board) {
  let rows = board;
  let width = null;
  if (board && typeof board === 'object' && !Array.isArray(board)) {
    rows = board.cells ?? board.grid ?? board.tiles ?? board.rows ?? board.board ?? null;
    width = Number.isInteger(board.width) ? board.width : Number.isInteger(board.cols) ? board.cols : null;
  }
  if (!Array.isArray(rows) || !rows.length) return null;
  if (rows.every((r) => typeof r === 'string')) {
    rows = rows.map((r) => (/\s/.test(r.trim()) ? r.trim().split(/\s+/) : [...r]));
  } else if (!rows.every(Array.isArray)) {
    if (rows.some(Array.isArray)) return null;
    if (width && rows.length % width === 0) rows = chunk(rows, width);
    else {
      const n = Math.round(Math.sqrt(rows.length));
      if (n >= 3 && n * n === rows.length) rows = chunk(rows, n);
      else return null;
    }
  }
  const cols = Math.max(...rows.map((r) => r.length));
  if (!cols) return null;
  return {
    rows: rows.length,
    cols,
    cells: rows.map((r) => Array.from({ length: cols }, (_, c) => (r[c] === undefined ? null : r[c]))),
  };
}

const EMPTY = new Set(['', '.', '+', '-', '_', ' ', 'empty', 'none', 'null', '·', '0']);

export function decodeStoneText(s) {
  const t = String(s).trim().toLowerCase();
  if (EMPTY.has(t)) return null;
  if (['b', 'x', 'black', '●', '黑', 'b1'].includes(t)) return 'b';
  if (['w', 'o', 'white', '○', '白', 'w1'].includes(t)) return 'w';
  if (t === '1') return 'b';
  if (t === '2') return 'w';
  return null;
}

/** 根据整盘取值推断编码：含 -1 则 -1 为空、0/1 为座位；含 2 则 0 空、1 黑 2 白；有 null 则数字为座位。 */
export function stoneDecoder(cells) {
  const nums = new Set();
  let nullish = false;
  for (const row of cells) {
    for (const v of row) {
      if (v == null || v === '') nullish = true;
      else if (typeof v === 'number') nums.add(v);
    }
  }
  let mode = 'one';
  if (nums.has(-1)) mode = 'neg';
  else if (nums.has(2)) mode = 'one';
  else if (nullish) mode = 'seat';
  return (v) => {
    if (v == null || typeof v === 'boolean') return null;
    if (typeof v === 'number') {
      if (mode === 'neg' || mode === 'seat') return v === 0 ? 'b' : v === 1 ? 'w' : null;
      return v === 1 ? 'b' : v === 2 ? 'w' : null;
    }
    if (typeof v === 'object') {
      if (v.color != null) return decodeStoneText(v.color);
      const seat = Number.isInteger(v.seat) ? v.seat : Number.isInteger(v.owner) ? v.owner : null;
      if (seat != null) return seat === 0 ? 'b' : seat === 1 ? 'w' : null;
      return null;
    }
    return decodeStoneText(v);
  };
}

export function pointOf(v, rows, cols) {
  if (v == null) return null;
  const ok = (r, c) => (Number.isInteger(r) && Number.isInteger(c) && r >= 0 && c >= 0 && r < rows && c < cols ? { r, c } : null);
  if (Array.isArray(v) && v.length >= 2 && Number.isInteger(v[0]) && Number.isInteger(v[1])) return ok(v[0], v[1]);
  if (typeof v === 'object') {
    if (Number.isInteger(v.row) && Number.isInteger(v.col)) return ok(v.row, v.col);
    if (Number.isInteger(v.r) && Number.isInteger(v.c)) return ok(v.r, v.c);
    if (Number.isInteger(v.x) && Number.isInteger(v.y)) return ok(v.y, v.x);
    return null;
  }
  if (typeof v === 'string') return parseCellText(v, rows, cols);
  return null;
}

export function colLabel(c, skipI = false) {
  let code = 65 + c;
  if (skipI && c >= 8) code += 1;
  return String.fromCharCode(code);
}

export function rowLabel(r, rows) {
  return String(rows - r);
}

export function coordName(m, r, c) {
  return `${colLabel(c, m.skipI)}${rowLabel(r, m.rows)}`;
}

export function normalizeIntersection(view, snapshot, legal, game) {
  const v = view && typeof view === 'object' ? view : {};
  const table = v.table && typeof v.table === 'object' ? v.table : {};
  const g = normalizeGrid(v.board ?? v.grid ?? v.stones ?? table.board);
  if (!g || g.rows < 5 || g.cols < 5) return null;
  const dec = stoneDecoder(g.cells);
  const stones = g.cells.map((row) => row.map(dec));
  const skipI = game === 'go';
  const last = pointOf(v.last ?? v.lastMove ?? v.lastPlaced ?? v.recent ?? table.lastMove, g.rows, g.cols);
  const lineRaw = v.winLine ?? v.line ?? v.winningLine ?? v.five ?? table.winLine;
  const winLine = Array.isArray(lineRaw) ? lineRaw.map((p) => pointOf(p, g.rows, g.cols)).filter(Boolean) : [];
  const { cells, rest } = mapCellActions(legal, g.rows, g.cols, { skipI });
  const me = mySeatOf(snapshot);
  const colorRaw = v.color ?? v.myColor ?? v.stone ?? null;
  const myColor = (colorRaw != null ? decodeStoneText(colorRaw) : null) ?? (me === 0 ? 'b' : me === 1 ? 'w' : null);
  let count = 0;
  for (const row of stones) for (const x of row) if (x) count++;
  return {
    rows: g.rows,
    cols: g.cols,
    stones,
    count,
    last,
    winLine,
    cells,
    rest,
    skipI,
    myColor,
    captures: v.captures ?? v.prisoners ?? table.captures ?? null,
    komi: v.komi ?? table.komi ?? null,
    moveNumber: v.moveNumber ?? v.move ?? null,
  };
}
