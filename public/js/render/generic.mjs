// 通用适配视图：任何游戏的 observe() 结果都能显示并操作。
// 棋盘格（国际象棋/象棋两步走子、方块堆叠、文本格）、手牌（扑克/麻将，可点选对应动作）、表格字段与原始 JSON。
import { h } from '../dom.mjs';
import { describeView, pieceOf } from '../models/generic.mjs';
import { mapCellActions, moveSquares, itemAction, labelOf } from '../actions.mjs';
import { handItemEl } from './cards.mjs';
import { genericDock, allActionsDetails } from './dock.mjs';

function coordOf(mode, rows, r, c) {
  if (mode === 'chess') return `${'abcdefghijklmnop'[c]}${rows - r}`;
  if (mode === 'xiangqi') return `${'abcdefghijklmnop'[c]}${rows - 1 - r}`;
  return `${r + 1} 行 ${c + 1} 列`;
}

function rerender(st) {
  if (!st.genEl || !st.ctx) return;
  render(st.genEl, st.ctx);
  const match = st.genEl.closest('.match');
  const dockEl = match ? match.querySelector('.dock') : null;
  if (dockEl) dock(dockEl, st.ctx);
}

function gridEl(d, ctx) {
  const st = ctx.state;
  const g = d.grid;
  const mode = d.mode;
  const live = ctx.interactive !== false && !ctx.busy;
  const { cells: cellMap } = mapCellActions(ctx.legal, g.rows, g.cols);
  const moves = [];
  for (const a of ctx.legal) {
    const mv = moveSquares(a, g.rows, g.cols);
    if (mv) moves.push({ a, mv });
  }
  const fromSet = new Set(moves.map((x) => `${x.mv.from.r},${x.mv.from.c}`));
  if (st.sel && !fromSet.has(`${st.sel.r},${st.sel.c}`)) st.sel = null;
  const dests = new Map();
  if (st.sel) {
    for (const x of moves) {
      if (x.mv.from.r !== st.sel.r || x.mv.from.c !== st.sel.c) continue;
      const k = `${x.mv.to.r},${x.mv.to.c}`;
      const prev = dests.get(k);
      if (!prev || x.mv.promo === 'q') dests.set(k, x.a);
    }
  }
  for (const x of moves) st.genMapped.add(x.a.id);
  for (const a of cellMap.values()) st.genMapped.add(a.id);
  const interactive = cellMap.size > 0 || moves.length > 0;
  if (!st.focusCell || st.focusCell.r >= g.rows || st.focusCell.c >= g.cols) st.focusCell = { r: 0, c: 0 };

  const onCell = (r, c) => {
    const k = `${r},${c}`;
    st.focusCell = { r, c };
    if (!live) return;
    if (dests.has(k)) { st.sel = null; ctx.act(dests.get(k).id); return; }
    if (fromSet.has(k)) { st.sel = st.sel && st.sel.r === r && st.sel.c === c ? null : { r, c }; rerender(st); return; }
    if (cellMap.has(k)) { ctx.act(cellMap.get(k).id); return; }
    if (st.sel) { st.sel = null; rerender(st); }
  };

  const grid = h('div', {
    class: ['grid', `grid-${mode}`, interactive && 'is-live'],
    role: interactive ? 'grid' : 'img',
    'aria-label': interactive ? '棋盘，方向键移动，回车选择' : `棋盘 ${g.rows} 行 ${g.cols} 列`,
    style: { '--cols': g.cols, '--rows': g.rows },
  });
  for (let r = 0; r < g.rows; r++) {
    const rowEl = h('div', { class: 'grid-row', role: interactive ? 'row' : null });
    for (let c = 0; c < g.cols; c++) {
      const p = pieceOf(mode, g.cells[r][c]);
      const k = `${r},${c}`;
      const cls = [
        'cell',
        mode === 'chess' && (r + c) % 2 === 1 && 'is-dark',
        mode === 'xiangqi' && r === 4 && 'river-top',
        mode === 'xiangqi' && r === 5 && 'river-bottom',
        p.side && `side-${p.side}`,
        p.block && `block-${p.block}`,
        fromSet.has(k) && 'is-from',
        dests.has(k) && 'is-dest',
        cellMap.has(k) && 'is-target',
        st.sel && st.sel.r === r && st.sel.c === c && 'is-sel',
      ];
      const content = p.text ? h('span', { class: 'piece', 'aria-hidden': 'true' }, p.text) : null;
      if (interactive) {
        const isFocus = st.focusCell.r === r && st.focusCell.c === c;
        rowEl.append(h('button', {
          type: 'button', class: cls, role: 'gridcell', tabindex: isFocus ? 0 : -1,
          'data-r': r, 'data-c': c,
          'aria-label': `${coordOf(mode, g.rows, r, c)} ${p.empty ? '空' : p.label}${dests.has(k) ? '，可走到此处' : fromSet.has(k) ? '，可选中' : cellMap.has(k) ? '，可落子' : ''}`,
          'aria-pressed': st.sel && st.sel.r === r && st.sel.c === c ? 'true' : null,
          onClick: () => onCell(r, c),
        }, content));
      } else {
        rowEl.append(h('div', { class: cls, role: null }, content));
      }
    }
    grid.append(rowEl);
  }
  if (interactive) {
    grid.addEventListener('keydown', (e) => {
      const t = e.target.closest('[data-r]');
      if (!t) return;
      const moveMap = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
      const mv = moveMap[e.key];
      if (!mv) return;
      e.preventDefault();
      const r = Math.min(g.rows - 1, Math.max(0, Number(t.dataset.r) + mv[0]));
      const c = Math.min(g.cols - 1, Math.max(0, Number(t.dataset.c) + mv[1]));
      const next = grid.querySelector(`[data-r="${r}"][data-c="${c}"]`);
      if (next) {
        t.tabIndex = -1;
        next.tabIndex = 0;
        next.focus();
        st.focusCell = { r, c };
      }
    });
  }
  return grid;
}

