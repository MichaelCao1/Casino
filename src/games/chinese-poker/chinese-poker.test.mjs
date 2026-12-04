import test from 'node:test';
import assert from 'node:assert/strict';

import chinesePoker, { RULES_VERSION, publicOptions, ruleSummary, botContract } from './index.mjs';
import { createSeededRng } from './cards.mjs';
import {
  createFixedHandsRng,
  GOLDEN_2P_TIE_AND_ROYALTY,
  GOLDEN_2P_SCOOP_ROYALTIES,
  GOLDEN_4P_HOMERUN_AND_FOUL,
  GOLDEN_2P_NATURALS,
  GOLDEN_2P_EQUAL_MIDDLE_BACK_AKQ86,
  GOLDEN_SEEDS,
  createGoldenSeededRng,
} from './fixtures.mjs';

test('插件契约元数据、publicOptions、botContract 与席位边界校验', () => {
  assert.equal(chinesePoker.id, 'chinese-poker');
  assert.equal(typeof chinesePoker.title, 'string');
  assert.equal(chinesePoker.minSeats, 2);
  assert.equal(chinesePoker.maxSeats, 4);
  assert.equal(chinesePoker.rulesVersion, RULES_VERSION);

  // publicOptions 必须声明并暴露
  assert.ok(Array.isArray(chinesePoker.publicOptions));
  assert.deepEqual(chinesePoker.publicOptions, [...publicOptions]);
  assert.ok(chinesePoker.publicOptions.includes('allowNaturals'));
  assert.ok(chinesePoker.publicOptions.includes('royalties'));
  assert.ok(chinesePoker.publicOptions.includes('scoopBonus'));

  // 静态 ruleSummary 必须为普通数据属性、可 JSON 序列化且满足目录元数据约束
  const ruleSummaryDesc = Object.getOwnPropertyDescriptor(chinesePoker, 'ruleSummary');
  assert.ok(ruleSummaryDesc && typeof ruleSummaryDesc.get === 'undefined');
  assert.equal(ruleSummaryDesc.value, ruleSummary);
  assert.equal(ruleSummary.rulesVersion, RULES_VERSION);
  assert.equal(ruleSummary.ruleOrigin, 'authored-project-local');
  assert.equal(typeof ruleSummary.edition, 'string');
  assert.equal(
    ruleSummary.primarySource.url,
    'https://wsgc.wa.gov/sites/default/files/2023-11/31_chinese-poker.pdf'
  );
  assert.deepEqual(JSON.parse(JSON.stringify(ruleSummary)), ruleSummary);
  assert.ok(Buffer.byteLength(JSON.stringify(ruleSummary)) <= 16384);
  const privateKeys = new Set(['deck', 'hand', 'hands', 'rng', 'seed', 'state']);
  (function checkKeys(obj) {
    if (!obj || typeof obj !== 'object') return;
    assert.equal(Object.getPrototypeOf(obj), Object.prototype);
    for (const [k, v] of Object.entries(obj)) {
      assert.equal(privateKeys.has(k.toLowerCase()), false, `ruleSummary 不应含私密字段名：${k}`);
      if (v && typeof v === 'object') checkKeys(v);
    }
  })(ruleSummary);

  // botContract 结构完整且标签一一对应
  assert.deepEqual(chinesePoker.botContract, botContract);
  assert.ok(botContract.signals.length >= 10);
  assert.ok(botContract.actions.length >= 5);
  for (const sig of botContract.signals) {
    assert.equal(typeof botContract.signalLabels[sig], 'string');
  }
  for (const act of botContract.actions) {
    assert.equal(typeof botContract.actionLabels[act], 'string');
  }

  // 非法席位数与非法参数必须抛错
  const rng = createSeededRng('seat-bounds-test');
  for (const badSeats of [0, 1, 5, 6, -1, 2.5, '4', null]) {
    assert.throws(() => chinesePoker.create({ seats: badSeats, rng }));
  }
  assert.throws(() => chinesePoker.create({ seats: 4, rng: null }));
  assert.throws(() => chinesePoker.create({ seats: 2, rng, options: { royalties: 'yes' } }));
});

