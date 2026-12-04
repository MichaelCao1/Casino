// 十三水牌桌：朱漆桌面上的三层墩位（头墩 3 / 中墩 5 / 尾墩 5）构成金字塔，对手的 13 张牌背排在上方。
// 摆牌：引擎预设一键载入；鼠标与触屏可拖拽交换，点选两张牌交换，点空位或墩名移动；
// 键盘用方向键移动焦点、空格选中/交换、1/2/3 放入头/中/尾墩、0 放回待摆区，行动区提供同等按钮。
// 提交内容为与引擎 resolveAction 一致的规范串 set:F|M|B（每墩按点数降序、花色 ♠♥♣♦），并给出等价 JSON。
// 牌型、倒水与计分全部来自 ctx.legal / ctx.view；前端不重复实现规则。
import { h, fmtNum } from '../dom.mjs';
import { parseCard } from '../cards.mjs';
import { displaySeat, mySeatOf, seatName } from '../models/common.mjs';
import { cardEl, backEl } from './cards.mjs';
import { genericDock, actionButton, waitingText } from './dock.mjs';

export const LANES = Object.freeze(['front', 'middle', 'back']);
export const LANE_SIZE = Object.freeze({ front: 3, middle: 5, back: 5 });
export const LANE_NAME = Object.freeze({ front: '头墩', middle: '中墩', back: '尾墩', pool: '待摆区' });
const LANE_CHAR = { front: '头', middle: '中', back: '尾' };
const RANK_ORDER = '23456789TJQKA';
const SUIT_ORDER = { S: 3, H: 2, C: 1, D: 0 };
const SUIT_SYMBOL = { '♠': 'S', '♥': 'H', '♣': 'C', '♦': 'D', '♤': 'S', '♡': 'H', '♧': 'C', '♢': 'D' };

const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
const arr = (x) => (Array.isArray(x) ? x : []);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v) => (typeof v === 'string' && v ? v : null);

export function signed(n) {
  if (n == null) return '';
  if (n > 0) return `+${fmtNum(n)}`;
  if (n < 0) return `-${fmtNum(Math.abs(n))}`;
  return '0';
}

// ---------------------------------------------------------------------------
// 纯函数：牌 ID、规范串、输入解析、摆墩操作（Node 可测）
// ---------------------------------------------------------------------------

/** 规范牌 ID：AS、TD；接受 10h、♠A、{id}、{rank,suit}。无法识别返回 null。 */
export function normId(x) {
  if (x && typeof x === 'object') {
    if (typeof x.id === 'string') return normId(x.id);
    if (x.rank != null && x.suit != null) return normId(`${x.rank}${x.suit}`);
    return null;
  }
  if (typeof x !== 'string') return null;
  let t = x.trim();
  if (!t) return null;
  if (SUIT_SYMBOL[t[0]]) t = t.slice(1) + SUIT_SYMBOL[t[0]];
  else if (SUIT_SYMBOL[t[t.length - 1]]) t = t.slice(0, -1) + SUIT_SYMBOL[t[t.length - 1]];
  t = t.toUpperCase().replace(/\s+/g, '');
  if (t.startsWith('10')) t = `T${t.slice(2)}`;
  return /^[2-9TJQKA][SHCD]$/.test(t) ? t : null;
}

export function compareIds(a, b) {
  return (RANK_ORDER.indexOf(b[0]) - RANK_ORDER.indexOf(a[0])) || (SUIT_ORDER[b[1]] - SUIT_ORDER[a[1]]);
}

export function sortIds(ids) {
  return [...ids].sort(compareIds);
}

/** 与引擎 evaluateArrangement().id 相同的规范动作串。 */
export function canonicalId(lanes) {
  return `set:${sortIds(lanes.front).join(',')}|${sortIds(lanes.middle).join(',')}|${sortIds(lanes.back).join(',')}`;
}

/** 等价 JSON（resolveAction 的 { front, middle, back } 形式），键顺序与牌序固定。 */
export function arrangementJSON(lanes) {
  return JSON.stringify({ front: sortIds(lanes.front), middle: sortIds(lanes.middle), back: sortIds(lanes.back) });
}

function lanesFromObject(o) {
  if (Array.isArray(o)) return o.length === 3 && o.every(Array.isArray) ? o : null;
  if (!o || typeof o !== 'object') return null;
  let f = o.front;
  let m = o.middle;
  let b = o.back;
  if (o.lanes && typeof o.lanes === 'object') {
    if (Array.isArray(o.lanes) && o.lanes.length === 3) [f, m, b] = o.lanes;
    else if (!Array.isArray(o.lanes)) ({ front: f, middle: m, back: b } = o.lanes);
  }
  return [f, m, b].every(Array.isArray) ? [f, m, b] : null;
}

/**
 * 解析用户粘贴的 set: 串或 JSON，只做结构校验（3/5/5、无重复、均为本人手牌）。
 * 是否倒水由引擎在提交时判定。返回 { ok, lanes, id, json } 或 { ok:false, error }。
 */
export function parseArrangementInput(input, handIds) {
  const fail = (error) => ({ ok: false, error });
  let raw;
  if (typeof input === 'string') {
    const t = input.trim();
    if (!t) return fail('请输入摆墩内容');
    if (/^set:/i.test(t)) {
      const parts = t.slice(4).split('|');
      if (parts.length !== 3) return fail('格式应为 set:头墩3张|中墩5张|尾墩5张');
      raw = parts.map((p) => p.split(/[,\s]+/).filter(Boolean));
    } else if (t.startsWith('{') || t.startsWith('[')) {
      let o;
      try { o = JSON.parse(t); } catch { return fail('JSON 解析失败，请检查引号与括号'); }
      raw = lanesFromObject(o);
    } else {
      return fail('无法识别：请粘贴 set:… 串或 {"front":[…],"middle":[…],"back":[…]} JSON');
    }
  } else {
    raw = lanesFromObject(input);
  }
  if (!raw) return fail('缺少 front、middle、back 三墩');
  const lanes = {};
  for (let i = 0; i < 3; i++) {
    const lane = LANES[i];
    const ids = [];
    for (const item of raw[i]) {
      const id = normId(item);
      if (!id) return fail(`${LANE_NAME[lane]}含无法识别的牌：${typeof item === 'string' ? item : JSON.stringify(item)}`);
      ids.push(id);
    }
    if (ids.length !== LANE_SIZE[lane]) return fail(`${LANE_NAME[lane]}需要 ${LANE_SIZE[lane]} 张，收到 ${ids.length} 张`);
    lanes[lane] = ids;
  }
  const all = [...lanes.front, ...lanes.middle, ...lanes.back];
  const seen = new Set();
  for (const id of all) {
    if (seen.has(id)) return fail(`重复的牌：${id}`);
    seen.add(id);
  }
  if (Array.isArray(handIds) && handIds.length) {
    const own = new Set(handIds);
    const extra = all.find((id) => !own.has(id));
    if (extra) return fail(`不是你的手牌：${extra}`);
  }
  return { ok: true, lanes, id: canonicalId(lanes), json: arrangementJSON(lanes) };
}

