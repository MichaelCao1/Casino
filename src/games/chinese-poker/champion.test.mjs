import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import chinesePoker from './index.mjs';
import { createStandardDeck, createSeededRng } from './cards.mjs';
import {
  createFixedHandsRng,
  GOLDEN_4P_HOMERUN_AND_FOUL,
  GOLDEN_2P_EQUAL_MIDDLE_BACK_AKQ86,
  GOLDEN_SEEDS,
} from './fixtures.mjs';
import { chooseChampion, CHAMPION_ID, CHAMPION_VERSION } from './champion.mjs';

test('接口契约、空/单动作边界、不触发慢基线与 champion.json 结构校验', () => {
  const rng = createSeededRng('champion-contract-check-v1');
  const state = chinesePoker.create({ seats: 2, rng });
  const view0 = chinesePoker.observe(state, 0);
  const legal0 = chinesePoker.legal(state, 0);
  assert.ok(legal0.length >= 2);

  // 空或非法动作列表返回 null
  assert.equal(chooseChampion(view0, []), null);
  assert.equal(chooseChampion(view0, null), null);
  assert.equal(chooseChampion(view0, undefined), null);

  // 单动作列表直接返回唯一动作 ID，不调用 baseline
  let baselineCalls = 0;
  const throwingBaseline = () => {
    baselineCalls += 1;
    throw new Error('正常路径不应调用昂贵 baseline');
  };
  const singleChoice = chooseChampion(view0, [legal0[0]], {
    game: 'chinese-poker',
    level: 10,
    baseline: throwingBaseline,
  });
  assert.equal(singleChoice, legal0[0].id);
  assert.equal(baselineCalls, 0);

  // 正常完整合法集返回真实存在的动作 ID 且不调用 baseline
  const fullChoice = chooseChampion(view0, legal0, {
    game: 'chinese-poker',
    level: 10,
    baseline: throwingBaseline,
  });
  assert.equal(typeof fullChoice, 'string');
  assert.equal(
    legal0.some((a) => a.id === fullChoice),
    true
  );
  assert.equal(baselineCalls, 0);

  // 核验 champion.json 必需元数据与一手引用来源
  const meta = JSON.parse(readFileSync(new URL('./champion.json', import.meta.url), 'utf8'));
  assert.equal(meta.id, CHAMPION_ID);
  assert.equal(meta.id, 'chinese-poker-neon-champion');
  assert.equal(meta.game, 'chinese-poker');
  assert.equal(meta.author, 'Gemini 4 Neon X High');
  assert.equal(meta.version, CHAMPION_VERSION);
  assert.equal(typeof meta.name, 'string');
  assert.ok(meta.name.length > 0);
  assert.equal(typeof meta.algorithm, 'string');
  assert.ok(meta.algorithm.length > 0);
  assert.equal(typeof meta.objective, 'string');
  assert.ok(meta.objective.length > 0);
  assert.equal(typeof meta.abilities, 'object');
  assert.ok(Object.keys(meta.abilities).length >= 5);
  assert.equal(typeof meta.budget, 'object');
  assert.equal(meta.budget.maxTotalShuffles, 270);
  assert.equal(meta.budget.clockDependent, false);
  assert.equal(meta.budget.mutableCrossMatchState, false);
  assert.ok(Array.isArray(meta.sources));
  assert.ok(meta.sources.includes('https://github.com/brianfaires/ChinesePoker'));
  assert.ok(
    meta.sources.includes('https://wsgc.wa.gov/sites/default/files/2023-11/31_chinese-poker.pdf')
  );
  assert.ok(Array.isArray(meta.limitations));
  assert.ok(meta.limitations.length >= 3);
});