test('rng.shuffle 返回新数组且不依赖原地修改，各席 13 张唯一牌守恒', () => {
  const seenInputs = [];
  const baseRng = createSeededRng('rng-new-array-check');
  const strictRng = {
    int: (n) => baseRng.int(n),
    shuffle(arr) {
      const snapshot = [...arr];
      seenInputs.push(snapshot);
      // 仅返回新数组，绝不修改入参 arr
      const out = baseRng.shuffle(arr);
      assert.deepEqual(arr, snapshot);
      return out;
    },
  };

  for (const seats of [2, 3, 4]) {
    const state = chinesePoker.create({ seats, rng: strictRng });
    assert.equal(state.hands.length, seats);
    const allDealt = new Set();
    for (let s = 0; s < seats; s += 1) {
      assert.equal(state.hands[s].length, 13);
      for (const cid of state.hands[s]) {
        assert.equal(allDealt.has(cid), false, `发现重复发牌：${cid}`);
        allDealt.add(cid);
      }
    }
    assert.equal(allDealt.size, seats * 13);
  }
  assert.equal(seenInputs.length, 3);
});

test('金标 1（2 人局）：和墩、尾墩铁支加分、关闭加分全平局与人类 resolveAction 编辑', () => {
  // 1A: 默认开启加分 -> Seat 1 以 +3 获胜
  const rngA = createFixedHandsRng(GOLDEN_2P_TIE_AND_ROYALTY.hands);
  let stateA = chinesePoker.create({ seats: 2, rng: rngA });
  assert.deepEqual(chinesePoker.actors(stateA), [0, 1]);
  assert.equal(chinesePoker.outcome(stateA), null);

  // 使用人类自由对象格式（混合大小写与 Unicode 花色）通过 resolveAction 规范化提交
  const resolved0 = chinesePoker.resolveAction(stateA, 0, {
    front: ['7d', '♠K', 'kh'],
    middle: ['6s', '10S', '9d', '8c', '7h'],
    back: ['5h', 'as', 'ad', '5s', 'ac'],
  });
  assert.equal(resolved0.id, GOLDEN_2P_TIE_AND_ROYALTY.actions[0]);
  assert.equal(resolved0.foul, false);

  stateA = chinesePoker.apply(stateA, 0, resolved0.id);
  // JSON 往返一致性校验（中途状态）
  stateA = JSON.parse(JSON.stringify(stateA));
  assert.deepEqual(chinesePoker.actors(stateA), [1]);
  assert.equal(chinesePoker.legal(stateA, 0).length, 0);

  const resolved1 = chinesePoker.resolveAction(stateA, 1, {
    lanes: [
      ['QS', 'QH', '4D'],
      ['TH', '9C', '8H', '7S', '6D'],
      ['JS', 'JD', 'JC', 'JH', '2C'],
    ],
  });
  assert.equal(resolved1.id, GOLDEN_2P_TIE_AND_ROYALTY.actions[1]);
  assert.equal(resolved1.totalRoyalty, 3);

  stateA = chinesePoker.apply(stateA, 1, resolved1.id);
  stateA = JSON.parse(JSON.stringify(stateA));
  assert.deepEqual(chinesePoker.actors(stateA), []);

  const outA = chinesePoker.outcome(stateA);
  assert.deepEqual(outA.scores, GOLDEN_2P_TIE_AND_ROYALTY.expectedWithRoyalties.scores);
  assert.deepEqual(outA.winners, GOLDEN_2P_TIE_AND_ROYALTY.expectedWithRoyalties.winners);

  const viewSettled = chinesePoker.observe(stateA, null);
  assert.equal(viewSettled.phase, 'settled');
  assert.equal(viewSettled.table.comparisons.length, 1);
  assert.equal(viewSettled.table.comparisons[0].lanes.middle.outcome, 'tie');
  assert.equal(viewSettled.table.comparisons[0].lanes.middle.netA, 0);

  // 1B: 关闭加分（royalties: false）-> 双方 0:0 平局并列获胜
  const rngB = createFixedHandsRng(GOLDEN_2P_TIE_AND_ROYALTY.hands);
  let stateB = chinesePoker.create({ seats: 2, rng: rngB, options: { royalties: false } });
  stateB = chinesePoker.apply(stateB, 0, GOLDEN_2P_TIE_AND_ROYALTY.actions[0]);
  stateB = chinesePoker.apply(stateB, 1, GOLDEN_2P_TIE_AND_ROYALTY.actions[1]);
  const outB = chinesePoker.outcome(stateB);
  assert.deepEqual(outB.scores, GOLDEN_2P_TIE_AND_ROYALTY.expectedNoRoyalties.scores);
  assert.deepEqual(outB.winners, GOLDEN_2P_TIE_AND_ROYALTY.expectedNoRoyalties.winners);
});