const cloneArr = (a) => ({ front: [...a.front], middle: [...a.middle], back: [...a.back], pool: [...a.pool] });
const capacity = (lane) => (lane === 'pool' ? 13 : LANE_SIZE[lane]);

export function emptyArrangement(handIds) {
  return { front: [], middle: [], back: [], pool: sortIds(handIds) };
}

/** 由三墩构造编辑状态；三墩不属于手牌时返回 null。 */
export function fromLanes(lanes, handIds) {
  const own = new Set(handIds);
  const used = [...arr(lanes.front), ...arr(lanes.middle), ...arr(lanes.back)];
  if (used.some((id) => !own.has(id)) || new Set(used).size !== used.length) return null;
  const set = new Set(used);
  return {
    front: [...lanes.front], middle: [...lanes.middle], back: [...lanes.back],
    pool: sortIds(handIds.filter((id) => !set.has(id))),
  };
}

export function locate(a, id) {
  for (const lane of [...LANES, 'pool']) {
    const i = a[lane].indexOf(id);
    if (i >= 0) return { lane, index: i };
  }
  return null;
}

export function isComplete(a) {
  return a.pool.length === 0 && LANES.every((l) => a[l].length === LANE_SIZE[l]);
}

export function swapCards(a, x, y) {
  const px = locate(a, x);
  const py = locate(a, y);
  if (!px || !py || x === y) return a;
  const n = cloneArr(a);
  n[px.lane][px.index] = y;
  n[py.lane][py.index] = x;
  if (px.lane === 'pool' || py.lane === 'pool') n.pool = sortIds(n.pool);
  return n;
}

/** 移动一张牌到某墩（可指定位置）；目标墩已满或无变化时原样返回。 */
export function moveCard(a, id, lane, index) {
  const p = locate(a, id);
  if (!p || !a[lane]) return a;
  if (p.lane === lane) {
    if (lane === 'pool' || index == null || index === p.index) return a;
    const n = cloneArr(a);
    n[lane].splice(p.index, 1);
    n[lane].splice(Math.min(index, n[lane].length), 0, id);
    return n;
  }
  if (a[lane].length >= capacity(lane)) return a;
  const n = cloneArr(a);
  n[p.lane].splice(p.index, 1);
  if (index == null) n[lane].push(id);
  else n[lane].splice(Math.min(index, n[lane].length), 0, id);
  if (lane === 'pool') n.pool = sortIds(n.pool);
  return n;
}

/** 墩内左右换位（纯展示顺序）。 */
export function shiftCard(a, id, dir) {
  const p = locate(a, id);
  if (!p || p.lane === 'pool') return a;
  const j = p.index + dir;
  if (j < 0 || j >= a[p.lane].length) return a;
  const n = cloneArr(a);
  [n[p.lane][p.index], n[p.lane][j]] = [n[p.lane][j], n[p.lane][p.index]];
  return n;
}

/** 按待摆区降序补齐：尾墩、中墩、头墩依次补满（确定性，不做牌型判断）。 */
export function autoFill(a) {
  const n = cloneArr(a);
  const pool = sortIds(n.pool);
  for (const lane of ['back', 'middle', 'front']) {
    while (n[lane].length < LANE_SIZE[lane] && pool.length) n[lane].push(pool.shift());
  }
  n.pool = pool;
  return n;
}

export function swapLanes(a, x, y) {
  if (LANE_SIZE[x] !== LANE_SIZE[y]) return a;
  const n = cloneArr(a);
  [n[x], n[y]] = [n[y], n[x]];
  return n;
}

export function tidy(a) {
  return { front: sortIds(a.front), middle: sortIds(a.middle), back: sortIds(a.back), pool: sortIds(a.pool) };
}

// ---------------------------------------------------------------------------
// 实时本地牌型与倒水预检（严格遵循 Arena House Edition v1 规则）
// ---------------------------------------------------------------------------

const RANK_NAME = { 14: 'A', 13: 'K', 12: 'Q', 11: 'J', 10: '10', 9: '9', 8: '8', 7: '7', 6: '6', 5: '5', 4: '4', 3: '3', 2: '2' };

function cardRankNum(id) {
  return RANK_ORDER.indexOf(id[0]) + 2;
}

