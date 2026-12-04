// 纸牌桌渲染器 UI 测试：二十一点与十三水的视图归一化、动作映射、摆墩编辑与提交串。
// 只用引擎真实 observe/legal/resolveAction 输出作夹具，验证前端提交内容与引擎规范一致。
// 运行：node --test test/ui/card-tables.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

async function load(primary, fallback) {
  try {
    return await import(primary);
  } catch (err) {
    if (!fallback || (err && err.code !== 'ERR_MODULE_NOT_FOUND')) throw err;
    return import(fallback);
  }
}

const cpEngineMod = await load('../../src/games/chinese-poker/index.mjs', '../../.arena-local/ref/chinese-poker/index.mjs');
const cpCardsMod = await load('../../src/games/chinese-poker/cards.mjs', '../../.arena-local/ref/chinese-poker/cards.mjs');
const bjEngineMod = await load('../../src/games/blackjack/index.mjs', '../../.arena-local/ref/blackjack/index.mjs');
const cp = await import('../../public/js/render/chinese-poker.mjs');
const bj = await import('../../public/js/render/blackjack.mjs');

const cpEngine = cpEngineMod.default;
const bjEngine = bjEngineMod.default;
const rngOf = (seed) => cpCardsMod.createSeededRng(seed);
const snapOf = (game, seats, view, legal = []) => ({ id: 't', game, seats, mode: 'pve', sequence: 0, view, legal, turn: null, outcome: null });

function cpGame(seed = 'cp-ui-1', seats = 3) {
  return cpEngine.create({ seats, rng: rngOf(seed), options: {} });
}

test('十三水：牌 ID 规范化与排序与引擎一致', () => {
  assert.equal(cp.normId('10h'), 'TH');
  assert.equal(cp.normId('♠A'), 'AS');
  assert.equal(cp.normId('K♦'), 'KD');
  assert.equal(cp.normId({ rank: 'T', suit: 'C' }), 'TC');
  assert.equal(cp.normId('1X'), null);
  assert.deepEqual(cp.sortIds(['2C', 'AS', 'AD', 'AH', 'TC']), ['AS', 'AH', 'AD', 'TC', '2C']);
});

test('十三水：每个引擎预设经前端规范化后得到相同动作 ID，并能载入编辑器', () => {
  const state = cpGame();
  const view = cpEngine.observe(state, 0);
  const legal = cpEngine.legal(state, 0);
  const m = cp.normalizeChinesePoker(view, snapOf('chinese-poker', 3, view, legal), legal);
  assert.equal(m.editable, true);
  assert.equal(m.handIds.length, 13);
  assert.ok(m.presets.length >= 1);
  for (const p of m.presets) {
    const lanes = { front: p.lanes.front.ids, middle: p.lanes.middle.ids, back: p.lanes.back.ids };
    assert.equal(cp.canonicalId(lanes), p.id);
    const arr = cp.fromLanes(lanes, m.handIds);
    assert.ok(arr && cp.isComplete(arr));
    assert.equal(cp.matchPreset(m.presets, arr).id, p.id);
  }
  // 摆牌阶段不泄露他家手牌
  for (const p of m.players.filter((x) => !x.isSelf)) {
    assert.equal(p.cards.length, 0);
    assert.equal(p.arrangement, null);
  }
});

test('十三水：手动交换后的自定义串与 JSON 均被 resolveAction 接受且结果一致', () => {
  const state = cpGame('cp-ui-2', 2);
  const view = cpEngine.observe(state, 0);
  const legal = cpEngine.legal(state, 0);
  const m = cp.normalizeChinesePoker(view, snapOf('chinese-poker', 2, view, legal), legal);
  const p = m.presets[0];
  let arr = cp.fromLanes({ front: p.lanes.front.ids, middle: p.lanes.middle.ids, back: p.lanes.back.ids }, m.handIds);
  arr = cp.swapCards(arr, arr.front[0], arr.back[4]);
  arr = cp.shiftCard(arr, arr.middle[0], 1);
  const id = cp.canonicalId(arr);
  const viaString = cpEngine.resolveAction(state, 0, id);
  const viaJson = cpEngine.resolveAction(state, 0, JSON.parse(cp.arrangementJSON(arr)));
  assert.equal(viaString.id, id);
  assert.equal(viaJson.id, id);
  const next = cpEngine.apply(state, 0, id);
  assert.equal(next.submissions[0].id, id);
  // 粘贴的文本能还原同一摆法
  const parsed = cp.parseArrangementInput(cp.arrangementJSON(arr), m.handIds);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.id, id);
  assert.equal(cp.parseArrangementInput(id, m.handIds).id, id);
});

