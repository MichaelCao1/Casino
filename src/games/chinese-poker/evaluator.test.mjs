import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createStandardDeck,
  parseCardId,
  sortCardIds,
  createSeededRng,
} from './cards.mjs';
import {
  HAND_CATEGORIES,
  evaluateFiveCardHand,
  evaluateThreeCardHand,
  compareHands,
  evaluateArrangement,
  detectNatural,
  checkNaturalCode,
} from './evaluator.mjs';
import { comparePlayers, settleTable } from './scoring.mjs';
import { generatePresets } from './presets.mjs';

test('标准 52 张牌与宽松牌面解析', () => {
  const deck = createStandardDeck();
  assert.equal(deck.length, 52);
  assert.equal(new Set(deck).size, 52);

  assert.equal(parseCardId('as'), 'AS');
  assert.equal(parseCardId('10h'), 'TH');
  assert.equal(parseCardId('♠A'), 'AS');
  assert.equal(parseCardId('10♦'), 'TD');
  assert.equal(parseCardId({ id: 'qc' }), 'QC');
  assert.equal(parseCardId({ rank: '10', suit: 's' }), 'TS');

  assert.throws(() => parseCardId('1S'));
  assert.throws(() => parseCardId('AX'));
  assert.throws(() => parseCardId(''));
  assert.deepEqual(sortCardIds(['2D', 'AS', 'AH', 'TC']), ['AS', 'AH', 'TC', '2D']);
});

test('5 张牌全部 9 类牌型大小顺序、轮顺与花色不破同分', () => {
  const hands = [
    evaluateFiveCardHand(['AS', 'KD', 'QC', '9H', '2S']), // 高牌
    evaluateFiveCardHand(['9S', '9H', 'AD', 'KC', '3S']), // 一对
    evaluateFiveCardHand(['KS', 'KH', '5D', '5C', '2S']), // 两对
    evaluateFiveCardHand(['7S', '7H', '7D', 'AC', '4S']), // 三条
    evaluateFiveCardHand(['AS', '2H', '3D', '4C', '5S']), // 最小顺子 A-2-3-4-5 (5高)
    evaluateFiveCardHand(['6S', '5H', '4D', '3C', '2S']), // 6高顺子 > 5高顺子
    evaluateFiveCardHand(['AS', 'KH', 'QD', 'JC', 'TS']), // 最大顺子 A高
    evaluateFiveCardHand(['AS', 'JS', '8S', '4S', '2S']), // 同花
    evaluateFiveCardHand(['4S', '4H', '4D', 'KC', 'KS']), // 葫芦 4带K
    evaluateFiveCardHand(['5S', '5H', '5D', '2C', '2S']), // 葫芦 5带2 > 4带K
    evaluateFiveCardHand(['8S', '8H', '8D', '8C', '2S']), // 铁支 8
    evaluateFiveCardHand(['5H', '4H', '3H', '2H', 'AH']), // 5高同花顺
    evaluateFiveCardHand(['AS', 'KS', 'QS', 'JS', 'TS']), // 皇家同花顺
  ];

  assert.equal(hands[0].category, HAND_CATEGORIES.HIGH_CARD);
  assert.equal(hands[4].category, HAND_CATEGORIES.STRAIGHT);
  assert.equal(hands[4].tiebreakers[0], 5);
  assert.equal(hands[12].isRoyalFlush, true);
  assert.equal(hands[12].handType, 'ROYAL_FLUSH');

  for (let i = 0; i < hands.length - 1; i += 1) {
    assert.equal(
      compareHands(hands[i], hands[i + 1]),
      -1,
      `期望 ${hands[i].label} < ${hands[i + 1].label}`
    );
  }

  // 同点不同花色为和墩（0）
  const flushSpades = evaluateFiveCardHand(['AS', 'QS', '9S', '6S', '3S']);
  const flushHearts = evaluateFiveCardHand(['AH', 'QH', '9H', '6H', '3H']);
  assert.equal(compareHands(flushSpades, flushHearts), 0);

  const straightA = evaluateFiveCardHand(['TS', '9H', '8D', '7C', '6S']);
  const straightB = evaluateFiveCardHand(['TH', '9C', '8S', '7D', '6H']);
  assert.equal(compareHands(straightA, straightB), 0);
});

