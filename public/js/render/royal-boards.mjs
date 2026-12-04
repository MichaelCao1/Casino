// 经典棋盘专用渲染器：中国象棋（真 9x10 交叉点 SVG 棋盘 + 楚河汉界 + 九宫斜线 + 十字星标 + 坐标）
// 与国际象棋（8x8 坐标棋盘 + 高对比 SVG 矢量棋子 + 拖拽走子 + 四子升变弹窗 + 末手/将军高亮 + 吃子区）。
import { h, s, setChildren } from '../dom.mjs';
import { normalizeGrid } from '../models/grid.mjs';
import { cleanSeatText, isTurnMessage } from '../models/common.mjs';
import { moveSquares, labelOf } from '../actions.mjs';
import { genericDock } from './dock.mjs';

const CHESS_FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const XQ_RED_FILES = ['九', '八', '七', '六', '五', '四', '三', '二', '一'];
const XQ_BLACK_FILES = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

const CHESS_NAME = { p: '兵', n: '马', b: '象', r: '车', q: '后', k: '王' };
const CHESS_VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const CHESS_PROMO_ORDER = ['q', 'r', 'b', 'n'];

const XQ_LABEL = {
  K: '帥', A: '仕', B: '相', N: '傌', R: '俥', C: '炮', P: '兵',
  k: '將', a: '士', b: '象', n: '馬', r: '車', c: '砲', p: '卒',
};

// 高清晰度矢量国际象棋棋子轮廓（viewBox 0 0 45 45）
const CHESS_PATHS = {
  p: 'M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z',
  r: 'M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5l-3 3v12.5l3 2.5H11l3-2.5V17l-3-3z',
  n: 'M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.042-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4.003 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.994-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.992 2.5-3c1 0 1 3 1 3',
  b: 'M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.35.49-2.32.47-3-.5 1.35-1.46 3-2 3-2zM15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2zM22.5 8a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  q: 'M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26zM9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z',
  k: 'M22.5 11.63V6M20 8h5M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z',
};

function chessPieceSvg(color, type) {
  const isWhite = color === 'w';
  return s('svg', { class: ['rb-chess-svg', isWhite ? 'is-white' : 'is-black'], viewBox: '0 0 45 45', 'aria-hidden': 'true' },
    s('path', {
      d: CHESS_PATHS[type] || CHESS_PATHS.p,
      fill: isWhite ? '#fffdf5' : '#1b1714',
      stroke: isWhite ? '#201812' : '#f2e8d2',
      'stroke-width': isWhite ? '1.8' : '1.4',
      'stroke-linejoin': 'round',
      'stroke-linecap': 'round',
    }));
}

function decodeChessCell(cell) {
  if (!cell) return null;
  if (typeof cell === 'object') {
    const type = String(cell.type ?? cell.piece ?? '').toLowerCase();
    const color = String(cell.color ?? cell.side ?? '').toLowerCase().startsWith('w') ? 'w' : 'b';
    if (!CHESS_NAME[type]) return null;
    return { color, type, label: `${color === 'w' ? '白' : '黑'}${CHESS_NAME[type]}` };
  }
  if (typeof cell === 'string') {
    const t = cell.trim();
    if (!t || t === '.' || t === ' ') return null;
    if (/^[wb][pnbrqk]$/i.test(t)) {
      const color = t[0].toLowerCase();
      const type = t[1].toLowerCase();
      return { color, type, label: `${color === 'w' ? '白' : '黑'}${CHESS_NAME[type]}` };
    }
    if (/^[PNBRQKpnbrqk]$/.test(t)) {
      const color = t === t.toUpperCase() ? 'w' : 'b';
      const type = t.toLowerCase();
      return { color, type, label: `${color === 'w' ? '白' : '黑'}${CHESS_NAME[type]}` };
    }
  }
  return null;
}

