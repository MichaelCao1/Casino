import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PHASE,
  createSeededRng,
  auditTileConservation,
  assertNoInformationLeak,
  checkWin,
} from '../../mahjong-core/index.mjs';

import mjGuangdong, {
  PUBLIC_OPTIONS,
  BOT_CONTRACT,
  FAN_TABLE,
  GUANGDONG_EVALUATOR_VERSION,
  evaluateGuangdongHand,
  normalizeIntelligence,
} from '../index.mjs';

import {
  buildGuangdongWallSpec,
  buildSeat1MidgameScenario,
  HAND_CHICKEN_ZERO_FAN,
  HAND_PINGHU_ONE_FAN,
  HAND_RED_DRAGON_ONE_FAN,
  HAND_GUEST_WIND_ZERO_FAN,
  HAND_SEAT_WIND_ONE_FAN,
  HAND_ALL_PONGS_TWO_FAN,
  HAND_HALF_FLUSH_TWO_FAN,
  HAND_EXACT_CAP_THREE_FAN,
  HAND_OVER_CAP_PURE_FLUSH,
  HAND_SEVEN_PAIRS_TWO_FAN,
  HAND_LUXURY_SEVEN_PAIRS_THREE_FAN,
  buildThirteenOrphansScenario,
  buildDoubleWindScenario,
  buildOpenKongBloomBaoPaiScenario,
  buildConcealedKongBloomScenario,
  buildRobKongBaoPaiScenario,
  buildGuoshuiAndNoDiscardFuritenScenario,
  buildMultiRonScenario,
  buildBotIntelligenceDivergenceScenario,
  buildHeavenlyHandScenario,
  buildExhaustiveDrawWithKongScenario,
} from './fixtures.mjs';

function findDiscardByCode(actions, code) {
  const act = actions.find((a) => a.type === 'discard' && a.tile?.code === code);
  assert.ok(act, `Expected discard action for tile ${code}`);
  return act;
}

function findActionByType(actions, type) {
  return actions.find((a) => a.type === type);
}

function sum(arr) {
  return arr.reduce((a, b) => a + b, 0);
}

/**
 * 推进 `buildSeat1MidgameScenario` 到 1 号位荣和窗口（mode='ron'）或自摸回合（mode='tsumo'）。
 */
function advanceToSeat1Decision(wallSpec, mode = 'ron', options = {}) {
  let st = mjGuangdong.create({ seats: 4, options: { ...options, wallSpec } });
  // Turn 0: Seat 0 discards 4z
  st = mjGuangdong.apply(st, 0, findDiscardByCode(mjGuangdong.legal(st, 0), '4z').id);
  // Turn 1: Seat 1 draws/discards 4z
  st = mjGuangdong.apply(st, 1, findDiscardByCode(mjGuangdong.legal(st, 1), '4z').id);

  if (mode === 'ron') {
    // Turn 2: Seat 2 draws winTile & discards it
    const s2Actions = mjGuangdong.legal(st, 2);
    const tsumogiri = s2Actions.find((a) => a.type === 'discard' && a.isTsumogiri);
    assert.ok(tsumogiri, 'Seat 2 must be able to discard freshly drawn winTile');
    st = mjGuangdong.apply(st, 2, tsumogiri.id);
    return st;
  }

  // mode === 'tsumo': Turn 2 Seat 2 discards 4z, Turn 3 Seat 3 discards 4z, Turn 4 Seat 0 discards 6z -> Turn 5 Seat 1 draws winTile
  st = mjGuangdong.apply(st, 2, findDiscardByCode(mjGuangdong.legal(st, 2), '4z').id);
  st = mjGuangdong.apply(st, 3, findDiscardByCode(mjGuangdong.legal(st, 3), '4z').id);
  st = mjGuangdong.apply(st, 0, findDiscardByCode(mjGuangdong.legal(st, 0), '6z').id);
  return st;
}

// ============================================================================
// 1. 插件元数据、安全桌规白名单、Bot 合约、席位守卫与非法输入负例
// ============================================================================

test('plugin metadata, publicOptions security guard, botContract parity & seat/action guards', () => {
  assert.equal(mjGuangdong.id, 'mj-guangdong');
  assert.equal(mjGuangdong.title, '广东麻将 · 广州鸡平胡');
  assert.equal(mjGuangdong.evaluatorVersion, GUANGDONG_EVALUATOR_VERSION);
  assert.equal(typeof mjGuangdong.evaluatorVersion, 'string');
  assert.ok(mjGuangdong.evaluatorVersion.length > 0);
  assert.equal(mjGuangdong.minSeats, 4);
  assert.equal(mjGuangdong.maxSeats, 4);
  assert.ok(Array.isArray(FAN_TABLE) && FAN_TABLE.length >= 20);

  // 安全桌规白名单绝不暴露发牌/随机控制字段
  assert.deepEqual(mjGuangdong.publicOptions, [...PUBLIC_OPTIONS]);
  for (const forbidden of ['wallSpec', 'seed', 'deal', 'dice', 'tileSet', 'dealer', 'initialScores']) {
    assert.ok(
      !mjGuangdong.publicOptions.includes(forbidden),
      `publicOptions must NEVER expose "${forbidden}"`,
    );
  }

  // 3 人 / 5 人必须拒收
  assert.throws(() => mjGuangdong.create({ seats: 3, rng: createSeededRng(1) }), /4 seats/);
  assert.throws(() => mjGuangdong.create({ seats: 5, rng: createSeededRng(1) }), /4 seats/);

  // 非法桌规参数必须拒收
  assert.throws(
    () => mjGuangdong.create({ seats: 4, rng: createSeededRng(1), options: { minFan: 9 } }),
    /Invalid minFan/,
  );
  assert.throws(
    () => mjGuangdong.create({ seats: 4, rng: createSeededRng(1), options: { minFan: 3, maxFan: 2 } }),
    /Invalid maxFan/,
  );
  assert.throws(
    () => mjGuangdong.create({ seats: 4, rng: createSeededRng(1), options: { roundWind: 'X' } }),
    /Invalid roundWind/,
  );

  // 即使外部传入 tileSet: '144'，广州鸡平胡也强制保持 136 张无花
  const s0 = mjGuangdong.create({
    seats: 4,
    rng: createSeededRng(42),
    options: { tileSet: '144' },
  });
  assert.equal(s0.wall.deckSize, 136);
  assert.equal(s0.players[0].flowers.length, 0);
  assert.equal(auditTileConservation(s0).ok, true);
  assert.deepEqual(s0, JSON.parse(JSON.stringify(s0)));

  // botContract 与真实 signals() 严格一一对应
  const view0 = mjGuangdong.observe(s0, 0);
  const legal0 = mjGuangdong.legal(s0, 0);
  const sigs = mjGuangdong.signals(view0, legal0);
  assert.deepEqual(Object.keys(sigs).sort(), [...mjGuangdong.botContract.signals].sort());
  for (const key of mjGuangdong.botContract.signals) {
    assert.equal(Number.isFinite(sigs[key]), true, `Signal ${key} must be finite`);
    assert.equal(typeof mjGuangdong.botContract.signalLabels[key], 'string');
    assert.ok(mjGuangdong.botContract.signalLabels[key].length > 0);
  }
  for (const act of legal0) {
    assert.ok(
      mjGuangdong.botContract.actions.includes(act.type),
      `Legal action type "${act.type}" must be declared in botContract.actions`,
    );
    assert.equal(act.variant, 'mj-guangdong');
  }

  // 非法席位、非行动席、非法动作 ID 抛错，且不修改原状态
  const snapshotBefore = JSON.stringify(s0);
  assert.throws(() => mjGuangdong.apply(s0, -1, legal0[0].id), /Invalid seat/);
  assert.throws(() => mjGuangdong.apply(s0, 4, legal0[0].id), /Invalid seat/);
  assert.throws(() => mjGuangdong.apply(s0, 1, legal0[0].id), /not an active actor/);
  assert.throws(() => mjGuangdong.apply(s0, 0, 'discard:9999'), /Illegal action/);
  assert.throws(() => mjGuangdong.apply(s0, 0, 'riichi:0'), /Illegal action/);
  assert.equal(JSON.stringify(s0), snapshotBefore, 'State must stay immutable on errors');
});

