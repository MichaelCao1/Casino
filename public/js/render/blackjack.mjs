// 二十一点牌桌：半月形毡面，庄家与牌靴居上，玩家下注圈沿弧线排开（0 号位为一垒，位于右侧）。
// 只读取 ctx.view / ctx.snapshot / ctx.legal：庄家暗牌保持牌背，分牌各手独立显示点数、注额与结算。
// 下注阶段若上一手已结算，牌面以“上一手结算”回顾显示（数据来自 view.lastHandResult）。
import { h, s, fmtNum } from '../dom.mjs';
import { parseCard } from '../cards.mjs';
import { displaySeat, mySeatOf, seatName } from '../models/common.mjs';
import { cardEl } from './cards.mjs';
import { genericDock, actionButton, waitingText } from './dock.mjs';

const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
const arr = (x) => (Array.isArray(x) ? x : []);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v) => (typeof v === 'string' && v ? v : null);

export const PLAY_KEYS = Object.freeze({ hit: 'h', stand: 's', double: 'd', split: 'p' });
const STATUS_TEXT = { playing: '待行动', stood: '停牌', bust: '爆牌', blackjack: '黑杰克' };

export function signed(n) {
  if (n == null) return '';
  if (n > 0) return `+${fmtNum(n)}`;
  if (n < 0) return `-${fmtNum(Math.abs(n))}`;
  return '0';
}

function normHand(raw, index, activeIndex) {
  const r = obj(raw);
  const cards = arr(r.cards).map(parseCard).filter(Boolean);
  const status = str(r.status);
  const result = str(r.result);
  return {
    index,
    cards,
    total: num(r.total),
    soft: Boolean(r.isSoft),
    bust: Boolean(r.isBust) || status === 'bust' || result === 'bust',
    natural: Boolean(r.isBlackjack) || status === 'blackjack',
    bet: num(r.bet) ?? 0,
    doubled: Boolean(r.doubled),
    fromSplit: Boolean(r.fromSplit),
    status,
    result,
    resultLabel: str(r.resultLabel),
    net: result ? num(r.net) : null,
    active: index === activeIndex,
  };
}

/** 手牌点数文字：黑杰克、爆牌、软点数。 */
export function totalText(hand) {
  if (!hand || !hand.cards.length || hand.total == null) return '';
  if (hand.natural) return '黑杰克 21';
  if (hand.bust) return `爆牌 ${hand.total}`;
  return `${hand.soft ? '软 ' : ''}${hand.total}`;
}

function resultTone(result) {
  if (result === 'win' || result === 'blackjack') return 'is-won';
  if (result === 'push') return 'is-push';
  if (result === 'lose' || result === 'bust') return 'is-lost';
  return null;
}

