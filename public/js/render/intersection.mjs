// 交叉点棋盘（五子棋、围棋）：SVG 棋盘、星位、坐标、最后一手、连五标记、悬停预览、键盘光标、触屏二次确认。
import { h, s, setChildren } from '../dom.mjs';
import { normalizeIntersection, colLabel, rowLabel, coordName, pointOf } from '../models/grid.mjs';
import { genericDock, allActionsDetails } from './dock.mjs';
import * as generic from './generic.mjs';

const CELL = 10;
const M = 13;
const STAR = { 19: [3, 9, 15], 15: [3, 7, 11], 13: [3, 6, 9], 9: [2, 4, 6] };

function coarse() {
  return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
}

function announce(st, text) {
  if (st.live) st.live.textContent = text;
}

function cursorText(m, cur) {
  const stone = m.stones[cur.r][cur.c];
  const a = m.cells.get(`${cur.r},${cur.c}`);
  const what = stone === 'b' ? '黑子' : stone === 'w' ? '白子' : '空位';
  return `光标 ${coordName(m, cur.r, cur.c)} · ${what}${a ? ' · 可落子' : ''}`;
}

function rerender(st) {
  if (!st.el || !st.ctx) return;
  render(st.el, st.ctx);
  const dockEl = st.el.closest('.match') ? st.el.closest('.match').querySelector('.dock') : null;
  if (dockEl) dock(dockEl, st.ctx);
}

function choose(st, r, c, fromPointer) {
  const m = st.inter;
  const ctx = st.ctx;
  if (!m || !ctx) return;
  st.cursor = { r, c };
  const a = m.cells.get(`${r},${c}`);
  if (!a) {
    st.preview = null;
    rerender(st);
    announce(st, `${coordName(m, r, c)} 当前不可落子`);
    return;
  }
  if (ctx.busy || ctx.interactive === false) return;
  if (fromPointer && st.confirmTouch !== false && coarse()) {
    if (!st.preview || st.preview.r !== r || st.preview.c !== c) {
      st.preview = { r, c };
      rerender(st);
      announce(st, `已选 ${coordName(m, r, c)}，再点一次确认落子`);
      return;
    }
  }
  st.preview = null;
  ctx.act(a.id);
}