function decodeXiangqiCell(cell) {
  if (!cell) return null;
  if (typeof cell === 'object') {
    const sideRaw = String(cell.side ?? cell.color ?? '').toLowerCase();
    const side = sideRaw.startsWith('r') || sideRaw === 'w' ? 'red' : sideRaw.startsWith('b') ? 'black' : null;
    const text = cell.label ?? cell.hanzi ?? cell.name ?? XQ_LABEL[cell.code ?? cell.piece] ?? null;
    const code = String(cell.code ?? cell.piece ?? cell.type ?? '');
    if (!side && !text) return null;
    return {
      side: side || (code && code === code.toUpperCase() ? 'red' : 'black'),
      text: text || XQ_LABEL[code] || code,
      isKing: code.toLowerCase() === 'k' || text === '帥' || text === '將' || text === '帅' || text === '将',
    };
  }
  if (typeof cell === 'string') {
    const t = cell.trim();
    if (!t || t === '.' || t === ' ') return null;
    if (XQ_LABEL[t]) {
      return {
        side: t === t.toUpperCase() ? 'red' : 'black',
        text: XQ_LABEL[t],
        isKing: t.toLowerCase() === 'k',
      };
    }
  }
  return null;
}

function parseSquare(sq, rows) {
  if (!sq) return null;
  if (typeof sq === 'object') {
    if (Number.isInteger(sq.row) && Number.isInteger(sq.col)) return { r: sq.row, c: sq.col };
    if (Number.isInteger(sq.r) && Number.isInteger(sq.c)) return { r: sq.r, c: sq.c };
    return null;
  }
  if (typeof sq === 'string') {
    const m = /^([a-i])(\d{1,2})$/i.exec(sq.trim());
    if (!m) return null;
    const c = m[1].toLowerCase().charCodeAt(0) - 97;
    const rank = Number(m[2]);
    const r = rows === 10 ? 9 - rank : rows - rank;
    return r >= 0 && r < rows ? { r, c } : null;
  }
  return null;
}

function buildMoveIndex(legal, rows, cols) {
  const byFrom = new Map();
  const mappedIds = new Set();
  for (const a of legal || []) {
    const mv = moveSquares(a, rows, cols);
    if (!mv) continue;
    mappedIds.add(a.id);
    const fk = `${mv.from.r},${mv.from.c}`;
    if (!byFrom.has(fk)) byFrom.set(fk, []);
    byFrom.get(fk).push({ a, mv });
  }
  return { byFrom, mappedIds };
}

/* ==========================================================================
   国际象棋渲染器 (8x8 + 坐标 + 拖拽 + 四子升变弹窗 + 吃子区 + 末手/将军高亮)
   ========================================================================== */