test('战术回归 1（大对上头）：优先头墩 AA + 中墩顺子 + 尾墩同花，拒绝弱头堆中墩陷阱', () => {
  const hand0 = ['KS', 'QS', 'TS', '7S', '3S', '8H', '7D', '6C', '5H', '4D', 'AH', 'AD', 'JC'];
  const hand1 = ['AS', 'AC', 'KH', 'KD', 'QH', 'QD', 'JS', 'JH', '9S', '9H', '2S', '2H', '2D'];
  const state = chinesePoker.create({
    seats: 2,
    rng: createFixedHandsRng([hand0, hand1]),
  });

  const view0 = chinesePoker.observe(state, 0);
  const legal0 = chinesePoker.legal(state, 0);
  assert.ok(legal0.length >= 2);

  // 1) 在引擎真实生成的完整预设集中，必须选择 AA 头墩 + 顺子中墩 + 同花尾墩
  const chosenFull = chooseChampion(view0, legal0, { game: 'chinese-poker', level: 10 });
  const resolvedFull = chinesePoker.resolveAction(state, 0, chosenFull);
  assert.equal(resolvedFull.foul, false);
  assert.equal(resolvedFull.front.category, 1); // 一对
  assert.equal(resolvedFull.front.ids[0][0], 'A'); // 一对 A 上头
  assert.equal(resolvedFull.middle.category, 4); // 顺子
  assert.equal(resolvedFull.back.category, 5); // 同花

  // 2) 在显式双选对照（把弱头堆中墩陷阱放在索引 0）中，必须拒绝陷阱并选中大对上头
  const weakFrontTrap = chinesePoker.resolveAction(state, 0, {
    front: ['JC', '8H', '6C'],
    middle: ['AH', 'AD', '7D', '5H', '4D'],
    back: ['KS', 'QS', 'TS', '7S', '3S'],
  });
  const highPairFront = chinesePoker.resolveAction(state, 0, {
    front: ['AH', 'AD', 'JC'],
    middle: ['8H', '7D', '6C', '5H', '4D'],
    back: ['KS', 'QS', 'TS', '7S', '3S'],
  });
  assert.equal(weakFrontTrap.foul, false);
  assert.equal(highPairFront.foul, false);

  const chosenPair = chooseChampion(
    view0,
    [
      { id: weakFrontTrap.id, label: weakFrontTrap.label },
      { id: highPairFront.id, label: highPairFront.label },
    ],
    { game: 'chinese-poker', level: 10 }
  );
  assert.equal(chosenPair, highPairFront.id);

  // 验证真实 apply 推进状态
  const nextState = chinesePoker.apply(state, 0, chosenFull);
  assert.deepEqual(chinesePoker.actors(nextState), [1]);
});