test('金标 2（2 人局）：冲三 + 中墩葫芦 + 尾墩同花顺 + 打枪 ×2 / 关打枪对照', () => {
  // 开启打枪 -> +20 / -20
  let s1 = chinesePoker.create({
    seats: 2,
    rng: createFixedHandsRng(GOLDEN_2P_SCOOP_ROYALTIES.hands),
  });
  s1 = chinesePoker.apply(s1, 0, GOLDEN_2P_SCOOP_ROYALTIES.actions[0]);
  s1 = chinesePoker.apply(s1, 1, GOLDEN_2P_SCOOP_ROYALTIES.actions[1]);
  const out1 = chinesePoker.outcome(s1);
  assert.deepEqual(out1.scores, GOLDEN_2P_SCOOP_ROYALTIES.expectedWithScoop.scores);
  assert.deepEqual(out1.winners, GOLDEN_2P_SCOOP_ROYALTIES.expectedWithScoop.winners);
  assert.equal(out1.breakdowns[0].lanePoints, 3);
  assert.equal(out1.breakdowns[0].royaltyPoints, 7);
  assert.equal(out1.breakdowns[0].scoopPoints, 10);
  assert.equal(out1.homerun, null); // 2 人局无全垒打

  // 关闭打枪 -> +10 / -10
  let s2 = chinesePoker.create({
    seats: 2,
    rng: createFixedHandsRng(GOLDEN_2P_SCOOP_ROYALTIES.hands),
    options: { scoopBonus: false },
  });
  s2 = chinesePoker.apply(s2, 0, GOLDEN_2P_SCOOP_ROYALTIES.actions[0]);
  s2 = chinesePoker.apply(s2, 1, GOLDEN_2P_SCOOP_ROYALTIES.actions[1]);
  const out2 = chinesePoker.outcome(s2);
  assert.deepEqual(out2.scores, GOLDEN_2P_SCOOP_ROYALTIES.expectedNoScoop.scores);
});