// ============================================================================
// 2. 起胡番门槛上下边界（相邻阈值牌例：0 番鸡胡 vs 1 番平胡 / 红中刻 / 风刻）
// ============================================================================

test('adjacent minimum-fan threshold: 0-fan chicken hand rejected under minFan=1, 1-fan Pinghu & Red Dragon accepted, minFan=0 allows chicken hand', () => {
  // 下边界：0 番鸡胡在默认 minFan=1 下，点炮与自摸均不可胡
  const chickenRonWall = buildSeat1MidgameScenario(HAND_CHICKEN_ZERO_FAN, '5p', 'ron');
  const stChickenRon = advanceToSeat1Decision(chickenRonWall, 'ron');
  assert.equal(
    mjGuangdong.legal(stChickenRon, 1).some((a) => a.id === 'ron'),
    false,
    '0-fan chicken hand must NOT allow Ron at default minFan=1',
  );

  const chickenTsumoWall = buildSeat1MidgameScenario(HAND_CHICKEN_ZERO_FAN, '5p', 'tsumo');
  const stChickenTsumo = advanceToSeat1Decision(chickenTsumoWall, 'tsumo');
  assert.equal(
    mjGuangdong.legal(stChickenTsumo, 1).some((a) => a.id === 'tsumo'),
    false,
    '0-fan chicken hand must NOT allow Tsumo at default minFan=1',
  );

  // 同牌例切回传统街头桌规 minFan=0：0 番鸡胡点炮 (-2/+2) 与自摸 (-1,-1,-1/+3) 均可胡
  const stChickenAllowedRon = advanceToSeat1Decision(chickenRonWall, 'ron', { minFan: 0 });
  const ron0 = mjGuangdong.legal(stChickenAllowedRon, 1).find((a) => a.id === 'ron');
  assert.ok(ron0);
  assert.equal(ron0.rawFan, 0);
  assert.equal(ron0.cappedFan, 0);
  assert.equal(ron0.estimatedPayout, 2);
  const endChickenRon = mjGuangdong.apply(stChickenAllowedRon, 1, 'ron');
  const outChickenRon = mjGuangdong.outcome(endChickenRon);
  assert.deepEqual(outChickenRon.winners, [1]);
  assert.deepEqual(outChickenRon.scores, [0, 2, -2, 0]);
  assert.equal(sum(outChickenRon.scores), 0);

  const stChickenAllowedTsumo = advanceToSeat1Decision(chickenTsumoWall, 'tsumo', { minFan: 0 });
  const endChickenTsumo = mjGuangdong.apply(stChickenAllowedTsumo, 1, 'tsumo');
  assert.deepEqual(mjGuangdong.outcome(endChickenTsumo).scores, [-1, 3, -1, -1]);

  // 相邻上边界 A：仅把 222m 改为 234m -> 1 番平胡（点炮 -4/+4，自摸各 -2/+6）
  const pinghuRonWall = buildSeat1MidgameScenario(HAND_PINGHU_ONE_FAN, '5p', 'ron');
  const stPinghuRon = advanceToSeat1Decision(pinghuRonWall, 'ron');
  const ron1 = mjGuangdong.legal(stPinghuRon, 1).find((a) => a.id === 'ron');
  assert.ok(ron1, '1-fan Pinghu must be legal at minFan=1');
  assert.equal(ron1.rawFan, 1);
  assert.equal(ron1.cappedFan, 1);
  assert.equal(ron1.capped, false);
  assert.deepEqual(ron1.fanNames, ['平胡']);
  const endPinghuRon = mjGuangdong.apply(stPinghuRon, 1, 'ron');
  const outPinghuRon = mjGuangdong.outcome(endPinghuRon);
  assert.deepEqual(outPinghuRon.winners, [1]);
  assert.deepEqual(outPinghuRon.scores, [0, 4, -4, 0]);
  assert.equal(outPinghuRon.seatResults[1].role, 'winner');
  assert.equal(outPinghuRon.seatResults[2].role, 'discarder');

  const pinghuTsumoWall = buildSeat1MidgameScenario(HAND_PINGHU_ONE_FAN, '5p', 'tsumo');
  const stPinghuTsumo = advanceToSeat1Decision(pinghuTsumoWall, 'tsumo');
  const endPinghuTsumo = mjGuangdong.apply(stPinghuTsumo, 1, 'tsumo');
  assert.deepEqual(mjGuangdong.outcome(endPinghuTsumo).scores, [-2, 6, -2, -2]);

  // 相邻上边界 B：仅把 222m 改为红中刻 777z -> 1 番红中刻可胡
  const dragonWall = buildSeat1MidgameScenario(HAND_RED_DRAGON_ONE_FAN, '5p', 'ron');
  const stDragon = advanceToSeat1Decision(dragonWall, 'ron');
  const ronDragon = mjGuangdong.legal(stDragon, 1).find((a) => a.id === 'ron');
  assert.ok(ronDragon);
  assert.equal(ronDragon.rawFan, 1);
  assert.deepEqual(ronDragon.fanNames, ['红中刻']);
  const endDragon = mjGuangdong.apply(stDragon, 1, 'ron');
  assert.deepEqual(mjGuangdong.outcome(endDragon).scores, [0, 4, -4, 0]);

  // 客风刻 (西风 333z 于南位东风圈) 0 番不可胡 vs 门风刻 (南风 222z 于南位) 1 番可胡
  const guestWindWall = buildSeat1MidgameScenario(HAND_GUEST_WIND_ZERO_FAN, '5p', 'ron');
  const stGuest = advanceToSeat1Decision(guestWindWall, 'ron');
  assert.equal(mjGuangdong.legal(stGuest, 1).some((a) => a.id === 'ron'), false);

  const seatWindWall = buildSeat1MidgameScenario(HAND_SEAT_WIND_ONE_FAN, '5p', 'ron');
  const stSeatWind = advanceToSeat1Decision(seatWindWall, 'ron');
  const ronSeatWind = mjGuangdong.legal(stSeatWind, 1).find((a) => a.id === 'ron');
  assert.ok(ronSeatWind);
  assert.equal(ronSeatWind.rawFan, 1);
  assert.deepEqual(ronSeatWind.fanNames, ['门风刻']);

  // 安全桌规 roundWind='S' + baseUnit=2：南位南风圈南风刻升格为连风 2 番且按底分 2 翻倍（unit=8 -> 点炮 -16/+16）
  const stSouthWind = advanceToSeat1Decision(seatWindWall, 'ron', {
    roundWind: 'S',
    baseUnit: 2,
  });
  const ronSouthWind = mjGuangdong.legal(stSouthWind, 1).find((a) => a.id === 'ron');
  assert.ok(ronSouthWind);
  assert.equal(ronSouthWind.rawFan, 2);
  assert.deepEqual(ronSouthWind.fanNames, ['圈风刻', '门风刻']);
  assert.deepEqual(mjGuangdong.outcome(mjGuangdong.apply(stSouthWind, 1, 'ron')).scores, [0, 16, -16, 0]);

  // 连风刻：0 号位东位在东风圈持东风刻 111z -> 圈风(1)+门风(1) = 2 番（自摸 +12/-4/-4/-4）
  let stDouble = mjGuangdong.create({
    seats: 4,
    options: { wallSpec: buildDoubleWindScenario() },
  });
  stDouble = mjGuangdong.apply(stDouble, 0, findDiscardByCode(mjGuangdong.legal(stDouble, 0), '4z').id);
  stDouble = mjGuangdong.apply(stDouble, 1, findDiscardByCode(mjGuangdong.legal(stDouble, 1), '4z').id);
  stDouble = mjGuangdong.apply(stDouble, 2, findDiscardByCode(mjGuangdong.legal(stDouble, 2), '4z').id);
  stDouble = mjGuangdong.apply(stDouble, 3, findDiscardByCode(mjGuangdong.legal(stDouble, 3), '4z').id);
  const tsumoDouble = mjGuangdong.legal(stDouble, 0).find((a) => a.id === 'tsumo');
  assert.ok(tsumoDouble);
  assert.equal(tsumoDouble.rawFan, 2);
  assert.deepEqual(tsumoDouble.fanNames, ['圈风刻', '门风刻']);
  const endDouble = mjGuangdong.apply(stDouble, 0, 'tsumo');
  assert.deepEqual(mjGuangdong.outcome(endDouble).scores, [12, -4, -4, -4]);
});