export function render(el, ctx) {
  const st = ctx.state;
  const m = normalizeIntersection(ctx.view, ctx.snapshot, ctx.legal, ctx.game);
  if (!m) {
    st.inter = null;
    generic.render(el, ctx);
    return;
  }
  st.inter = m;
  st.el = el;
  st.ctx = ctx;
  if (!st.cursor || st.cursor.r >= m.rows || st.cursor.c >= m.cols) {
    st.cursor = m.last ? { ...m.last } : { r: Math.floor(m.rows / 2), c: Math.floor(m.cols / 2) };
  }
  const hadFocus = el.contains(document.activeElement);
  const W = (m.cols - 1) * CELL + 2 * M;
  const H = (m.rows - 1) * CELL + 2 * M;
  const X = (c) => M + c * CELL;
  const Y = (r) => M + r * CELL;
  const interactive = ctx.interactive !== false && m.cells.size > 0;

  const defs = s('defs', null,
    s('radialGradient', { id: 'st-b', cx: '35%', cy: '30%', r: '70%' },
      s('stop', { offset: '0%', 'stop-color': '#5b5249' }), s('stop', { offset: '100%', 'stop-color': '#0d0a07' })),
    s('radialGradient', { id: 'st-w', cx: '35%', cy: '30%', r: '75%' },
      s('stop', { offset: '0%', 'stop-color': '#ffffff' }), s('stop', { offset: '100%', 'stop-color': '#d8d0bf' })));

  const lines = [];
  for (let r = 0; r < m.rows; r++) lines.push(s('line', { x1: X(0), y1: Y(r), x2: X(m.cols - 1), y2: Y(r), class: 'g-line' }));
  for (let c = 0; c < m.cols; c++) lines.push(s('line', { x1: X(c), y1: Y(0), x2: X(c), y2: Y(m.rows - 1), class: 'g-line' }));
  lines.push(s('rect', { x: X(0), y: Y(0), width: X(m.cols - 1) - X(0), height: Y(m.rows - 1) - Y(0), class: 'g-edge' }));

  const stars = [];
  if (m.rows === m.cols && STAR[m.rows]) {
    for (const r of STAR[m.rows]) for (const c of STAR[m.rows]) {
      if (m.rows === 15 && !((r === 7 && c === 7) || (r !== 7 && c !== 7))) continue;
      stars.push(s('circle', { cx: X(c), cy: Y(r), r: 1.15, class: 'g-star' }));
    }
  }

  const labels = [];
  for (let c = 0; c < m.cols; c++) {
    labels.push(s('text', { x: X(c), y: Y(m.rows - 1) + 9.2, class: 'g-coord', 'text-anchor': 'middle' }, colLabel(c, m.skipI)));
  }
  for (let r = 0; r < m.rows; r++) {
    labels.push(s('text', { x: X(0) - 8.2, y: Y(r) + 1.3, class: 'g-coord', 'text-anchor': 'middle' }, rowLabel(r, m.rows)));
  }

  const stones = [];
  const moveNums = new Map();
  if (st.showNumbers) {
    const hist = Array.isArray(ctx.view?.moves) ? ctx.view.moves
      : Array.isArray(ctx.view?.recentMoves) ? ctx.view.recentMoves : [];
    hist.forEach((mv, idx) => {
      const pt = pointOf(mv?.coord ?? mv?.point ?? mv, m.rows, m.cols);
      if (pt) moveNums.set(`${pt.r},${pt.c}`, mv.moveNumber ?? mv.ply ?? (idx + 1));
    });
  }
  const deadSet = new Set();
  if (Array.isArray(ctx.view?.deadStones)) {
    for (const ds of ctx.view.deadStones) {
      const pt = pointOf(ds, m.rows, m.cols);
      if (pt) deadSet.add(`${pt.r},${pt.c}`);
    }
  }
  for (let r = 0; r < m.rows; r++) {
    for (let c = 0; c < m.cols; c++) {
      const col = m.stones[r][c];
      if (!col) continue;
      const isDead = deadSet.has(`${r},${c}`);
      stones.push(s('circle', {
        cx: X(c), cy: Y(r), r: 4.55,
        class: `stone stone-${col}${isDead ? ' is-dead-stone' : ''}`,
        fill: `url(#st-${col})`,
      }));
      if (isDead) {
        stones.push(s('path', {
          d: `M${X(c) - 2} ${Y(r) - 2}L${X(c) + 2} ${Y(r) + 2}M${X(c) + 2} ${Y(r) - 2}L${X(c) - 2} ${Y(r) + 2}`,
          class: 'dead-mark',
        }));
      } else if (st.showNumbers && moveNums.has(`${r},${c}`)) {
        stones.push(s('text', {
          x: X(c), y: Y(r) + 1.3, class: `stone-num on-${col}`, 'text-anchor': 'middle',
        }, String(moveNums.get(`${r},${c}`))));
      }
    }
  }
  const koPt = pointOf(ctx.view?.koPoint ?? ctx.view?.ko, m.rows, m.cols);
  if (koPt) {
    stones.push(s('rect', { x: X(koPt.c) - 2.3, y: Y(koPt.r) - 2.3, width: 4.6, height: 4.6, class: 'ko-mark' }));
  }
  if (m.last && m.stones[m.last.r][m.last.c] && !st.showNumbers) {
    const col = m.stones[m.last.r][m.last.c];
    stones.push(s('circle', { cx: X(m.last.c), cy: Y(m.last.r), r: 1.7, class: `last-mark on-${col}` }));
  }
  if (m.winLine.length >= 2) {
    stones.push(s('polyline', { points: m.winLine.map((p) => `${X(p.c)},${Y(p.r)}`).join(' '), class: 'win-line' }));
  }

  const ghostColor = m.myColor || 'b';
  const ghost = s('circle', { cx: -50, cy: -50, r: 4.4, class: `ghost ghost-${ghostColor}` });
  const cur = st.cursor;
  const cursor = s('rect', { x: X(cur.c) - 5, y: Y(cur.r) - 5, width: 10, height: 10, rx: 1.5, class: 'cursor' });
  const preview = st.preview ? s('circle', { cx: X(st.preview.c), cy: Y(st.preview.r), r: 4.4, class: `preview ghost-${ghostColor}` }) : null;

  const svg = s('svg', {
    class: ['goban', interactive && 'is-live'],
    viewBox: `0 0 ${W} ${H}`,
    role: 'application',
    'aria-roledescription': '棋盘',
    'aria-label': `${m.rows} 路棋盘，已落 ${m.count} 子。${interactive ? '方向键移动光标，回车或空格落子。' : ''}`,
    'aria-describedby': 'board-live',
    tabindex: 0,
  }, defs, s('rect', { x: 0, y: 0, width: W, height: H, rx: 3, class: 'g-wood' }), ...lines, ...stars, ...labels, ...stones, preview, ghost, cursor);

  const cellFromEvent = (e) => {
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(ctm.inverse());
    const c = Math.round((p.x - M) / CELL);
    const r = Math.round((p.y - M) / CELL);
    if (r < 0 || c < 0 || r >= m.rows || c >= m.cols) return null;
    return { r, c };
  };
  svg.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    const p = cellFromEvent(e);
    if (p && m.cells.has(`${p.r},${p.c}`) && !ctx.busy) {
      ghost.setAttribute('cx', X(p.c));
      ghost.setAttribute('cy', Y(p.r));
    } else {
      ghost.setAttribute('cx', -50);
      ghost.setAttribute('cy', -50);
    }
  });
  svg.addEventListener('pointerleave', () => { ghost.setAttribute('cx', -50); ghost.setAttribute('cy', -50); });
  svg.addEventListener('click', (e) => {
    const p = cellFromEvent(e);
    if (p) choose(st, p.r, p.c, true);
  });

  const info = [];
  if (m.myColor) info.push(`你执${m.myColor === 'b' ? '黑' : '白'}`);
  if (m.komi != null) info.push(`贴目 ${m.komi}`);
  if (m.captures && typeof m.captures === 'object') {
    const vals = Array.isArray(m.captures) ? m.captures : Object.values(m.captures);
    if (vals.length >= 2) info.push(`提子 黑 ${vals[0]} · 白 ${vals[1]}`);
  }
  if (ctx.view?.scorePreview) {
    const sp = ctx.view.scorePreview;
    if (Number.isFinite(sp.blackScore) && Number.isFinite(sp.whiteScore)) {
      info.push(`点目 黑 ${sp.blackScore} : 白 ${sp.whiteScore}`);
    }
  }

  const numToggle = h('label', { class: 'switch switch-compact' },
    h('input', { type: 'checkbox', checked: Boolean(st.showNumbers), onChange: (e) => { st.showNumbers = e.target.checked; rerender(st); } }),
    h('span', null, '显示手数'));

  setChildren(el, h('div', { class: 'board-wrap' },
    h('div', { class: 'board-head-bar' },
      info.length ? h('p', { class: 'board-caption' }, info.join(' · ')) : null,
      numToggle),
    svg));
  if (hadFocus) svg.focus({ preventScroll: true });
}