/** 二十一点视图归一化（纯函数，可在 Node 中测试）。 */
export function normalizeBlackjack(view, snapshot) {
  const v = obj(view);
  const table = obj(v.table);
  const snap = snapshot || {};
  const mySeat = Number.isInteger(v.viewerSeat) ? v.viewerSeat : mySeatOf(snap);
  const phase = str(v.phase) || (snap.outcome ? 'finished' : null);
  const finished = phase === 'finished' || Boolean(snap.outcome);
  const turnSeat = finished ? null : (Number.isInteger(v.turnSeat) ? v.turnSeat : (Number.isInteger(snap.turn) ? snap.turn : null));
  const dealerRaw = obj(table.dealer);
  const seatsRaw = arr(table.seats);
  const last = v.lastHandResult && typeof v.lastHandResult === 'object' ? v.lastHandResult : null;

  const liveCards = arr(dealerRaw.cards).length > 0
    || seatsRaw.some((p) => arr(obj(p).hands).some((hd) => arr(obj(hd).cards).length > 0));
  const recap = !liveCards && Boolean(last && Array.isArray(last.seats));

  let dealer;
  if (recap) {
    const d = obj(last.dealer);
    dealer = {
      cards: arr(d.cards).map(parseCard).filter(Boolean),
      revealed: true,
      holeHidden: false,
      total: num(d.total),
      visibleTotal: num(d.total),
      soft: Boolean(d.isSoft),
      bust: Boolean(d.isBust),
      natural: Boolean(d.isBlackjack),
    };
  } else {
    const revealed = Boolean(dealerRaw.revealed);
    dealer = {
      cards: arr(dealerRaw.cards).map(parseCard).filter(Boolean),
      revealed,
      holeHidden: Boolean(dealerRaw.holeCardHidden),
      total: revealed ? num(dealerRaw.total) : null,
      visibleTotal: num(dealerRaw.visibleTotal),
      soft: revealed ? Boolean(dealerRaw.isSoft) : Boolean(dealerRaw.visibleIsSoft),
      bust: Boolean(dealerRaw.isBust),
      natural: Boolean(dealerRaw.isBlackjack),
    };
  }

  const recapBySeat = new Map();
  if (recap) for (const rs of last.seats) if (rs && Number.isInteger(rs.seat)) recapBySeat.set(rs.seat, rs);

  const seats = seatsRaw.map((p, i) => {
    const r = obj(p);
    const seat = Number.isInteger(r.seat) ? r.seat : i;
    const activeIndex = Number.isInteger(r.activeHandIndex) ? r.activeHandIndex : null;
    let hands;
    let lastNet = null;
    if (recap) {
      const rs = obj(recapBySeat.get(seat));
      hands = arr(rs.hands).map((hd, k) => normHand({ ...obj(hd), status: null }, k, null));
      lastNet = rs.participated ? num(rs.net) : null;
    } else {
      hands = arr(r.hands).map((hd, k) => normHand(hd, k, activeIndex));
    }
    return {
      seat,
      name: seatName(snap, seat),
      number: displaySeat(snap, seat),
      isMe: seat === mySeat,
      isTurn: turnSeat === seat,
      chips: num(r.chips),
      net: num(r.netProfit),
      eliminated: Boolean(r.eliminated),
      betPlaced: Boolean(r.betPlaced),
      currentBet: num(r.currentBet) ?? 0,
      activeIndex,
      hands,
      lastNet,
    };
  });

  const rules = obj(v.rules);
  const shoe = obj(v.shoe);
  return {
    phase,
    finished,
    recap,
    recapHand: recap ? num(last.handNumber) : null,
    mySeat,
    turnSeat,
    turnHandIndex: Number.isInteger(v.turnHandIndex) ? v.turnHandIndex : null,
    handNo: num(v.handNumber),
    maxHands: num(v.maxHands) ?? num(rules.maxHands),
    handsCompleted: num(v.handsCompleted),
    message: str(v.message),
    dealer,
    seats,
    rules: {
      decks: num(rules.decks) ?? num(shoe.decks),
      dealerRule: str(rules.dealerRule),
      payout: str(rules.blackjackPayout),
      minBet: num(rules.minBet),
      maxBet: num(rules.maxBet),
    },
    shoe: {
      number: num(shoe.shoeNumber),
      total: num(shoe.totalCards),
      remaining: num(shoe.remainingCount),
      discard: num(shoe.discardCount),
      cut: num(shoe.cutCardRemaining),
      cutReached: Boolean(shoe.cutCardReached),
    },
    houseNet: num(table.houseNet),
  };
}

export function dealerTotalText(d) {
  if (!d || !d.cards.length) return '';
  if (d.revealed && d.total != null) {
    if (d.natural) return '黑杰克 21';
    if (d.bust) return `爆牌 ${d.total}`;
    return `${d.soft ? '软 ' : ''}${d.total}`;
  }
  return d.visibleTotal != null ? `明牌 ${d.visibleTotal}` : '';
}

function arcCopy(rules) {
  const parts = [];
  if (rules.dealerRule === 'S17') parts.push('庄家所有 17 点停牌');
  else if (rules.dealerRule === 'H17') parts.push('庄家软 17 要牌');
  if (rules.payout) parts.push(`黑杰克赔 ${rules.payout}`);
  return parts.join(' · ');
}

function shoeEl(shoe, decks) {
  if (shoe.total == null || shoe.remaining == null) return null;
  const left = Math.max(0, Math.min(1, shoe.remaining / shoe.total));
  const cut = shoe.cut != null ? Math.max(0, Math.min(1, shoe.cut / shoe.total)) : null;
  return h('div', {
    class: ['bj-shoe', shoe.cutReached && 'is-cut'],
    role: 'img',
    'aria-label': `牌靴${shoe.number != null ? `第 ${shoe.number} 靴` : ''}，余 ${shoe.remaining}/${shoe.total} 张${shoe.cutReached ? '，已过切牌点，本手后重洗' : ''}`,
  },
  h('span', { class: 'bj-shoe-box', 'aria-hidden': 'true' },
    h('span', { class: 'bj-shoe-fill', style: { '--left': left } }),
    cut != null ? h('span', { class: 'bj-shoe-cut', style: { '--cut': cut } }) : null),
  h('span', { class: 'bj-shoe-text', 'aria-hidden': 'true' },
    h('strong', null, fmtNum(shoe.remaining)), ` / ${fmtNum(shoe.total)}`),
  h('span', { class: 'bj-shoe-cap', 'aria-hidden': 'true' },
    [decks != null ? `${decks} 副牌` : null, shoe.cutReached ? '已过切牌' : null].filter(Boolean).join(' · ') || '牌靴'));
}