function compareTuples(a, b) {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

function evalFront3(ids) {
  if (ids.length !== 3) return null;
  const ranks = ids.map(cardRankNum).sort((a, b) => b - a);
  const cnt = new Map();
  for (const r of ranks) cnt.set(r, (cnt.get(r) || 0) + 1);
  const groups = [...cnt.entries()].sort((a, b) => (b[1] - a[1]) || (b[0] - a[0]));
  if (groups[0][1] === 3) {
    return { cat: 3, tuple: [3, groups[0][0], 0, 0, 0, 0], label: `三条(${RANK_NAME[groups[0][0]]})`, royalty: 2 };
  }
  if (groups[0][1] === 2) {
    return { cat: 1, tuple: [1, groups[0][0], groups[1][0], 0, 0, 0], label: `一对(${RANK_NAME[groups[0][0]]})`, royalty: 0 };
  }
  return { cat: 0, tuple: [0, ranks[0], ranks[1], ranks[2], 0, 0], label: `高牌(${RANK_NAME[ranks[0]]})`, royalty: 0 };
}

function evalFive(ids, lane) {
  if (ids.length !== 5) return null;
  const ranks = ids.map(cardRankNum).sort((a, b) => b - a);
  const flush = ids.every((id) => id[1] === ids[0][1]);
  const uniq = [...new Set(ranks)];
  let straightHigh = 0;
  if (uniq.length === 5) {
    if (uniq[0] - uniq[4] === 4) straightHigh = uniq[0];
    else if (uniq[0] === 14 && uniq[1] === 5 && uniq[4] === 2) straightHigh = 5;
  }
  const cnt = new Map();
  for (const r of ranks) cnt.set(r, (cnt.get(r) || 0) + 1);
  const groups = [...cnt.entries()].sort((a, b) => (b[1] - a[1]) || (b[0] - a[0]));
  const mid = lane === 'middle';
  if (flush && straightHigh) {
    return { cat: 8, tuple: [8, straightHigh, 0, 0, 0, 0], label: straightHigh === 14 ? '皇家同花顺' : `同花顺(${RANK_NAME[straightHigh]}高)`, royalty: mid ? 9 : 4 };
  }
  if (groups[0][1] === 4) {
    return { cat: 7, tuple: [7, groups[0][0], groups[1][0], 0, 0, 0], label: `铁支(${RANK_NAME[groups[0][0]]})`, royalty: mid ? 7 : 3 };
  }
  if (groups[0][1] === 3 && groups[1][1] === 2) {
    return { cat: 6, tuple: [6, groups[0][0], groups[1][0], 0, 0, 0], label: `葫芦(${RANK_NAME[groups[0][0]]}带${RANK_NAME[groups[1][0]]})`, royalty: mid ? 1 : 0 };
  }
  if (flush) {
    return { cat: 5, tuple: [5, ...ranks], label: `同花(${RANK_NAME[ranks[0]]}高)`, royalty: 0 };
  }
  if (straightHigh) {
    return { cat: 4, tuple: [4, straightHigh, 0, 0, 0, 0], label: `顺子(${RANK_NAME[straightHigh]}高)`, royalty: 0 };
  }
  if (groups[0][1] === 3) {
    return { cat: 3, tuple: [3, groups[0][0], groups[1][0], groups[2][0], 0, 0], label: `三条(${RANK_NAME[groups[0][0]]})`, royalty: 0 };
  }
  if (groups[0][1] === 2 && groups[1][1] === 2) {
    return { cat: 2, tuple: [2, groups[0][0], groups[1][0], groups[2][0], 0, 0], label: `两对(${RANK_NAME[groups[0][0]]}/${RANK_NAME[groups[1][0]]})`, royalty: 0 };
  }
  if (groups[0][1] === 2) {
    return { cat: 1, tuple: [1, groups[0][0], groups[1][0], groups[2][0], groups[3][0], 0], label: `一对(${RANK_NAME[groups[0][0]]})`, royalty: 0 };
  }
  return { cat: 0, tuple: [0, ...ranks], label: `高牌(${RANK_NAME[ranks[0]]})`, royalty: 0 };
}

export function previewLocalArrangement(arr) {
  const f = evalFront3(arr.front);
  const m = evalFive(arr.middle, 'middle');
  const b = evalFive(arr.back, 'back');
  const reasons = [];
  if (f && m && compareTuples(f.tuple, m.tuple) > 0) reasons.push(`头墩（${f.label}）强于中墩（${m.label}）`);
  if (m && b && compareTuples(m.tuple, b.tuple) > 0) reasons.push(`中墩（${m.label}）强于尾墩（${b.label}）`);
  if (!m && f && b && compareTuples(f.tuple, b.tuple) > 0) reasons.push(`头墩（${f.label}）强于尾墩（${b.label}）`);
  return {
    lanes: { front: f, middle: m, back: b },
    foul: reasons.length > 0,
    foulReason: reasons.join('，'),
    totalRoyalty: (f?.royalty || 0) + (m?.royalty || 0) + (b?.royalty || 0),
  };
}

// ---------------------------------------------------------------------------
// 视图归一化
// ---------------------------------------------------------------------------

function laneInfo(raw) {
  const r = obj(raw);
  let ids = arr(r.ids).map(normId).filter(Boolean);
  if (!ids.length) ids = arr(r.cards).map(normId).filter(Boolean);
  if (!ids.length) return null;
  return { ids, label: str(r.label), royalty: num(r.royalty) ?? 0 };
}

function normArrangement(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const n = raw.natural && typeof raw.natural === 'object' ? raw.natural : null;
  return {
    id: str(raw.id),
    kind: str(raw.kind) || (n ? 'natural' : 'set'),
    label: str(raw.label),
    foul: Boolean(raw.foul),
    foulReason: str(raw.foulReason),
    totalRoyalty: num(raw.totalRoyalty) ?? 0,
    natural: n ? { code: str(n.code), label: str(n.label), points: num(n.points), description: str(n.description) } : null,
    lanes: { front: laneInfo(raw.front), middle: laneInfo(raw.middle), back: laneInfo(raw.back) },
  };
}

function presetFromAction(a, i) {
  let lanes = { front: laneInfo(a.front), middle: laneInfo(a.middle), back: laneInfo(a.back) };
  if (!LANES.every((l) => lanes[l]) && typeof a.id === 'string' && a.id.startsWith('set:')) {
    const parsed = parseArrangementInput(a.id, null);
    if (parsed.ok) lanes = { front: { ids: parsed.lanes.front, label: null, royalty: 0 }, middle: { ids: parsed.lanes.middle, label: null, royalty: 0 }, back: { ids: parsed.lanes.back, label: null, royalty: 0 } };
  }
  if (!LANES.every((l) => lanes[l] && lanes[l].ids.length === LANE_SIZE[l])) return null;
  return {
    id: String(a.id),
    action: a,
    rank: num(a.presetRank) ?? i + 1,
    styleLabel: str(a.styleLabel),
    summary: str(a.summary) || str(a.label),
    label: str(a.label),
    totalRoyalty: num(a.totalRoyalty) ?? 0,
    score: num(a.heuristicScore),
    foul: Boolean(a.foul),
    lanes,
    key: canonicalId({ front: lanes.front.ids, middle: lanes.middle.ids, back: lanes.back.ids }),
  };
}

/** 十三水视图归一化（纯函数，可在 Node 中测试）。 */
export function normalizeChinesePoker(view, snapshot, legal) {
  const v = obj(view);
  const t = obj(v.table);
  const snap = snapshot || {};
  const mySeat = Number.isInteger(v.seat) ? v.seat : (v.seat === null ? null : mySeatOf(snap));
  const phase = str(v.phase) || str(t.phase) || (snap.outcome ? 'settled' : 'arrange');
  const settled = phase === 'settled' || Boolean(snap.outcome);
  const handIds = (arr(v.handIds).length ? arr(v.handIds) : arr(v.hand)).map(normId).filter(Boolean);

  const players = arr(t.players).map((p, i) => {
    const r = obj(p);
    const seat = Number.isInteger(r.seat) ? r.seat : i;
    return {
      seat,
      isSelf: Boolean(r.isSelf) || seat === mySeat,
      name: seatName(snap, seat),
      number: displaySeat(snap, seat),
      status: str(r.status),
      submitted: Boolean(r.submitted),
      hidden: Boolean(r.hidden),
      cardBacks: num(r.cardBacks) ?? (r.hidden ? 13 : 0),
      cards: arr(r.cards).map(normId).filter(Boolean),
      arrangement: normArrangement(r.arrangement),
      score: num(r.score),
      breakdown: r.scoreBreakdown && typeof r.scoreBreakdown === 'object' ? r.scoreBreakdown : null,
    };
  });

  const presets = [];
  const naturals = [];
  arr(legal).forEach((a, i) => {
    if (!a || a.id == null) return;
    const id = String(a.id);
    if (a.kind === 'natural' || id.startsWith('natural:')) { naturals.push(a); return; }
    const p = presetFromAction(a, i);
    if (p) presets.push(p);
  });
  presets.sort((x, y) => x.rank - y.rank);

  const canEdit = v.canEditArrangement === true || (v.canEditArrangement == null && presets.length > 0);
  return {
    phase,
    settled,
    mySeat,
    seatCount: num(v.seats) ?? players.length,
    handIds,
    players,
    presets,
    naturals,
    editable: !settled && mySeat != null && canEdit && handIds.length === 13,
    message: str(v.message),
    pendingSeats: arr(t.pendingSeats).filter(Number.isInteger),
    submittedSeats: arr(t.submittedSeats).filter(Number.isInteger),
    comparisons: arr(t.comparisons).filter((c) => c && typeof c === 'object'),
    homerun: t.homerun && typeof t.homerun === 'object' ? t.homerun : null,
    winners: arr(t.winners).filter(Number.isInteger),
    naturalOption: v.naturalOption && typeof v.naturalOption === 'object' ? v.naturalOption : null,
  };
}

/** 当前编辑结果与哪个引擎预设完全一致（按规范串比较）。 */
export function matchPreset(presets, a) {
  if (!a || !isComplete(a)) return null;
  const key = canonicalId(a);
  return arr(presets).find((p) => p.id === key || p.key === key) || null;
}

/** 自定义提交：优先使用集成方提供的 actInput/actCustom（服务端走 resolveAction），否则用 act。 */
export function sendArrangement(ctx, id) {
  const fn = typeof ctx.actInput === 'function' ? ctx.actInput
    : typeof ctx.actCustom === 'function' ? ctx.actCustom
      : ctx.act;
  if (typeof fn === 'function') return fn(id);
  return undefined;
}

// ---------------------------------------------------------------------------
// 编辑状态与交互
// ---------------------------------------------------------------------------

const cardLabel = (id) => {
  const c = parseCard(id);
  return c && c.label ? c.label : id;
};

function ensureEditor(st, m) {
  const key = `${m.mySeat}|${m.handIds.join(',')}`;
  if (st.cp && st.cp.key === key) return st.cp;
  const first = m.presets[0];
  const initial = (first && fromLanes({ front: first.lanes.front.ids, middle: first.lanes.middle.ids, back: first.lanes.back.ids }, m.handIds))
    || emptyArrangement(m.handIds);
  st.cp = {
    key, arr: initial, sel: null, focus: null, confirm: null,
    importText: '', importMsg: null, importOk: false, ioOpen: false, suppress: false, note: '',
  };
  return st.cp;
}

function liveEl(st) {
  if (!st.cpLive) st.cpLive = h('p', { class: 'dock-note cp-live', id: 'cp-live', 'aria-live': 'polite' });
  return st.cpLive;
}

function note(st, text) {
  if (st.cp) st.cp.note = text;
  const el = liveEl(st);
  el.textContent = text;
}

function changed(cp) {
  cp.confirm = null;
}

function rerender(st) {
  if (!st.cpEl || !st.cpCtx) return;
  const active = document.activeElement;
  const cmd = active && active.dataset ? active.dataset.cpCmd : null;
  render(st.cpEl, st.cpCtx);
  const match = st.cpEl.closest ? st.cpEl.closest('.match') : null;
  const dockEl = match ? match.querySelector('.dock') : null;
  if (dockEl) {
    dock(dockEl, st.cpCtx);
    if (cmd) {
      const again = [...dockEl.querySelectorAll('[data-cp-cmd]')].find((b) => b.dataset.cpCmd === cmd);
      if (again && !again.disabled) again.focus({ preventScroll: true });
    }
  }
}

function canEditNow(st) {
  const ctx = st.cpCtx;
  const m = st.cpModel;
  return Boolean(ctx && m && m.editable && ctx.interactive !== false && !ctx.busy);
}

function onCardTap(st, id) {
  const cp = st.cp;
  if (!cp || cp.suppress || !canEditNow(st)) return;
  if (!cp.sel) {
    cp.sel = id;
    note(st, `已选 ${cardLabel(id)}：点另一张牌交换，点空位或墩名移动`);
  } else if (cp.sel === id) {
    cp.sel = null;
    note(st, '已取消选择');
  } else {
    const other = cp.sel;
    cp.arr = swapCards(cp.arr, other, id);
    cp.sel = null;
    changed(cp);
    note(st, `已交换 ${cardLabel(other)} 与 ${cardLabel(id)}`);
  }
  cp.focus = `c:${id}`;
  rerender(st);
}

function moveWithNote(st, id, lane, index) {
  const cp = st.cp;
  const before = cp.arr;
  const next = moveCard(before, id, lane, index);
  if (next === before) {
    const full = lane !== 'pool' && locate(before, id)?.lane !== lane && before[lane].length >= LANE_SIZE[lane];
    note(st, full
      ? `${LANE_NAME[lane]}已满 ${LANE_SIZE[lane]} 张，可把牌拖到该墩某张牌上交换`
      : `${cardLabel(id)} 位置未变`);
  } else {
    cp.arr = next;
    cp.sel = null;
    changed(cp);
    note(st, `${cardLabel(id)} 已放入${LANE_NAME[lane]}`);
  }
  cp.focus = `c:${id}`;
  rerender(st);
}

function placeSelected(st, lane, index) {
  const cp = st.cp;
  if (!cp || !canEditNow(st)) return;
  if (!cp.sel) {
    note(st, '请先点选一张牌');
    return;
  }
  moveWithNote(st, cp.sel, lane, index);
}

function applyArr(st, next, text) {
  const cp = st.cp;
  if (!canEditNow(st)) return;
  if (next !== cp.arr) { cp.arr = next; changed(cp); }
  cp.sel = null;
  note(st, text);
  rerender(st);
}

function dropTargetAt(x, y, src) {
  const el = document.elementFromPoint(x, y);
  if (!el || !el.closest) return null;
  const card = el.closest('.cp-board [data-card-id]');
  if (card && card !== src) return card;
  const slot = el.closest('.cp-board [data-drop-slot]');
  if (slot) return slot;
  return el.closest('.cp-board [data-drop-lane]');
}

function dropOn(st, id, t) {
  const cp = st.cp;
  if (t.dataset.cardId) {
    const other = t.dataset.cardId;
    cp.arr = swapCards(cp.arr, id, other);
    cp.sel = null;
    cp.focus = `c:${id}`;
    changed(cp);
    note(st, `已交换 ${cardLabel(id)} 与 ${cardLabel(other)}`);
    rerender(st);
    return;
  }
  const lane = t.dataset.dropSlot || t.dataset.dropLane;
  if (!lane) return;
  moveWithNote(st, id, lane, t.dataset.dropSlot && t.dataset.index != null ? Number(t.dataset.index) : undefined);
}

function attachDrag(btn, st, id) {
  btn.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!canEditNow(st)) return;
    const sx = e.clientX;
    const sy = e.clientY;
    const pid = e.pointerId;
    let ghost = null;
    let over = null;
    const setOver = (t) => {
      if (over === t) return;
      if (over) over.classList.remove('is-drop-over');
      over = t;
      if (over) over.classList.add('is-drop-over');
    };
    const onMove = (ev) => {
      if (ev.pointerId !== pid) return;
      if (!ghost) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 8) return;
        const r = btn.getBoundingClientRect();
        ghost = h('div', { class: 'ct cp-ghost', 'aria-hidden': 'true', style: { width: `${r.width}px`, height: `${r.height}px` } },
          btn.firstElementChild ? btn.firstElementChild.cloneNode(true) : null);
        document.body.append(ghost);
        btn.classList.add('is-dragging');
      }
      ev.preventDefault();
      ghost.style.transform = `translate3d(${ev.clientX - ghost.offsetWidth / 2}px, ${ev.clientY - ghost.offsetHeight * 0.6}px, 0) rotate(-4deg)`;
      setOver(dropTargetAt(ev.clientX, ev.clientY, btn));
    };
    const finish = (ev, commit) => {
      if (ev.pointerId !== pid) return;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      if (!ghost) return;
      const t = commit ? dropTargetAt(ev.clientX, ev.clientY, btn) : null;
      ghost.remove();
      setOver(null);
      btn.classList.remove('is-dragging');
      if (st.cp) {
        st.cp.suppress = true;
        setTimeout(() => { if (st.cp) st.cp.suppress = false; }, 0);
      }
      if (t) dropOn(st, id, t);
    };
    const onUp = (ev) => finish(ev, true);
    const onCancel = (ev) => finish(ev, false);
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  });
}