// ============================================================================
// 3. 番表、出铳 vs 自摸、爆胡封顶边界（恰好 3 番 vs 5 番超封顶 vs 8 番十三幺 vs 天胡）
// ============================================================================

test('fan table & cap boundaries: 2-fan hands, exact 3-fan cap, over-cap 5-fan pure flush, 8-fan thirteen orphans & 6-fan heavenly hand', () => {
  // 2 番：碰碰胡、混一色、普通七小对（点炮 -8/+8）
  for (const { name, hand, winTile, expectedFanName } of [
    { name: '碰碰胡', hand: HAND_ALL_PONGS_TWO_FAN, winTile: '5p', expectedFanName: '碰碰胡' },
    { name: '混一色', hand: HAND_HALF_FLUSH_TWO_FAN, winTile: '5m', expectedFanName: '混一色' },
    { name: '七小对', hand: HAND_SEVEN_PAIRS_TWO_FAN, winTile: '5p', expectedFanName: '七小对' },
  ]) {
    const st = advanceToSeat1Decision(buildSeat1MidgameScenario(hand, winTile, 'ron'), 'ron');
    const ron = mjGuangdong.legal(st, 1).find((a) => a.id === 'ron');
    assert.ok(ron, `${name} must be legal`);
    assert.equal(ron.rawFan, 2, `${name} rawFan`);
    assert.equal(ron.cappedFan, 2, `${name} cappedFan`);
    assert.equal(ron.capped, false);
    assert.ok(ron.fanNames.includes(expectedFanName));
    const ended = mjGuangdong.apply(st, 1, 'ron');
    assert.deepEqual(mjGuangdong.outcome(ended).scores, [0, 8, -8, 0]);
  }

  // 豪华七对 = 3 番（七小对 2 + 豪华加番 1），点炮 -16/+16
  const stLux = advanceToSeat1Decision(
    buildSeat1MidgameScenario(HAND_LUXURY_SEVEN_PAIRS_THREE_FAN, '5p', 'ron'),
    'ron',
  );
  const ronLux = mjGuangdong.legal(stLux, 1).find((a) => a.id === 'ron');
  assert.ok(ronLux);
  assert.equal(ronLux.rawFan, 3);
  assert.equal(ronLux.cappedFan, 3);
  assert.equal(ronLux.capped, false);
  const endLux = mjGuangdong.apply(stLux, 1, 'ron');
  assert.deepEqual(mjGuangdong.outcome(endLux).scores, [0, 16, -16, 0]);

  // 安全桌规 allowSevenPairs=false（老派纯鸡平胡关闭七小对）：纯七小对不可胡
  const stNo7P = advanceToSeat1Decision(
    buildSeat1MidgameScenario(HAND_SEVEN_PAIRS_TWO_FAN, '5p', 'ron'),
    'ron',
    { allowSevenPairs: false },
  );
  assert.equal(mjGuangdong.legal(stNo7P, 1).some((a) => a.id === 'ron'), false);

  // 恰好 3 番爆胡边界：混一色(2) + 红中刻(1) = 3 番（capped=false）
  const cap3RonWall = buildSeat1MidgameScenario(HAND_EXACT_CAP_THREE_FAN, '5m', 'ron');
  const stCap3Ron = advanceToSeat1Decision(cap3RonWall, 'ron');
  const ronCap3 = mjGuangdong.legal(stCap3Ron, 1).find((a) => a.id === 'ron');
  assert.equal(ronCap3.rawFan, 3);
  assert.equal(ronCap3.cappedFan, 3);
  assert.equal(ronCap3.capped, false);
  const outCap3Ron = mjGuangdong.outcome(mjGuangdong.apply(stCap3Ron, 1, 'ron'));
  assert.deepEqual(outCap3Ron.scores, [0, 16, -16, 0]);

  const cap3TsumoWall = buildSeat1MidgameScenario(HAND_EXACT_CAP_THREE_FAN, '5m', 'tsumo');
  const stCap3Tsumo = advanceToSeat1Decision(cap3TsumoWall, 'tsumo');
  const outCap3Tsumo = mjGuangdong.outcome(mjGuangdong.apply(stCap3Tsumo, 1, 'tsumo'));
  assert.deepEqual(outCap3Tsumo.scores, [-8, 24, -8, -8]);

  // 超封顶边界：清一色(4) + 平胡(1) = 5 番 -> 默认 3 番封顶 (capped=true)，赔付与 3 番完全相等
  const overCapRonWall = buildSeat1MidgameScenario(HAND_OVER_CAP_PURE_FLUSH, '5m', 'ron');
  const stOverCapRon = advanceToSeat1Decision(overCapRonWall, 'ron');
  const ronOver = mjGuangdong.legal(stOverCapRon, 1).find((a) => a.id === 'ron');
  assert.equal(ronOver.rawFan, 5);
  assert.equal(ronOver.cappedFan, 3);
  assert.equal(ronOver.capped, true);
  const outOverRon = mjGuangdong.outcome(mjGuangdong.apply(stOverCapRon, 1, 'ron'));
  assert.deepEqual(outOverRon.scores, [0, 16, -16, 0]);
  assert.equal(outOverRon.seatResults[1].rawFan, 5);
  assert.equal(outOverRon.seatResults[1].cappedFan, 3);
  assert.equal(outOverRon.seatResults[1].capped, true);

  // 同手牌切至 maxFan=6 桌规：不封顶，按 5 番赔付 (unit=32 -> 点炮 -64/+64)
  const stOverCap6 = advanceToSeat1Decision(overCapRonWall, 'ron', { maxFan: 6 });
  const ronOver6 = mjGuangdong.legal(stOverCap6, 1).find((a) => a.id === 'ron');
  assert.equal(ronOver6.rawFan, 5);
  assert.equal(ronOver6.cappedFan, 5);
  assert.equal(ronOver6.capped, false);
  const outOver6 = mjGuangdong.outcome(mjGuangdong.apply(stOverCap6, 1, 'ron'));
  assert.deepEqual(outOver6.scores, [0, 64, -64, 0]);

  // 8 番十三幺（默认 3 番封顶 vs maxFan=8 按 8 番结算）
  let st13 = mjGuangdong.create({
    seats: 4,
    options: { wallSpec: buildThirteenOrphansScenario() },
  });
  st13 = mjGuangdong.apply(st13, 0, findDiscardByCode(mjGuangdong.legal(st13, 0), '2m').id);
  st13 = mjGuangdong.apply(st13, 1, findDiscardByCode(mjGuangdong.legal(st13, 1), '2m').id);
  st13 = mjGuangdong.apply(st13, 2, findDiscardByCode(mjGuangdong.legal(st13, 2), '1m').id);
  const ron13 = mjGuangdong.legal(st13, 1).find((a) => a.id === 'ron');
  assert.ok(ron13);
  assert.equal(ron13.rawFan, 8);
  assert.equal(ron13.cappedFan, 3);
  assert.equal(ron13.capped, true);
  assert.deepEqual(ron13.fanNames, ['十三幺']);

  // 天胡（庄家 Turn 0 直接自摸 -> 6 番；默认 3 番封顶得 +24/-8/-8/-8，maxFan=6 得 +192/-64/-64/-64）
  const stHeaven = mjGuangdong.create({
    seats: 4,
    options: { wallSpec: buildHeavenlyHandScenario() },
  });
  const tsumoHeaven = mjGuangdong.legal(stHeaven, 0).find((a) => a.id === 'tsumo');
  assert.ok(tsumoHeaven);
  assert.equal(tsumoHeaven.rawFan, 6);
  assert.equal(tsumoHeaven.cappedFan, 3);
  assert.deepEqual(mjGuangdong.outcome(mjGuangdong.apply(stHeaven, 0, 'tsumo')).scores, [24, -8, -8, -8]);

  const stHeaven6 = mjGuangdong.create({
    seats: 4,
    options: { wallSpec: buildHeavenlyHandScenario(), maxFan: 6 },
  });
  assert.deepEqual(mjGuangdong.outcome(mjGuangdong.apply(stHeaven6, 0, 'tsumo')).scores, [192, -64, -64, -64]);

  // 番表高番互斥单元复验（大三元不重复计箭刻，大四喜不重复计碰碰胡/风刻，字一色不重复计混一色）
  const makeTile = (code, id) => ({ id, code, suit: code[1], rank: Number(code[0]), copy: 0, red: false });
  const bigDragonsTiles = ['5z', '5z', '5z', '6z', '6z', '6z', '7z', '7z', '7z', '1m', '2m', '3m', '9m', '9m'].map(makeTile);
  const evalDragons = evaluateGuangdongHand({
    state: { roundWind: 'E', dealer: 0, turnNumber: 8, anyMeldCalled: false, tableKongs: 0 },
    config: { minFan: 1, maxFan: 8, baseUnit: 1, allowSevenPairs: true },
    seat: 0,
    player: { seatWind: 'E', discardLog: [{ code: '1p' }] },
    winType: 'ron',
    handTiles: bigDragonsTiles,
    melds: [],
    structural: checkWin(bigDragonsTiles, [], { allowSevenPairs: true, allowThirteenOrphans: true }),
    isAfterKongDraw: false,
    isRobKong: false,
    isLastDraw: false,
    isLastDiscard: false,
  });
  // 大三元(6) + 混一色(2) = 8 番（绝不额外重复计 3 个箭刻）
  assert.equal(evalDragons.rawFan, 8);
  assert.deepEqual(evalDragons.fanNames.sort(), ['大三元', '混一色'].sort());
});