test('3 张头墩不计同花与顺子，并验证头/中/尾倒水与相等合法边界', () => {
  // 头墩 ♠A ♠K ♠Q 仅算高牌 A，不算顺子或同花
  const frontRoyal = evaluateThreeCardHand(['AS', 'KS', 'QS']);
  assert.equal(frontRoyal.category, HAND_CATEGORIES.HIGH_CARD);

  // 头墩一对 A 带 K vs 中墩一对 A 带 K/4/2：合法不倒水
  const okKickers = evaluateArrangement(
    ['AS', 'AH', 'KD'],
    ['AD', 'AC', 'KH', '4S', '2C'],
    ['QS', 'QH', 'QC', '7S', '7D']
  );
  assert.equal(okKickers.foul, false);

  // 头墩一对 A 带 K vs 中墩一对 A 带 Q/J/9：头墩大于中墩 -> 倒水
  const foulFrontGtMid = evaluateArrangement(
    ['AS', 'AH', 'KD'],
    ['AD', 'AC', 'QH', 'JS', '9C'],
    ['7S', '7H', '7D', '5S', '5C']
  );
  assert.equal(foulFrontGtMid.foul, true);
  assert.match(foulFrontGtMid.foulReason, /头墩大于中墩/);

  // 中墩与尾墩牌力完全相等（两个 10 高顺子）：合法不倒水
  const equalMidBack = evaluateArrangement(
    ['AS', '9D', '2C'],
    ['TS', '9H', '8D', '7C', '6S'],
    ['TH', '9C', '8S', '7D', '6H']
  );
  assert.equal(equalMidBack.foul, false);

  // 中墩同花 > 尾墩顺子：中墩大于尾墩 -> 倒水
  const foulMidGtBack = evaluateArrangement(
    ['2S', '5D', '8C'],
    ['AH', 'JH', '9H', '6H', '3H'],
    ['TS', '9D', '8S', '7C', '6D']
  );
  assert.equal(foulMidGtBack.foul, true);
  assert.match(foulMidGtBack.foulReason, /中墩大于尾墩/);
});

test('全部 11 种特殊牌型（报道）精确检测与负例', () => {
  const cases = [
    ['DRAGON_FLUSH', 26, ['AS', 'KS', 'QS', 'JS', 'TS', '9S', '8S', '7S', '6S', '5S', '4S', '3S', '2S']],
    ['DRAGON', 13, ['AS', 'KS', 'QS', 'JS', 'TS', '9S', '8S', '7S', '6S', '5S', '4S', '3S', '2H']],
    ['TWELVE_ROYALS', 12, ['AS', 'AH', 'AC', 'AD', 'KS', 'KH', 'KC', 'KD', 'QS', 'QH', 'QC', 'QD', '7S']],
    ['THREE_STRAIGHT_FLUSHES', 10, ['9S', '8S', '7S', '6S', '5S', '8H', '7H', '6H', '5H', '4H', '4C', '3C', '2C']],
    ['THREE_QUADS', 10, ['AS', 'AH', 'AC', 'AD', '9S', '9H', '9C', '9D', '2S', '2H', '2C', '2D', '7S']],
    ['ALL_BIG', 8, ['AS', 'AH', 'KS', 'KH', 'QS', 'QH', 'JS', 'JH', 'TS', 'TH', '9S', '9H', '8C']],
    ['ALL_SMALL', 8, ['8S', '8H', '7S', '7H', '6S', '6H', '5S', '5H', '4S', '4H', '3S', '3H', '2C']],
    ['FOUR_TRIPS', 6, ['AS', 'AH', 'AC', 'KS', 'KH', 'KC', '7S', '7H', '7C', '2S', '2H', '2C', '9D']],
    ['THREE_STRAIGHTS', 4, ['AS', '2H', '3D', '2S', '3C', '4H', '5D', '6S', 'TC', 'JH', 'QD', 'KS', 'AC']],
    ['THREE_FLUSHES', 3, ['AH', 'QH', '9H', '6H', '3H', 'AC', 'QC', '9C', '5C', '2C', 'KD', '7D', '2D']],
    ['SIX_PAIRS_PLUS', 3, ['AS', 'AH', 'QS', 'QH', 'TS', 'TH', '7S', '7H', '4S', '4H', '2S', '2H', 'KD']],
  ];

  for (const [expectedCode, expectedPts, cards] of cases) {
    assert.equal(new Set(cards).size, 13, `${expectedCode} 样本必须含 13 张唯一牌`);
    const detected = detectNatural(cards);
    assert.ok(detected, `应检测到 ${expectedCode}`);
    assert.equal(detected.code, expectedCode);
    assert.equal(detected.points, expectedPts);
  }

  // 常规散牌反例：不触发任何特殊牌型
  const nonNatural = ['AS', 'KH', 'QD', 'JC', '9S', '8H', '7D', '5C', '4S', '2H', '2D', '6C', 'TC'];
  assert.equal(detectNatural(nonNatural), null);
  assert.equal(checkNaturalCode(nonNatural, 'THREE_STRAIGHTS'), null);
  assert.equal(checkNaturalCode(nonNatural, 'SIX_PAIRS_PLUS'), null);
});