// ---------------------------------------------------------------------------
// 渲染
// ---------------------------------------------------------------------------

function faceOf(id, small = false) {
  const c = parseCard(id);
  return c ? cardEl(c, { small }) : cardEl(id, { small });
}

function cardNode(st, id, lane, index, row, editable) {
  const cp = st.cp;
  if (!editable) {
    return h('span', { class: 'cp-card is-static', 'data-card-id': id, role: 'img', 'aria-label': cardLabel(id) }, faceOf(id));
  }
  const sel = cp.sel === id;
  const key = `c:${id}`;
  const b = h('button', {
    type: 'button',
    class: ['cp-card', sel && 'is-selected'],
    'data-card-id': id,
    'data-lane': lane,
    'data-index': index,
    'data-nav-row': row,
    'data-nav-col': index,
    'data-focus-key': key,
    tabindex: -1,
    'aria-pressed': sel ? 'true' : 'false',
    'aria-label': `${cardLabel(id)}，${LANE_NAME[lane]}第 ${index + 1} 张${sel ? '，已选中' : ''}`,
    onClick: () => onCardTap(st, id),
    onFocus: () => { cp.focus = key; },
  }, faceOf(id));
  attachDrag(b, st, id);
  return b;
}

function slotNode(st, lane, index, row, editable) {
  if (!editable) return h('span', { class: 'cp-slot is-static', 'aria-hidden': 'true' }, h('span', { class: 'cp-slot-mark' }, LANE_CHAR[lane]));
  const cp = st.cp;
  const key = `s:${lane}:${index}`;
  return h('button', {
    type: 'button',
    class: 'cp-slot',
    'data-drop-slot': lane,
    'data-index': index,
    'data-nav-row': row,
    'data-nav-col': index,
    'data-focus-key': key,
    tabindex: -1,
    'aria-label': `${LANE_NAME[lane]}空位 ${index + 1}${cp.sel ? `，放入 ${cardLabel(cp.sel)}` : ''}`,
    onClick: () => placeSelected(st, lane, index),
    onFocus: () => { cp.focus = key; },
  }, h('span', { class: 'cp-slot-mark', 'aria-hidden': 'true' }, LANE_CHAR[lane]));
}