test('金标 3（4 人局 52 张全发）：人类提交倒水清算与全合法 4 人全垒打 ×4', () => {
  // 场景 A：3 号位主动通过 resolveAction 提交倒水摆墩
  let stateA = chinesePoker.create({
    seats: 4,
    rng: createFixedHandsRng(GOLDEN_4P_HOMERUN_AND_FOUL.hands),
  });
  const foulResolved = chinesePoker.resolveAction(
    stateA,
    3,
    GOLDEN_4P_HOMERUN_AND_FOUL.actionsWithSeat3Foul[3]
  );
  assert.equal(foulResolved.foul, true);
  assert.ok(foulResolved.foulReason);

  // 允许任意席位顺序提交（先 3 后 0, 1, 2）
  stateA = chinesePoker.apply(stateA, 3, foulResolved.id);
  stateA = chinesePoker.apply(stateA, 0, GOLDEN_4P_HOMERUN_AND_FOUL.actionsWithSeat3Foul[0]);
  stateA = chinesePoker.apply(stateA, 1, GOLDEN_4P_HOMERUN_AND_FOUL.actionsWithSeat3Foul[1]);
  stateA = chinesePoker.apply(stateA, 2, GOLDEN_4P_HOMERUN_AND_FOUL.actionsWithSeat3Foul[2]);

  const outA = chinesePoker.outcome(stateA);
  assert.deepEqual(outA.scores, GOLDEN_4P_HOMERUN_AND_FOUL.expectedSeat3Foul.scores);
  assert.deepEqual(outA.winners, GOLDEN_4P_HOMERUN_AND_FOUL.expectedSeat3Foul.winners);
  assert.equal(outA.homerun.seat, GOLDEN_4P_HOMERUN_AND_FOUL.expectedSeat3Foul.homerunSeat);
  assert.equal(outA.homerun.totalBonus, GOLDEN_4P_HOMERUN_AND_FOUL.expectedSeat3Foul.homerunBonus);
  assert.equal(outA.scores.reduce((a, b) => a + b, 0), 0);

  // 场景 B：全员合法摆牌，0 号位同样触发 4 人全垒打
  let stateB = chinesePoker.create({
    seats: 4,
    rng: createFixedHandsRng(GOLDEN_4P_HOMERUN_AND_FOUL.hands),
  });
  for (let s = 0; s < 4; s += 1) {
    stateB = chinesePoker.apply(stateB, s, GOLDEN_4P_HOMERUN_AND_FOUL.actionsAllValid[s]);
  }
  const outB = chinesePoker.outcome(stateB);
  assert.deepEqual(outB.scores, GOLDEN_4P_HOMERUN_AND_FOUL.expectedAllValid.scores);
  assert.deepEqual(outB.winners, GOLDEN_4P_HOMERUN_AND_FOUL.expectedAllValid.winners);
  assert.equal(outB.homerun.seat, 0);
  assert.equal(outB.scores.reduce((a, b) => a + b, 0), 0);
});

test('金标 4（2 人局）：特殊牌型报道对决与 allowNaturals 开关', () => {
  let s1 = chinesePoker.create({
    seats: 2,
    rng: createFixedHandsRng(GOLDEN_2P_NATURALS.hands),
  });
  const view0 = chinesePoker.observe(s1, 0);
  const view1 = chinesePoker.observe(s1, 1);
  assert.equal(view0.naturalOption.code, 'DRAGON');
  assert.equal(view1.naturalOption.code, 'THREE_FLUSHES');

  // 0 号位不可得知 1 号位持有特殊牌型
  assert.equal(view0.table.players[1].declaredNatural, null);
  assert.equal(view0.table.players[1].hidden, true);

  // 双方同时报道：一条龙压制三同花 -> +13 / -13
  const natRes0 = chinesePoker.resolveAction(s1, 0, { type: 'natural' });
  assert.equal(natRes0.id, 'natural:DRAGON');
  s1 = chinesePoker.apply(s1, 0, natRes0.id);
  s1 = chinesePoker.apply(s1, 1, 'natural:THREE_FLUSHES');
  assert.deepEqual(chinesePoker.outcome(s1).scores, GOLDEN_2P_NATURALS.expectedNaturalVsNaturalScores);

  // 关闭 allowNaturals 后报道被拒绝
  const sDisabled = chinesePoker.create({
    seats: 2,
    rng: createFixedHandsRng(GOLDEN_2P_NATURALS.hands),
    options: { allowNaturals: false },
  });
  assert.equal(chinesePoker.observe(sDisabled, 0).naturalOption, null);
  assert.throws(() => chinesePoker.resolveAction(sDisabled, 0, 'natural:DRAGON'));
  assert.throws(() => chinesePoker.apply(sDisabled, 0, 'natural:DRAGON'));
});

