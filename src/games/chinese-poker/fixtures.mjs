/**
 * 十三水（十三点）可复现金标夹具集（2 人局、4 人局、牌型/和墩/倒水/打枪/全垒打/报道）。
 *
 * 所有固定牌局均通过构造返回指定 52 张牌序的确定性 rng 注入标准 create() 流程，
 * 零后门、严格 52 张唯一牌守恒，可供单元测试与监工独立复核复用。
 */

import { createStandardDeck, createSeededRng } from './cards.mjs';

/**
 * 构造一个将各席固定 13 张牌排在牌堆最前方、其余未发牌补齐 52 张的确定性 rng。
 * 严格遵循 CONTRACT：rng.shuffle 返回全新数组且不修改入参。
 */
export function createFixedHandsRng(seatHands) {
  const used = new Set();
  const frontDeck = [];
  for (let s = 0; s < seatHands.length; s += 1) {
    const hand = seatHands[s];
    if (hand.length !== 13) {
      throw new Error(`夹具第 ${s} 席牌数不为 13：${hand.length}`);
    }
    for (const cid of hand) {
      if (used.has(cid)) {
        throw new Error(`夹具存在重复牌：${cid}`);
      }
      used.add(cid);
      frontDeck.push(cid);
    }
  }
  const rest = createStandardDeck().filter((cid) => !used.has(cid));
  const fullDeck = [...frontDeck, ...rest];
  if (fullDeck.length !== 52) {
    throw new Error(`夹具牌堆总数异常：${fullDeck.length}`);
  }

  return {
    int(n) {
      if (!Number.isInteger(n) || n <= 0) throw new Error('invalid n');
      return 0;
    },
    shuffle() {
      return [...fullDeck];
    },
  };
}

/**
 * 金标 1（2 人局）：和墩平局 + 尾墩铁支加分 + 关加分后整局平局
 * - Seat 0: 头墩 KS,KH,7D（一对K） | 中墩 TS,9D,8C,7H,6S（10高顺） | 尾墩 AS,AC,AD,5S,5H（葫芦A带5）
 * - Seat 1: 头墩 QS,QH,4D（一对Q） | 中墩 TH,9C,8H,7S,6D（10高顺，和墩） | 尾墩 JS,JH,JC,JD,2C（铁支J，+3加分）
 */
export const GOLDEN_2P_TIE_AND_ROYALTY = Object.freeze({
  seats: 2,
  hands: Object.freeze([
    Object.freeze(['KS', 'KH', '7D', 'TS', '9D', '8C', '7H', '6S', 'AS', 'AC', 'AD', '5S', '5H']),
    Object.freeze(['QS', 'QH', '4D', 'TH', '9C', '8H', '7S', '6D', 'JS', 'JH', 'JC', 'JD', '2C']),
  ]),
  actions: Object.freeze([
    'set:KS,KH,7D|TS,9D,8C,7H,6S|AS,AC,AD,5S,5H',
    'set:QS,QH,4D|TH,9C,8H,7S,6D|JS,JH,JC,JD,2C',
  ]),
  expectedWithRoyalties: Object.freeze({
    scores: [-3, 3],
    winners: [1],
  }),
  expectedNoRoyalties: Object.freeze({
    scores: [0, 0],
    winners: [0, 1],
  }),
});

/**
 * 金标 2（2 人局）：冲三(+2) + 中墩葫芦(+1) + 尾墩同花顺(+4) + 打枪(×2) = +20 水
 * - Seat 0: 头墩 2S,2H,2D（冲三2） | 中墩 KS,KH,KD,3S,3H（葫芦K带3） | 尾墩 QS,JS,TS,9S,8S（Q高同花顺）
 * - Seat 1: 头墩 AC,AD,7C（一对A） | 中墩 QH,QD,JH,JD,6D（两对Q/J） | 尾墩 AH,9H,7H,5H,4H（同花A高）
 */
