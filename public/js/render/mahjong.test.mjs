// 麻将牌桌渲染器夹具测试：node --test public/js/render/mahjong.test.mjs
// 用最小假 DOM 驱动真实 render / dock / onKey，夹具形状与 mahjong-core observeState() 一致。
import test from 'node:test';
import assert from 'node:assert/strict';

/* ------------------------------------------------------------------ 假 DOM */

class FakeText {
  constructor(t) { this.nodeType = 3; this.data = String(t); this.parentNode = null; }
  get textContent() { return this.data; }
}

class FakeStyle {
  setProperty(k, v) { this[k] = v; }
}

function matchCompound(el, c) {
  const re = /([a-zA-Z][\w-]*)|\.([\w-]+)|#([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/g;
  let m;
  let pos = 0;
  while ((m = re.exec(c))) {
    if (m.index !== pos) return false;
    pos = re.lastIndex;
    if (m[1] && el.tagName !== m[1].toUpperCase()) return false;
    if (m[2] && !el.classList.contains(m[2])) return false;
    if (m[3] && el.getAttribute('id') !== m[3]) return false;
    if (m[4]) {
      if (!el.hasAttribute(m[4])) return false;
      if (m[5] !== undefined && el.getAttribute(m[4]) !== m[5]) return false;
    }
  }
  return pos === c.length && c.length > 0;
}

function matchComplex(el, s) {
  const parts = s.split(/\s+/).filter(Boolean);
  if (!parts.length || !matchCompound(el, parts[parts.length - 1])) return false;
  let i = parts.length - 2;
  for (let x = el.parentNode; i >= 0 && x && x.nodeType === 1; x = x.parentNode) if (matchCompound(x, parts[i])) i--;
  return i < 0;
}