test('战术回归 2（均衡尾墩与双加分权衡）：保中墩葫芦(+1)与尾墩铁支(+3)及头墩冲三(+2)', () => {
  // 场景 A：9999 + AAA + KK + QQ + 7C + 4D -> 尾墩铁支(+3) + 中墩葫芦(+1) + 头墩大对，拒绝拆铁支换弱组合
  const handA0 = ['9S', '9H', '9C', '9D', 'AS', 'AH', 'AD', 'KS', 'KH', 'QS', 'QH', '7C', '4D'];
  const handA1 = ['AC', 'KC', 'KD', 'QC', 'QD', 'JS', 'JH', 'JC', 'JD', 'TS', 'TH', '6S', '2S'];
  const stateA = chinesePoker.create({
    seats: 2,
    rng: createFixedHandsRng([handA0, handA1]),
  });
  const viewA = chinesePoker.observe(stateA, 0);
  const legalA = chinesePoker.legal(stateA, 0);

  const chosenA = chooseChampion(viewA, legalA, { game: 'chinese-poker', level: 10 });
  const resolvedA = chinesePoker.resolveAction(stateA, 0, chosenA);
  assert.equal(resolvedA.foul, false);
  assert.equal(resolvedA.front.category, 1); // 头墩大对（KK 或 QQ）
  assert.equal(resolvedA.middle.category, 6); // 中墩葫芦（+1）
  assert.equal(resolvedA.back.category, 7); // 尾墩铁支（+3）
  assert.equal(resolvedA.totalRoyalty, 4);

  // 显式对照：拆铁支零加分方案 / 浪费 A 当铁支踢脚方案放在前方，均须被双加分均衡方案击败
  const splitQuadsTrap = chinesePoker.resolveAction(stateA, 0, {
    front: ['9S', '9H', '7C'],
    middle: ['KS', 'KH', 'QS', 'QH', '4D'],
    back: ['AS', 'AH', 'AD', '9C', '9D'],
  });
  const wastedKickerTrap = chinesePoker.resolveAction(stateA, 0, {
    front: ['QS', '7C', '4D'],
    middle: ['AS', 'AH', 'KS', 'KH', 'QH'],
    back: ['9S', '9H', '9C', '9D', 'AD'],
  });
  const optimalRoyalty = chinesePoker.resolveAction(stateA, 0, {
    front: ['KS', 'KH', '7C'],
    middle: ['AS', 'AH', 'AD', 'QS', 'QH'],
    back: ['9S', '9H', '9C', '9D', '4D'],
  });
  assert.equal(splitQuadsTrap.foul, false);
  assert.equal(wastedKickerTrap.foul, false);
  assert.equal(optimalRoyalty.foul, false);

  const chosenExplicitA = chooseChampion(
    viewA,
    [
      { id: splitQuadsTrap.id, label: splitQuadsTrap.label },
      { id: wastedKickerTrap.id, label: wastedKickerTrap.label },
      { id: optimalRoyalty.id, label: optimalRoyalty.label },
    ],
    { game: 'chinese-poker', level: 10 }
  );
  assert.equal(chosenExplicitA, optimalRoyalty.id);

  // 场景 B：头墩冲三 555(+2) + 中墩顺子 + 尾墩同花
  const handB0 = ['AH', 'KH', 'QH', 'JH', '8H', 'TC', '9S', '8D', '7C', '6S', '5S', '5C', '5D'];
  const handB1 = ['AS', 'AD', 'KS', 'KD', 'QS', 'QD', 'JS', 'JD', '4S', '4H', '3S', '3H', '2S'];
  const stateB = chinesePoker.create({
    seats: 2,
    rng: createFixedHandsRng([handB0, handB1]),
  });
  const viewB = chinesePoker.observe(stateB, 0);
  const legalB = chinesePoker.legal(stateB, 0);
  const chosenB = chooseChampion(viewB, legalB, { game: 'chinese-poker', level: 10 });
  const resolvedB = chinesePoker.resolveAction(stateB, 0, chosenB);
  assert.equal(resolvedB.foul, false);
  assert.equal(resolvedB.front.category, 3); // 冲三（+2）
  assert.equal(resolvedB.front.royalty, 2);
  assert.equal(resolvedB.middle.category, 4); // 中墩顺子
  assert.equal(resolvedB.back.category, 5); // 尾墩同花
});