test('摆牌阶段严格信息隔离与旁观者视图安全检查', () => {
  const rng = createGoldenSeededRng(GOLDEN_SEEDS.fourSeat);
  let state = chinesePoker.create({ seats: 4, rng });

  // 0 号位先提交摆牌
  const legal0 = chinesePoker.legal(state, 0);
  state = chinesePoker.apply(state, 0, legal0[0].id);

  // 1 号位视图不得泄露 0、2、3 号位的任何手牌 ID 或 0 号位已提交摆墩
  const view1 = chinesePoker.observe(state, 1);
  const serialized1 = JSON.stringify(view1);
  for (const otherSeat of [0, 2, 3]) {
    assert.equal(view1.table.players[otherSeat].hidden, true);
    assert.equal(view1.table.players[otherSeat].cards, null);
    assert.equal(view1.table.players[otherSeat].arrangement, null);
    for (const secretCard of state.hands[otherSeat]) {
      assert.equal(
        serialized1.includes(`"${secretCard}"`),
        false,
        `1 号位视图泄露了 ${otherSeat} 号位手牌 ${secretCard}`
      );
    }
  }
  assert.equal(view1.table.players[0].submitted, true);
  assert.equal(view1.table.players[1].hidden, false);
  assert.equal(view1.hand.length, 13);

  // 旁观者（seat === null）在摆牌阶段看不到任何人的牌
  const specView = chinesePoker.observe(state, null);
  const serializedSpec = JSON.stringify(specView);
  assert.equal(specView.hand, null);
  assert.equal(specView.canEditArrangement, false);
  for (let s = 0; s < 4; s += 1) {
    assert.equal(specView.table.players[s].hidden, true);
    for (const secretCard of state.hands[s]) {
      assert.equal(
        serializedSpec.includes(`"${secretCard}"`),
        false,
        `旁观者视图泄露了 ${s} 号位手牌 ${secretCard}`
      );
    }
  }
});

test('非法输入负例：重复牌、跨席盗牌、错张数、错语法、重复提交、终局提交、非法席位', () => {
  const rng = createGoldenSeededRng(GOLDEN_SEEDS.twoSeat);
  const state = chinesePoker.create({ seats: 2, rng });
  const h0 = state.hands[0];
  const h1 = state.hands[1];

  // 错误张数（4/4/5）
  assert.throws(() =>
    chinesePoker.resolveAction(state, 0, {
      front: h0.slice(0, 4),
      middle: h0.slice(4, 8),
      back: h0.slice(8, 13),
    })
  );

  // 重复牌
  assert.throws(() =>
    chinesePoker.resolveAction(state, 0, {
      front: [h0[0], h0[0], h0[2]],
      middle: h0.slice(3, 8),
      back: h0.slice(8, 13),
    })
  );

  // 跨席盗牌（混入 1 号位的牌）
  assert.throws(() =>
    chinesePoker.resolveAction(state, 0, {
      front: [h1[0], h0[1], h0[2]],
      middle: h0.slice(3, 8),
      back: h0.slice(8, 13),
    })
  );

  // 非法动作字符串与非字符串 apply
  assert.throws(() => chinesePoker.apply(state, 0, 'invalid-action'));
  assert.throws(() => chinesePoker.apply(state, 0, 12345));
  assert.throws(() => chinesePoker.apply(state, 0, 'natural:DRAGON_FLUSH'));
  assert.throws(() => chinesePoker.observe(state, 99));
  assert.throws(() => chinesePoker.legal(state, -1));

  // 重复提交与终局后再提交
  const act0 = chinesePoker.legal(state, 0)[0].id;
  const act1 = chinesePoker.legal(state, 1)[0].id;
  const s1 = chinesePoker.apply(state, 0, act0);
  assert.throws(() => chinesePoker.apply(s1, 0, act0));
  const s2 = chinesePoker.apply(s1, 1, act1);
  assert.throws(() => chinesePoker.apply(s2, 1, act1));
});

