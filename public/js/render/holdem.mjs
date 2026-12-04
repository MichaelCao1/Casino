// 德州扑克牌桌：Apple 简约风椭圆毡面、自适应极坐标座位（桌面/手机零溢出）、清晰三键胶囊与折叠加注面板。
import { h, fmtNum } from '../dom.mjs';
import { normalizeHoldem, streetLabel } from '../models/holdem.mjs';
import { displaySeat, seatName } from '../models/common.mjs';
import { classifyBetActions } from '../actions.mjs';
import { cardEl, backEl, slotEl } from './cards.mjs';
import { genericDock, actionButton, waitingText } from './dock.mjs';

export function render(el, ctx) {
  const m = normalizeHoldem(ctx.view, ctx.snapshot);
  ctx.state.holdem = m;
  const n = m.players.length;
  const anchorIdx = Math.max(0, m.players.findIndex((p) => p.seat === (m.mySeat ?? m.players[0].seat)));
  const inHand = m.street != null || m.community.length > 0 || m.pot > 0;
  const compact = n >= 6;

  const seats = [];
  const bets = [];
  m.players.forEach((p, idx) => {
    const rel = (idx - anchorIdx + n) % n;
    const ang = Math.PI / 2 + rel * ((2 * Math.PI) / n);
    const cos = Number(Math.cos(ang).toFixed(4));
    const sin = Number(Math.sin(ang).toFixed(4));
    const isMe = p.seat === m.mySeat;
    const isTurn = Number.isInteger(m.turn) && p.seat === m.turn && !ctx.snapshot?.outcome;
    const name = seatName(ctx.snapshot, p.seat, p.name);
    const number = displaySeat(ctx.snapshot, p.seat);
    let cards;
    if (p.cards.length) cards = p.cards.map((c) => cardEl(c, { small: !isMe }));
    else if (!p.folded && !p.out && inHand) {
      const k = p.hidden ?? 2;
      cards = Array.from({ length: Math.min(k, 4) }, () => backEl(true));
    } else cards = [];
    const states = [];
    if (isTurn) states.push('行动中');
    if (p.folded) states.push('已弃牌');
    if (p.allIn) states.push('全下');
    if (p.out) states.push('已出局');
    const sdRank = ctx.view?.outcome?.handRanks?.[p.seat]?.label ?? ctx.snapshot?.outcome?.handRanks?.[p.seat]?.label ?? p.handRank?.label ?? null;
    if (sdRank) states.push(sdRank);
    else if (!isTurn && p.lastAction && typeof p.lastAction === 'string') states.push(p.lastAction);

    seats.push(h('div', {
      class: ['seat', isTurn && 'is-turn', p.folded && 'is-folded', isMe && 'is-me', p.allIn && 'is-allin', p.out && 'is-out'],
      style: { '--cos': cos, '--sin': sin, '--seat-color': `var(--seat-${p.seat % 6})` },
      role: 'group',
      'aria-label': `${number} 号位 ${name}，筹码 ${fmtNum(p.stack)}${states.length ? `，${states.join('，')}` : ''}`,
    },
    h('div', { class: 'seat-cards' }, cards),
    h('div', { class: 'seat-plate' },
      h(ctx.showSeat ? 'button' : 'span', {
        class: 'seat-name',
        ...(ctx.showSeat ? {
          type: 'button', title: name,
          'aria-label': `查看${number}号位${name}的完整身份`, onClick: () => ctx.showSeat(p.seat),
        } : {}),
      },
      h('span', { class: 'seat-no', 'aria-hidden': 'true' }, String(number)),
      h('span', { class: 'seat-label' }, name)),
      h('span', { class: 'seat-stack' }, fmtNum(p.stack)),
      states.length ? h('span', { class: 'seat-state' }, states.join(' · ')) : null),
    m.button === p.seat ? h('span', { class: 'dealer-btn', role: 'img', title: '庄家按钮', 'aria-label': '庄家按钮' }, 'D') : null));

    if (p.bet > 0) {
      bets.push(h('div', {
        class: ['bet', isMe && 'bet-me'],
        style: { '--cos': cos, '--sin': sin },
        'aria-hidden': 'true',
      },
      h('span', { class: 'chip-dot' }), fmtNum(p.bet)));
    }
  });

  const boardSlots = [];
  for (let i = 0; i < 5; i++) boardSlots.push(m.community[i] ? cardEl(m.community[i]) : slotEl());

  const hasRealAllIn = m.players.some((p) => p.allIn);
  const center = h('div', { class: 'felt-center' },
    h('p', { class: 'street' }, [streetLabel(m.street), m.handNo != null ? `第 ${m.handNo} 手` : null].filter(Boolean).join(' · ') || ' '),
    h('div', { class: 'board-cards', role: 'group', 'aria-label': m.community.length ? `公共牌 ${m.community.map((c) => c.label).join('、')}` : '公共牌未发出' }, boardSlots),
    h('p', { class: 'pot' }, '底池 ', h('strong', null, fmtNum(m.pot))),
    hasRealAllIn && m.pots.length > 1 ? h('p', { class: 'side-pots' }, m.pots.map((p) => `${p.label} ${fmtNum(p.amount)}`).join(' · ')) : null);

  const msg = ctx.view && typeof ctx.view.message === 'string' ? ctx.view.message : null;
  el.replaceChildren(h('div', { class: ['holdem', compact && 'is-compact'] },
    h('div', { class: 'felt-stage' },
      h('div', { class: 'felt', role: 'group', 'aria-label': `德州扑克牌桌，${n} 人` },
        h('div', { class: 'felt-rail', 'aria-hidden': 'true' }),
        center, ...bets, ...seats)),
    msg ? h('p', { class: 'table-msg' }, msg) : null));
}