function handEl(hand, seat, m) {
  const tone = resultTone(hand.result);
  const tt = totalText(hand);
  let state = null;
  if (hand.result) state = `${hand.resultLabel || ''}${hand.net != null ? ` ${signed(hand.net)}` : ''}`.trim();
  else if (hand.active && seat.isTurn) state = '行动中';
  else if (hand.status && !(hand.status === 'blackjack' && hand.natural)) state = STATUS_TEXT[hand.status] || null;
  const many = seat.hands.length > 1;
  const label = [
    many ? `第 ${hand.index + 1} 手` : null,
    hand.cards.length ? hand.cards.map((c) => c.label || '暗牌').join('、') : null,
    tt ? `点数 ${tt}` : null,
    hand.bet ? `注额 ${hand.bet}${hand.doubled ? '（已加倍）' : ''}` : null,
    state,
  ].filter(Boolean).join('，');
  return h('div', {
    class: ['bj-hand', hand.active && seat.isTurn && 'is-active', hand.bust && 'is-bust', hand.natural && 'is-natural', tone],
    role: 'group',
    'aria-label': label,
    'aria-current': hand.active && seat.isTurn ? 'true' : null,
  },
  h('div', { class: 'bj-fan', style: { '--n': hand.cards.length } }, hand.cards.map((c, i) => {
    const el = cardEl(c, { small: !seat.isMe });
    el.style.setProperty('--i', String(i));
    return el;
  })),
  h('div', { class: 'bj-hand-meta', 'aria-hidden': 'true' },
    tt ? h('span', { class: 'bj-total' }, tt) : null,
    many ? h('span', { class: 'bj-hand-no' }, `第 ${hand.index + 1} 手`) : null,
    state ? h('span', { class: 'bj-state' }, state) : null),
  hand.bet ? h('div', { class: 'bj-bet', 'aria-hidden': 'true' },
    h('span', { class: ['bj-chip', hand.doubled && 'is-double'] }),
    h('span', { class: 'bj-bet-amt' }, fmtNum(hand.bet)),
    hand.doubled ? h('span', { class: 'bj-bet-tag' }, '加倍') : null,
    hand.fromSplit && !many ? h('span', { class: 'bj-bet-tag' }, '分牌') : null) : null);
}