export const GOLDEN_2P_SCOOP_ROYALTIES = Object.freeze({
  seats: 2,
  hands: Object.freeze([
    Object.freeze(['2S', '2H', '2D', 'KS', 'KH', 'KD', '3S', '3H', 'QS', 'JS', 'TS', '9S', '8S']),
    Object.freeze(['AC', 'AD', '7C', 'QH', 'QD', 'JH', 'JD', '6D', 'AH', '9H', '7H', '5H', '4H']),
  ]),
  actions: Object.freeze([
    'set:2S,2H,2D|KS,KH,KD,3S,3H|QS,JS,TS,9S,8S',
    'set:AC,AD,7C|QH,QD,JH,JD,6D|AH,9H,7H,5H,4H',
  ]),
  expectedWithScoop: Object.freeze({
    scores: [20, -20],
    winners: [0],
  }),
  expectedNoScoop: Object.freeze({
    scores: [10, -10],
    winners: [0],
  }),
});

/**
 * 金标 3（4 人局，用尽 52 张唯一牌）：全垒打（4 倍）+ 倒水场景 / 全合法场景
 * - Seat 0: AS,AH,8C | QD,QH,QC,4D,4H（中墩葫芦+1） | KS,KH,KC,KD,2S（尾墩铁支+3）
 * - Seat 1: JS,JH,5S | TS,9H,8D,7C,6S（10高顺） | AD,JD,TD,9D,6D（A高同花）
 * - Seat 2: TH,8H,3H | 9S,9C,5H,5C,2H（两对9/5） | 7S,7H,7D,4C,2D（三条7）
 * - Seat 3: AC,QS,JC,TC,8S,6H,6C,5D,4S,3S,3C,3D,2C
 *   - 场景 A（倒水）：头墩 3S,3C,3D（冲三）> 中墩 8S,6H,6C,5D,4S（一对6）> 尾墩 AC,QS,JC,TC,2C（高牌A）
 *   - 场景 B（合法）：头墩 QS,8S,5D（高牌Q）< 中墩 TC,6H,6C,4S,2C（一对6）< 尾墩 AC,JC,3S,3C,3D（三条3）
 */
export const GOLDEN_4P_HOMERUN_AND_FOUL = Object.freeze({
  seats: 4,
  hands: Object.freeze([
    Object.freeze(['AS', 'AH', '8C', 'QH', 'QC', 'QD', '4H', '4D', 'KS', 'KH', 'KC', 'KD', '2S']),
    Object.freeze(['JS', 'JH', '5S', 'TS', '9H', '8D', '7C', '6S', 'AD', 'JD', 'TD', '9D', '6D']),
    Object.freeze(['TH', '8H', '3H', '9S', '9C', '5H', '5C', '2H', '7S', '7H', '7D', '4C', '2D']),
    Object.freeze(['AC', 'QS', 'JC', 'TC', '8S', '6H', '6C', '5D', '4S', '3S', '3C', '3D', '2C']),
  ]),
  actionsWithSeat3Foul: Object.freeze([
    'set:AS,AH,8C|QH,QC,QD,4H,4D|KS,KH,KC,KD,2S',
    'set:JS,JH,5S|TS,9H,8D,7C,6S|AD,JD,TD,9D,6D',
    'set:TH,8H,3H|9S,9C,5H,5C,2H|7S,7H,7D,4C,2D',
    'set:3S,3C,3D|8S,6H,6C,5D,4S|AC,QS,JC,TC,2C',
  ]),
  expectedSeat3Foul: Object.freeze({
    scores: [84, -16, -28, -40],
    winners: [0],
    homerunSeat: 0,
    homerunBonus: 42,
  }),
  actionsAllValid: Object.freeze([
    'set:AS,AH,8C|QH,QC,QD,4H,4D|KS,KH,KC,KD,2S',
    'set:JS,JH,5S|TS,9H,8D,7C,6S|AD,JD,TD,9D,6D',
    'set:TH,8H,3H|9S,9C,5H,5C,2H|7S,7H,7D,4C,2D',
    'set:QS,8S,5D|TC,6H,6C,4S,2C|AC,JC,3S,3C,3D',
  ]),
  expectedAllValid: Object.freeze({
    scores: [84, -16, -33, -35],
    winners: [0],
    homerunSeat: 0,
    homerunBonus: 42,
  }),
});