function laneRow(st, lane, row, ids, info, editable, extraClass) {
  const size = LANE_SIZE[lane];
  const slots = [];
  for (let i = 0; i < size; i++) {
    slots.push(ids[i] ? cardNode(st, ids[i], lane, i, row, editable) : slotNode(st, lane, i, row, editable));
  }
  const handText = info && info.label ? info.label : null;
  const bonus = info && info.royalty > 0 ? `+${info.royalty} 水` : null;
  const head = [
    h('span', { class: 'cp-lane-char', 'aria-hidden': 'true' }, LANE_CHAR[lane]),
    h('span', { class: 'cp-lane-name' }, LANE_NAME[lane]),
    h('span', { class: 'cp-lane-count' }, `${ids.length}/${size}`),
    handText ? h('span', { class: 'cp-lane-hand' }, handText) : null,
    bonus ? h('span', { class: 'cp-lane-bonus' }, bonus) : null,
  ];
  return h('div', {
    class: ['cp-lane', `lane-${lane}`, ids.length === size && 'is-full', extraClass],
    'data-drop-lane': editable ? lane : null,
    role: 'group',
    'aria-label': `${LANE_NAME[lane]}，${size} 张，已放 ${ids.length} 张${handText ? `，${handText}` : ''}${bonus ? `，${bonus}` : ''}`,
  },
  editable
    ? h('button', {
      type: 'button', class: 'cp-lane-head', tabindex: -1,
      'aria-label': `把所选牌放入${LANE_NAME[lane]}`,
      onClick: () => placeSelected(st, lane),
    }, head)
    : h('div', { class: 'cp-lane-head' }, head),
  h('div', { class: 'cp-slots', style: { '--size': size } }, slots));
}

function poolRow(st, ids, editable) {
  const nodes = ids.map((id, i) => cardNode(st, id, 'pool', i, 3, editable));
  if (!nodes.length && editable) {
    nodes.push(h('button', {
      type: 'button', class: 'cp-pool-drop', 'data-drop-slot': 'pool', 'data-nav-row': 3, 'data-nav-col': 0,
      'data-focus-key': 'p:drop', tabindex: -1,
      onClick: () => placeSelected(st, 'pool'),
      onFocus: () => { st.cp.focus = 'p:drop'; },
    }, '13 张已全部上墩 · 拖到这里或按 0 放回待摆区'));
  }
  if (!nodes.length) return null;
  return h('div', {
    class: ['cp-pool', ids.length && 'has-cards'],
    'data-drop-lane': editable ? 'pool' : null,
    role: 'group',
    'aria-label': `待摆区，${ids.length} 张`,
  },
  h('p', { class: 'cp-pool-title' }, `待摆 ${ids.length} 张`),
  h('div', { class: 'cp-pool-cards' }, nodes));
}

function opponentsStrip(m, ctx) {
  const others = m.players.filter((p) => !p.isSelf);
  if (!others.length) return null;
  return h('div', { class: 'cp-opps', role: 'list', 'aria-label': '其他席位' }, others.map((p) => {
    const backs = Math.min(13, p.cardBacks || 13);
    const isPending = !p.submitted;
    return h('div', {
      class: ['cp-opp', p.submitted && 'is-locked'],
      role: 'listitem',
      style: { '--seat-color': `var(--seat-${p.seat % 6}, #d9b25f)` },
      'aria-label': `${p.number} 号位 ${p.name}，${p.submitted ? '已锁墩' : '摆牌中'}，手牌不可见`,
    },
    h('div', { class: 'cp-opp-fan', 'aria-hidden': 'true' }, Array.from({ length: backs }, () => backEl(true))),
    h('p', { class: 'cp-opp-meta', 'aria-hidden': 'true' },
      h('span', { class: 'cp-seat-no' }, String(p.number)),
      h('span', { class: 'cp-opp-name' }, p.name),
      h('span', { class: 'cp-opp-state' }, isPending ? '摆牌中' : '已锁墩')));
  }));
}

function laneIdsOf(arrangement) {
  if (!arrangement) return null;
  const L = arrangement.lanes;
  if (!LANES.every((l) => L[l])) return null;
  return { front: L.front.ids, middle: L.middle.ids, back: L.back.ids };
}