test('战术回归 3（规则敏感的特殊报道权衡）：三分天下按加分/打枪开关切换放弃或报道，六对半稳定报道', () => {
  // 三分天下（AAAA + KKKK + 9999 + 2S）：
  // 开启加分与打枪时，冲三 9(+2) + 中墩铁支 K(+7) + 尾墩铁支 A(+3) 配合打枪远高于报道 +10；
  // 关闭加分与打枪时，常规封顶仅 +3，报道 +10 严格占优。
  const threeQuadsHand = ['AS', 'AH', 'AC', 'AD', 'KS', 'KH', 'KC', 'KD', '9S', '9H', '9C', '9D', '2S'];
  const oppHand = ['QS', 'QH', 'QC', 'QD', 'JS', 'JH', 'JC', 'JD', 'TS', 'TH', '8S', '7S', '3S'];

  const stateWithBonus = chinesePoker.create({
    seats: 2,
    rng: createFixedHandsRng([threeQuadsHand, oppHand]),
    options: { allowNaturals: true, royalties: true, scoopBonus: true },
  });
  const viewWithBonus = chinesePoker.observe(stateWithBonus, 0);
  const legalWithBonus = chinesePoker.legal(stateWithBonus, 0);
  assert.ok(legalWithBonus.some((a) => a.id === 'natural:THREE_QUADS'));

  const choiceWithBonus = chooseChampion(viewWithBonus, legalWithBonus, {
    game: 'chinese-poker',
    level: 10,
  });
  assert.ok(
    choiceWithBonus.startsWith('set:'),
    `开启加分与打枪时三分天下应放弃报道改打高加分常规摆牌，实际选了：${choiceWithBonus}`
  );
  const resolvedMonster = chinesePoker.resolveAction(stateWithBonus, 0, choiceWithBonus);
  assert.equal(resolvedMonster.foul, false);
  assert.equal(resolvedMonster.totalRoyalty, 12); // 冲三(+2) + 中铁支(+7) + 尾铁支(+3)

  const stateNoBonus = chinesePoker.create({
    seats: 2,
    rng: createFixedHandsRng([threeQuadsHand, oppHand]),
    options: { allowNaturals: true, royalties: false, scoopBonus: false },
  });
  const viewNoBonus = chinesePoker.observe(stateNoBonus, 0);
  const legalNoBonus = chinesePoker.legal(stateNoBonus, 0);
  const choiceNoBonus = chooseChampion(viewNoBonus, legalNoBonus, {
    game: 'chinese-poker',
    level: 10,
  });
  assert.equal(choiceNoBonus, 'natural:THREE_QUADS');

  // 六对半（常规摆牌均值约 +0.3，报道稳定 +3）：默认规则下应直接报道
  const sixPairsHand = ['AS', 'AH', 'KD', 'KC', 'JS', 'JH', '9D', '9C', '6S', '6H', '3D', '3C', '2S'];
  const sixPairsOpp = ['AC', 'AD', 'KS', 'KH', 'QS', 'QH', 'QC', 'QD', 'TS', 'TH', '8S', '7S', '5S'];
  const stateSixPairs = chinesePoker.create({
    seats: 2,
    rng: createFixedHandsRng([sixPairsHand, sixPairsOpp]),
  });
  const viewSixPairs = chinesePoker.observe(stateSixPairs, 0);
  const legalSixPairs = chinesePoker.legal(stateSixPairs, 0);
  assert.ok(legalSixPairs.some((a) => a.id === 'natural:SIX_PAIRS_PLUS'));
  const choiceSixPairs = chooseChampion(viewSixPairs, legalSixPairs, {
    game: 'chinese-poker',
    level: 10,
  });
  assert.equal(choiceSixPairs, 'natural:SIX_PAIRS_PLUS');
});

test('反例与边界防御 1：显式倒水陷阱位于动作列表首位时绝不倒水', () => {
  const state = chinesePoker.create({
    seats: 4,
    rng: createFixedHandsRng(GOLDEN_4P_HOMERUN_AND_FOUL.hands),
  });
  const view3 = chinesePoker.observe(state, 3);
  const foulTrap = chinesePoker.resolveAction(
    state,
    3,
    GOLDEN_4P_HOMERUN_AND_FOUL.actionsWithSeat3Foul[3]
  );
  const validMove = chinesePoker.resolveAction(
    state,
    3,
    GOLDEN_4P_HOMERUN_AND_FOUL.actionsAllValid[3]
  );
  assert.equal(foulTrap.foul, true);
  assert.equal(validMove.foul, false);

  // 即使倒水动作放在索引 0 且附带虚假高 heuristicEv，也必须被彻底排除
  const mixedLegal = [
    { id: foulTrap.id, label: foulTrap.label, heuristicEv: 999 },
    { id: validMove.id, label: validMove.label, heuristicEv: -10 },
  ];
  const chosen = chooseChampion(view3, mixedLegal, { game: 'chinese-poker', level: 10 });
  assert.equal(chosen, validMove.id);

  // 将倒水动作混入真实预设列表首位，依然严格选择不倒水合法动作
  const poisonedRealLegal = [
    { id: foulTrap.id, label: foulTrap.label },
    ...chinesePoker.legal(state, 3),
  ];
  const chosenFromPoisoned = chooseChampion(view3, poisonedRealLegal, {
    game: 'chinese-poker',
    level: 10,
  });
  const resolvedChoice = chinesePoker.resolveAction(state, 3, chosenFromPoisoned);
  assert.equal(resolvedChoice.foul, false);
});