test('双双倒水互免、同特殊牌型打平与预设生成器全覆盖不倒水保证', () => {
  // 双双倒水 -> 0 水
  const foulA = {
    seat: 0,
    ...evaluateArrangement(['AS', 'AH', 'AD'], ['KS', 'KH', '4D', '3C', '2S'], ['QS', '9H', '8D', '7C', '5S']),
  };
  const foulB = {
    seat: 1,
    ...evaluateArrangement(['JC', 'JD', 'JH'], ['TS', 'TH', '6D', '3S', '2H'], ['AC', 'KC', '9C', '8C', '4H']),
  };
  assert.equal(foulA.foul, true);
  assert.equal(foulB.foul, true);
  const pairFoul = comparePlayers(foulA, foulB, { royalties: true, scoopBonus: true });
  assert.equal(pairFoul.totalNetA, 0);
  assert.equal(pairFoul.totalNetB, 0);

  // 同特殊牌型对决 -> 0 水
  const natA = {
    seat: 0,
    kind: 'natural',
    natural: detectNatural(['AH', 'QH', '9H', '6H', '3H', 'AC', 'QC', '9C', '5C', '2C', 'KD', '7D', '2D']),
    foul: false,
  };
  const natB = {
    seat: 1,
    kind: 'natural',
    natural: detectNatural(['AS', 'QS', '9S', '6S', '3S', 'AD', 'QD', '9D', '5D', '4D', 'KH', '7H', '2H']),
    foul: false,
  };
  assert.equal(natA.natural.code, 'THREE_FLUSHES');
  assert.equal(natB.natural.code, 'THREE_FLUSHES');
  const settledTieNat = settleTable([natA, natB], { allowNaturals: true });
  assert.deepEqual(settledTieNat.scores, [0, 0]);
  assert.deepEqual(settledTieNat.winners, [0, 1]);

  // 连续 20 手确定性随机牌，验证 generatePresets 均返回非空、去重、无倒水的现实预设
  const rng = createSeededRng('presets-stability-test-v1');
  const deck = createStandardDeck();
  for (let i = 0; i < 20; i += 1) {
    const shuffled = rng.shuffle(deck);
    const hand = shuffled.slice(0, 13);
    const presets = generatePresets(hand, { allowNaturals: true, royalties: true, scoopBonus: true });
    assert.ok(presets.length >= 1, `第 ${i} 手应至少生成 1 个合法预设`);
    const ids = new Set(presets.map((p) => p.id));
    assert.equal(ids.size, presets.length, '预设动作 ID 必须去重');
    for (const p of presets) {
      assert.equal(p.foul, false, '预设列表不得包含倒水方案');
    }
  }
});