function arrangeView(ctx, m) {
  const st = ctx.state;
  const me = m.players.find((p) => p.isSelf) || null;
  const editable = m.editable;
  const interactive = editable && ctx.interactive !== false;
  let board = null;
  if (editable) {
    const cp = ensureEditor(st, m);
    const matched = matchPreset(m.presets, cp.arr);
    const localEval = previewLocalArrangement(cp.arr);
    const rows = LANES.map((lane, r) => laneRow(
      st, lane, r, cp.arr[lane],
      matched ? matched.lanes[lane] : localEval.lanes[lane],
      interactive,
      localEval.foul && 'is-foul',
    ));
    board = h('section', {
      class: ['cp-board', interactive && 'is-edit', localEval.foul && 'is-foul'],
      'aria-label': `我的摆墩，已上墩 ${13 - cp.arr.pool.length}/13 张${matched ? `，与推荐「${matched.styleLabel || '方案'}」一致` : localEval.foul ? `，倒水警告：${localEval.foulReason}` : ''}`,
      'aria-describedby': interactive ? 'cp-live' : null,
    },
    localEval.foul ? h('p', { class: 'cp-foul-banner', role: 'alert' }, `倒水警告：${localEval.foulReason}（按规则提交后将三墩全负）`) : null,
    rows, poolRow(st, cp.arr.pool, interactive));
  } else if (me && me.arrangement) {
    const ids = laneIdsOf(me.arrangement);
    board = h('section', { class: 'cp-board is-locked', 'aria-label': `我的摆墩已锁定：${me.arrangement.label || ''}` },
      ids ? LANES.map((lane, r) => laneRow(st, lane, r, ids[lane], me.arrangement.lanes[lane], false, me.arrangement.foul && 'is-foul'))
        : h('div', { class: 'cp-natural-row' }, m.handIds.map((id) => faceOf(id))),
      h('p', { class: ['cp-stamp', me.arrangement.foul && 'is-foul'] }, me.arrangement.natural
        ? `已报道 · ${me.arrangement.natural.label || ''}`
        : (me.arrangement.foul ? '已锁墩 · 倒水' : '已锁墩')));
  } else if (me && m.handIds.length) {
    board = h('section', { class: 'cp-board is-locked', 'aria-label': '我的手牌' },
      h('div', { class: 'cp-natural-row' }, m.handIds.map((id) => faceOf(id))));
  }
  const done = m.submittedSeats.length;
  const total = m.seatCount || m.players.length;
  return [
    h('header', { class: 'cp-top' },
      h('p', { class: 'cp-round' }, `摆牌阶段 · 已锁墩 ${done}/${total}`),
      opponentsStrip(m, ctx)),
    board,
  ];
}

function revealPanel(p, m, snap) {
  const a = p.arrangement;
  const ids = laneIdsOf(a);
  const won = m.winners.includes(p.seat);
  const tag = a && a.natural ? `报道 ${a.natural.label || ''}`.trim() : (a && a.foul ? '倒水' : null);
  const body = ids
    ? LANES.map((lane) => {
      const info = a.lanes[lane];
      return h('div', { class: ['cp-mini-lane', `lane-${lane}`] },
        h('span', { class: 'cp-mini-name' }, LANE_NAME[lane]),
        h('span', { class: 'cp-mini-cards' }, ids[lane].map((id) => faceOf(id, true))),
        h('span', { class: 'cp-mini-hand' }, [info && info.label, info && info.royalty > 0 ? `+${info.royalty} 水` : null].filter(Boolean).join(' ')));
    })
    : [h('div', { class: 'cp-mini-lane is-natural' }, h('span', { class: 'cp-mini-cards' }, p.cards.map((id) => faceOf(id, true))))];
  return h('article', {
    class: ['cp-panel', p.isSelf && 'is-me', won && 'is-winner', a && a.foul && 'is-foul'],
    style: { '--seat-color': `var(--seat-${p.seat % 6}, #d9b25f)` },
    'aria-label': `${p.number} 号位 ${p.name}，${p.score != null ? `${signed(p.score)} 水` : ''}${won ? '，获胜' : ''}${tag ? `，${tag}` : ''}`,
  },
  h('header', { class: 'cp-panel-head' },
    h('span', { class: 'cp-seat-no', 'aria-hidden': 'true' }, String(p.number)),
    h('span', { class: 'cp-panel-name' }, p.name),
    tag ? h('span', { class: ['cp-panel-tag', a && a.foul && 'is-foul'] }, tag) : null,
    h('span', { class: ['cp-panel-score', p.score > 0 && 'is-up', p.score < 0 && 'is-down'] }, p.score != null ? `${signed(p.score)} 水` : '–'),
    won ? h('span', { class: 'cp-panel-win' }, '胜') : null),
  body,
  a && a.foul && a.foulReason ? h('p', { class: 'cp-panel-note' }, a.foulReason) : null);
}

function comparisonList(m, snap) {
  if (!m.comparisons.length) return null;
  const nm = (s) => seatName(snap, s);
  return h('section', { class: 'cp-compare', 'aria-label': '逐墩比牌' },
    h('h3', { class: 'cp-compare-h' }, '逐墩比牌'),
    h('ol', { class: 'cp-cmp-list' }, m.comparisons.map((c) => {
      const mine = c.seatA === m.mySeat || c.seatB === m.mySeat;
      const lanes = c.lanes && typeof c.lanes === 'object' ? c.lanes : null;
      return h('li', { class: ['cp-cmp', mine && 'is-mine'] },
        h('p', { class: 'cp-cmp-head' },
          h('strong', null, `${nm(c.seatA)} 对 ${nm(c.seatB)}`),
          h('span', { class: 'cp-cmp-total' }, `${signed(num(c.totalNetA) ?? 0)} / ${signed(num(c.totalNetB) ?? 0)}`)),
        lanes ? h('div', { class: 'cp-cmp-lanes' }, LANES.map((lane) => {
          const L = obj(lanes[lane]);
          const w = Number.isInteger(L.winner) ? L.winner : null;
          return h('p', { class: ['cp-cmp-lane', L.outcome === 'A' && 'win-a', L.outcome === 'B' && 'win-b', w == null && 'is-tie'] },
            h('span', { class: 'cp-cmp-lname' }, LANE_NAME[lane]),
            h('span', { class: 'cp-cmp-l' }, `${L.labelA || '–'} 对 ${L.labelB || '–'}`),
            h('span', { class: 'cp-cmp-w' }, w == null ? '和' : `${nm(w)} 胜${L.netA ? ` ${Math.abs(L.netA)} 水` : ''}`));
        })) : null,
        c.scoop && Number.isInteger(c.scoop.winner)
          ? h('p', { class: 'cp-cmp-scoop' }, `打枪 · ${nm(c.scoop.winner)}${c.scoop.multiplier > 1 ? ` ×${c.scoop.multiplier}` : ''}`) : null,
        str(c.summary) ? h('p', { class: 'cp-cmp-sum' }, c.summary) : null);
    })));
}

function settledView(ctx, m) {
  const snap = ctx.snapshot || {};
  const order = [...m.players].sort((a, b) => (b.isSelf - a.isSelf) || (a.seat - b.seat));
  return [
    h('header', { class: 'cp-top' }, h('p', { class: 'cp-round' }, '亮牌结算')),
    m.homerun && str(m.homerun.label) ? h('p', { class: 'cp-homerun' }, m.homerun.label) : null,
    h('div', { class: ['cp-reveal', `n-${order.length}`] }, order.map((p) => revealPanel(p, m, snap))),
    comparisonList(m, snap),
  ];
}