test('反例与边界防御 2：本地中/尾等值合法约定与精简 { id, label } 动作契约兼容', () => {
  let state = chinesePoker.create({
    seats: 2,
    rng: createFixedHandsRng(GOLDEN_2P_EQUAL_MIDDLE_BACK_AKQ86.hands),
  });
  const view0 = chinesePoker.observe(state, 0);
  const eqResolved = chinesePoker.resolveAction(
    state,
    0,
    GOLDEN_2P_EQUAL_MIDDLE_BACK_AKQ86.seat0Lanes
  );
  assert.equal(eqResolved.foul, false);
  assert.equal(eqResolved.middle.strength, eqResolved.back.strength);

  // 剥离全部启发元数据，仅传最小 { id, label } 合法对象并纳入等值合法动作
  const strippedLegal = [
    { id: eqResolved.id, label: eqResolved.label },
    ...chinesePoker.legal(state, 0).map((a) => ({ id: a.id, label: a.label })),
  ];
  const chosen = chooseChampion(view0, strippedLegal, { game: 'chinese-poker', level: 10 });
  assert.equal(
    strippedLegal.some((a) => a.id === chosen),
    true
  );
  const resolved = chinesePoker.resolveAction(state, 0, chosen);
  assert.equal(resolved.foul, false);

  state = chinesePoker.apply(state, 0, chosen);
  state = chinesePoker.apply(state, 1, GOLDEN_2P_EQUAL_MIDDLE_BACK_AKQ86.actions[1]);
  const out = chinesePoker.outcome(state);
  assert.ok(out);
  assert.equal(out.scores[0] + out.scores[1], 0);
});

test('纯函数性、隐藏信息不变性、零入参修改与 4 人任意席位对称泛化', () => {
  const targetHand = ['AS', 'AH', 'KD', 'QC', 'JH', 'TS', '9S', '8S', '7S', '5D', '5C', '3H', '2D'];
  const targetSet = new Set(targetHand);
  const remaining = createStandardDeck().filter((c) => !targetSet.has(c));

  // 构造两组完全不同的 3 家隐藏对手手牌切分
  const splitA = [remaining.slice(0, 13), remaining.slice(13, 26), remaining.slice(26, 39)];
  const reversed = [...remaining].reverse();
  const splitB = [reversed.slice(0, 13), reversed.slice(13, 26), reversed.slice(26, 39)];

  const decisions = [];
  for (const oppSplit of [splitA, splitB]) {
    for (let seat = 0; seat < 4; seat += 1) {
      const hands = [];
      let oIdx = 0;
      for (let s = 0; s < 4; s += 1) {
        if (s === seat) {
          hands.push(targetHand);
        } else {
          hands.push(oppSplit[oIdx]);
          oIdx += 1;
        }
      }
      const state = chinesePoker.create({ seats: 4, rng: createFixedHandsRng(hands) });
      const view = chinesePoker.observe(state, seat);
      const legal = chinesePoker.legal(state, seat);

      // 快照验证入参零修改
      const viewSnap = structuredClone(view);
      const legalSnap = structuredClone(legal);

      const actionId = chooseChampion(view, legal, { game: 'chinese-poker', level: 10 });
      assert.deepEqual(view, viewSnap);
      assert.deepEqual(legal, legalSnap);
      assert.equal(
        legal.some((a) => a.id === actionId),
        true
      );
      decisions.push(actionId);
    }
  }

  // 所有 4 个席位 × 两组不同隐藏对手手牌（共 8 次调用）必须产生完全相同的确定性动作
  for (const d of decisions) {
    assert.equal(d, decisions[0]);
  }
});