function seatEl(seat, idx, n, m) {
  const t = n > 1 ? (idx / (n - 1)) * 2 - 1 : 0;
  const dip = 1 - t * t;
  const states = [];
  if (seat.isTurn) states.push(m.phase === 'betting' ? '下注中' : '行动中');
  if (seat.eliminated) states.push('筹码不足');
  if (m.phase === 'betting' && !seat.isTurn && !seat.eliminated) states.push(seat.betPlaced ? '已下注' : '待下注');
  const total = seat.hands.reduce((acc, hd) => acc + (hd.bet || 0), 0);
  const showRingBet = m.recap ? seat.currentBet : 0;
  // 行牌中在桌筹码尚未输赢，回补进已结算净盈亏避免误显示为亏损。
  const liveInPlay = !m.recap && !m.finished && m.phase === 'playing' ? total : 0;
  const settledNet = seat.net != null ? Math.round((seat.net + liveInPlay) * 100) / 100 : null;
  const plateNet = settledNet != null && settledNet !== 0 ? signed(settledNet) : null;
  const totalBet = m.recap ? seat.currentBet : seat.currentBet || total;
  return h('section', {
    class: ['bj-seat', seat.isMe && 'is-me', seat.isTurn && 'is-turn', seat.eliminated && 'is-out', seat.hands.length > 1 && 'is-split'],
    style: { '--dip': dip.toFixed(3), '--seat-color': `var(--seat-${seat.seat % 6}, #d9b25f)` },
    'aria-label': `${seat.number} 号位 ${seat.name}，筹码 ${fmtNum(seat.chips)}${totalBet ? `，本手下注合计 ${totalBet}` : ''}${plateNet ? `，累计 ${plateNet}` : ''}${states.length ? `，${states.join('，')}` : ''}`,
  },
  h('div', { class: 'bj-hands' },
    seat.hands.length && seat.hands.some((hd) => hd.cards.length)
      ? seat.hands.map((hd) => handEl(hd, seat, m))
      : h('div', { class: ['bj-ring', seat.betPlaced && 'has-bet'], 'aria-hidden': 'true' },
        seat.betPlaced && seat.currentBet ? [h('span', { class: 'bj-chip' }), h('span', { class: 'bj-bet-amt' }, fmtNum(seat.currentBet))] : h('span', { class: 'bj-ring-label' }, seat.eliminated ? '离桌' : '下注'))),
  showRingBet ? h('p', { class: 'bj-next-bet', 'aria-hidden': 'true' }, `本手已下注 ${fmtNum(showRingBet)}`) : null,
  h('div', { class: 'bj-plate' },
    h('span', { class: 'bj-seat-no', 'aria-hidden': 'true' }, String(seat.number)),
    h('span', { class: 'bj-name' }, seat.name),
    h('span', { class: 'bj-chips' }, fmtNum(seat.chips)),
    liveInPlay > 0 ? h('span', { class: 'bj-sum' }, `在桌 ${fmtNum(liveInPlay)}`) : (totalBet && !m.recap && seat.hands.length > 1 ? h('span', { class: 'bj-sum' }, `合计注 ${fmtNum(totalBet)}`) : null),
    m.recap && seat.lastNet != null ? h('span', { class: ['bj-net', seat.lastNet > 0 && 'is-up', seat.lastNet < 0 && 'is-down'] }, `上手 ${signed(seat.lastNet)}`) : null,
    !m.recap && plateNet ? h('span', { class: ['bj-net', settledNet > 0 && 'is-up', settledNet < 0 && 'is-down'] }, `累计 ${plateNet}`) : null,
    states.length ? h('span', { class: 'bj-seat-state' }, states.join(' · ')) : null));
}