export function dock(el, ctx) {
  const st = ctx.state;
  const m = st.inter;
  if (!m) {
    generic.dock(el, ctx);
    return;
  }
  const live = h('span', { class: 'board-live-text', id: 'board-live', 'aria-live': 'polite' }, cursorText(m, st.cursor));
  st.live = live;
  if (!ctx.legal.length) {
    genericDock(el, ctx);
    return;
  }
  const exclude = new Set([...m.cells.values()].map((a) => a.id));
  const extraActions = ctx.legal.filter((a) => !exclude.has(a.id));
  const target = st.preview || st.cursor;
  const targetAction = m.cells.get(`${target.r},${target.c}`);
  const showKbdBar = Boolean(st.kbdActive || st.preview);
  const place = showKbdBar ? h('button', {
    type: 'button', class: 'btn btn-primary btn-sm', disabled: Boolean(!targetAction || ctx.busy),
    onClick: () => { if (targetAction) { st.preview = null; ctx.act(targetAction.id); } },
  }, targetAction ? `落子 ${coordName(m, target.r, target.c)}` : '不可落子') : null;
  const confirmToggle = coarse()
    ? h('label', { class: 'switch switch-compact' },
      h('input', { type: 'checkbox', checked: st.confirmTouch !== false, onChange: (e) => { st.confirmTouch = e.target.checked; } }),
      h('span', null, '触屏二次确认'))
    : null;
  const lead = showKbdBar || confirmToggle
    ? h('div', { class: 'board-dock-row' },
      showKbdBar ? live : h('span', { class: 'sr-only', id: 'board-live', 'aria-live': 'polite' }, cursorText(m, st.cursor)),
      place,
      confirmToggle)
    : h('span', { class: 'sr-only', id: 'board-live', 'aria-live': 'polite' }, cursorText(m, st.cursor));
  if (!showKbdBar && !confirmToggle && !extraActions.length) {
    el.replaceChildren(lead);
    el.dataset.empty = '1';
    return;
  }
  delete el.dataset.empty;
  genericDock(el, ctx, {
    exclude,
    lead,
  });
}

export function onKey(e, ctx) {
  const st = ctx.state;
  const m = st.inter;
  if (!m) return generic.onKey ? generic.onKey(e, ctx) : false;
  const focused = document.activeElement && document.activeElement.classList && document.activeElement.classList.contains('goban');
  if (!focused) return false;
  const moves = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
  if (moves[e.key]) {
    const [dr, dc] = moves[e.key];
    st.kbdActive = true;
    st.cursor = { r: Math.min(m.rows - 1, Math.max(0, st.cursor.r + dr)), c: Math.min(m.cols - 1, Math.max(0, st.cursor.c + dc)) };
    st.preview = null;
    rerender(st);
    announce(st, cursorText(m, st.cursor));
    return true;
  }
  if (e.key === 'Enter' || e.key === ' ') {
    st.kbdActive = true;
    choose(st, st.cursor.r, st.cursor.c, false);
    return true;
  }
  return false;
}