test('有界候选截断与 2/3/4 人完整真实对局可复现零和结算', () => {
  // 1) 超大合法集（>= 25 个真实不倒水动作）仍稳定执行有界预筛并返回最优解
  const hand0 = ['KS', 'QS', 'TS', '7S', '3S', 'AH', 'AD', '9H', '9C', '6H', '6D', 'JD', '4C'];
  const hand1 = ['AS', 'AC', 'KH', 'KD', 'QH', 'QD', 'JS', 'JH', '8S', '8H', '5S', '5H', '2S'];
  const bigState = chinesePoker.create({
    seats: 2,
    rng: createFixedHandsRng([hand0, hand1]),
  });
  const bigView = chinesePoker.observe(bigState, 0);
  const back = ['KS', 'QS', 'TS', '7S', '3S'];
  const rem = ['AH', 'AD', '9H', '9C', '6H', '6D', 'JD', '4C'];
  const largeLegal = [];
  for (let a = 0; a <= 3; a += 1) {
    for (let b = a + 1; b <= 4; b += 1) {
      for (let c = b + 1; c <= 5; c += 1) {
        for (let d = c + 1; d <= 6; d += 1) {
          for (let e = d + 1; e <= 7; e += 1) {
            const middle = [rem[a], rem[b], rem[c], rem[d], rem[e]];
            const front = rem.filter((_, idx) => idx !== a && idx !== b && idx !== c && idx !== d && idx !== e);
            const res = chinesePoker.resolveAction(bigState, 0, { front, middle, back });
            if (!res.foul) {
              largeLegal.push({ id: res.id, label: res.label });
            }
          }
        }
      }
    }
  }
  assert.ok(largeLegal.length >= 25);
  const bigChoice = chooseChampion(bigView, largeLegal, { game: 'chinese-poker', level: 10 });
  assert.equal(
    largeLegal.some((a) => a.id === bigChoice),
    true
  );
  const bigResolved = chinesePoker.resolveAction(bigState, 0, bigChoice);
  assert.equal(bigResolved.foul, false);
  assert.equal(bigResolved.front.category, 1); // 仍稳定选出大对上头而非弱高牌头墩

  // 2) 2/3/4 人完整全席位由 chooseChampion 驱动的确定性零和对局
  function runChampionMatch(seats, seed, level = 10) {
    let state = chinesePoker.create({ seats, rng: createSeededRng(seed) });
    const actions = [];
    while (chinesePoker.actors(state).length > 0) {
      const seat = chinesePoker.actors(state)[0];
      const view = chinesePoker.observe(state, seat);
      const legal = chinesePoker.legal(state, seat);
      const actionId = chooseChampion(view, legal, { game: 'chinese-poker', level });
      assert.equal(
        legal.some((a) => a.id === actionId),
        true
      );
      const resolved = chinesePoker.resolveAction(state, seat, actionId);
      assert.equal(resolved.foul, false);
      actions.push({ seat, actionId });
      state = chinesePoker.apply(state, seat, actionId);
    }
    const out = chinesePoker.outcome(state);
    assert.ok(out);
    assert.equal(out.scores.length, seats);
    assert.equal(
      out.scores.reduce((acc, v) => acc + v, 0),
      0
    );
    assert.ok(out.winners.length >= 1);
    return { actions, outcome: out };
  }

  for (const [seats, seed] of [
    [2, GOLDEN_SEEDS.twoSeat],
    [3, 'champion-3p-seed-v1'],
    [4, GOLDEN_SEEDS.fourSeat],
  ]) {
    const run1 = runChampionMatch(seats, seed, 10);
    const run2 = runChampionMatch(seats, seed, 10);
    assert.deepEqual(run1, run2);
  }
});