// ============================================================================
// 4. 杠牌、明杠杠上开花包牌、暗杠杠上开花、抢杠胡包牌与一炮多响/截胡
// ============================================================================

test('Kong payouts, open-kong bloom bao-pai, concealed-kong bloom, rob-kong bao-pai & multi-Ron vs head_bump', () => {
  // 4A. 明杠点杠(-3/+3) + 杠上开花自摸（点杠者 0 号位包三家 -24，合计 -27/+27）
  let stOpenKong = mjGuangdong.create({
    seats: 4,
    options: { wallSpec: buildOpenKongBloomBaoPaiScenario() },
  });
  stOpenKong = mjGuangdong.apply(
    stOpenKong,
    0,
    findDiscardByCode(mjGuangdong.legal(stOpenKong, 0), '7z').id,
  );
  const kongAct = findActionByType(mjGuangdong.legal(stOpenKong, 1), 'kong');
  assert.ok(kongAct);
  assert.equal(kongAct.isValueHonorMeld, true);
  assert.equal(kongAct.kongImmediateGain, 3);

  stOpenKong = mjGuangdong.apply(stOpenKong, 1, kongAct.id);
  assert.deepEqual(stOpenKong.players.map((p) => p.score), [-3, 3, 0, 0]);
  assert.equal(auditTileConservation(stOpenKong).ok, true);

  const tsumoBloom = mjGuangdong.legal(stOpenKong, 1).find((a) => a.id === 'tsumo');
  assert.ok(tsumoBloom);
  assert.equal(tsumoBloom.rawFan, 4); // 混一色 2 + 红中刻 1 + 杠上开花 1
  assert.equal(tsumoBloom.cappedFan, 3);
  assert.equal(tsumoBloom.capped, true);
  assert.equal(tsumoBloom.isBaoPai, true);
  assert.equal(tsumoBloom.payoutMode, 'bao_open_kong_bloom');
  assert.equal(tsumoBloom.estimatedPayout, 24);

  const endOpenKong = mjGuangdong.apply(stOpenKong, 1, 'tsumo');
  const outOpenKong = mjGuangdong.outcome(endOpenKong);
  assert.deepEqual(outOpenKong.winners, [1]);
  assert.deepEqual(outOpenKong.scores, [-27, 27, 0, 0]);
  assert.equal(outOpenKong.seatResults[0].role, 'bao_payer');
  assert.equal(outOpenKong.seatResults[0].kongDelta, -3);
  assert.equal(outOpenKong.seatResults[0].winDelta, -24);
  assert.equal(outOpenKong.seatResults[1].kongDelta, 3);
  assert.equal(outOpenKong.seatResults[1].winDelta, 24);
  assert.equal(sum(outOpenKong.scores), 0);

  // 4B. 暗杠(三家各 -2/+6) + 杠上开花自摸（2 番，三家各 -4/+12，总计 +18/-6/-6/-6）
  let stAnkan = mjGuangdong.create({
    seats: 4,
    options: { wallSpec: buildConcealedKongBloomScenario() },
  });
  const ankanAct = findActionByType(mjGuangdong.legal(stAnkan, 0), 'ankan');
  assert.ok(ankanAct);
  assert.equal(ankanAct.kongImmediateGain, 6);
  stAnkan = mjGuangdong.apply(stAnkan, 0, ankanAct.id);
  assert.deepEqual(stAnkan.players.map((p) => p.score), [6, -2, -2, -2]);
  const tsumoAnkan = mjGuangdong.legal(stAnkan, 0).find((a) => a.id === 'tsumo');
  assert.ok(tsumoAnkan);
  assert.equal(tsumoAnkan.rawFan, 2); // 红中刻 1 + 杠上开花 1
  assert.equal(tsumoAnkan.isBaoPai, false);
  const outAnkan = mjGuangdong.outcome(mjGuangdong.apply(stAnkan, 0, 'tsumo'));
  assert.deepEqual(outAnkan.scores, [18, -6, -6, -6]);

  // 安全桌规 kongScoreEnabled=false：关闭即时杠分，仅结算胡牌分 [+12,-4,-4,-4]
  let stNoKongScore = mjGuangdong.create({
    seats: 4,
    options: { wallSpec: buildConcealedKongBloomScenario(), kongScoreEnabled: false },
  });
  const ankanNoScore = findActionByType(mjGuangdong.legal(stNoKongScore, 0), 'ankan');
  assert.equal(ankanNoScore.kongImmediateGain, 0);
  stNoKongScore = mjGuangdong.apply(stNoKongScore, 0, ankanNoScore.id);
  assert.deepEqual(stNoKongScore.players.map((p) => p.score), [0, 0, 0, 0]);
  assert.deepEqual(
    mjGuangdong.outcome(mjGuangdong.apply(stNoKongScore, 0, 'tsumo')).scores,
    [12, -4, -4, -4],
  );

  // 4C. 补杠抢杠胡包牌 vs 补杠无人抢杠收补杠分
  let stRob = mjGuangdong.create({
    seats: 4,
    options: { wallSpec: buildRobKongBaoPaiScenario() },
  });
  stRob = mjGuangdong.apply(stRob, 0, findDiscardByCode(mjGuangdong.legal(stRob, 0), '8s').id);
  stRob = mjGuangdong.apply(stRob, 1, findActionByType(mjGuangdong.legal(stRob, 1), 'pong').id);
  stRob = mjGuangdong.apply(stRob, 1, findDiscardByCode(mjGuangdong.legal(stRob, 1), '4z').id);
  stRob = mjGuangdong.apply(stRob, 2, findDiscardByCode(mjGuangdong.legal(stRob, 2), '3z').id);
  stRob = mjGuangdong.apply(stRob, 3, findDiscardByCode(mjGuangdong.legal(stRob, 3), '4z').id);
  stRob = mjGuangdong.apply(stRob, 0, findDiscardByCode(mjGuangdong.legal(stRob, 0), '4z').id);

  const kakanAct = findActionByType(mjGuangdong.legal(stRob, 1), 'kakan');
  assert.ok(kakanAct, 'Seat 1 must be able to declare kakan on 8s');
  const stRobWindow = mjGuangdong.apply(stRob, 1, kakanAct.id);
  assert.equal(stRobWindow.phase, PHASE.ROB_KONG_WINDOW);
  assert.deepEqual(mjGuangdong.actors(stRobWindow), [2]);

  // 抢杠窗口反泄漏审计
  for (const viewer of [0, 1, 2, 3, null]) {
    assert.equal(assertNoInformationLeak(mjGuangdong.observe(stRobWindow, viewer), stRobWindow, viewer).ok, true);
  }

  const robAct = mjGuangdong.legal(stRobWindow, 2).find((a) => a.id === 'ron');
  assert.ok(robAct && robAct.isRobKong);
  assert.equal(robAct.rawFan, 1); // 0 番鸡胡 + 抢杠胡 1 番 = 1 番跨过起胡门槛
  assert.equal(robAct.isBaoPai, true);
  assert.equal(robAct.estimatedPayout, 6);

  // 分支 1：2 号位抢杠胡 -> 1 号位包三家 -6/+6 且无补杠分
  const endRob = mjGuangdong.apply(stRobWindow, 2, 'ron');
  const outRob = mjGuangdong.outcome(endRob);
  assert.deepEqual(outRob.winners, [2]);
  assert.deepEqual(outRob.scores, [0, -6, 6, 0]);
  assert.equal(outRob.seatResults[1].kongDelta, 0);
  assert.equal(outRob.seatResults[1].role, 'bao_payer');
  assert.equal(auditTileConservation(endRob).ok, true);

  // 分支 2：2 号位选过 -> 补杠成立，1 号位收三家各 1 分 ([-1,+3,-1,-1])
  const afterNoRob = mjGuangdong.apply(stRobWindow, 2, 'pass');
  assert.equal(afterNoRob.phase, PHASE.PLAY_TURN);
  assert.equal(afterNoRob.currentSeat, 1);
  assert.deepEqual(afterNoRob.players.map((p) => p.score), [-1, 3, -1, -1]);

  // 4D. 一炮多响 (all) vs 截胡 (head_bump)
  const runMultiRon = (multiWinMode) => {
    let st = mjGuangdong.create({
      seats: 4,
      options: { wallSpec: buildMultiRonScenario(), multiWinMode },
    });
    st = mjGuangdong.apply(st, 0, findDiscardByCode(mjGuangdong.legal(st, 0), '4z').id);
    st = mjGuangdong.apply(st, 1, findDiscardByCode(mjGuangdong.legal(st, 1), '4z').id);
    st = mjGuangdong.apply(st, 2, findDiscardByCode(mjGuangdong.legal(st, 2), '4z').id);
    st = mjGuangdong.apply(st, 3, findDiscardByCode(mjGuangdong.legal(st, 3), '4z').id);
    st = mjGuangdong.apply(st, 0, findDiscardByCode(mjGuangdong.legal(st, 0), '5m').id);
    return st;
  };

  let stMultiAll = runMultiRon('all');
  assert.deepEqual(mjGuangdong.actors(stMultiAll).sort(), [1, 3]);
  stMultiAll = mjGuangdong.apply(stMultiAll, 3, 'ron');
  stMultiAll = mjGuangdong.apply(stMultiAll, 1, 'ron');
  const outMultiAll = mjGuangdong.outcome(stMultiAll);
  assert.deepEqual(outMultiAll.winners, [1, 3]);
  assert.deepEqual(outMultiAll.scores, [-12, 4, 0, 8]); // 1号位 1番(+4) + 3号位 2番(+8)
  assert.equal(sum(outMultiAll.scores), 0);

  let stMultiHB = runMultiRon('head_bump');
  stMultiHB = mjGuangdong.apply(stMultiHB, 3, 'ron');
  assert.equal(stMultiHB.phase, PHASE.CLAIM_WINDOW, 'Must wait for closer Seat 1');
  stMultiHB = mjGuangdong.apply(stMultiHB, 1, 'ron');
  const outMultiHB = mjGuangdong.outcome(stMultiHB);
  assert.deepEqual(outMultiHB.winners, [1]);
  assert.deepEqual(outMultiHB.scores, [-4, 4, 0, 0]);
});