function renderChess(el, ctx) {
  const st = ctx.state;
  const v = ctx.view && typeof ctx.view === 'object' ? ctx.view : {};
  const g = normalizeGrid(v.board ?? v.grid);
  if (!g || g.rows !== 8 || g.cols !== 8) {
    setChildren(el, h('p', { class: 'muted' }, '等待国际象棋局面…'));
    return;
  }
  st.rbEl = el;
  st.ctx = ctx;
  const live = ctx.interactive !== false && !ctx.busy;
  const { byFrom, mappedIds } = buildMoveIndex(ctx.legal, 8, 8);
  st.mappedIds = mappedIds;

  const myColor = v.myColor ?? (v.colorSeats ? (v.colorSeats.b === ctx.mySeat ? 'b' : 'w') : (ctx.mySeat === 1 ? 'b' : 'w'));
  const flipped = Boolean(st.flipOverride != null ? st.flipOverride : myColor === 'b');

  if (st.sel && !byFrom.has(`${st.sel.r},${st.sel.c}`)) st.sel = null;
  if (st.promo && (!st.sel || !byFrom.has(`${st.sel.r},${st.sel.c}`))) st.promo = null;

  const destMap = new Map();
  if (st.sel) {
    for (const item of byFrom.get(`${st.sel.r},${st.sel.c}`) || []) {
      const tk = `${item.mv.to.r},${item.mv.to.c}`;
      if (!destMap.has(tk)) destMap.set(tk, []);
      destMap.get(tk).push(item);
    }
  }

  const lastFrom = parseSquare(v.lastMove?.from, 8);
  const lastTo = parseSquare(v.lastMove?.to, 8);
  const inCheckColor = v.inCheck === true ? (v.turnColor || (v.turn === v.colorSeats?.b ? 'b' : 'w'))
    : (v.inCheck && typeof v.inCheck === 'object' ? (v.inCheck.w ? 'w' : v.inCheck.b ? 'b' : null) : null);

  const rerender = () => {
    renderChess(el, ctx);
    const dockEl = el.closest('.match')?.querySelector('.dock');
    if (dockEl) dockRoyal(dockEl, ctx);
  };

  const commitMove = (r, c) => {
    const tk = `${r},${c}`;
    const cands = destMap.get(tk);
    if (!cands || !cands.length) return false;
    if (cands.length === 1) {
      st.sel = null;
      st.promo = null;
      ctx.act(cands[0].a.id);
      return true;
    }
    const promos = cands.filter((x) => x.mv.promo);
    if (promos.length > 1) {
      st.promo = { r, c, options: promos };
      rerender();
      return true;
    }
    st.sel = null;
    st.promo = null;
    ctx.act(cands[0].a.id);
    return true;
  };

  const onSquareClick = (r, c) => {
    if (!live) return;
    if (st.promo) { st.promo = null; rerender(); return; }
    const k = `${r},${c}`;
    if (destMap.has(k)) { commitMove(r, c); return; }
    if (byFrom.has(k)) {
      st.sel = st.sel && st.sel.r === r && st.sel.c === c ? null : { r, c };
      rerender();
      return;
    }
    if (st.sel) { st.sel = null; rerender(); }
  };

  const rowOrder = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
  const colOrder = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];

  const boardGrid = h('div', { class: ['rb-chess-grid', live && 'is-live'], role: 'grid', 'aria-label': '国际象棋棋盘' });

  for (const r of rowOrder) {
    const rowEl = h('div', { class: 'rb-chess-row', role: 'row' });
    for (const c of colOrder) {
      const piece = decodeChessCell(g.cells[r][c]);
      const k = `${r},${c}`;
      const isDark = (r + c) % 2 === 1;
      const isSel = st.sel && st.sel.r === r && st.sel.c === c;
      const isFrom = byFrom.has(k);
      const isDest = destMap.has(k);
      const isLast = (lastFrom && lastFrom.r === r && lastFrom.c === c) || (lastTo && lastTo.r === r && lastTo.c === c);
      const isKingCheck = Boolean(inCheckColor && piece && piece.type === 'k' && piece.color === inCheckColor);
      const showRank = c === colOrder[0];
      const showFile = r === rowOrder[rowOrder.length - 1];
      const sqName = `${CHESS_FILES[c]}${8 - r}`;

      const btn = h('button', {
        type: 'button',
        role: 'gridcell',
        class: [
          'rb-sq', isDark ? 'is-dark' : 'is-light',
          isLast && 'is-last', isSel && 'is-sel', isFrom && live && 'is-from',
          isDest && 'is-dest', isDest && piece && 'is-capture', isKingCheck && 'is-check',
        ],
        draggable: Boolean(live && isFrom && piece),
        'aria-label': `${sqName} ${piece ? piece.label : '空'}${isDest ? '，可走到此处' : isFrom ? '，可选中' : ''}`,
        onClick: () => onSquareClick(r, c),
        onDragstart: (e) => {
          if (!live || !isFrom) { e.preventDefault(); return; }
          st.sel = { r, c };
          st.promo = null;
          e.dataTransfer?.setData('text/plain', k);
        },
        onDragover: (e) => { if (live) e.preventDefault(); },
        onDrop: (e) => {
          e.preventDefault();
          if (!live) return;
          const fromKey = e.dataTransfer?.getData('text/plain');
          if (!fromKey || !byFrom.has(fromKey)) return;
          const [fr, fc] = fromKey.split(',').map(Number);
          const list = (byFrom.get(fromKey) || []).filter((x) => x.mv.to.r === r && x.mv.to.c === c);
          if (!list.length) return;
          if (list.length === 1) { st.sel = null; ctx.act(list[0].a.id); return; }
          st.sel = { r: fr, c: fc };
          st.promo = { r, c, options: list };
          rerender();
        },
      },
      showRank ? h('span', { class: 'rb-coord-rank', 'aria-hidden': 'true' }, String(8 - r)) : null,
      showFile ? h('span', { class: 'rb-coord-file', 'aria-hidden': 'true' }, CHESS_FILES[c]) : null,
      piece ? chessPieceSvg(piece.color, piece.type) : null);
      rowEl.append(btn);
    }
    boardGrid.append(rowEl);
  }

  let promoOverlay = null;
  if (st.promo) {
    const color = myColor || 'w';
    const sorted = [...st.promo.options].sort((a, b) => CHESS_PROMO_ORDER.indexOf(a.mv.promo) - CHESS_PROMO_ORDER.indexOf(b.mv.promo));
    promoOverlay = h('div', { class: 'rb-promo-bar', role: 'dialog', 'aria-label': '选择兵升变棋子' },
      h('span', { class: 'rb-promo-title' }, '选择升变：'),
      ...sorted.map((item) => h('button', {
        type: 'button', class: 'btn btn-primary rb-promo-btn',
        onClick: () => { st.sel = null; st.promo = null; ctx.act(item.a.id); },
      }, chessPieceSvg(color, item.mv.promo), h('span', null, CHESS_NAME[item.mv.promo] || item.mv.promo))),
      h('button', { type: 'button', class: 'btn btn-quiet btn-sm', onClick: () => { st.promo = null; rerender(); } }, '取消'));
  }

  // 吃子托盘与子力差
  const capW = Array.isArray(v.captured?.w) ? v.captured.w : [];
  const capB = Array.isArray(v.captured?.b) ? v.captured.b : [];
  const matDiff = Number.isFinite(v.material?.diff)
    ? v.material.diff
    : capW.reduce((a, p) => a + (CHESS_VAL[p] || 0), 0) - capB.reduce((a, p) => a + (CHESS_VAL[p] || 0), 0);

  const tray = (color, caps, adv) => (!caps.length && adv <= 0 ? null : h('div', { class: 'rb-tray' },
    h('span', { class: 'rb-tray-who' }, color === 'w' ? '白方吃子' : '黑方吃子'),
    h('span', { class: 'rb-tray-pieces' }, caps.map((p) => h('span', { class: 'rb-cap-chip', title: CHESS_NAME[p] || p }, CHESS_NAME[p] || p))),
    adv > 0 ? h('span', { class: 'rb-mat-adv' }, `+${adv}`) : null));

  const topColor = flipped ? 'w' : 'b';
  const botColor = flipped ? 'b' : 'w';
  const cleanMsg = v.message && typeof v.message === 'string' && !isTurnMessage(v.message) ? cleanSeatText(v.message, ctx.snapshot) : null;
  const toolbar = h('div', { class: 'rb-toolbar' },
    h('span', { class: 'rb-meta' }, [
      v.fullmoveNumber != null ? `第 ${v.fullmoveNumber} 回合` : null,
      inCheckColor ? `${inCheckColor === 'w' ? '白方' : '黑方'}被将军` : null,
      cleanMsg,
    ].filter(Boolean).join(' · ')),
    h('button', {
      type: 'button', class: 'btn btn-quiet btn-sm',
      onClick: () => { st.flipOverride = !flipped; rerender(); },
    }, '翻转视角'));

  setChildren(el, h('div', { class: 'rb-wrap rb-chess-wrap' },
    toolbar,
    tray(topColor, topColor === 'w' ? capW : capB, topColor === 'w' ? matDiff : -matDiff),
    h('div', { class: 'rb-board-frame' }, boardGrid, promoOverlay),
    tray(botColor, botColor === 'w' ? capW : capB, botColor === 'w' ? matDiff : -matDiff)));
}