export function render(el, ctx) {
  const st = ctx.state;
  const m = normalizeBlackjack(ctx.view, ctx.snapshot);
  st.bj = m;
  st.bjEl = el;
  st.bjCtx = ctx;
  const n = m.seats.length;
  const d = m.dealer;
  const arc = arcCopy(m.rules);

  // 庄家翻暗牌与逐张补牌演播（仅浏览器交互模式且进入新一手结算回顾时触发，不影响无 DOM 单元测试）
  const canAnimate = typeof window !== 'undefined' && ctx.interactive !== false && m.recap && m.recapHand != null && d.cards.length >= 2;
  if (canAnimate && st.animHand !== m.recapHand) {
    if (st.animTimer) clearTimeout(st.animTimer);
    st.animHand = m.recapHand;
    st.animShown = 1;
    const stepAnim = () => {
      if (!st.bjEl || !st.bjEl.isConnected || st.animHand !== m.recapHand) return;
      st.animShown = Math.min(d.cards.length, (st.animShown || 1) + 1);
      render(st.bjEl, st.bjCtx);
      if (st.animShown < d.cards.length) {
        st.animTimer = setTimeout(stepAnim, 380);
      } else {
        st.animTimer = null;
      }
    };
    st.animTimer = setTimeout(stepAnim, 360);
  } else if (!m.recap && st.animTimer) {
    clearTimeout(st.animTimer);
    st.animTimer = null;
    st.animShown = null;
  }

  const animating = Boolean(canAnimate && st.animShown != null && st.animShown < d.cards.length);
  const shownDealerCards = animating ? d.cards.slice(0, st.animShown) : d.cards;
  const dt = animating ? `庄家补牌中 (${st.animShown}/${d.cards.length})` : dealerTotalText(d);
  const handLine = m.handNo != null ? `第 ${m.handNo}${m.maxHands != null ? ` / ${m.maxHands}` : ''} 手` : null;

  const dealerCards = shownDealerCards.length
    ? shownDealerCards.map((c) => cardEl(c))
    : [h('span', { class: 'pc pc-slot', 'aria-hidden': 'true' }), h('span', { class: 'pc pc-slot', 'aria-hidden': 'true' })];
  const dealerLabel = d.cards.length
    ? `庄家手牌 ${d.cards.map((c) => (c.hidden ? '暗牌' : c.label)).join('、')}${dt ? `，${dt}` : ''}`
    : '庄家尚未发牌';

  const banner = animating
    ? `庄家翻牌补牌 · 第 ${m.recapHand} 手`
    : m.recap
      ? `上一手结算${m.recapHand != null ? ` · 第 ${m.recapHand} 手` : ''}`
      : m.finished ? '牌局结束' : (m.phase === 'betting' ? '下注阶段' : (m.phase === 'playing' ? '行牌阶段' : null));

  const skipAnimBtn = animating ? h('button', {
    type: 'button', class: 'btn btn-quiet btn-sm',
    onClick: () => {
      if (st.animTimer) clearTimeout(st.animTimer);
      st.animTimer = null;
      st.animShown = d.cards.length;
      render(el, ctx);
    },
  }, '跳过翻牌') : null;

  const table = h('div', {
    class: ['bj-table', m.recap && 'is-recap'],
    role: 'group',
    'aria-label': `二十一点牌桌，${n} 个玩家位${handLine ? `，${handLine}` : ''}`,
  },
  h('div', { class: 'bj-rail', 'aria-hidden': 'true' }),
  h('header', { class: 'bj-top' },
    h('p', { class: 'bj-round' }, [handLine, banner].filter(Boolean).join(' · ') || ' '),
    skipAnimBtn,
    shoeEl(m.shoe, m.rules.decks),
    m.shoe.discard != null ? h('p', { class: 'bj-discard', 'aria-label': `弃牌 ${m.shoe.discard} 张` },
      h('span', { class: 'bj-discard-stack', 'aria-hidden': 'true' }), h('span', { 'aria-hidden': 'true' }, `弃牌 ${fmtNum(m.shoe.discard)}`)) : null),
  h('section', { class: ['bj-dealer', d.bust && 'is-bust', d.natural && 'is-natural'], 'aria-label': dealerLabel },
    h('h2', { class: 'bj-dealer-name' }, '庄家'),
    h('div', { class: 'bj-dealer-cards', 'aria-hidden': 'true' }, dealerCards),
    dt ? h('p', { class: 'bj-dealer-total', 'aria-hidden': 'true' }, dt) : null,
    d.holeHidden ? h('p', { class: 'bj-hole-note', 'aria-hidden': 'true' }, '暗牌待翻') : null),
  arc ? s('svg', { class: 'bj-arc', viewBox: '0 0 600 90', 'aria-hidden': 'true', focusable: 'false' },
    s('path', { id: 'bj-arc-path', d: 'M 30 18 Q 300 120 570 18', fill: 'none' }),
    s('text', { class: 'bj-arc-text' }, s('textPath', { href: '#bj-arc-path', startOffset: '50%', 'text-anchor': 'middle' }, arc))) : null,
  arc ? h('p', { class: 'sr-only' }, arc) : null,
  h('div', { class: 'bj-seats', style: { '--n': n } }, m.seats.map((seat, i) => seatEl(seat, i, n, m))),
  m.rules.minBet != null ? h('p', { class: 'bj-limits' }, `注额 ${fmtNum(m.rules.minBet)} 至 ${fmtNum(m.rules.maxBet)}`) : null);

  el.replaceChildren(h('div', {
    class: ['ct', 'bj', m.phase && `phase-${m.phase}`, ctx.interactive === false && 'is-static'],
    'data-game': 'blackjack',
  }, table, m.message ? h('p', { class: 'ct-msg' }, m.message) : null));
}

function myActiveHand(m) {
  const me = m && m.seats.find((p) => p.isMe);
  if (!me) return { me: null, hand: null };
  const hand = me.hands.find((hd) => hd.active) || me.hands[me.hands.length - 1] || null;
  return { me, hand };
}

/** 把合法动作分为下注与行牌两类，不判断规则，只按 id/kind 映射到按钮。 */
export function classifyBlackjack(legal) {
  const out = { bets: [], play: {}, other: [] };
  for (const a of arr(legal)) {
    if (!a || a.id == null) continue;
    const id = String(a.id);
    if (a.kind === 'bet' || /^bet[_-]/.test(id)) out.bets.push(a);
    else if (PLAY_KEYS[id] && !out.play[id]) out.play[id] = a;
    else out.other.push(a);
  }
  out.bets.sort((x, y) => (num(x.amount) ?? 0) - (num(y.amount) ?? 0));
  return out;
}