// ============================================================================
// 5. 过水不胡（同巡锁胡与摸牌解除）& 无日麻舍牌振听 & 与推倒胡规则差异对照
// ============================================================================

test('Guoshui passed-win lockout, no Japanese discard-furiten & clear rule contrast with Tuidaohu', () => {
  let st = mjGuangdong.create({
    seats: 4,
    options: { wallSpec: buildGuoshuiAndNoDiscardFuritenScenario() },
  });

  // Turn 0..2 throwaway discards
  st = mjGuangdong.apply(st, 0, findDiscardByCode(mjGuangdong.legal(st, 0), '4z').id);
  st = mjGuangdong.apply(st, 1, findDiscardByCode(mjGuangdong.legal(st, 1), '4z').id);
  st = mjGuangdong.apply(st, 2, findDiscardByCode(mjGuangdong.legal(st, 2), '3z').id);

  // Turn 3: Seat 3 draws 2s and discards 5m (putting 5m into own discardLog)
  st = mjGuangdong.apply(st, 3, findDiscardByCode(mjGuangdong.legal(st, 3), '5m').id);

  // Turn 4: Seat 0 draws 5m and discards 5m -> Seat 3 CAN Ron despite earlier 5m discard (NO Riichi discard furiten!)
  const stTurn4Claim = mjGuangdong.apply(
    st,
    0,
    findDiscardByCode(mjGuangdong.legal(st, 0), '5m').id,
  );
  assert.equal(stTurn4Claim.phase, PHASE.CLAIM_WINDOW);
  const legal3Turn4 = mjGuangdong.legal(stTurn4Claim, 3);
  assert.ok(legal3Turn4.some((a) => a.id === 'ron'), 'Guangdong has NO Riichi discard-furiten');
  const pass3Turn4 = legal3Turn4.find((a) => a.id === 'pass');
  assert.equal(pass3Turn4.triggersPassedWinLock, true);

  // 分支 A：直接荣和 -> 1 番平胡 (-4/+4)
  const outNoFuriten = mjGuangdong.outcome(mjGuangdong.apply(stTurn4Claim, 3, 'ron'));
  assert.deepEqual(outNoFuriten.winners, [3]);
  assert.deepEqual(outNoFuriten.scores, [-4, 0, 0, 4]);

  // 分支 B：选择过 -> 激活同巡过水不胡锁定
  let stLocked = mjGuangdong.apply(stTurn4Claim, 3, 'pass');
  const view3Locked = mjGuangdong.observe(stLocked, 3);
  assert.equal(view3Locked.guangdong.viewerPassedWinLocked, true);
  assert.equal(mjGuangdong.observe(stLocked, 1).guangdong.viewerPassedWinLocked, false);
  assert.equal(mjGuangdong.signals(view3Locked, []).gdPassedWinLocked, 1);

  // Turn 5: Seat 1 discards 5m -> Seat 3 MUST be blocked by 过水不胡 (直接推进至 2 号位摸牌)
  stLocked = mjGuangdong.apply(
    stLocked,
    1,
    findDiscardByCode(mjGuangdong.legal(stLocked, 1), '5m').id,
  );
  assert.equal(stLocked.phase, PHASE.PLAY_TURN);
  assert.equal(stLocked.currentSeat, 2);

  // Turn 6: Seat 2 discards 4z -> Turn 7: Seat 3 draws 4z (解除过水锁!) & discards 4z
  stLocked = mjGuangdong.apply(
    stLocked,
    2,
    findDiscardByCode(mjGuangdong.legal(stLocked, 2), '4z').id,
  );
  assert.equal(mjGuangdong.observe(stLocked, 3).guangdong.viewerPassedWinLocked, false);
  stLocked = mjGuangdong.apply(
    stLocked,
    3,
    findDiscardByCode(mjGuangdong.legal(stLocked, 3), '4z').id,
  );

  // Turn 8: Seat 0 discards 5m -> Seat 3 恢复荣和资格并胡牌
  stLocked = mjGuangdong.apply(
    stLocked,
    0,
    findDiscardByCode(mjGuangdong.legal(stLocked, 0), '5m').id,
  );
  assert.equal(stLocked.phase, PHASE.CLAIM_WINDOW);
  assert.ok(mjGuangdong.legal(stLocked, 3).some((a) => a.id === 'ron'));
  const outUnlocked = mjGuangdong.outcome(mjGuangdong.apply(stLocked, 3, 'ron'));
  assert.deepEqual(outUnlocked.winners, [3]);
  assert.deepEqual(outUnlocked.scores, [-4, 0, 0, 4]);

  // 与推倒胡明确差异对比：广州鸡平胡允许下家吃牌，且 0 番鸡胡在默认起胡门槛下被拒
  const chowWall = buildBotIntelligenceDivergenceScenario();
  let stChow = mjGuangdong.create({ seats: 4, options: { wallSpec: chowWall } });
  stChow = mjGuangdong.apply(stChow, 0, findDiscardByCode(mjGuangdong.legal(stChow, 0), '1m').id);
  const chowAct = findActionByType(mjGuangdong.legal(stChow, 1), 'chow');
  assert.ok(chowAct, 'Guangzhou Chicken Pinghu MUST allow Chow (distinct from Tuidaohu)');
  assert.equal(chowAct.breaksPinghu, false);
});

