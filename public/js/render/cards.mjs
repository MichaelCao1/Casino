// 牌张 DOM：扑克牌（四色）、麻将牌、牌背、空位。
import { h } from '../dom.mjs';
import { parseCard, parseTile } from '../cards.mjs';

export function cardEl(input, { small = false } = {}) {
  const c = input && typeof input === 'object' && (input.rank || input.hidden) ? input : parseCard(input);
  if (!c) return h('span', { class: ['pc', 'pc-text', small && 'pc-sm'] }, String(input ?? '?'));
  if (c.hidden) return h('span', { class: ['pc', 'pc-back', small && 'pc-sm'], role: 'img', 'aria-label': '暗牌' });
  return h('span', { class: ['pc', `suit-${c.tone}`, small && 'pc-sm'], role: 'img', 'aria-label': c.label },
    h('span', { class: 'pc-rank', 'aria-hidden': 'true' }, c.rank),
    h('span', { class: 'pc-suit', 'aria-hidden': 'true' }, c.symbol));
}

export function backEl(small = false) {
  return h('span', { class: ['pc', 'pc-back', small && 'pc-sm'], role: 'img', 'aria-label': '暗牌' });
}

export function slotEl(small = false) {
  return h('span', { class: ['pc', 'pc-slot', small && 'pc-sm'], 'aria-hidden': 'true' });
}

export function tileEl(input) {
  const t = input && typeof input === 'object' && (input.top || input.hidden) ? input : parseTile(input);
  if (!t) return h('span', { class: 'tile tile-text' }, String(input ?? '?'));
  if (t.hidden) return h('span', { class: 'tile tile-back', role: 'img', 'aria-label': '暗牌' });
  return h('span', { class: ['tile', `tone-${t.tone}`, t.red && 'is-red'], role: 'img', 'aria-label': t.label },
    h('span', { class: 'tile-top', 'aria-hidden': 'true' }, t.top),
    t.bottom ? h('span', { class: 'tile-bottom', 'aria-hidden': 'true' }, t.bottom) : null);
}

/** 根据 parseHandItem 的结果生成元素 */
export function handItemEl(item, small = false) {
  if (!item) return null;
  if (item.type === 'card') return cardEl(item.card, { small });
  if (item.type === 'tile') return tileEl(item.tile);
  if (item.type === 'hidden') return backEl(small);
  return h('span', { class: 'chip-text' }, item.text);
}