test('signals、诚实 evaluate 与非全知 Bot（隐藏对手换牌不改变决策或估值）', () => {
  // 构造两局 0 号位手牌完全相同、1 号位隐藏手牌完全不同的局面
  const sharedHand0 = ['AS', 'AH', 'KD', 'QC', 'JH', 'TS', '9S', '8S', '7S', '5D', '5C', '3H', '2D'];
  const oppHandA = ['AD', 'AC', 'KS', 'KH', 'KC', 'QS', 'QH', 'QD', 'JS', 'JD', 'JC', 'TD', 'TC'];
  const oppHandB = ['2S', '2H', '2C', '3S', '3D', '3C', '4S', '4H', '4D', '4C', '6S', '6H', '6D'];

  const stateA = chinesePoker.create({ seats: 2, rng: createFixedHandsRng([sharedHand0, oppHandA]) });
  const stateB = chinesePoker.create({ seats: 2, rng: createFixedHandsRng([sharedHand0, oppHandB]) });

  const viewA = chinesePoker.observe(stateA, 0);
  const viewB = chinesePoker.observe(stateB, 0);
  const legalA = chinesePoker.legal(stateA, 0);
  const legalB = chinesePoker.legal(stateB, 0);

  // 0 号位视图与合法动作完全一致
  assert.deepEqual(viewA, viewB);
  assert.deepEqual(legalA, legalB);

  // signals 键集合与 botContract.signals 精确一致且全部为有限数值
  const sigA = chinesePoker.signals(viewA, legalA);
  assert.deepEqual(Object.keys(sigA).sort(), [...botContract.signals].sort());
  for (const key of botContract.signals) {
    assert.equal(typeof sigA[key], 'number');
    assert.equal(Number.isFinite(sigA[key]), true);
  }
  assert.equal(sigA.opponents, 1);
  assert.equal(sigA.pairCount, 2); // AA 与 55
  assert.equal(sigA.maxSuitCount, 5); // 5 张黑桃

  // evaluate 返回诚实指标且绝不受隐藏对手手牌影响
  const evalA = chinesePoker.evaluate(viewA, legalA, { samples: 16 });
  const evalB = chinesePoker.evaluate(viewB, legalB, { samples: 16 });
  assert.equal(evalA.metric, 'expectedScore');
  assert.equal(evalA.calibrated, false);
  assert.equal(evalA.samples, 16);
  assert.equal(typeof evalA.version, 'string');
  assert.deepEqual(evalA, evalB);

  for (const act of legalA) {
    assert.equal(typeof evalA.values[act.id], 'number');
    assert.equal(Number.isFinite(evalA.values[act.id]), true);
  }

  // Bot 各难度等级均返回合法动作，且对隐藏牌完全不变
  const legalIdSet = new Set(legalA.map((a) => a.id));
  for (const level of [1, 2, 3, 4, 'easy', 'hard']) {
    const choiceA = chinesePoker.bot(viewA, legalA, level);
    const choiceB = chinesePoker.bot(viewB, legalB, level);
    assert.equal(legalIdSet.has(choiceA), true);
    assert.equal(choiceA, choiceB);
  }
});

test('金标 5（2 人与 4 人种子完整对局）：全自动结算、JSON 往返与确定性复现', () => {
  function runFullSeededMatch(seats, seed, level) {
    let state = chinesePoker.create({ seats, rng: createGoldenSeededRng(seed) });
    const chosenActions = [];

    while (chinesePoker.actors(state).length > 0) {
      // 每一步均验证状态完整 JSON 往返
      state = JSON.parse(JSON.stringify(state));
      const seat = chinesePoker.actors(state)[0];
      const view = chinesePoker.observe(state, seat);
      const legalActions = chinesePoker.legal(state, seat);
      assert.ok(legalActions.length >= 1);

      const actionId = chinesePoker.bot(view, legalActions, level);
      chosenActions.push({ seat, actionId });
      state = chinesePoker.apply(state, seat, actionId);
    }

    state = JSON.parse(JSON.stringify(state));
    const result = chinesePoker.outcome(state);
    assert.ok(result);
    assert.equal(result.scores.length, seats);
    assert.equal(result.scores.reduce((a, b) => a + b, 0), 0, '全桌净水数之和必须严格为 0');
    assert.ok(result.winners.length >= 1);

    // 终局渲染视图完整性校验
    const finalView = chinesePoker.observe(state, null);
    assert.equal(finalView.phase, 'settled');
    assert.equal(finalView.table.players.length, seats);
    assert.equal(finalView.table.comparisons.length, (seats * (seats - 1)) / 2);
    for (const p of finalView.table.players) {
      assert.equal(p.hidden, false);
      assert.equal(p.cards.length, 13);
      assert.ok(p.arrangement);
      assert.ok(p.scoreBreakdown);
    }

    return { hands: state.hands, chosenActions, outcome: result };
  }

  // 2 人局复现
  const run2A = runFullSeededMatch(2, GOLDEN_SEEDS.twoSeat, 2);
  const run2B = runFullSeededMatch(2, GOLDEN_SEEDS.twoSeat, 2);
  assert.deepEqual(run2A, run2B);

  // 4 人局复现
  const run4A = runFullSeededMatch(4, GOLDEN_SEEDS.fourSeat, 2);
  const run4B = runFullSeededMatch(4, GOLDEN_SEEDS.fourSeat, 2);
  assert.deepEqual(run4A, run4B);
});