export function render(el, ctx) {
  const st = ctx.state;
  const m = normalizeChinesePoker(ctx.view, ctx.snapshot, ctx.legal);
  st.cpModel = m;
  st.cpEl = el;
  st.cpCtx = ctx;
  const hadFocus = el.contains(document.activeElement) && document.activeElement.closest && document.activeElement.closest('.cp-board');
  const parts = m.settled ? settledView(ctx, m) : arrangeView(ctx, m);
  el.replaceChildren(h('div', {
    class: ['ct', 'cp', m.settled ? 'is-settled' : 'is-arrange', ctx.interactive === false && 'is-static', `seats-${m.seatCount || m.players.length}`],
    'data-game': 'chinese-poker',
  },
  h('div', { class: 'cp-felt', role: 'group', 'aria-label': `十三水牌桌，${m.seatCount || m.players.length} 人` }, parts),
  m.message ? h('p', { class: 'ct-msg' }, m.message) : null));

  const board = el.querySelector('.cp-board.is-edit');
  if (board && st.cp) {
    const items = [...board.querySelectorAll('[data-focus-key]')];
    const target = items.find((x) => x.dataset.focusKey === st.cp.focus) || items[0];
    if (target) {
      target.tabIndex = 0;
      if (hadFocus) target.focus({ preventScroll: true });
    }
  }
}

function navigate(a, key, st) {
  const board = a.closest('.cp-board');
  const items = [...board.querySelectorAll('[data-nav-row]')];
  const idx = items.indexOf(a);
  let target = null;
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    target = items[idx + (key === 'ArrowRight' ? 1 : -1)] || null;
  } else {
    const row = Number(a.dataset.navRow);
    const col = Number(a.dataset.navCol);
    const rows = [...new Set(items.map((x) => Number(x.dataset.navRow)))].sort((x, y) => x - y);
    const nr = rows[rows.indexOf(row) + (key === 'ArrowDown' ? 1 : -1)];
    if (nr != null) {
      const list = items.filter((x) => Number(x.dataset.navRow) === nr);
      target = list.reduce((best, x) => (Math.abs(Number(x.dataset.navCol) - col) < Math.abs(Number(best.dataset.navCol) - col) ? x : best), list[0]);
    }
  }
  if (target) {
    a.tabIndex = -1;
    target.tabIndex = 0;
    target.focus();
    st.cp.focus = target.dataset.focusKey;
  }
}