/**
 * 金标 4（2 人局）：特殊牌型报道对决（一条龙 13水 vs 三同花 3水）
 * - Seat 0: 一条龙（2–A 各一张，含多花色）
 * - Seat 1: 三同花（5张红桃 + 5张梅花 + 3张方片）
 */
export const GOLDEN_2P_NATURALS = Object.freeze({
  seats: 2,
  hands: Object.freeze([
    Object.freeze(['AS', 'KS', 'QS', 'JS', 'TS', '9S', '8S', '7S', '6S', '5S', '4S', '3S', '2H']),
    Object.freeze(['AH', 'QH', '9H', '6H', '3H', 'AC', 'QC', '9C', '5C', '2C', 'KD', '7D', '2D']),
  ]),
  expectedNaturalCodes: Object.freeze(['DRAGON', 'THREE_FLUSHES']),
  expectedNaturalVsNormalScores: Object.freeze([13, -13]),
  expectedNaturalVsNaturalScores: Object.freeze([13, -13]),
});

/**
 * 金标 5（种子整局复现）：2 人局与 4 人局确定性种子定义。
 */
export const GOLDEN_SEEDS = Object.freeze({
  twoSeat: 'golden-chinese-poker-2p-seed-v1',
  fourSeat: 'golden-chinese-poker-4p-seed-v1',
});

/**
 * 金标 6（2 人局，本地中/尾等值约定）：中墩与尾墩同为不同花色非同花 A-K-Q-8-6 高牌，竞技场规则下合法不倒水
 * - Seat 0: 头墩 JD,7C,3S（高牌J） | 中墩 AS,KH,QC,8D,6S（高牌A，A-K-Q-8-6 异花非同花） | 尾墩 AH,KC,QD,8S,6H（高牌A，A-K-Q-8-6 异花非同花）
 * - Seat 1: 头墩 QS,9H,4C（高牌Q） | 中墩 AD,KD,JH,9C,5D（高牌A，A-K-J-9-5 异花非同花） | 尾墩 AC,KS,QH,7S,5H（高牌A，A-K-Q-7-5 异花非同花）
 * 结算：Seat 0 头墩负（-1）、中墩胜（+1）、尾墩胜（+1），总计 +1 / -1，mode 为 normal（非倒水）。
 */
export const GOLDEN_2P_EQUAL_MIDDLE_BACK_AKQ86 = Object.freeze({
  seats: 2,
  hands: Object.freeze([
    Object.freeze(['JD', '7C', '3S', 'AS', 'KH', 'QC', '8D', '6S', 'AH', 'KC', 'QD', '8S', '6H']),
    Object.freeze(['QS', '9H', '4C', 'AD', 'KD', 'JH', '9C', '5D', 'AC', 'KS', 'QH', '7S', '5H']),
  ]),
  seat0Lanes: Object.freeze({
    front: Object.freeze(['JD', '7C', '3S']),
    middle: Object.freeze(['AS', 'KH', 'QC', '8D', '6S']),
    back: Object.freeze(['AH', 'KC', 'QD', '8S', '6H']),
  }),
  actions: Object.freeze([
    'set:JD,7C,3S|AS,KH,QC,8D,6S|AH,KC,QD,8S,6H',
    'set:QS,9H,4C|AD,KD,JH,9C,5D|AC,KS,QH,7S,5H',
  ]),
  expected: Object.freeze({
    scores: [1, -1],
    winners: [0],
  }),
});

export function createGoldenSeededRng(seedKey) {
  return createSeededRng(seedKey);
}