export function dock(el, ctx) {
  if (!ctx.legal.length) return genericDock(el, ctx);
  const c = classifyBetActions(ctx.legal);
  const m = ctx.state.holdem;
  const st = ctx.state;
  const seq = ctx.snapshot?.sequence ?? 0;
  if (st.raiseSeq !== seq) {
    st.raiseSeq = seq;
    st.raiseOpen = false;
  }

  el.replaceChildren();
  const info = [];
  const me = m && m.players.find((p) => p.seat === m.mySeat);
  if (me) info.push(`筹码 ${fmtNum(me.stack)}`);
  if (m && m.toCall != null) info.push(`需跟 ${fmtNum(m.toCall)}`);
  if (m && m.hand.length) info.push(`手牌 ${m.hand.map((x) => x.label).join('、')}`);
  if (info.length) el.append(h('p', { class: 'dock-note' }, info.join(' · ')));

  const allRaises = [...c.raises, ...(c.allin && /^raise:\d+$/.test(c.allin.id) ? [{ action: c.allin, amount: Number(c.allin.id.slice(6)) }] : [])]
    .filter((r) => Number.isFinite(r.amount))
    .sort((a, b) => a.amount - b.amount);
  const hasRaiseSheet = allRaises.length >= 2;

  const row = [];
  let hk = 0;
  const nextHot = () => (hk < 9 ? String(++hk) : null);
  if (c.fold) row.push(actionButton(c.fold, null, ctx, { key: 'f', hotkey: nextHot(), className: 'holdem-act' }));
  if (c.check) row.push(actionButton(c.check, null, ctx, { key: 'c', hotkey: nextHot(), className: 'holdem-act btn-primary' }));
  if (c.call) row.push(actionButton(c.call, null, ctx, { key: c.check ? 'l' : 'c', hotkey: nextHot(), className: c.check ? 'holdem-act' : 'holdem-act btn-primary' }));
  for (const o of c.other) row.push(actionButton(o, null, ctx, { hotkey: nextHot(), className: 'holdem-act' }));

  let raiseDrawer = null;
  if (hasRaiseSheet) {
    const minAmt = allRaises[0].amount;
    const maxAmt = allRaises[allRaises.length - 1].amount;
    if (!Number.isInteger(st.raiseAmt) || st.raiseAmt < minAmt || st.raiseAmt > maxAmt) st.raiseAmt = minAmt;
    const potNow = Math.max(m?.pot ?? 0, minAmt);

    const raiseToggle = h('button', {
      type: 'button',
      class: ['btn', 'act', 'holdem-act', st.raiseOpen && 'is-open'],
      'aria-expanded': st.raiseOpen ? 'true' : 'false',
      'data-key': st.raiseOpen ? null : 'r',
      disabled: Boolean(ctx.busy),
      onClick: () => {
        st.raiseOpen = !st.raiseOpen;
        dock(el, ctx);
      },
    },
    h('kbd', { 'aria-hidden': 'true' }, 'R'),
    h('span', { class: 'act-label' }, st.raiseOpen ? '收起加注' : '加注'));
    row.push(raiseToggle);

    const numInput = h('input', {
      type: 'number', min: minAmt, max: maxAmt, step: 1, value: st.raiseAmt, class: 'input raise-num',
      'aria-label': '输入加注目标额度',
    });
    const confirm = h('button', {
      type: 'button',
      class: 'btn btn-primary act raise-confirm',
      'data-key': st.raiseOpen ? 'r' : null,
      'aria-keyshortcuts': 'R',
      disabled: Boolean(ctx.busy),
    },
    h('span', { class: 'act-label' }, ''));
    const range = h('input', {
      type: 'range', min: minAmt, max: maxAmt, step: 1, value: st.raiseAmt, class: 'raise-range ios-range',
      'aria-label': '选择加注额度', 'aria-valuetext': '',
    });
    const sync = (val) => {
      const clamped = Math.max(minAmt, Math.min(maxAmt, Math.round(Number(val) || minAmt)));
      st.raiseAmt = clamped;
      range.value = String(clamped);
      numInput.value = String(clamped);
      range.setAttribute('aria-valuetext', `加注至 ${fmtNum(clamped)}`);
      confirm.querySelector('.act-label').textContent = clamped >= maxAmt ? `全下至 ${fmtNum(clamped)}` : `加注至 ${fmtNum(clamped)}`;
      confirm.dataset.actionId = `raise:${clamped}`;
    };
    range.addEventListener('input', () => sync(range.value));
    numInput.addEventListener('change', () => sync(numInput.value));
    confirm.addEventListener('click', () => {
      const exactId = `raise:${st.raiseAmt}`;
      const inLegal = ctx.legal.some((a) => a && a.id === exactId);
      if (inLegal) ctx.act(exactId);
      else if (ctx.actInput) ctx.actInput(exactId, { customAction: true });
      else {
        const nearest = allRaises.reduce((best, r) => (Math.abs(r.amount - st.raiseAmt) < Math.abs(best.amount - st.raiseAmt) ? r : best), allRaises[0]);
        ctx.act(nearest.action.id);
      }
    });
    const preset = (label, target) => h('button', {
      type: 'button', class: 'btn btn-quiet btn-sm raise-preset', disabled: Boolean(ctx.busy),
      onClick: () => sync(target),
    }, label);
    const curBet = Number(ctx.view?.table?.currentBet ?? 0);
    sync(st.raiseAmt);
    if (st.raiseOpen) {
      raiseDrawer = h('div', { class: 'raise-box' },
        h('div', { class: 'raise-presets', role: 'group', 'aria-label': '加注快捷' },
          preset('最小', minAmt),
          preset('1/3 池', Math.round(curBet + potNow / 3)),
          preset('1/2 池', Math.round(curBet + potNow / 2)),
          preset('2/3 池', Math.round(curBet + (potNow * 2) / 3)),
          preset('满池', Math.round(curBet + potNow)),
          preset('全下', maxAmt)),
        h('div', { class: 'raise-bottom' },
          h('label', { class: 'raise-slider' }, h('span', { class: 'sr-only' }, '加注额度'), range, numInput),
          confirm));
    }
  } else if (c.raises.length > 0) {
    c.raises.forEach((r, i) => row.push(actionButton(r.action, null, ctx, { key: i === 0 ? 'r' : null, hotkey: nextHot(), className: 'holdem-act' })));
  }

  if (c.allin) row.push(actionButton(c.allin, null, ctx, { key: 'a', hotkey: nextHot(), className: 'holdem-act act-allin' }));

  el.append(h('div', { class: 'action-row holdem-primary-row' }, row));
  if (raiseDrawer) el.append(raiseDrawer);
  el.append(h('p', { class: 'dock-hint' }, 'F 弃牌 · C 过牌或跟注 · R 加注 · A 全下'));
}

export function onKey(e, ctx) {
  if (!ctx.legal.length) return false;
  const k = e.key.toLowerCase();
  if (!['f', 'c', 'l', 'r', 'a'].includes(k)) return false;
  const btn = document.querySelector(`.dock [data-key="${k}"]`);
  if (btn && !btn.disabled) { btn.click(); return true; }
  return false;
}

export { waitingText };