test('十三水：文本输入的结构错误给出中文原因', () => {
  const hand = ['AS', 'KS', 'QS', 'JS', 'TS', '9S', '8S', '7S', '6S', '5S', '4S', '3S', '2S'];
  assert.match(cp.parseArrangementInput('set:AS,KS|QS,JS,TS,9S,8S|7S,6S,5S,4S,3S', hand).error, /头墩需要 3 张/);
  assert.match(cp.parseArrangementInput('set:AS,AS,KS|QS,JS,TS,9S,8S|7S,6S,5S,4S,3S', hand).error, /重复/);
  assert.match(cp.parseArrangementInput('set:AH,KS,QS|JS,TS,9S,8S,7S|6S,5S,4S,3S,2S', hand).error, /不是你的手牌/);
  assert.match(cp.parseArrangementInput('{"front":[', hand).error, /JSON/);
  assert.equal(cp.parseArrangementInput('{"lanes":[["AS","KS","QS"],["JS","TS","9S","8S","7S"],["6S","5S","4S","3S","2S"]]}', hand).ok, true);
});

test('十三水：移动受墩位容量限制，补齐与清空可完成 13 张往返', () => {
  const hand = ['AS', 'KH', 'QD', 'JC', 'TS', '9H', '8D', '7C', '6S', '5H', '4D', '3C', '2S'];
  let arr = cp.emptyArrangement(hand);
  assert.equal(arr.pool.length, 13);
  for (const id of ['2S', '3C', '4D']) arr = cp.moveCard(arr, id, 'front');
  const full = cp.moveCard(arr, '5H', 'front');
  assert.equal(full, arr, '头墩满 3 张后不能再放入');
  arr = cp.autoFill(arr);
  assert.ok(cp.isComplete(arr));
  assert.deepEqual(arr.back, ['AS', 'KH', 'QD', 'JC', 'TS']);
  const swapped = cp.swapLanes(arr, 'middle', 'back');
  assert.deepEqual(swapped.middle, arr.back);
  assert.equal(cp.moveCard(arr, 'AS', 'pool').pool.length, 1);
  assert.equal(cp.emptyArrangement(hand).pool.join(','), cp.sortIds(hand).join(','));
});

test('十三水：终局视图包含全部摆墩、逐墩比较与比分', () => {
  let state = cpGame('cp-ui-3', 3);
  for (let s = 0; s < 3; s++) state = cpEngine.apply(state, s, cpEngine.legal(state, s)[0].id);
  const view = cpEngine.observe(state, 0);
  const snap = { ...snapOf('chinese-poker', 3, view), outcome: cpEngine.outcome(state) };
  const m = cp.normalizeChinesePoker(view, snap, []);
  assert.equal(m.settled, true);
  assert.equal(m.editable, false);
  assert.equal(m.comparisons.length, 3);
  assert.equal(m.players.length, 3);
  for (const p of m.players) {
    assert.ok(p.arrangement);
    assert.equal(typeof p.score, 'number');
  }
  assert.equal(m.players.reduce((a, p) => a + p.score, 0), 0, '十三水清算零和');
});

test('十三水：自定义提交优先走集成方 actInput，否则用 act', () => {
  const calls = [];
  cp.sendArrangement({ act: (id) => calls.push(['act', id]) }, 'set:x');
  cp.sendArrangement({ act: (id) => calls.push(['act', id]), actInput: (id) => calls.push(['input', id]) }, 'set:y');
  assert.deepEqual(calls, [['act', 'set:x'], ['input', 'set:y']]);
});

function bjPlaying(seats = 2) {
  for (let k = 0; k < 40; k++) {
    let state = bjEngine.create({ seats, rng: rngOf(`bj-ui-${k}`), options: { hands: 3 } });
    for (let s = 0; s < seats; s++) state = bjEngine.apply(state, s, bjEngine.legal(state, s)[0].id);
    if (state.phase === 'playing' && state.turnSeat === 0) return state;
  }
  throw new Error('未找到进入行牌阶段的种子');
}