test('金标 6（2 人局，本地中/尾等值约定）：中墩与尾墩同为异花非同花 A-K-Q-8-6 合法不倒水', () => {
  const rng = createFixedHandsRng(GOLDEN_2P_EQUAL_MIDDLE_BACK_AKQ86.hands);
  let state = chinesePoker.create({ seats: 2, rng });

  // 通过 resolveAction 提交显式 3/5/5：中墩 AS,KH,QC,8D,6S 与尾墩 AH,KC,QD,8S,6H
  const resolved0 = chinesePoker.resolveAction(
    state,
    0,
    GOLDEN_2P_EQUAL_MIDDLE_BACK_AKQ86.seat0Lanes
  );
  assert.equal(resolved0.id, GOLDEN_2P_EQUAL_MIDDLE_BACK_AKQ86.actions[0]);
  assert.equal(resolved0.foul, false);
  assert.equal(resolved0.foulReason, null);
  assert.equal(resolved0.middle.handType, 'HIGH_CARD');
  assert.equal(resolved0.back.handType, 'HIGH_CARD');
  assert.deepEqual(
    resolved0.middle.cards.map((c) => c.rank),
    ['A', 'K', 'Q', '8', '6']
  );
  assert.deepEqual(
    resolved0.back.cards.map((c) => c.rank),
    ['A', 'K', 'Q', '8', '6']
  );
  // 中墩与尾墩均非同花，且同点数牌均采用不同花色
  assert.ok(new Set(resolved0.middle.cards.map((c) => c.suit)).size > 1);
  assert.ok(new Set(resolved0.back.cards.map((c) => c.suit)).size > 1);
  for (let i = 0; i < 5; i += 1) {
    assert.notEqual(resolved0.middle.cards[i].suit, resolved0.back.cards[i].suit);
  }
  // 牌力强度完全相等（竞技场本地约定允许中/尾等值合法，不判倒水）
  assert.equal(resolved0.middle.strength, resolved0.back.strength);
  assert.ok(resolved0.front.strength < resolved0.middle.strength);

  // 完整应用并亮牌清算：按正常逐墩比牌结算（非倒水），0 号位以 +1 / -1 获胜
  state = chinesePoker.apply(state, 0, resolved0.id);
  state = chinesePoker.apply(state, 1, GOLDEN_2P_EQUAL_MIDDLE_BACK_AKQ86.actions[1]);
  state = JSON.parse(JSON.stringify(state));

  const out = chinesePoker.outcome(state);
  assert.deepEqual(out.scores, GOLDEN_2P_EQUAL_MIDDLE_BACK_AKQ86.expected.scores);
  assert.deepEqual(out.winners, GOLDEN_2P_EQUAL_MIDDLE_BACK_AKQ86.expected.winners);

  const viewSettled = chinesePoker.observe(state, null);
  assert.equal(viewSettled.phase, 'settled');
  assert.equal(viewSettled.table.players[0].arrangement.foul, false);
  assert.equal(viewSettled.table.players[0].arrangement.foulReason, null);
  assert.equal(
    viewSettled.table.players[0].arrangement.middle.strength,
    viewSettled.table.players[0].arrangement.back.strength
  );
  const comp = viewSettled.table.comparisons[0];
  assert.equal(comp.mode, 'normal');
  assert.equal(comp.lanes.front.outcome, 'B');
  assert.equal(comp.lanes.middle.outcome, 'A');
  assert.equal(comp.lanes.back.outcome, 'A');
});