function handEl(hand, ctx) {
  const st = ctx.state;
  const live = ctx.interactive !== false;
  const items = hand.items.map((item) => {
    const el = handItemEl(item, false);
    if (!live || item.type === 'hidden' || item.raw == null) return el;
    const a = itemAction(ctx.legal, item.raw);
    if (!a) return el;
    st.genMapped.add(a.id);
    return h('button', {
      type: 'button', class: 'hand-btn', disabled: Boolean(ctx.busy), title: labelOf(a),
      'aria-label': `${labelOf(a)}（${item.tile ? item.tile.label : item.card ? item.card.label : item.text}）`,
      onClick: () => ctx.act(a.id),
    }, el);
  });
  return h('section', { class: 'gen-hand' },
    h('h3', { class: 'mini-h' }, hand.label, hand.note ? h('span', { class: 'muted' }, ` · ${hand.note}`) : null),
    h('div', { class: 'hand-row' }, items.length ? items : h('span', { class: 'muted' }, '无')));
}

function tableEl(entries) {
  const simple = entries.filter((e) => e.value !== undefined);
  const complex = entries.filter((e) => e.value === undefined);
  return h('div', { class: 'gen-table' },
    simple.length ? h('dl', { class: 'kv' }, simple.map((e) => [h('dt', null, e.label), h('dd', null, e.value)])) : null,
    complex.map((e) => {
      if (e.pairs) {
        return h('section', null, h('h3', { class: 'mini-h' }, e.label),
          h('dl', { class: 'kv' }, e.pairs.map(([k, v]) => [h('dt', null, k), h('dd', null, v)])));
      }
      return h('section', { class: 'table-scroll' }, h('h3', { class: 'mini-h' }, e.label),
        h('table', { class: 'data' },
          h('thead', null, h('tr', null, e.columns.map((c) => h('th', { scope: 'col' }, c.label)))),
          h('tbody', null, e.rows.map((row) => h('tr', null, row.map((v) => h('td', null, v)))))));
    }));
}

export function render(el, ctx) {
  const st = ctx.state;
  st.genEl = el;
  st.ctx = ctx;
  st.genMapped = new Set();
  const d = describeView(ctx.view, ctx.game, ctx.meta ? ctx.meta.category : null);
  const parts = [];
  if (d.message) parts.push(h('p', { class: 'gen-msg' }, d.message));
  if (d.grid) parts.push(h('div', { class: 'gen-board' }, gridEl(d, ctx)));
  if (d.hands.length) parts.push(h('div', { class: 'gen-hands' }, d.hands.map((hd) => handEl(hd, ctx))));
  if (d.table.length) parts.push(tableEl(d.table));
  if (d.extra.length) {
    parts.push(h('details', { class: 'gen-extra' }, h('summary', null, `其他视图字段（${d.extra.length}）`),
      d.extra.map((x) => h('section', null, h('h3', { class: 'mini-h' }, x.label), h('pre', { class: 'json' }, x.json)))));
  }
  if (!parts.length) parts.push(h('p', { class: 'gen-empty' }, '视图暂无可显示的字段，可在行动区选择合法动作继续。'));
  const hadFocus = el.contains(document.activeElement);
  el.replaceChildren(h('div', { class: ['gen', `gen-${d.mode}`], 'data-game': ctx.game }, ...parts));
  if (hadFocus) {
    const f = el.querySelector('.grid [tabindex="0"]');
    if (f) f.focus({ preventScroll: true });
  }
}

export function dock(el, ctx) {
  const mapped = ctx.state.genMapped || new Set();
  genericDock(el, ctx, {
    exclude: mapped,
    lead: mapped.size ? h('p', { class: 'dock-note' }, '可直接点击棋盘或手牌行动；其余动作如下。') : null,
    after: mapped.size ? allActionsDetails(ctx) : null,
  });
}