class FakeEl {
  constructor(tag, doc) {
    this.tagName = tag.toUpperCase();
    this.nodeType = 1;
    this.ownerDocument = doc;
    this.childNodes = [];
    this.parentNode = null;
    this.attrs = new Map();
    this.listeners = {};
    this.style = new FakeStyle();
    this.html = '';
    this.value = '';
  }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get className() { return this.attrs.get('class') ?? ''; }
  set className(v) { this.attrs.set('class', String(v)); }
  get classList() {
    const el = this;
    const list = () => el.className.split(/\s+/).filter(Boolean);
    return {
      contains: (c) => list().includes(c),
      add: (c) => { if (!list().includes(c)) el.className = [...list(), c].join(' '); },
      remove: (c) => { el.className = list().filter((x) => x !== c).join(' '); },
      toggle: (c, on) => { const has = list().includes(c); const want = on ?? !has; if (want && !has) el.className = [...list(), c].join(' '); if (!want && has) el.className = list().filter((x) => x !== c).join(' '); },
    };
  }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  hasAttribute(k) { return this.attrs.has(k); }
  removeAttribute(k) { this.attrs.delete(k); }
  get disabled() { return this.attrs.has('disabled'); }
  adopt(n) {
    const node = typeof n === 'object' ? n : new FakeText(n);
    if (node.parentNode) node.parentNode.detach(node);
    node.parentNode = this;
    return node;
  }
  detach(n) {
    const i = this.childNodes.indexOf(n);
    if (i >= 0) this.childNodes.splice(i, 1);
    n.parentNode = null;
  }
  append(...ns) { for (const n of ns) this.childNodes.push(this.adopt(n)); }
  prepend(...ns) { this.childNodes.unshift(...ns.map((n) => this.adopt(n))); }
  replaceChildren(...ns) {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = [];
    this.html = '';
    this.append(...ns);
  }
  set innerHTML(v) { this.replaceChildren(); this.html = String(v); }
  get innerHTML() { return this.html; }
  get textContent() { return this.html.replace(/<[^>]*>/g, '') + this.childNodes.map((c) => c.textContent).join(''); }
  set textContent(v) { this.replaceChildren(String(v)); }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  dispatch(t, extra = {}) {
    const e = { type: t, target: this, key: undefined, preventDefault() {}, ...extra };
    for (const f of this.listeners[t] || []) f(e);
  }
  click() { if (!this.disabled) this.dispatch('click'); }
  focus() { this.ownerDocument.activeElement = this; }
  contains(n) { for (let x = n; x; x = x.parentNode) if (x === this) return true; return false; }
  matches(sel) { return sel.split(',').some((s) => matchComplex(this, s.trim())); }
  closest(sel) { for (let x = this; x && x.nodeType === 1; x = x.parentNode) if (x.matches(sel)) return x; return null; }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => { for (const c of n.children) { if (c.matches(sel)) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}

const doc = {
  activeElement: null,
  createElement: (t) => new FakeEl(t, doc),
  createElementNS: (_ns, t) => new FakeEl(t, doc),
};
doc.documentElement = new FakeEl('html', doc);
doc.body = new FakeEl('body', doc);
doc.documentElement.append(doc.body);
doc.activeElement = doc.body;
globalThis.document = doc;

const R = await import('./mahjong.mjs');

/* ------------------------------------------------------------------ 夹具 */

const WINDS = ['E', 'S', 'W', 'N'];
const WIND_CN = { E: '东', S: '南', W: '西', N: '北' };

function T(code, id, red = false) {
  return { id, code, suit: code[1], rank: Number(code[0]), copy: 0, red };
}

function player(seat, dealer, extra = {}) {
  const wind = WINDS[(seat - dealer + 4) % 4];
  return {
    seat, seatWind: wind, seatWindLabel: WIND_CN[wind], score: 25000, active: true, won: false,
    riichi: false, doubleRiichi: false, ippatsu: false, isMenzen: true,
    handCount: 13, standingCount: 13, hasDrawnTile: false,
    hand: null, drawnTile: null, pendingSwapTiles: null, pendingSwapCount: 0, swapReceipt: null,
    voidSuit: null, voidSuitSelected: false, melds: [], discards: [], discardLog: [], flowers: [], winRecord: null,
    ...extra,
  };
}

function log(tileId, code, extra = {}) {
  return { tileId, code, red: false, turn: 1, isRiichiDeclare: false, isTsumogiri: false, claimedBy: null, claimType: null, ...extra };
}

function baseView(variant, players, extra = {}) {
  return {
    kind: 'mahjong', gameId: variant, variant, version: '1.0.0', phase: 'play_turn', setupPhaseId: null, seats: 4,
    viewerSeat: 0, roundWind: 'E', roundWindLabel: '东', dealer: 0, currentSeat: 0, activeSeats: [0, 1, 2, 3],
    turnNumber: 5, dice: [3, 4], deckSize: 136, wallRemaining: 60, deadWallCount: 0, rinshanRemaining: 0,
    doraIndicators: [], doraCodes: [], uraDoraIndicators: [], riichiSticks: 0, honba: 0, tableKongs: 0,
    hand: null, drawnTile: null, pendingDiscard: null, claimWindow: null,
    table: { players, wildTileCodes: [], swapDirection: null }, players,
    recentEvents: [], settlement: null, ruleSummary: {}, message: '',
    ...extra,
  };
}

function discardLegal(tiles, drawnId) {
  return tiles.map((t) => ({ id: `discard:${t.id}`, type: 'discard', label: `打出 ${R.tileLabel(t.code, t.red)}`, tileId: t.id, tile: t, isTsumogiri: t.id === drawnId }));
}

/** 日麻：观察者 1 号位（南家），对家碰了 0 号位的西，3 号位立直；宝牌指示 四筒。 */
function riichiFixture() {
  const hand = ['1m', '2m', '3m', '5m', '6m', '4p', '5p', '6p', '7s', '8s', '9s', '2z', '2z'].map((c, i) => T(c, 100 + i));
  const drawn = T('7m', 120);
  const players = [
    player(0, 0, { hasDrawnTile: false, discardLog: [log(202, '3z', { claimedBy: [2], claimType: 'pong' }), log(310, '5p', { red: true })], discards: [T('5p', 310, true)] }),
    player(1, 0, { hand, drawnTile: drawn, handCount: 14, hasDrawnTile: true, tempFuriten: false, riichiFuriten: false }),
    player(2, 0, { handCount: 10, standingCount: 10, isMenzen: false, melds: [{ type: 'pong', code: '3z', fromSeat: 0, calledTileId: 202, tiles: [T('3z', 200), T('3z', 201), T('3z', 202)] }] }),
    player(3, 0, { riichi: true, score: 24000, discardLog: [log(300, '9p'), log(301, '1z', { isRiichiDeclare: true })], discards: [T('9p', 300), T('1z', 301)] }),
  ];
  const view = baseView('mj-riichi', players, {
    viewerSeat: 1, currentSeat: 1, wallRemaining: 58, deadWallCount: 14, riichiSticks: 1,
    doraIndicators: [T('4p', 400)], doraCodes: ['5p'], hand, drawnTile: drawn,
    recentEvents: [{ type: 'discard', turn: 8, seat: 0, tile: T('5p', 310, true) }, { type: 'draw', turn: 9, seat: 1 }],
    message: '轮到 1 号位行动（余牌 58 张）',
  });
  const legal = [
    ...discardLegal([...hand, drawn], 120),
    { id: 'riichi:120', type: 'riichi', label: '立直 打出 七万', tileId: 120, tile: drawn, waits: ['4m', '7m'], isTsumogiri: true },
  ];
  return { view, legal, hand, drawn };
}

/** 推倒胡式鸣牌窗口：3 号位（上家）打出 四条，0 号位可和、碰、吃或过。 */
function claimFixture() {
  const hand = ['2s', '3s', '4s', '4s', '5s', '1m', '1m', '2p', '3p', '4p', '6m', '7m', '8m'].map((c, i) => T(c, 10 + i));
  const tile = T('4s', 500);
  const players = [
    player(0, 1, { hand, handCount: 13 }),
    player(1, 1),
    player(2, 1),
    player(3, 1, { discardLog: [log(500, '4s')] }),
  ];
  const view = baseView('mj-tuidaohu', players, {
    phase: 'claim_window', dealer: 1, currentSeat: 3, hand, drawnTile: null,
    pendingDiscard: { seat: 3, tile, isRiichiDeclare: false, isTsumogiri: false },
    claimWindow: { active: true, kind: 'discard', fromSeat: 3, tile, viewerNeedsResponse: true },
    recentEvents: [{ type: 'discard', turn: 6, seat: 3, tile }],
    message: '3号位打出 四条，请选择吃/碰/杠/胡或过',
  });
  const legal = [
    { id: 'ron', type: 'ron', priority: 3, label: '荣和 四条', code: '4s', tile, fromSeat: 3 },
    { id: 'pong:12,13', type: 'pong', priority: 2, label: '碰 四条', code: '4s', tileIds: [12, 13], fromSeat: 3 },
    { id: 'chow:10,11', type: 'chow', priority: 1, label: '吃 二三四条（用二条+三条）', code: '4s', tileIds: [10, 11], sequenceCodes: ['2s', '3s', '4s'], fromSeat: 3 },
    { id: 'pass', type: 'pass', priority: 0, label: '过' },
  ];
  return { view, legal };
}

/** 川麻换三张：只有万、条够三张，筒子不可选。 */
function swapFixture() {
  const hand = ['1m', '2m', '5m', '9m', '1p', '2p', '3s', '4s', '6s', '7s', '8s', '9s', '9s'].map((c, i) => T(c, 30 + i));
  const drawn = T('3m', 60);
  const players = [
    player(0, 0, { hand, drawnTile: drawn, handCount: 14, hasDrawnTile: true, pendingSwapTiles: [], pendingSwapCount: 0 }),
    player(1, 0, { pendingSwapCount: 2, standingCount: 11, handCount: 11 }),
    player(2, 0, { pendingSwapCount: 3, standingCount: 10, handCount: 10 }),
    player(3, 0),
  ];
  const view = baseView('mj-sichuan', players, {
    phase: 'setup', setupPhaseId: 'swap_three', deckSize: 108, wallRemaining: 55, hand, drawnTile: drawn,
    table: { players, wildTileCodes: [], swapDirection: 'clockwise' },
    message: '换三张阶段：请选择三张同花色手牌交换',
  });
  const legal = [...hand, drawn].filter((t) => t.suit !== 'p').map((t) => ({
    id: `swap_pick:${t.id}`, type: 'swap_pick', label: `换三张 选出 ${R.tileLabel(t.code)}`, tileId: t.id, tile: t, suit: t.suit, pickedCount: 0,
  }));
  return { view, legal };
}

/** 日麻终局：2 号位放铳，1 号位荣和 8000。 */
function endedFixture() {
  const { view } = riichiFixture();
  const winTile = T('4m', 777);
  const revealedHands = [0, 1, 2, 3].map((seat) => ({
    seat, won: seat === 1,
    hand: ['1p', '1p', '2p', '3p', '4p', '5s', '6s', '7s', '8m', '8m', '8m', '9s', '9s'].map((c, i) => T(c, 600 + seat * 20 + i)),
    drawnTile: null, melds: [], voidSuit: null, riichi: seat === 3, winRecord: null,
  }));
  const settlement = {
    kind: 'win', winType: 'ron', fromSeat: 2, winTile, winners: [1], reason: '1号位荣和', scoreDeltas: [0, 8000, -8000, 0],
    revealedHands,
  };
  const players = view.players.map((p) => ({
    ...p,
    score: p.seat === 1 ? 33000 : p.seat === 2 ? 17000 : p.score,
    won: p.seat === 1,
    winRecord: p.seat === 1 ? { winType: 'ron', winTile, fromSeat: 2, turn: 10, scoreDelta: 8000, shapes: ['standard'], details: { yaku: [{ name: '立直', han: 1 }, { name: '平和', han: 1 }], han: 3, fu: 40 } } : null,
  }));
  const outcome = { winners: [1], scores: players.map((p) => p.score), deltas: [0, 8000, -8000, 0], reason: '1号位荣和', settlement };
  return {
    view: { ...view, phase: 'ended', players, table: { ...view.table, players }, settlement, uraDoraIndicators: [T('7p', 401)], message: '1号位荣和', recentEvents: [{ type: 'win', turn: 10, winType: 'ron', fromSeat: 2, winners: [1], winTile }] },
    outcome,
  };
}

/* ------------------------------------------------------------------ 帮助 */

function makeCtx(view, legal, opts = {}) {
  const acts = [];
  const snapshot = {
    id: 'fx', game: view.variant, seats: 4, mode: opts.mode || 'pve', sequence: 7, view,
    legal: opts.outcome ? [] : legal, turn: opts.turn ?? null, outcome: opts.outcome ?? null, history: [],
  };
  const ctx = {
    snapshot, view, legal: opts.outcome ? [] : legal, game: view.variant, state: {}, busy: false,
    interactive: opts.interactive ?? true,
    act: opts.noAct ? undefined : (id) => acts.push(id),
  };
  return { ctx, acts };
}

function mount(ctx) {
  doc.body.replaceChildren();
  doc.activeElement = doc.body;
  const match = doc.createElement('section');
  match.className = 'match';
  const stage = doc.createElement('div');
  stage.className = 'stage';
  const dockEl = doc.createElement('div');
  dockEl.className = 'dock';
  match.append(stage, dockEl);
  doc.body.append(match);
  R.render(stage, ctx);
  R.dock(dockEl, ctx);
  return { stage, dockEl };
}

const key = (k) => ({ key: k, altKey: false, ctrlKey: false, metaKey: false });
const legalIds = (legal) => new Set(legal.map((a) => String(a.id)));

/* ------------------------------------------------------------------ 用例 */

test('模型：观察者固定在下方，逆时针排列下家/对家/上家，并读取门风、宝牌、暗手张数', () => {
  const { view, legal } = riichiFixture();
  const m = R.buildModel(view, { mode: 'pve', seats: 4 }, legal);
  assert.equal(m.mySeat, 1);
  assert.deepEqual(m.seats.map((s) => [s.seat, s.rel, s.wind]), [[0, 3, 'E'], [1, 0, 'S'], [2, 1, 'W'], [3, 2, 'N']]);
  assert.equal(m.seats[1].name, '你');
  assert.equal(m.seats[0].isDealer, true);
  assert.ok(m.doraCodes.has('5p'));
  assert.equal(m.seats[2].standing, 10);
  assert.equal(m.seats[3].riichi, true);
  assert.equal(m.seats[3].river[1].riichi, true);
  assert.equal(m.seats[0].river[0].claimed, true, '被碰走的牌在牌河中标记为已鸣');
  assert.equal(m.seats[0].river[1].last, true, '最近弃牌高亮');
  assert.equal(m.acts.byTile.size, 14);
  assert.equal(m.acts.byTile.get(120).riichi.id, 'riichi:120');
});

test('出牌：点牌只选中，再点一次才提交引擎原样的 discard ID；立直走行动区按钮与 R 键', () => {
  const { view, legal } = riichiFixture();
  const { ctx, acts } = makeCtx(view, legal, { turn: 1 });
  const { stage, dockEl } = mount(ctx);
  const buttons = stage.querySelectorAll('.mj-hand button');
  assert.equal(buttons.length, 14);
  assert.equal(stage.querySelectorAll('.mj-river').length, 4, '四家牌河');
  assert.equal(stage.querySelectorAll('.mj-edge').length, 4, '中控面板四边门风与分数');
  assert.ok(stage.querySelector('.mj-seat.mj-rel-1 .mj-meld-pong .mj-side'), '对家碰牌横置来源牌');
  assert.ok(stage.querySelector('.mj-seat.mj-rel-2 .mj-rv.is-riichi .mj-side'), '立直宣言牌横置');
  assert.ok(stage.querySelector('.mj-ind-group .mj-tile[data-code="4p"]'), '中控面板显示宝牌指示牌');
  assert.match(stage.querySelector('.mj-plaque').getAttribute('aria-label'), /宝牌指示 四筒/);

  const first = stage.querySelector('[data-tile-id="103"]');
  first.click();
  assert.deepEqual(acts, [], '首次点击仅选中');
  const again = stage.querySelector('[data-tile-id="103"]');
  assert.equal(again.getAttribute('aria-pressed'), 'true');
  assert.ok(dockEl.querySelector('[data-action-id="discard:103"]'), '行动区出现确认出牌按钮');
  again.click();
  assert.deepEqual(acts, ['discard:103']);

  // 选中摸到的牌后可立直
  stage.querySelector('[data-tile-id="120"]').click();
  assert.ok(dockEl.querySelector('[data-action-id="riichi:120"]'));
  assert.equal(R.onKey(key('r'), ctx), true);
  assert.equal(acts[acts.length - 1], 'riichi:120');
  for (const b of dockEl.querySelectorAll('[data-action-id]')) assert.ok(legalIds(legal).has(b.getAttribute('data-action-id')));
});

test('键盘：方向键从摸到的牌开始选择，回车/再次激活提交', () => {
  const { view, legal } = riichiFixture();
  const { ctx, acts } = makeCtx(view, legal, { turn: 1 });
  mount(ctx);
  assert.equal(R.onKey(key('ArrowRight'), ctx), true);
  assert.equal(ctx.state.mjSel, 120);
  assert.equal(doc.activeElement.getAttribute('data-tile-id'), '120', '焦点移到选中的牌');
  assert.equal(R.onKey(key('ArrowLeft'), ctx), true);
  assert.equal(ctx.state.mjSel, 112);
  doc.activeElement.click();
  assert.deepEqual(acts, ['discard:112']);
  // 焦点不在手牌时，回车直接确认已选牌
  R.onKey(key('ArrowRight'), ctx);
  doc.activeElement = doc.body;
  assert.equal(R.onKey(key('Enter'), ctx), true);
  assert.equal(acts[acts.length - 1], 'discard:120');
});

test('鸣牌窗口：行动区只给引擎的 ron / pong / chow / pass，G 键为过，手牌不可点', () => {
  const { view, legal } = claimFixture();
  const { ctx, acts } = makeCtx(view, legal, { turn: 0 });
  const { stage, dockEl } = mount(ctx);
  const ids = dockEl.querySelectorAll('.mj-acts [data-action-id]').map((b) => b.getAttribute('data-action-id'));
  assert.deepEqual(ids, ['ron', 'pong:12,13', 'chow:10,11', 'pass']);
  assert.equal(stage.querySelectorAll('.mj-hand button').length, 0);
  assert.equal(stage.querySelectorAll('.mj-htile.is-dim').length, 0);
  assert.ok(stage.querySelector('.mj-seat.mj-rel-3 .mj-rv.is-pending'), '上家待响应的弃牌高亮');
  assert.match(dockEl.textContent, /打出/);
  assert.equal(R.onKey(key('g'), ctx), true);
  assert.deepEqual(acts, ['pass']);
  assert.equal(R.onKey(key('c'), ctx), true);
  assert.equal(acts[1], 'chow:10,11');
});

test('换三张：只有可换花色的牌成为按钮，其余变暗；他家已选张数可见', () => {
  const { view, legal } = swapFixture();
  const { ctx, acts } = makeCtx(view, legal, { turn: 0 });
  const { stage, dockEl } = mount(ctx);
  const btns = stage.querySelectorAll('.mj-hand button');
  assert.equal(btns.length, legal.length);
  assert.equal(stage.querySelectorAll('.mj-htile.is-dim').length, 2, '两张筒子不可选');
  assert.equal(stage.querySelectorAll('.mj-seat.mj-rel-1 .mj-swapout .mj-tile').length, 2);
  assert.match(stage.querySelector('.mj-core-label').textContent, /换三张 · 顺时针/);
  const t = stage.querySelector('[data-tile-id="60"]');
  t.click();
  assert.ok(dockEl.querySelector('[data-action-id="swap_pick:60"]'));
  stage.querySelector('[data-tile-id="60"]').click();
  assert.deepEqual(acts, ['swap_pick:60']);
});

test('定缺：行动区给出 void:m / void:p / void:s 并显示各门张数', () => {
  const { view } = swapFixture();
  const v = { ...view, setupPhaseId: 'ding_que', message: '定缺阶段：请选择本局缺门花色' };
  const legal = ['m', 'p', 's'].map((s) => ({ id: `void:${s}`, type: 'ding_que', suit: s, label: `定缺 ${{ m: '万', p: '筒', s: '条' }[s]}` }));
  const { ctx, acts } = makeCtx(v, legal, { turn: 0 });
  const { dockEl } = mount(ctx);
  const btns = dockEl.querySelectorAll('.mj-acts [data-action-id]');
  assert.deepEqual(btns.map((b) => b.getAttribute('data-action-id')), ['void:m', 'void:p', 'void:s']);
  assert.match(btns[1].textContent, /手中 2 张/);
  btns[2].click();
  assert.deepEqual(acts, ['void:s']);
});

test('终局：他家按结算亮牌，面板显示本局得失，结算表四行并给出番符', () => {
  const { view, outcome } = endedFixture();
  const { ctx } = makeCtx(view, [], { outcome });
  const { stage, dockEl } = mount(ctx);
  assert.equal(stage.querySelectorAll('.mj-seat.mj-rel-1 .mj-concealed.is-shown .mj-tile').length, 13);
  assert.equal(stage.querySelectorAll('.mj-res-row').length, 4);
  assert.match(stage.querySelector('.mj-result').textContent, /\+8,000/);
  assert.match(stage.querySelector('.mj-result').textContent, /放铳/);
  assert.match(stage.querySelector('.mj-res-detail').textContent, /立直 1 番/);
  assert.match(stage.querySelector('.mj-plaque').getAttribute('aria-label'), /里宝牌指示 七筒/);
  assert.ok(stage.querySelector('.mj-stamp.is-win'));
  assert.equal(stage.querySelectorAll('.mj-hand button').length, 0);
  assert.match(dockEl.textContent, /本局已结束/);
});

test('快照截图模式：保留合法牌高亮但不生成可点按钮，行动区按钮禁用', () => {
  const { view, legal } = riichiFixture();
  const { ctx } = makeCtx(view, legal, { interactive: false, noAct: true, turn: 1 });
  const { stage, dockEl } = mount(ctx);
  assert.equal(stage.querySelectorAll('.mj-hand button').length, 0);
  assert.equal(stage.querySelectorAll('.mj-htile.is-legal').length, 14);
  for (const b of dockEl.querySelectorAll('button')) assert.equal(b.disabled, true);
  assert.equal(R.onKey(key('ArrowRight'), ctx), false);
});

test('湖南癞子与川麻缺门：牌面加文字角标，色彩不是唯一提示', () => {
  const hand = ['7z', '1m', '2m', '3m', '4p', '5p', '6p', '7s', '8s', '9s', '2s', '2s', '5m'].map((c, i) => T(c, 700 + i));
  const players = [player(0, 0, { hand, voidSuit: 'p', voidSuitSelected: true }), player(1, 0), player(2, 0), player(3, 0)];
  const view = baseView('mj-hunan', players, { hand, table: { players, wildTileCodes: ['7z'], swapDirection: null } });
  const { ctx } = makeCtx(view, discardLegal(hand), { turn: 0 });
  const { stage } = mount(ctx);
  const wild = stage.querySelector('.mj-hand .mj-tile.is-wild');
  assert.ok(wild);
  assert.equal(wild.querySelector('.mj-mark-wild').textContent, '癞');
  assert.equal(stage.querySelectorAll('.mj-hand .mj-tile.is-void').length, 3);
  assert.match(stage.querySelector('.mj-plaque').getAttribute('aria-label'), /癞子 中/);
});

test('旁观：不渲染手牌托盘，下方座位只显示牌背', () => {
  const { view } = riichiFixture();
  const players = view.players.map((p) => ({ ...p, hand: null, drawnTile: null }));
  const v = { ...view, viewerSeat: null, hand: null, drawnTile: null, players, table: { ...view.table, players } };
  const { ctx } = makeCtx(v, [], { mode: 'bots' });
  const { stage } = mount(ctx);
  assert.equal(stage.querySelector('.mj-rack'), null);
  assert.equal(stage.querySelectorAll('.mj-seat.mj-rel-0 .mj-concealed .mj-tile.is-back').length, 13);
});

test('缺少玩家数据时给出等待提示而不抛错', () => {
  const { ctx } = makeCtx({ variant: 'mj-guangdong', message: '正在发牌' }, []);
  const { stage } = mount(ctx);
  assert.match(stage.textContent, /正在发牌/);
});