test('二十一点：行牌阶段庄家暗牌保持隐藏，玩家注额与动作映射正确', () => {
  const state = bjPlaying(2);
  const view = bjEngine.observe(state, 0);
  const legal = bjEngine.legal(state, 0);
  const m = bj.normalizeBlackjack(view, snapOf('blackjack', 2, view, legal));
  assert.equal(m.phase, 'playing');
  assert.equal(m.recap, false);
  assert.equal(m.dealer.cards.length, 2);
  assert.equal(m.dealer.cards[1].hidden, true);
  assert.equal(m.dealer.cards[1].rank, undefined, '暗牌不含点数');
  assert.match(bj.dealerTotalText(m.dealer), /^明牌 \d+$/);
  assert.equal(m.seats.length, 2);
  const me = m.seats.find((p) => p.isMe);
  assert.equal(me.seat, 0);
  assert.equal(me.isTurn, true);
  assert.equal(me.hands[0].bet, view.table.seats[0].hands[0].bet);
  assert.ok(me.hands[0].bet > 0);
  assert.equal(me.hands[0].active, true);
  const c = bj.classifyBlackjack(legal);
  assert.ok(c.play.hit && c.play.stand);
  assert.equal(c.bets.length, 0);
});

test('二十一点：下注阶段映射筹码按钮，结算后回顾上一手且庄家已翻牌', () => {
  let state = bjEngine.create({ seats: 1, rng: rngOf('bj-ui-bet'), options: { hands: 3 } });
  const betLegal = bjEngine.legal(state, 0);
  const cb = bj.classifyBlackjack(betLegal);
  assert.ok(cb.bets.length >= 2);
  assert.deepEqual(cb.bets.map((a) => a.amount), [...cb.bets.map((a) => a.amount)].sort((x, y) => x - y));
  let guard = 0;
  while (state.phase !== 'finished' && state.handNumber === 1 && guard++ < 20) {
    const legal = bjEngine.legal(state, 0);
    const pick = legal.find((a) => a.id === 'stand') || legal[0];
    state = bjEngine.apply(state, 0, pick.id);
  }
  const view = bjEngine.observe(state, 0);
  const m = bj.normalizeBlackjack(view, snapOf('blackjack', 1, view, bjEngine.legal(state, 0)));
  if (state.phase === 'betting') {
    assert.equal(m.recap, true);
    assert.equal(m.dealer.revealed, true);
    assert.ok(m.dealer.cards.every((c) => !c.hidden));
    assert.ok(m.seats[0].hands.every((hd) => hd.result));
  } else {
    assert.equal(m.finished, true);
  }
});

test('二十一点：分牌后各手独立显示，当前手高亮', () => {
  const view = {
    phase: 'playing', viewerSeat: 0, turnSeat: 0, turnHandIndex: 1, handNumber: 2, maxHands: 10,
    table: {
      dealer: { revealed: false, holeCardHidden: true, cards: [{ suit: 'S', rank: '9' }, { hidden: true }], visibleTotal: 9 },
      seats: [{
        seat: 0, chips: 900, netProfit: -20, betPlaced: true, currentBet: 40, activeHandIndex: 1,
        hands: [
          { cards: [{ suit: 'H', rank: '8' }, { suit: 'D', rank: '3' }], total: 11, bet: 20, status: 'stood', fromSplit: true },
          { cards: [{ suit: 'C', rank: '8' }, { suit: 'S', rank: 'A' }], total: 19, isSoft: true, bet: 20, status: 'playing', fromSplit: true },
        ],
      }],
    },
  };
  const m = bj.normalizeBlackjack(view, snapOf('blackjack', 1, view));
  const me = m.seats[0];
  assert.equal(me.hands.length, 2);
  assert.equal(me.hands[1].active, true);
  assert.equal(me.hands[0].active, false);
  assert.equal(bj.totalText(me.hands[1]), '软 19');
  assert.equal(me.currentBet, 40);
  assert.equal(bj.signed(-20), '-20');
});