export function dock(el, ctx) {
  const m = ctx.state.bj || normalizeBlackjack(ctx.view, ctx.snapshot);
  const wrap = h('div', { class: 'ct-dock bj-dock' });
  el.replaceChildren(wrap);
  const { me, hand } = myActiveHand(m);
  if (!ctx.legal.length) {
    genericDock(wrap, ctx);
    if (me) {
      wrap.append(h('p', { class: 'dock-note' }, [
        `你的筹码 ${fmtNum(me.chips)}`,
        me.net != null ? `累计 ${signed(me.net)}` : null,
      ].filter(Boolean).join(' · ')));
    }
    return;
  }
  const c = classifyBlackjack(ctx.legal);
  const info = [];
  if (c.bets.length) {
    if (m.handNo != null) info.push(`第 ${m.handNo}${m.maxHands != null ? `/${m.maxHands}` : ''} 手下注`);
    if (me) info.push(`你的筹码 ${fmtNum(me.chips)}`);
    if (m.rules.minBet != null) info.push(`注额 ${fmtNum(m.rules.minBet)} 至 ${fmtNum(m.rules.maxBet)}`);
  } else {
    if (me && hand) {
      const tag = me.hands.length > 1 ? `第 ${hand.index + 1}/${me.hands.length} 手` : '手牌';
      info.push(`你的${tag} ${totalText(hand) || '-'}`);
      info.push(`本手注 ${fmtNum(hand.bet)}`);
    }
    const dt = dealerTotalText(m.dealer);
    if (dt) info.push(`庄家${dt.startsWith('明牌') ? dt : ` ${dt}`}`);
    if (me) info.push(`余筹码 ${fmtNum(me.chips)}`);
  }
  if (info.length) wrap.append(h('p', { class: 'dock-note bj-info' }, info.join(' · ')));

  let hk = 0;
  const nextHot = () => (hk < 9 ? String(++hk) : null);
  if (c.bets.length) {
    const wrappedCtx = {
      ...ctx,
      act: (actionId) => {
        ctx.state.lastBetId = actionId;
        ctx.act(actionId);
      },
    };
    const rebetAction = ctx.state.lastBetId ? c.bets.find((b) => b.id === ctx.state.lastBetId) : null;
    const betButtons = c.bets.map((a) => {
      const btn = actionButton(a, null, wrappedCtx, { hotkey: nextHot(), className: 'bj-bet-act' });
      if (num(a.amount) != null) btn.prepend(h('span', { class: 'bj-chip-face', 'aria-hidden': 'true' }, fmtNum(a.amount)));
      return btn;
    });
    if (rebetAction) {
      betButtons.unshift(h('button', {
        type: 'button', class: 'btn btn-primary bj-rebet', 'data-key': 'r', disabled: Boolean(ctx.busy),
        onClick: () => wrappedCtx.act(rebetAction.id),
      }, h('kbd', { 'aria-hidden': 'true' }, 'R'), `重复上局 (${fmtNum(rebetAction.amount)})`));
    }
    wrap.append(h('div', { class: 'action-row bj-bets', role: 'group', 'aria-label': '选择本手注额' }, betButtons));
  }
  const playRow = [];
  for (const id of ['hit', 'stand', 'double', 'split']) {
    const a = c.play[id];
    if (!a) continue;
    playRow.push(actionButton(a, null, ctx, { key: PLAY_KEYS[id], hotkey: nextHot(), className: `bj-act-${id}` }));
  }
  for (const a of c.other) playRow.push(actionButton(a, null, ctx, { hotkey: nextHot() }));
  if (playRow.length) wrap.append(h('div', { class: 'action-row bj-play', role: 'group', 'aria-label': '行牌动作' }, playRow));
  wrap.append(h('p', { class: 'dock-hint' }, c.bets.length
    ? '数字键 1 至 9 选择注额按钮。'
    : '快捷键：H 要牌，S 停牌，D 加倍，P 分牌；数字键对应按钮顺序。'));
  if (ctx.interactive === false || typeof ctx.act !== 'function') {
    for (const b of wrap.querySelectorAll('button')) b.disabled = true;
  }
}

export function onKey(e, ctx) {
  if (!ctx.legal.length || ctx.interactive === false) return false;
  const k = String(e.key || '').toLowerCase();
  if (!Object.values(PLAY_KEYS).includes(k) && k !== 'r') return false;
  const btn = document.querySelector(`.bj-dock [data-key="${k}"]`);
  if (btn && !btn.disabled) { btn.click(); return true; }
  return false;
}

export function destroy(st) {
  if (st?.animTimer) clearTimeout(st.animTimer);
  if (st) st.animTimer = null;
}

export { waitingText };