// ============================================================================
// 6. 权威 1..10 单调 Bot intelligence 行为分化、可见标量信号、估值协调与零泄漏验证
// ============================================================================

test('authoritative 1..10 Bot intelligence monotonicity, Pinghu-preserving tactical divergence, signals & evaluate contract', () => {
  let st = mjGuangdong.create({
    seats: 4,
    options: { wallSpec: buildBotIntelligenceDivergenceScenario() },
  });
  // Turn 0: Seat 0 discards 1m -> Seat 1 chows 123m & discards 4z
  st = mjGuangdong.apply(st, 0, findDiscardByCode(mjGuangdong.legal(st, 0), '1m').id);
  st = mjGuangdong.apply(st, 1, findActionByType(mjGuangdong.legal(st, 1), 'chow').id);
  st = mjGuangdong.apply(st, 1, findDiscardByCode(mjGuangdong.legal(st, 1), '4z').id);
  // Turn 2: Seat 2 draws 2m & discards 2m -> Seat 1 faces [pong 2m, pass]
  st = mjGuangdong.apply(st, 2, findDiscardByCode(mjGuangdong.legal(st, 2), '2m').id);

  assert.equal(st.phase, PHASE.CLAIM_WINDOW);
  assert.deepEqual(mjGuangdong.actors(st), [1]);

  const view1 = mjGuangdong.observe(st, 1);
  const legal1 = mjGuangdong.legal(st, 1);
  assert.equal(assertNoInformationLeak(view1, st, 1).ok, true);

  // 验证动作元数据与广式可见标量信号
  const pongAction = legal1.find((a) => a.type === 'pong');
  assert.ok(pongAction);
  assert.equal(pongAction.breaksPinghu, true);
  assert.equal(pongAction.isValueHonorMeld, false);

  const sigs1 = mjGuangdong.signals(view1, legal1);
  assert.deepEqual(Object.keys(sigs1).sort(), [...BOT_CONTRACT.signals].sort());
  assert.equal(sigs1.shanten, 1);
  assert.equal(sigs1.isTenpai, 0);
  assert.equal(sigs1.meldCount, 1);
  assert.equal(sigs1.isMenzen, 0);
  assert.equal(sigs1.legalCount, 2);
  assert.equal(sigs1.gdMinFan, 1);
  assert.equal(sigs1.gdMaxFan, 3);
  assert.equal(sigs1.gdCanPong, 1);
  assert.equal(sigs1.gdCanChow, 0);
  assert.equal(sigs1.gdCanKong, 0);
  assert.equal(sigs1.gdHonorCount, 0);
  assert.equal(sigs1.gdValueHonorCount, 0);
  assert.equal(sigs1.gdEstimatedFan, 1);
  assert.equal(sigs1.gdMeetsMinFan, 1);
  assert.equal(sigs1.gdPassedWinLocked, 0);

  // 1..10 权威档位严格单调：1 最低、10 最高，3 绝不强于 4，无 0..1 / 1..3 / 0..100 重叠解释
  const profiles = [];
  for (let level = 1; level <= 10; level += 1) {
    const p = normalizeIntelligence(level);
    assert.equal(p.intelligence, level);
    assert.equal(p.tier, level <= 3 ? 'low' : level <= 7 ? 'medium' : 'high');
    assert.equal(p.useUkeire, level >= 4);
    profiles.push(p);
  }
  for (let i = 0; i < profiles.length - 1; i += 1) {
    const weaker = profiles[i];
    const stronger = profiles[i + 1];
    assert.ok(weaker.intelligence < stronger.intelligence);
    assert.ok(weaker.ratio < stronger.ratio);
    assert.ok(weaker.ukeireWeight <= stronger.ukeireWeight);
    assert.ok(weaker.fanWeight < stronger.fanWeight);
    assert.ok(weaker.defenseWeight <= stronger.defenseWeight);
    assert.ok(weaker.kongTendency < stronger.kongTendency);
    assert.ok(weaker.flushTendency <= stronger.flushTendency);
    assert.ok(weaker.callTendency > stronger.callTendency);
  }

  // 显式核验 3 不强于 4，且无 0..1 / 0..100 重叠解释
  const p3 = normalizeIntelligence(3);
  const p4 = normalizeIntelligence(4);
  assert.equal(p3.tier, 'low');
  assert.equal(p4.tier, 'medium');
  assert.equal(p3.useUkeire, false);
  assert.equal(p4.useUkeire, true);
  assert.ok(p3.fanWeight < p4.fanWeight);
  assert.ok(p3.ukeireWeight < p4.ukeireWeight);
  assert.ok(p3.defenseWeight < p4.defenseWeight);
  assert.ok(p3.callTendency > p4.callTendency);

  assert.equal(normalizeIntelligence(1).tier, 'low');
  assert.equal(normalizeIntelligence(5).tier, 'medium');
  assert.equal(normalizeIntelligence(10).tier, 'high');
  assert.equal(normalizeIntelligence(0.5).intelligence, 1);
  assert.equal(normalizeIntelligence(0.5).tier, 'low');
  assert.equal(normalizeIntelligence(0.9).intelligence, 1);
  assert.equal(normalizeIntelligence(55).intelligence, 10);
  assert.equal(normalizeIntelligence(55).tier, 'high');
  assert.equal(normalizeIntelligence('easy').tier, 'low');
  assert.equal(normalizeIntelligence('normal').tier, 'medium');
  assert.equal(normalizeIntelligence('hard').tier, 'high');

  // 显式无歧义百分制字段 intelligencePercent 单独生效且不覆盖权威 intelligence
  assert.equal(normalizeIntelligence({ intelligencePercent: 0 }).intelligence, 1);
  assert.equal(normalizeIntelligence({ intelligencePercent: 0 }).tier, 'low');
  assert.equal(normalizeIntelligence({ intelligencePercent: 50 }).tier, 'medium');
  assert.equal(normalizeIntelligence({ intelligencePercent: 100 }).intelligence, 10);
  assert.equal(normalizeIntelligence({ intelligencePercent: 100 }).tier, 'high');
  assert.equal(
    normalizeIntelligence({ intelligence: 2, intelligencePercent: 100 }).intelligence,
    2,
  );

  // 真实战术对照（破平胡碰牌 vs 过牌保平胡）：1 档盲碰 2m，10 档果断选过
  const lowChoice = mjGuangdong.bot(view1, legal1, 1);
  const highChoice = mjGuangdong.bot(view1, legal1, 10);
  assert.ok(
    lowChoice.startsWith('pong:'),
    `Lowest intelligence (1) should blindly pong 2m and break Pinghu, got ${lowChoice}`,
  );
  assert.equal(
    highChoice,
    'pass',
    `Highest intelligence (10) should pass 2m to protect 1-fan Pinghu, got ${highChoice}`,
  );

  // 策略对象与显式百分制入口同样生效
  assert.equal(mjGuangdong.bot(view1, legal1, { intelligence: 1 }), lowChoice);
  assert.equal(mjGuangdong.bot(view1, legal1, { intelligence: 10 }), highChoice);
  assert.equal(mjGuangdong.bot(view1, legal1, { level: 1 }), lowChoice);
  assert.equal(mjGuangdong.bot(view1, legal1, { level: 10 }), highChoice);
  assert.equal(mjGuangdong.bot(view1, legal1, { intelligencePercent: 0 }), lowChoice);
  assert.equal(mjGuangdong.bot(view1, legal1, { intelligencePercent: 100 }), highChoice);

  // 完整 1..10 阶梯实战验证：1..3 盲碰、4..10 选过（4 实战严格优于 3），且 evaluate() 效用差单调递增并与 bot() 完全一致
  let prevPassMargin = -Infinity;
  for (let level = 1; level <= 10; level += 1) {
    const choice = mjGuangdong.bot(view1, legal1, level);
    const evalLevel = mjGuangdong.evaluate(view1, legal1, { intelligence: level });
    assert.equal(evalLevel.metric, 'expected_utility');
    assert.equal(evalLevel.calibrated, false);
    assert.equal(evalLevel.evaluatorVersion, mjGuangdong.evaluatorVersion);
    assert.equal(evalLevel.intelligence, level);
    assert.equal(evalLevel.samples, legal1.length);
    assert.equal(evalLevel.bestAction, choice);

    if (level <= 3) {
      assert.equal(choice, lowChoice, `Level ${level} (low) should pong 2m`);
    } else {
      assert.equal(choice, 'pass', `Level ${level} (medium/high) should pass 2m`);
    }

    const passMargin = evalLevel.values.pass - evalLevel.values[pongAction.id];
    assert.ok(
      passMargin > prevPassMargin,
      `Pass utility margin must strictly increase with level: level=${level} (${passMargin}) <= prev (${prevPassMargin})`,
    );
    if (level <= 3) {
      assert.ok(passMargin < 0, `Level ${level} should rate pong above pass`);
    } else {
      assert.ok(passMargin > 0, `Level ${level} should rate pass above pong`);
    }
    prevPassMargin = passMargin;
  }

  // 同输入多次调用输出绝对稳定
  for (let i = 0; i < 5; i += 1) {
    assert.equal(mjGuangdong.bot(view1, legal1, 1), lowChoice);
    assert.equal(mjGuangdong.bot(view1, legal1, 10), highChoice);
  }

  // evaluate() 正常路径与空候选路径一致性、未校准期望效用与难度预算协调
  const evalDefault = mjGuangdong.evaluate(view1, legal1, {});
  const evalHigh = mjGuangdong.evaluate(view1, legal1, { intelligence: 10 });
  const evalLow = mjGuangdong.evaluate(view1, legal1, 1);
  assert.equal(evalDefault.metric, 'expected_utility');
  assert.equal(evalDefault.calibrated, false);
  assert.equal(evalDefault.evaluatorVersion, GUANGDONG_EVALUATOR_VERSION);
  assert.equal(evalDefault.intelligence, 10);
  assert.equal(evalDefault.samples, legal1.length);
  assert.equal(evalDefault.bestAction, 'pass');
  assert.deepEqual(evalDefault, evalHigh);
  assert.equal(evalLow.intelligence, 1);
  assert.equal(evalLow.bestAction, lowChoice);
  for (const act of legal1) {
    const v = evalDefault.values[act.id];
    assert.ok(typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1);
  }

  const idleView0 = mjGuangdong.observe(st, 0);
  const idleLegal0 = mjGuangdong.legal(st, 0);
  assert.deepEqual(idleLegal0, []);
  const evalEmptyDefault = mjGuangdong.evaluate(idleView0, idleLegal0, {});
  const evalEmptyBudget = mjGuangdong.evaluate(idleView0, [], { intelligence: 3 });
  const evalSpecEmpty = mjGuangdong.evaluate(mjGuangdong.observe(st, null), [], {});
  for (const emptyRes of [evalEmptyDefault, evalEmptyBudget, evalSpecEmpty]) {
    assert.equal(emptyRes.metric, 'expected_utility');
    assert.equal(emptyRes.calibrated, false);
    assert.equal(emptyRes.evaluatorVersion, mjGuangdong.evaluatorVersion);
    assert.equal(emptyRes.samples, 0);
    assert.deepEqual(emptyRes.values, {});
    assert.equal(emptyRes.bestAction, null);
  }
  assert.equal(evalEmptyDefault.intelligence, 10);
  assert.equal(evalEmptyBudget.intelligence, 3);

  // 确认 Bot 绝不依赖他家手牌（即使传入脱敏视图且其他玩家 hand/drawnTile 全为 null）
  for (const p of view1.players) {
    if (p.seat !== 1) {
      assert.equal(p.hand, null);
      assert.equal(p.drawnTile, null);
    }
  }
});

