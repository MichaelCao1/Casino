// 德州扑克视图归一化（纯函数）。兼容 view 与 view.table 两层的常见字段名。
import { parseCard } from '../cards.mjs';
import { num, seatCountOf, mySeatOf } from './common.mjs';

const STREETS = {
  preflop: '翻牌前', 'pre-flop': '翻牌前', pre_flop: '翻牌前',
  flop: '翻牌圈', turn: '转牌圈', river: '河牌圈',
  showdown: '摊牌', done: '结算', ended: '结算', complete: '结算', settled: '结算',
};

export function streetLabel(s) {
  if (s == null || s === '') return '';
  const k = String(s).toLowerCase();
  return STREETS[k] ?? String(s);
}

export function toCards(v) {
  if (typeof v === 'string') {
    const t = v.trim();
    if (!t) return [];
    if (/^(?:(?:10|[2-9TJQKA])[shdc])+$/i.test(t) && !/\s/.test(t)) {
      return (t.match(/(?:10|[2-9TJQKA])[shdc]/gi) || []).map(parseCard).filter(Boolean);
    }
    return t.split(/[\s,]+/).map(parseCard).filter(Boolean);
  }
  if (!Array.isArray(v)) return [];
  return v.map(parseCard).filter(Boolean);
}

export function normalizePlayer(p, i) {
  if (!p || typeof p !== 'object') {
    return { seat: i, name: null, stack: num(p), bet: 0, folded: false, allIn: false, out: false, cards: [], hidden: null, lastAction: null };
  }
  const st = String(p.status ?? p.state ?? '').toLowerCase();
  const cards = toCards(p.cards ?? p.hand ?? p.hole ?? p.holeCards ?? p.shown);
  const cc = num(p.cardCount ?? p.holeCount);
  return {
    seat: Number.isInteger(p.seat) ? p.seat : i,
    name: typeof p.name === 'string' ? p.name : null,
    stack: num(p.stack ?? p.chips ?? p.balance ?? p.bankroll),
    bet: num(p.bet ?? p.committed ?? p.streetBet ?? p.wager ?? p.contribution) ?? 0,
    folded: Boolean(p.folded || st === 'folded' || st === 'fold'),
    out: Boolean(p.busted || p.eliminated || p.out || st === 'out' || st === 'busted' || st === 'sitout'),
    allIn: Boolean(p.allIn || p.allin || st === 'allin' || st === 'all-in' || st === 'all_in'),
    cards,
    hidden: cards.length ? 0 : cc,
    lastAction: p.lastAction ?? p.last ?? null,
  };
}

export function normalizeHoldem(view, snapshot) {
  const v = view && typeof view === 'object' ? view : {};
  const table = v.table && typeof v.table === 'object' && !Array.isArray(v.table) ? v.table : {};
  const snap = snapshot || {};
  const pick = (...keys) => {
    for (const src of [v, table]) {
      for (const k of keys) if (src[k] !== undefined && src[k] !== null) return src[k];
    }
    return undefined;
  };
  const mySeat = mySeatOf(snap);
  let raw = pick('players', 'seats', 'seatViews');
  if (!Array.isArray(raw)) raw = [];
  const players = raw.map(normalizePlayer);
  const count = Math.max(players.length, seatCountOf(snap) || 0, 2);
  const have = new Set(players.map((p) => p.seat));
  for (let i = 0; players.length < count && i < count + 8; i++) {
    if (!have.has(i)) players.push(normalizePlayer(null, i));
  }
  players.sort((a, b) => a.seat - b.seat);

  const boardRaw = pick('community', 'communityCards', 'boardCards', 'board');
  const community = Array.isArray(boardRaw) || typeof boardRaw === 'string' ? toCards(boardRaw) : [];

  let hand = toCards(v.hand ?? v.hole ?? v.holeCards ?? table.hand);
  const me = mySeat != null ? players.find((p) => p.seat === mySeat) : null;
  if (me) {
    if (hand.length && !me.cards.length) { me.cards = hand; me.hidden = 0; }
    else if (!hand.length && me.cards.length) hand = me.cards;
  }

  const potsRaw = pick('pots', 'sidePots');
  const pots = Array.isArray(potsRaw)
    ? potsRaw.map((p, i) => {
      const label = i === 0 ? '主池' : `边池 ${i}`;
      if (p && typeof p === 'object') {
        return {
          amount: num(p.amount ?? p.size ?? p.total) ?? 0,
          eligible: Array.isArray(p.eligible) ? p.eligible : Array.isArray(p.seats) ? p.seats : null,
          label,
        };
      }
      return { amount: num(p) ?? 0, eligible: null, label };
    })
    : [];
  let pot = num(pick('pot', 'potTotal', 'totalPot'));
  if (pot == null && pots.length) pot = pots.reduce((s, p) => s + p.amount, 0);

  return {
    players,
    community,
    hand,
    pots,
    pot: pot ?? 0,
    button: num(pick('button', 'dealer', 'buttonSeat', 'dealerSeat', 'btn')),
    street: pick('street', 'phase', 'stage', 'round') ?? null,
    mySeat,
    turn: Number.isInteger(snap.turn) ? snap.turn : num(pick('turn', 'actor', 'toAct')),
    toCall: num(pick('toCall', 'callAmount', 'owe')),
    minRaise: num(pick('minRaise', 'minRaiseTo')),
    blinds: pick('blinds') ?? null,
    handNo: num(pick('handNumber', 'handNo', 'hand_no')),
  };
}
