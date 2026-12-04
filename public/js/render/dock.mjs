// 通用行动区：把 legal 渲染为按钮（数字键 1–9 快捷）或可筛选列表，附带动作说明。
import { h } from '../dom.mjs';
import { labelOf, actionReason, actionTone } from '../actions.mjs';
import { seatName } from '../models/common.mjs';

export function waitingText(ctx) {
  const snap = ctx.snapshot || {};
  if (snap.outcome) return '对局已结束';
  if (Number.isInteger(snap.turn)) return `等待 ${seatName(snap, snap.turn)} 行动…`;
  return '等待对局推进…';
}

export function actionButton(a, i, ctx, extra = {}) {
  const reason = actionReason(a);
  const hotkey = extra.hotkey ?? (i != null && i < 9 ? String(i + 1) : null);
  return h('button', {
    type: 'button',
    class: ['btn', 'act', actionTone(a), extra.className],
    'data-action-id': a.id,
    'data-hotkey': hotkey,
    'data-key': extra.key || null,
    'aria-keyshortcuts': extra.key ? extra.key.toUpperCase() : hotkey,
    disabled: Boolean(ctx.busy || a.disabled),
    title: reason || null,
    onClick: () => ctx.act(a.id),
  },
  hotkey || extra.key ? h('kbd', { 'aria-hidden': 'true' }, (extra.key || hotkey).toUpperCase()) : null,
  h('span', { class: 'act-label' }, extra.label || labelOf(a)),
  reason ? h('span', { class: 'act-reason' }, reason) : null);
}

export function actionList(actions, ctx) {
  const filter = h('input', { type: 'search', class: 'input', placeholder: '输入文字筛选动作', 'aria-label': '筛选合法动作' });
  const sel = h('select', { class: 'input action-select', size: Math.min(8, Math.max(3, actions.length)), 'aria-label': `全部合法动作（${actions.length} 个）` },
    actions.map((a) => h('option', { value: a.id }, actionReason(a) ? `${labelOf(a)} · ${actionReason(a)}` : labelOf(a))));
  const go = h('button', { type: 'button', class: 'btn btn-primary', disabled: Boolean(ctx.busy), onClick: () => sel.value && ctx.act(sel.value) }, '执行所选动作');
  filter.addEventListener('input', () => {
    const q = filter.value.trim().toLowerCase();
    let first = null;
    for (const opt of sel.options) {
      const show = !q || opt.textContent.toLowerCase().includes(q) || opt.value.toLowerCase().includes(q);
      opt.hidden = !show;
      if (show && !first) first = opt;
    }
    if (first) sel.value = first.value;
  });
  sel.addEventListener('dblclick', () => sel.value && ctx.act(sel.value));
  sel.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && sel.value) { e.preventDefault(); ctx.act(sel.value); }
  });
  return h('div', { class: 'action-list' }, filter, sel, go);
}

/** 所有合法动作的兜底入口：图形映射失败时仍能完成对局。 */
export function allActionsDetails(ctx) {
  if (!ctx.legal.length) return null;
  return h('details', { class: 'all-actions' },
    h('summary', null, `全部合法动作（${ctx.legal.length}）`),
    actionList(ctx.legal, ctx));
}

export function genericDock(el, ctx, opts = {}) {
  el.replaceChildren();
  if (!ctx.legal.length) {
    el.append(h('p', { class: 'dock-note' }, waitingText(ctx)));
    if (opts.idle) el.append(opts.idle);
    return;
  }
  if (opts.lead) el.append(opts.lead);
  const actions = ctx.legal.filter((a) => !(opts.exclude && opts.exclude.has(a.id)));
  if (actions.length && actions.length <= 12) {
    el.append(h('div', { class: 'action-row' }, actions.map((a, i) => actionButton(a, (opts.hotkeyOffset || 0) + i, ctx))));
  } else if (actions.length) {
    el.append(actionList(actions, ctx));
  }
  if (opts.after) el.append(opts.after);
}