// ============================================================================
// 7. 旁观隐藏手牌、全程全 Bot / PVE 对局、确定性复盘与荒牌流局（黄庄不黄杠）
// ============================================================================

test('full end-to-end bot & PVE games, spectator hand hiding, replay determinism & exhaustive draw with kong preservation', () => {
  // 7A. 多固定种子全 Bot 完整对局（含已验证种子 17/239 与 1..10 档位混战、每步牌张守恒与零信息泄漏、确定性复盘）
  const seeds = [17, 239, 20261201, 20261202];
  const levels = [1, 4, 7, 10];

  for (const seed of seeds) {
    let state = mjGuangdong.create({ seats: 4, rng: createSeededRng(seed) });
    const transcript = [];
    let steps = 0;

    while (mjGuangdong.outcome(state) === null) {
      const acting = mjGuangdong.actors(state);
      assert.ok(acting.length > 0, `Seed ${seed}: non-ended state must have actors`);
      const seat = acting[0];
      const legalActions = mjGuangdong.legal(state, seat);
      assert.ok(legalActions.length > 0, `Seed ${seed}: actor ${seat} must have legal actions`);

      const seatView = mjGuangdong.observe(state, seat);
      const seatLeak = assertNoInformationLeak(seatView, state, seat);
      assert.equal(seatLeak.ok, true, `Seed ${seed} step ${steps} seat leak: ${seatLeak.issues.join('; ')}`);

      // 旁观视图隐藏全部暗手与牌墙
      if (steps % 10 === 0) {
        const specView = mjGuangdong.observe(state, null);
        assert.equal(specView.hand, null);
        assert.equal(specView.drawnTile, null);
        for (const p of specView.players) {
          assert.equal(p.hand, null);
          assert.equal(p.drawnTile, null);
        }
        assert.equal(assertNoInformationLeak(specView, state, null).ok, true);
        const specSigs = mjGuangdong.signals(specView, []);
        assert.deepEqual(Object.keys(specSigs).sort(), [...BOT_CONTRACT.signals].sort());
      }

      const chosenId = mjGuangdong.bot(seatView, legalActions, levels[seat]);
      assert.ok(
        legalActions.some((a) => a.id === chosenId),
        `Seed ${seed}: bot returned illegal action ${chosenId}`,
      );

      state = mjGuangdong.apply(state, seat, chosenId);
      transcript.push({ seat, actionId: chosenId });
      steps += 1;

      assert.equal(auditTileConservation(state).ok, true, `Seed ${seed} step ${steps} conservation`);
      assert.ok(steps < 600, `Seed ${seed}: exceeded safety step limit`);
    }

    const finalOutcome = mjGuangdong.outcome(state);
    assert.ok(finalOutcome !== null);
    assert.deepEqual(mjGuangdong.actors(state), []);
    assert.equal(finalOutcome.scores.length, 4);
    assert.equal(sum(finalOutcome.scores), 0, `Seed ${seed}: scores must be strictly zero-sum`);
    assert.equal(finalOutcome.seatResults.length, 4);
    assert.equal(typeof finalOutcome.reason, 'string');
    assert.throws(() => mjGuangdong.apply(state, 0, 'pass'), /ended/i);

    // 确定性复盘核验：同种子 + 同动作序列产生完全一致的终局与状态
    let replay = mjGuangdong.create({ seats: 4, rng: createSeededRng(seed) });
    for (const step of transcript) {
      replay = mjGuangdong.apply(replay, step.seat, step.actionId);
    }
    assert.deepEqual(mjGuangdong.outcome(replay), finalOutcome);
    assert.deepEqual(replay, state);
  }

  // 7B. PVE 链路（0 号位真人择优合法动作，1-3 号位数值 Bot）跑通至终局
  let pve = mjGuangdong.create({ seats: 4, rng: createSeededRng(202699) });
  let pveSteps = 0;
  while (mjGuangdong.outcome(pve) === null) {
    const seat = mjGuangdong.actors(pve)[0];
    const legalActions = mjGuangdong.legal(pve, seat);
    const view = mjGuangdong.observe(pve, seat);
    assert.equal(assertNoInformationLeak(view, pve, seat).ok, true);

    let chosenId;
    if (seat === 0) {
      // 模拟真人优先胡牌，否则优先摸切或首个合法动作
      const winAct = legalActions.find((a) => a.type === 'tsumo' || a.type === 'ron');
      const passAct = legalActions.find((a) => a.type === 'pass');
      const tsumogiriAct = legalActions.find((a) => a.type === 'discard' && a.isTsumogiri);
      chosenId = (winAct || passAct || tsumogiriAct || legalActions[0]).id;
    } else {
      chosenId = mjGuangdong.bot(view, legalActions, { intelligence: 8 });
    }

    pve = mjGuangdong.apply(pve, seat, chosenId);
    pveSteps += 1;
    assert.equal(auditTileConservation(pve).ok, true);
    assert.ok(pveSteps < 600);
  }
  const pveOut = mjGuangdong.outcome(pve);
  assert.ok(pveOut !== null);
  assert.equal(sum(pveOut.scores), 0);

  // 7C. 荒牌流局全流程（黄庄不黄杠：0 号位暗杠 +6/-2/-2/-2 保留，winners=[]）
  let drawState = mjGuangdong.create({
    seats: 4,
    options: { wallSpec: buildExhaustiveDrawWithKongScenario() },
  });
  const ankan0 = findActionByType(mjGuangdong.legal(drawState, 0), 'ankan');
  assert.ok(ankan0);
  drawState = mjGuangdong.apply(drawState, 0, ankan0.id);
  assert.deepEqual(drawState.players.map((p) => p.score), [6, -2, -2, -2]);

  let drawSteps = 0;
  while (mjGuangdong.outcome(drawState) === null) {
    const seat = mjGuangdong.actors(drawState)[0];
    const legalActions = mjGuangdong.legal(drawState, seat);
    let act;
    if (drawState.phase === PHASE.CLAIM_WINDOW || drawState.phase === PHASE.ROB_KONG_WINDOW) {
      act = legalActions.find((a) => a.id === 'pass');
    } else {
      act =
        legalActions.find((a) => a.type === 'discard' && a.isTsumogiri) ||
        legalActions.find((a) => a.type === 'discard');
    }
    assert.ok(act);
    drawState = mjGuangdong.apply(drawState, seat, act.id);
    drawSteps += 1;
    assert.equal(auditTileConservation(drawState).ok, true);
    assert.ok(drawSteps < 600);
  }

  const drawOutcome = mjGuangdong.outcome(drawState);
  assert.equal(drawState.wall.liveWall.length, 0);
  assert.deepEqual(drawOutcome.winners, []);
  assert.deepEqual(drawOutcome.scores, [6, -2, -2, -2]);
  assert.equal(sum(drawOutcome.scores), 0);
  assert.ok(drawOutcome.reason.includes('黄庄不黄杠'));
  assert.equal(drawOutcome.seatResults[0].role, 'draw');
  assert.equal(drawOutcome.seatResults[0].kongDelta, 6);
  assert.equal(drawOutcome.seatResults[0].winDelta, 0);
});