/* ==========================================================================
   中国象棋渲染器 (真 9x10 交叉点 SVG 棋盘 + 楚河汉界 + 九宫格 + 十字星标)
   ========================================================================== */

const XQ_STARS = [
  [2, 1], [2, 7], [7, 1], [7, 7],
  [3, 0], [3, 2], [3, 4], [3, 6], [3, 8],
  [6, 0], [6, 2], [6, 4], [6, 6], [6, 8],
];

function starMarkPaths(cx, cy, col) {
  const g = 1.6;
  const l = 3.2;
  const parts = [];
  const add = (sx, sy) => {
    parts.push(`M${cx + sx * g} ${cy + sy * (g + l)} V${cy + sy * g} H${cx + sx * (g + l)}`);
  };
  if (col > 0) { add(-1, -1); add(-1, 1); }
  if (col < 8) { add(1, -1); add(1, 1); }
  return parts.join(' ');
}

function renderXiangqi(el, ctx) {
  const st = ctx.state;
  const v = ctx.view && typeof ctx.view === 'object' ? ctx.view : {};
  const g = normalizeGrid(v.grid ?? v.board);
  if (!g || g.rows !== 10 || g.cols !== 9) {
    setChildren(el, h('p', { class: 'muted' }, '等待中国象棋局面…'));
    return;
  }
  st.rbEl = el;
  st.ctx = ctx;
  const live = ctx.interactive !== false && !ctx.busy;
  const { byFrom, mappedIds } = buildMoveIndex(ctx.legal, 10, 9);
  st.mappedIds = mappedIds;

  const mySide = v.perspective === 'black' ? 'black' : 'red';
  const flipped = Boolean(st.flipOverride != null ? st.flipOverride : mySide === 'black');

  if (st.sel && !byFrom.has(`${st.sel.r},${st.sel.c}`)) st.sel = null;
  const destMap = new Map();
  if (st.sel) {
    for (const item of byFrom.get(`${st.sel.r},${st.sel.c}`) || []) {
      destMap.set(`${item.mv.to.r},${item.mv.to.c}`, item.a);
    }
  }

  const lastFrom = parseSquare(v.lastMove?.from, 10);
  const lastTo = parseSquare(v.lastMove?.to, 10);
  const redCheck = Boolean(v.inCheck?.red);
  const blackCheck = Boolean(v.inCheck?.black);

  const rerender = () => {
    renderXiangqi(el, ctx);
    const dockEl = el.closest('.match')?.querySelector('.dock');
    if (dockEl) dockRoyal(dockEl, ctx);
  };

  const onPointClick = (r, c) => {
    if (!live) return;
    const k = `${r},${c}`;
    if (destMap.has(k)) { st.sel = null; ctx.act(destMap.get(k).id); return; }
    if (byFrom.has(k)) {
      st.sel = st.sel && st.sel.r === r && st.sel.c === c ? null : { r, c };
      rerender();
      return;
    }
    if (st.sel) { st.sel = null; rerender(); }
  };

  const CELL = 20;
  const MX = 20;
  const MY = 24;
  const W = 8 * CELL + 2 * MX;
  const H = 9 * CELL + 2 * MY;
  const vx = (c) => MX + (flipped ? 8 - c : c) * CELL;
  const vy = (r) => MY + (flipped ? 9 - r : r) * CELL;

  const lines = [];
  // 外框双线
  lines.push(s('rect', { x: MX - 2.4, y: MY - 2.4, width: 8 * CELL + 4.8, height: 9 * CELL + 4.8, class: 'xq-outer' }));
  // 10 条横线
  for (let r = 0; r < 10; r++) {
    lines.push(s('line', { x1: MX, y1: MY + r * CELL, x2: MX + 8 * CELL, y2: MY + r * CELL, class: 'xq-line' }));
  }
  // 9 条纵线（中间 7 条在河界 r=4..5 断开）
  for (let c = 0; c < 9; c++) {
    const x = MX + c * CELL;
    if (c === 0 || c === 8) {
      lines.push(s('line', { x1: x, y1: MY, x2: x, y2: MY + 9 * CELL, class: 'xq-line' }));
    } else {
      lines.push(s('line', { x1: x, y1: MY, x2: x, y2: MY + 4 * CELL, class: 'xq-line' }));
      lines.push(s('line', { x1: x, y1: MY + 5 * CELL, x2: x, y2: MY + 9 * CELL, class: 'xq-line' }));
    }
  }
  // 上下九宫斜线
  lines.push(
    s('line', { x1: MX + 3 * CELL, y1: MY, x2: MX + 5 * CELL, y2: MY + 2 * CELL, class: 'xq-palace' }),
    s('line', { x1: MX + 5 * CELL, y1: MY, x2: MX + 3 * CELL, y2: MY + 2 * CELL, class: 'xq-palace' }),
    s('line', { x1: MX + 3 * CELL, y1: MY + 7 * CELL, x2: MX + 5 * CELL, y2: MY + 9 * CELL, class: 'xq-palace' }),
    s('line', { x1: MX + 5 * CELL, y1: MY + 7 * CELL, x2: MX + 3 * CELL, y2: MY + 9 * CELL, class: 'xq-palace' }),
  );
  // 兵/炮十字星
  for (const [sr, sc] of XQ_STARS) {
    lines.push(s('path', { d: starMarkPaths(MX + sc * CELL, MY + sr * CELL, sc), class: 'xq-star' }));
  }

  // 楚河汉界文字
  const riverY = MY + 4.5 * CELL + 3.4;
  const river = [
    s('text', { x: MX + 2 * CELL, y: riverY, class: 'xq-river', 'text-anchor': 'middle' }, flipped ? '漢 界' : '楚 河'),
    s('text', { x: MX + 6 * CELL, y: riverY, class: 'xq-river', 'text-anchor': 'middle' }, flipped ? '楚 河' : '漢 界'),
  ];

  // 上下纵线坐标
  const coords = [];
  for (let c = 0; c < 9; c++) {
    const x = MX + c * CELL;
    coords.push(s('text', { x, y: MY - 11, class: 'xq-coord', 'text-anchor': 'middle' }, flipped ? XQ_RED_FILES[8 - c] : XQ_BLACK_FILES[c]));
    coords.push(s('text', { x, y: MY + 9 * CELL + 15, class: 'xq-coord', 'text-anchor': 'middle' }, flipped ? XQ_BLACK_FILES[8 - c] : XQ_RED_FILES[c]));
  }

  // 上一步起止标记
  const marks = [];
  for (const pt of [lastFrom, lastTo]) {
    if (!pt) continue;
    marks.push(s('rect', {
      x: vx(pt.c) - 9.2, y: vy(pt.r) - 9.2, width: 18.4, height: 18.4, rx: 3, class: 'xq-last',
    }));
  }

  // 棋子与落点交互层
  const pieces = [];
  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 9; c++) {
      const cx = vx(c);
      const cy = vy(r);
      const k = `${r},${c}`;
      const p = decodeXiangqiCell(g.cells[r][c]);
      const isFrom = byFrom.has(k);
      const isDest = destMap.has(k);
      const isSel = st.sel && st.sel.r === r && st.sel.c === c;
      const isCheckedKing = Boolean(p && p.isKing && ((p.side === 'red' && redCheck) || (p.side === 'black' && blackCheck)));

      const grp = s('g', {
        class: [
          'xq-pt', p && `side-${p.side}`,
          isFrom && live && 'is-from', isSel && 'is-sel', isDest && 'is-dest', isCheckedKing && 'is-check',
        ].filter(Boolean).join(' '),
        tabindex: (live && (isFrom || isDest)) ? 0 : null,
        role: (live && (isFrom || isDest)) ? 'button' : null,
        'aria-label': `${p ? (p.side === 'red' ? '红' : '黑') + p.text : '交叉点'} (${r + 1},${c + 1})${isDest ? ' 可落子' : isFrom ? ' 可选中' : ''}`,
        onClick: () => onPointClick(r, c),
        onKeydown: (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPointClick(r, c); }
        },
      });

      // 透明热区确保交叉点极易点击
      grp.append(s('circle', { cx, cy, r: 9.6, fill: 'transparent' }));

      if (p) {
        if (isCheckedKing) grp.append(s('circle', { cx, cy, r: 9.8, class: 'xq-check-halo' }));
        grp.append(
          s('circle', { cx, cy: cy + 0.8, r: 8.6, class: 'xq-piece-shadow' }),
          s('circle', { cx, cy, r: 8.6, class: 'xq-piece-disc' }),
          s('circle', { cx, cy, r: 7.1, class: 'xq-piece-ring' }),
          s('text', { x: cx, y: cy + 3.4, class: 'xq-piece-text', 'text-anchor': 'middle' }, p.text),
        );
        if (isDest) grp.append(s('circle', { cx, cy, r: 9.1, class: 'xq-cap-ring' }));
      } else if (isDest) {
        grp.append(s('circle', { cx, cy, r: 3.6, class: 'xq-dest-dot' }));
      }
      if (isSel) grp.append(s('circle', { cx, cy, r: 9.4, class: 'xq-sel-ring' }));
      pieces.push(grp);
    }
  }

  const svg = s('svg', {
    class: ['xq-svg', live && 'is-live'],
    viewBox: `0 0 ${W} ${H}`,
    role: 'img',
    'aria-label': '中国象棋 9×10 交叉点棋盘',
  }, s('rect', { x: 0, y: 0, width: W, height: H, rx: 6, class: 'xq-wood' }), ...lines, ...river, ...coords, ...marks, ...pieces);

  const capRed = Array.isArray(v.capturedBy?.red) ? v.capturedBy.red : [];
  const capBlack = Array.isArray(v.capturedBy?.black) ? v.capturedBy.black : [];
  const capText = (x) => (typeof x === 'object' ? (x.label ?? x.hanzi ?? XQ_LABEL[x.code ?? x.piece] ?? '') : (XQ_LABEL[x] ?? String(x)));
  const tray = (title, items) => (!items.length ? null : h('div', { class: 'rb-tray' },
    h('span', { class: 'rb-tray-who' }, title),
    h('span', { class: 'rb-tray-pieces' }, items.map((x) => h('span', { class: 'rb-cap-chip' }, capText(x))))));

  const cleanMsg = v.message && typeof v.message === 'string' && !isTurnMessage(v.message) ? cleanSeatText(v.message, ctx.snapshot) : null;
  const toolbar = h('div', { class: 'rb-toolbar' },
    h('span', { class: 'rb-meta' }, [
      v.fullMove != null ? `第 ${v.fullMove} 回合` : null,
      redCheck ? '红方被将军' : blackCheck ? '黑方被将军' : null,
      v.longCheckWarning ? '长将警告：须变着' : null,
      cleanMsg,
    ].filter(Boolean).join(' · ')),
    h('button', {
      type: 'button', class: 'btn btn-quiet btn-sm',
      onClick: () => { st.flipOverride = !flipped; rerender(); },
    }, '翻转视角'));

  setChildren(el, h('div', { class: 'rb-wrap rb-xq-wrap' },
    toolbar,
    tray(flipped ? '红方吃子' : '黑方吃子', flipped ? capRed : capBlack),
    h('div', { class: 'rb-board-frame' }, svg),
    tray(flipped ? '黑方吃子' : '红方吃子', flipped ? capBlack : capRed)));
}

function dockRoyal(el, ctx) {
  const mapped = ctx.state.mappedIds || new Set();
  const extra = ctx.legal.filter((a) => !mapped.has(a.id));
  if (ctx.legal.length && mapped.size && !extra.length) {
    el.replaceChildren();
    el.dataset.empty = '1';
    return;
  }
  delete el.dataset.empty;
  genericDock(el, ctx, {
    exclude: mapped,
  });
}

export const renderers = Object.freeze({
  chess: { render: renderChess, dock: dockRoyal },
  xiangqi: { render: renderXiangqi, dock: dockRoyal },
});

export function rendererFor(id) {
  return renderers[id] || null;
}