export function onKey(e, ctx) {
  const st = ctx.state;
  const cp = st.cp;
  if (!cp || !canEditNow(st)) return false;
  const a = document.activeElement;
  if (!a || !a.closest || !a.closest('.cp-board.is-edit')) return false;
  const k = e.key;
  const id = a.dataset ? a.dataset.cardId || null : null;
  if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown') {
    if (e.shiftKey && id && (k === 'ArrowLeft' || k === 'ArrowRight')) {
      const next = shiftCard(cp.arr, id, k === 'ArrowLeft' ? -1 : 1);
      if (next !== cp.arr) {
        cp.arr = next;
        changed(cp);
        cp.focus = `c:${id}`;
        note(st, `${cardLabel(id)} 已${k === 'ArrowLeft' ? '左' : '右'}移`);
        rerender(st);
      }
      return true;
    }
    navigate(a, k, st);
    return true;
  }
  const laneByKey = { 1: 'front', 2: 'middle', 3: 'back', 0: 'pool', Backspace: 'pool', Delete: 'pool' };
  if (laneByKey[k]) {
    const target = cp.sel || id;
    if (!target) {
      note(st, '请先聚焦或选中一张牌');
      return true;
    }
    moveWithNote(st, target, laneByKey[k]);
    return true;
  }
  if (k === 'Escape' && cp.sel) {
    cp.sel = null;
    note(st, '已取消选择');
    rerender(st);
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// 行动区
// ---------------------------------------------------------------------------

function cmdButton(label, cmd, onClick, { disabled = false, primary = false, title = null } = {}) {
  return h('button', {
    type: 'button',
    class: ['btn', primary ? 'btn-primary' : 'btn-quiet', !primary && 'btn-sm', 'cp-cmd'],
    'data-cp-cmd': cmd,
    disabled: Boolean(disabled),
    title,
    onClick,
  }, label);
}

function breakdownEl(p) {
  const b = obj(p && p.breakdown);
  const rows = [
    ['墩分', b.lanePoints], ['加分', b.royaltyPoints], ['打枪', b.scoopPoints],
    ['全垒打', b.homerunPoints], ['报道', b.naturalPoints],
  ].filter(([, v]) => num(v) != null && v !== 0);
  const total = num(b.total) ?? (p ? p.score : null);
  if (total != null) rows.push(['合计', total]);
  return h('dl', { class: 'cp-breakdown' }, rows.map(([k, v]) => [h('dt', null, k), h('dd', null, `${signed(v)} 水`)]));
}

export function dock(el, ctx) {
  const st = ctx.state;
  const m = st.cpModel || normalizeChinesePoker(ctx.view, ctx.snapshot, ctx.legal);
  const wrap = h('div', { class: 'ct-dock cp-dock' });
  el.replaceChildren(wrap);
  const me = m.players.find((p) => p.isSelf) || null;

  if (m.settled) {
    wrap.append(h('p', { class: 'dock-note' }, me && me.score != null ? `本局结算：你 ${signed(me.score)} 水` : waitingText(ctx)));
    if (me) wrap.append(breakdownEl(me));
    return;
  }
  if (!m.editable || !ctx.legal.length) {
    genericDock(wrap, ctx);
    if (me && me.submitted) {
      const left = m.pendingSeats.filter((s) => s !== m.mySeat).length;
      wrap.append(h('p', { class: 'dock-note' }, left ? `你已锁墩，等待其余 ${left} 家摆牌` : '你已锁墩，等待亮牌'));
    }
    return;
  }

  const cp = ensureEditor(st, m);
  const live = liveEl(st);
  const busy = Boolean(ctx.busy);
  const off = ctx.interactive === false || typeof ctx.act !== 'function';
  const matched = matchPreset(m.presets, cp.arr);
  const localEval = previewLocalArrangement(cp.arr);
  const complete = isComplete(cp.arr);
  const id = complete ? canonicalId(cp.arr) : null;
  const placed = 13 - cp.arr.pool.length;

  if (!cp.note) {
    live.textContent = complete
      ? (matched
        ? `已摆满 13 张 · 与推荐「${matched.styleLabel || '方案'}」一致`
        : localEval.foul
          ? `倒水警告：${localEval.foulReason}！请调整后再提交。`
          : `已摆满 13 张 · 合法不倒水（${localEval.lanes.front.label} / ${localEval.lanes.middle.label} / ${localEval.lanes.back.label}${localEval.totalRoyalty > 0 ? ` · 加分 +${localEval.totalRoyalty} 水` : ''}）`)
      : `已上墩 ${placed}/13 张 · 头墩 ${cp.arr.front.length}/3，中墩 ${cp.arr.middle.length}/5，尾墩 ${cp.arr.back.length}/5`;
  } else {
    live.textContent = cp.note;
    cp.note = '';
  }
  wrap.append(live);

  // 引擎预设（单选，载入但不提交）
  if (m.presets.length) {
    const group = `cp-preset-${m.mySeat ?? 'x'}`;
    wrap.append(h('fieldset', { class: 'cp-presets' },
      h('legend', { class: 'cp-legend' }, `引擎推荐摆法 ${m.presets.length} 种`),
      h('div', { class: 'cp-preset-list' }, m.presets.map((p, i) => h('label', { class: ['cp-preset', matched && matched.id === p.id && 'is-current'] },
        h('input', {
          type: 'radio', name: group, value: p.id, 'data-cp-cmd': `preset:${p.id}`,
          checked: Boolean(matched && matched.id === p.id),
          disabled: off,
          onChange: () => {
            const next = fromLanes({ front: p.lanes.front.ids, middle: p.lanes.middle.ids, back: p.lanes.back.ids }, m.handIds);
            if (next) applyArr(st, next, `已载入「${p.styleLabel || `方案 ${i + 1}`}」：${p.summary || ''}`);
          },
        }),
        h('span', { class: 'cp-preset-title' }, p.styleLabel || `方案 ${i + 1}`),
        h('span', { class: 'cp-preset-sum' }, p.summary || ''),
        h('span', { class: 'cp-preset-meta' }, [
          p.totalRoyalty > 0 ? `加分 +${p.totalRoyalty} 水` : null,
          p.score != null ? `参考分 ${p.score}` : null,
        ].filter(Boolean).join(' · ') || null))))));
  }

  // 特殊牌型报道（合法动作，直接提交）
  if (m.naturals.length) {
    wrap.append(h('div', { class: 'action-row cp-naturals' }, m.naturals.map((a) => actionButton(a, null, ctx, { className: 'cp-natural-act' }))));
  }

  // 选中牌的按钮替代（拖拽的等价操作）
  const selPos = cp.sel ? locate(cp.arr, cp.sel) : null;
  if (selPos) {
    const laneLen = (l) => cp.arr[l].length;
    wrap.append(h('div', { class: 'cp-selbar', role: 'group', 'aria-label': `已选 ${cardLabel(cp.sel)}` },
      h('span', { class: 'cp-sel-text' }, `已选 ${cardLabel(cp.sel)} · ${LANE_NAME[selPos.lane]}`),
      LANES.map((lane) => cmdButton(`放入${LANE_NAME[lane]}`, `to:${lane}`, () => moveWithNote(st, cp.sel, lane), {
        disabled: off || busy || selPos.lane === lane || laneLen(lane) >= LANE_SIZE[lane],
      })),
      cmdButton('放回待摆', 'to:pool', () => moveWithNote(st, cp.sel, 'pool'), { disabled: off || busy || selPos.lane === 'pool' }),
      cmdButton('左移', 'shift:-1', () => applyArr(st, shiftCard(cp.arr, cp.sel, -1), `${cardLabel(cp.sel)} 已左移`), {
        disabled: off || busy || selPos.lane === 'pool' || selPos.index === 0,
      }),
      cmdButton('右移', 'shift:1', () => applyArr(st, shiftCard(cp.arr, cp.sel, 1), `${cardLabel(cp.sel)} 已右移`), {
        disabled: off || busy || selPos.lane === 'pool' || selPos.index >= laneLen(selPos.lane) - 1,
      }),
      cmdButton('取消选择', 'unselect', () => { cp.sel = null; note(st, '已取消选择'); rerender(st); }, { disabled: off })));
  }

  wrap.append(h('div', { class: 'action-row cp-tools', role: 'group', 'aria-label': '摆牌工具' },
    cmdButton('清空重摆', 'clear', () => applyArr(st, emptyArrangement(m.handIds), '已清空，13 张回到待摆区'), { disabled: off || busy || placed === 0 }),
    cmdButton('大牌入尾补齐', 'fill', () => applyArr(st, autoFill(cp.arr), '已按点数从尾墩到头墩补齐'), { disabled: off || busy || complete }),
    cmdButton('中尾互换', 'swap-mb', () => applyArr(st, swapLanes(cp.arr, 'middle', 'back'), '已互换中墩与尾墩'), { disabled: off || busy }),
    cmdButton('每墩理牌', 'tidy', () => applyArr(st, tidy(cp.arr), '已按点数整理每墩'), { disabled: off || busy })));

  // 提交
  const confirming = Boolean(id && !matched && cp.confirm === id);
  const submitLabel = !complete ? `还差 ${13 - placed} 张`
    : matched ? `确认摆牌 · ${matched.styleLabel || '推荐方案'}`
      : localEval.foul
        ? (confirming ? '再次点击确认按倒水提交' : '警告：当前倒水（点此确认）')
        : (confirming ? '再次点击确认提交自定义摆法' : '提交自定义摆法');
  const submit = cmdButton(submitLabel, 'submit', () => {
    if (!complete || busy || off) return;
    if (matched) { ctx.act(matched.id); return; }
    if (cp.confirm !== id) {
      cp.confirm = id;
      note(st, localEval.foul
        ? `警告：当前摆法倒水（${localEval.foulReason}），提交将被判三墩全负。再次点击确认仍要提交。`
        : '自定义摆法已核对不倒水，再次点击确认提交。');
      rerender(st);
      return;
    }
    cp.confirm = null;
    sendArrangement(ctx, id);
  }, { disabled: off || busy || !complete, primary: !localEval.foul });
  wrap.append(h('div', { class: ['action-row', 'cp-submit', confirming && 'is-confirming'] }, submit));

  // 文本 / JSON 提交与载入
  const importNow = () => {
    const r = parseArrangementInput(cp.importText, m.handIds);
    if (!r.ok) { cp.importOk = false; cp.importMsg = r.error; rerender(st); return; }
    const next = fromLanes(r.lanes, m.handIds);
    cp.importOk = true;
    cp.importMsg = '已载入到牌桌，可继续调整后提交';
    applyArr(st, next, '已从文本载入摆法');
  };
  wrap.append(h('details', { class: 'cp-io', open: cp.ioOpen, onToggle: (e) => { cp.ioOpen = e.target.open; } },
    h('summary', null, '文本 / JSON 摆墩'),
    complete ? [
      h('p', { class: 'cp-io-label' }, '提交内容（规范动作串）'),
      h('code', { class: 'cp-code' }, id),
      h('p', { class: 'cp-io-label' }, '等价 JSON'),
      h('code', { class: 'cp-code' }, arrangementJSON(cp.arr)),
    ] : h('p', { class: 'cp-io-label' }, '摆满 13 张后生成提交内容。'),
    h('label', { class: 'cp-io-label', for: 'cp-import' }, '粘贴 set: 串或 JSON 载入'),
    h('textarea', {
      id: 'cp-import', class: 'input cp-import', rows: 3, spellcheck: 'false', disabled: off,
      placeholder: 'set:AS,KH,QD|…|… 或 {"front":[…],"middle":[…],"back":[…]}',
      value: cp.importText,
      onInput: (e) => { cp.importText = e.target.value; },
    }),
    cmdButton('载入到牌桌', 'import', importNow, { disabled: off || busy }),
    cp.importMsg ? h('p', { class: ['cp-io-msg', cp.importOk ? 'is-ok' : 'is-err'], role: 'status' }, cp.importMsg) : null));

  wrap.append(h('p', { class: 'dock-hint' }, '拖动或点选两张牌交换；键盘：方向键移动，空格选中，1/2/3 放入头/中/尾墩，0 放回，Shift+方向键墩内换位。'));
}

export { waitingText };
