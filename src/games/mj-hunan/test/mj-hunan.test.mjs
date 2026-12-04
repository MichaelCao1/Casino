import test from 'node:test';
import assert from 'node:assert/strict';

import hunanPlugin, {
  PUBLIC_OPTIONS,
  BOT_CONTRACT,
  HUNAN_EVALUATOR_VERSION,
  INTELLIGENCE_MIN,
  INTELLIGENCE_MAX,
  RED_DRAGON_CODE,
  countDistinctWildEntities,
  normalizeIntelligence,
} from '../index.mjs';

import {
  PHASE,
  createSeededRng,
  auditTileConservation,
  assertNoInformationLeak,
  checkWin,
} from '../../mahjong-core/index.mjs';

import {
  buildHunanWallSpec,
  buildSeat0WallSpec,
  FIXTURE_LUANJIANG_NON258_HARD_WIN,
  FIXTURE_WILD_CHOW_TSUMO,
  FIXTURE_WILD_LUXURY_SEVEN_PAIRS_PURE_SUIT,
  FIXTURE_INVALID_DISCONNECTED_WITH_WILD,
  FIXTURE_FOUR_RED_DRAGONS,
  FIXTURE_CLAIM_RESTRICTIONS,
  FIXTURE_NO_CLAIM_RED_DRAGON,
  FIXTURE_ROB_KONG_COVER_ALL,
  FIXTURE_KONG_AND_BLOOM,
  FIXTURE_DOUBLE_RON,
  FIXTURE_PASSED_WIN_LOCK,
  FIXTURE_SEAT1_BIRD_MODE_COMPARE,
  FIXTURE_EXHAUSTIVE_DRAW_WITH_KONG,
  FIXTURE_BOT_INTELLIGENCE_DEAD_VS_LIVE,
} from './fixtures.mjs';

function findDiscardByCode(actions, code) {
  return actions.find((a) => a.type === 'discard' && a.tile?.code === code);
}

function findActionByPrefix(actions, prefix) {
  return actions.find((a) => a.id.startsWith(prefix));
}

function sumScores(scores) {
  return scores.reduce((acc, v) => acc + v, 0);
}

// ============================================================================
// 1. 插件契约、publicOptions 安全白名单、botContract 对应与非法输入守卫
// ============================================================================

test('plugin metadata, publicOptions safety guard, botContract parity & seat/action guards', () => {
  assert.equal(hunanPlugin.id, 'mj-hunan');
  assert.equal(typeof hunanPlugin.title, 'string');
  assert.ok(hunanPlugin.title.includes('岳阳'));
  assert.equal(hunanPlugin.minSeats, 4);
  assert.equal(hunanPlugin.maxSeats, 4);
  assert.ok(hunanPlugin.ruleSummary && typeof hunanPlugin.ruleSummary === 'object');

  // publicOptions 仅包含安全桌规名，严禁开放 wallSpec / seed / deal / dice / tileSet 等内部字段
  assert.deepEqual(hunanPlugin.publicOptions, [...PUBLIC_OPTIONS]);
  const forbiddenPublicOpts = [
    'wallSpec',
    'seed',
    'deal',
    'dice',
    'tileSet',
    'dealer',
    'initialScores',
    'rng',
  ];
  for (const badKey of forbiddenPublicOpts) {
    assert.ok(
      !hunanPlugin.publicOptions.includes(badKey),
      `publicOptions must NEVER expose "${badKey}"`,
    );
  }

  // 拒绝 3 人 / 5 人，仅允许 4 人（席位 0..3）
  assert.throws(
    () => hunanPlugin.create({ seats: 3, rng: createSeededRng(101) }),
    /4 seats/,
  );
  assert.throws(
    () => hunanPlugin.create({ seats: 5, rng: createSeededRng(102) }),
    /4 seats/,
  );

  // 非法桌规值抛错
  assert.throws(
    () => hunanPlugin.create({ seats: 4, rng: createSeededRng(103), options: { birdCount: 5 } }),
    /birdCount/,
  );
  assert.throws(
    () => hunanPlugin.create({ seats: 4, rng: createSeededRng(104), options: { birdMode: 'bogus' } }),
    /birdMode/,
  );
  assert.throws(
    () =>
      hunanPlugin.create({
        seats: 4,
        rng: createSeededRng(105),
        options: { allowDianPao: 'yes' },
      }),
    /allowDianPao/,
  );

  // 合法开局、不可变性、纯 JSON 序列化与非法动作抛错
  const s0 = hunanPlugin.create({ seats: 4, rng: createSeededRng(202601) });
  assert.equal(s0.wall.deckSize, 112);
  assert.equal(s0.phase, PHASE.PLAY_TURN);
  assert.deepEqual(hunanPlugin.actors(s0), [0]);
  assert.equal(hunanPlugin.outcome(s0), null);
  assert.equal(auditTileConservation(s0).ok, true);
  assert.deepEqual(s0, JSON.parse(JSON.stringify(s0)));

  // botContract 与真实 signals() 一一对应，且所有标签非空、动作不含吃牌/立直
  const view0 = hunanPlugin.observe(s0, 0);
  const legal0 = hunanPlugin.legal(s0, 0);
  const sigs = hunanPlugin.signals(view0, legal0);

  assert.deepEqual(Object.keys(sigs), hunanPlugin.botContract.signals);
  assert.deepEqual(hunanPlugin.botContract.signals, [...BOT_CONTRACT.signals]);
  for (const key of hunanPlugin.botContract.signals) {
    assert.equal(Number.isFinite(sigs[key]), true, `signal "${key}" must be finite`);
    assert.equal(
      typeof hunanPlugin.botContract.signalLabels[key],
      'string',
      `signalLabel missing for "${key}"`,
    );
    assert.ok(hunanPlugin.botContract.signalLabels[key].length > 0);
  }
  assert.ok(!hunanPlugin.botContract.actions.includes('chow'));
  assert.ok(!hunanPlugin.botContract.actions.includes('riichi'));
  for (const actType of hunanPlugin.botContract.actions) {
    assert.ok(hunanPlugin.botContract.actionLabels[actType]?.length > 0);
  }

  // 非法动作、非行动席与越界席位严格抛错
  assert.throws(() => hunanPlugin.apply(s0, 1, legal0[0].id), /not an active actor/i);
  assert.throws(() => hunanPlugin.apply(s0, 0, 'chow:0,1'), /Illegal action/i);
  assert.throws(() => hunanPlugin.apply(s0, 0, 'bogus_action'), /Illegal action/i);
  assert.throws(() => hunanPlugin.apply(s0, -1, legal0[0].id), /Invalid seat/i);
  assert.throws(() => hunanPlugin.apply(s0, 4, legal0[0].id), /Invalid seat/i);

  // 状态不可变性校验
  const beforeJson = JSON.stringify(s0);
  const s1 = hunanPlugin.apply(s0, 0, legal0[0].id);
  assert.equal(JSON.stringify(s0), beforeJson);
  assert.equal(auditTileConservation(s1).ok, true);
});

// ============================================================================
// 2. 旁观者隐藏手牌与私有座位视图严格防泄露
// ============================================================================

test('spectator and per-seat observations hide opponents hands & wall without any leak', () => {
  const wallSpec = buildHunanWallSpec(FIXTURE_CLAIM_RESTRICTIONS);
  const s0 = hunanPlugin.create({ seats: 4, options: { wallSpec, allowDianPao: true } });

  const auditAllViewers = (state, label) => {
    for (const viewer of [0, 1, 2, 3, null]) {
      const view = hunanPlugin.observe(state, viewer);
      assert.deepEqual(view, JSON.parse(JSON.stringify(view)), `${label} view must be JSON`);
      const leak = assertNoInformationLeak(view, state, viewer);
      assert.equal(leak.ok, true, `${label} viewer=${viewer}: ${leak.issues.join('; ')}`);

      if (viewer === null) {
        assert.equal(view.hand, null);
        assert.equal(view.drawnTile, null);
        assert.equal(view.variantMeta.selfWildCount, null);
        for (const p of view.players) {
          assert.equal(p.hand, null);
          assert.equal(p.drawnTile, null);
        }
      } else {
        assert.ok(Array.isArray(view.hand));
        assert.equal(typeof view.variantMeta.selfWildCount, 'number');
        for (const p of view.players) {
          if (p.seat !== viewer) {
            assert.equal(p.hand, null);
            assert.equal(p.drawnTile, null);
          }
        }
      }
    }
  };

  auditAllViewers(s0, 'play_turn');

  const discard5m = findDiscardByCode(hunanPlugin.legal(s0, 0), '5m');
  assert.ok(discard5m);
  const sClaim = hunanPlugin.apply(s0, 0, discard5m.id);
  assert.equal(sClaim.phase, PHASE.CLAIM_WINDOW);
  auditAllViewers(sClaim, 'claim_window');
});

// ============================================================================
// 3. 岳阳乱将 vs 长沙 258 将牌法正反对照、无红中硬胡、108/112 牌集与抓鸟模式对比
// ============================================================================

test('Yueyang Luanjiang (non-258 pair) contrasts with Changsha 258 restriction and settles hard win + 159 birds', () => {
  const wallSpec = buildSeat0WallSpec(FIXTURE_LUANJIANG_NON258_HARD_WIN);
  const s0 = hunanPlugin.create({ seats: 4, options: { wallSpec } });

  // 正反对照：完全相同的 14 张非 258 将牌（1m1m + 4 顺子）在长沙 258 平胡下不可胡，在岳阳乱将下合法！
  const hand14 = [...s0.players[0].hand, s0.players[0].drawnTile];
  const changsha258Check = checkWin(hand14, [], {
    allowSevenPairs: true,
    require258Pair: true,
  });
  assert.equal(
    changsha258Check.isWin,
    false,
    'Changsha 258 Pinghu rule rejects non-258 pair 1m1m',
  );

  const legal0 = hunanPlugin.legal(s0, 0);
  const tsumo = legal0.find((a) => a.id === 'tsumo');
  assert.ok(tsumo, 'Yueyang Luanjiang allows non-258 pair 1m1m Tsumo');
  assert.equal(tsumo.isHardWin, true);
  assert.equal(tsumo.isFourRedDragons, false);
  assert.equal(tsumo.handUnitScore, 4); // 平胡乱将 2 + 无红中硬胡 2
  assert.equal(tsumo.birdDrawsPlanned, 4);
  assert.ok(tsumo.handTags.includes('平胡（乱将）'));
  assert.ok(tsumo.handTags.includes('无红中硬胡'));

  const ended = hunanPlugin.apply(s0, 0, 'tsumo');
  assert.equal(ended.phase, PHASE.ENDED);
  assert.deepEqual(hunanPlugin.actors(ended), []);
  assert.equal(auditTileConservation(ended).ok, true);

  const out = hunanPlugin.outcome(ended);
  // 鸟牌 ['1m','2p','5s','7z'] -> 1m/5s/7z 共中 3 鸟 -> 每家 4 + 3*2 = 10 分 -> [+30, -10, -10, -10]
  assert.deepEqual(out.winners, [0]);
  assert.deepEqual(out.scores, [30, -10, -10, -10]);
  assert.equal(sumScores(out.scores), 0);
  assert.equal(out.settlement.breakdown.birds.length, 4);
  assert.equal(out.settlement.breakdown.winners[0].hitBirds, 3);
  assert.equal(out.seatResults.length, 4);
  assert.equal(out.seatResults[0].result, 'win');
  assert.equal(out.seatResults[0].hitBirds, 3);
  assert.equal(out.seatResults[1].result, 'lose');
  assert.equal(assertNoInformationLeak(hunanPlugin.observe(ended, null), ended, null).ok, true);

  // 关闭红中赖子（108 张纯数牌岳阳乱将）对照：无“无红中硬胡”加赏，基础平胡为 2 分
  const wall108 = buildSeat0WallSpec({
    tileSet: '108',
    seat0Hand: FIXTURE_LUANJIANG_NON258_HARD_WIN.seat0Hand,
    dealerDraw: FIXTURE_LUANJIANG_NON258_HARD_WIN.dealerDraw,
    nextDraws: ['1m', '2p', '3p', '4p'], // 仅 1m 中 1 鸟
  });
  let pure108 = hunanPlugin.create({
    seats: 4,
    options: { wallSpec: wall108, enableRedDragonWild: false },
  });
  assert.equal(pure108.wall.deckSize, 108);
  assert.deepEqual(pure108.config.wildTileCodes, []);
  const tsumo108 = hunanPlugin.legal(pure108, 0).find((a) => a.id === 'tsumo');
  assert.ok(tsumo108);
  assert.equal(tsumo108.isHardWin, false);
  assert.equal(tsumo108.handUnitScore, 2);
  pure108 = hunanPlugin.apply(pure108, 0, 'tsumo');
  // 每家 2 + 1*2 = 4 -> [+12, -4, -4, -4]
  assert.deepEqual(hunanPlugin.outcome(pure108).scores, [12, -4, -4, -4]);
});

test('birdMode "159" vs "seat_mod4" produces exact divergent payouts for non-dealer winner', () => {
  const wallSpec = buildHunanWallSpec(FIXTURE_SEAT1_BIRD_MODE_COMPARE);

  const runWithBirdMode = (birdMode) => {
    let st = hunanPlugin.create({
      seats: 4,
      options: { wallSpec, birdCount: 4, birdMode },
    });
    st = hunanPlugin.apply(st, 0, findDiscardByCode(hunanPlugin.legal(st, 0), '8m').id);
    assert.equal(st.currentSeat, 1);
    assert.ok(hunanPlugin.legal(st, 1).some((a) => a.id === 'tsumo'));
    st = hunanPlugin.apply(st, 1, 'tsumo');
    return hunanPlugin.outcome(st);
  };

  // 鸟牌 ['2m','6p','2s','1s']，1 号位硬胡平胡（4 分）：
  // - 159 模式：仅 1s 中 1 鸟 -> 每家 4 + 2 = 6 -> [-6, +18, -6, -6]
  // - seat_mod4 模式（庄 0，1 号位对 2/6）：2m/6p/2s 中 3 鸟 -> 每家 4 + 6 = 10 -> [-10, +30, -10, -10]
  const out159 = runWithBirdMode('159');
  const outSeat = runWithBirdMode('seat_mod4');

  assert.deepEqual(out159.winners, [1]);
  assert.deepEqual(out159.scores, [-6, 18, -6, -6]);
  assert.equal(out159.seatResults[1].hitBirds, 1);

  assert.deepEqual(outSeat.winners, [1]);
  assert.deepEqual(outSeat.scores, [-10, 30, -10, -10]);
  assert.equal(outSeat.seatResults[1].hitBirds, 3);
});

// ============================================================================
// 4. 红中赖子鬼牌凑组、豪华七对清一色、散牌不可胡反例与四红中特例（含实体去重）
// ============================================================================

test('Red Dragon wildcard grouping, luxury seven pairs + pure suit, allowSevenPairs gate, and disconnected counterexample', () => {
  // 4A. 2 张红中补齐 789m 顺子 + 1s 将牌（软胡平胡，0 中鸟）
  const wildWall = buildSeat0WallSpec(FIXTURE_WILD_CHOW_TSUMO);
  let stW = hunanPlugin.create({ seats: 4, options: { wallSpec: wildWall } });
  const tsumoW = hunanPlugin.legal(stW, 0).find((a) => a.id === 'tsumo');
  assert.ok(tsumoW);
  assert.equal(tsumoW.isHardWin, false);
  assert.equal(tsumoW.wildCountUsed, 2);
  assert.equal(tsumoW.handUnitScore, 2);
  stW = hunanPlugin.apply(stW, 0, 'tsumo');
  const outW = hunanPlugin.outcome(stW);
  assert.deepEqual(outW.scores, [6, -2, -2, -2]);
  assert.equal(outW.settlement.breakdown.winners[0].wildGrouping.wildUsed, 2);

  // 4B. 豪华七对 + 清一色（1 张红中配 3 张 3m 成根）vs allowSevenPairs: false 反例
  const spWall = buildSeat0WallSpec(FIXTURE_WILD_LUXURY_SEVEN_PAIRS_PURE_SUIT);
  let stSp = hunanPlugin.create({ seats: 4, options: { wallSpec: spWall, allowSevenPairs: true } });
  const tsumoSp = hunanPlugin.legal(stSp, 0).find((a) => a.id === 'tsumo');
  assert.ok(tsumoSp);
  assert.equal(tsumoSp.handUnitScore, 8); // 豪华七对 6 + 清一色 2
  assert.ok(tsumoSp.handTags.includes('豪华七对'));
  assert.ok(tsumoSp.handTags.includes('清一色'));
  stSp = hunanPlugin.apply(stSp, 0, 'tsumo');
  // 鸟牌 ['1p','2p','3p','4p'] -> 1p 中 1 鸟 -> 每家 8 + 2 = 10 -> [+30, -10, -10, -10]
  assert.deepEqual(hunanPlugin.outcome(stSp).scores, [30, -10, -10, -10]);

  const stNoSp = hunanPlugin.create({
    seats: 4,
    options: { wallSpec: spWall, allowSevenPairs: false },
  });
  assert.ok(
    !hunanPlugin.legal(stNoSp, 0).some((a) => a.id === 'tsumo'),
    'Disabling allowSevenPairs rejects seven-pairs-only hand',
  );

  // 4C. 不可胡反例：虽含 1 张红中，但散牌无法成胡
  const badWall = buildSeat0WallSpec(FIXTURE_INVALID_DISCONNECTED_WITH_WILD);
  const stBad = hunanPlugin.create({ seats: 4, options: { wallSpec: badWall } });
  assert.ok(
    !hunanPlugin.legal(stBad, 0).some((a) => a.id === 'tsumo'),
    'Disconnected hand with 1 wildcard must NOT be allowed to Tsumo',
  );
});

test('Four Red Dragons special win enforces physical entity dedup, blocks ankan:7z, and respects toggle', () => {
  // 实体去重单元测试：重复传入同一物理 ID 的红中绝不能凑成 4 张
  const dupAudit = countDistinctWildEntities(
    [
      { id: 108, code: RED_DRAGON_CODE },
      { id: 108, code: RED_DRAGON_CODE },
      { id: 109, code: RED_DRAGON_CODE },
      { id: 110, code: RED_DRAGON_CODE },
    ],
    RED_DRAGON_CODE,
  );
  assert.equal(dupAudit.duplicateIdDetected, true);
  assert.equal(dupAudit.wildCount, 3);
  assert.deepEqual(dupAudit.wildTileIds, [108, 109, 110]);

  const wallSpec = buildSeat0WallSpec(FIXTURE_FOUR_RED_DRAGONS);

  // 开启四红中特例（默认）：可直接自摸，且严禁暗杠红中
  let st4 = hunanPlugin.create({ seats: 4, options: { wallSpec, allowFourRedDragons: true } });
  const legal4 = hunanPlugin.legal(st4, 0);
  const tsumo4 = legal4.find((a) => a.id === 'tsumo');
  assert.ok(tsumo4, 'Four distinct physical Red Dragons must allow Tsumo');
  assert.equal(tsumo4.isFourRedDragons, true);
  assert.equal(tsumo4.handUnitScore, 6);
  assert.ok(tsumo4.handTags.includes('四红中特例胡'));
  assert.ok(
    !legal4.some((a) => a.type === 'ankan' && a.code === RED_DRAGON_CODE),
    'Red Dragon wildcard must NEVER be allowed for concealed kong',
  );

  // 变体信号与动作元数据核验
  const sigs4 = hunanPlugin.signals(hunanPlugin.observe(st4, 0), legal4);
  assert.equal(sigs4.wildCount, 4);
  assert.equal(sigs4.canFourRedDragons, 1);
  assert.equal(sigs4.shanten, -1);

  st4 = hunanPlugin.apply(st4, 0, 'tsumo');
  const out4 = hunanPlugin.outcome(st4);
  // 6 分基础 + 鸟牌 ['5m','9p','2s','3s'] 中 2 鸟（5m/9p）得 4 分 = 10 分/家 -> [+30, -10, -10, -10]
  assert.deepEqual(out4.winners, [0]);
  assert.deepEqual(out4.scores, [30, -10, -10, -10]);
  assert.equal(out4.seatResults[0].isFourRedDragons, true);
  assert.equal(out4.settlement.breakdown.winners[0].wildTileIds.length, 4);
  assert.equal(new Set(out4.settlement.breakdown.winners[0].wildTileIds).size, 4);
  assert.equal(auditTileConservation(st4).ok, true);

  // 关闭四红中特例：相同 10 张孤立散牌 + 4 红中不可胡
  const st4Off = hunanPlugin.create({
    seats: 4,
    options: { wallSpec, allowFourRedDragons: false },
  });
  assert.ok(
    !hunanPlugin.legal(st4Off, 0).some((a) => a.id === 'tsumo'),
    'Disabling allowFourRedDragons blocks non-grouping 4-wild hand',
  );
});

// ============================================================================
// 5. 禁吃、禁碰杠/点炮红中、默认禁点炮 vs 开启点炮（一炮多响 + 同巡过水不胡）
// ============================================================================

test('forbids Chow, forbids claiming/ronning Red Dragon, blocks Ron by default, and enforces priority + multi-Ron + passed-win lock when enabled', () => {
  const claimWall = buildHunanWallSpec(FIXTURE_CLAIM_RESTRICTIONS);

  // 5A. 默认桌规（allowDianPao: false）：禁吃（S1无权）、禁点炮（S3无权），仅 S2 可碰
  const stDef = hunanPlugin.create({ seats: 4, options: { wallSpec: claimWall } });
  const sDefClaim = hunanPlugin.apply(
    stDef,
    0,
    findDiscardByCode(hunanPlugin.legal(stDef, 0), '5m').id,
  );
  assert.equal(sDefClaim.phase, PHASE.CLAIM_WINDOW);
  assert.deepEqual(hunanPlugin.actors(sDefClaim), [2]);
  const s2Legal = hunanPlugin.legal(sDefClaim, 2);
  const pongAction = findActionByPrefix(s2Legal, 'pong:');
  assert.ok(pongAction);
  assert.equal(pongAction.isNoChowVariant, true);
  assert.equal(hunanPlugin.legal(sDefClaim, 1).length, 0);
  assert.equal(hunanPlugin.legal(sDefClaim, 3).length, 0);

  // 5B. 开启点炮（allowDianPao: true）：依然禁吃（S1 无权），S2 可碰，S3 可荣和，且胡优先于碰
  const stDp = hunanPlugin.create({
    seats: 4,
    options: { wallSpec: claimWall, allowDianPao: true },
  });
  let sDpClaim = hunanPlugin.apply(
    stDp,
    0,
    findDiscardByCode(hunanPlugin.legal(stDp, 0), '5m').id,
  );
  assert.deepEqual(hunanPlugin.actors(sDpClaim).sort(), [2, 3]);
  const s2Pong = findActionByPrefix(hunanPlugin.legal(sDpClaim, 2), 'pong:');
  sDpClaim = hunanPlugin.apply(sDpClaim, 2, s2Pong.id);
  assert.equal(sDpClaim.phase, PHASE.CLAIM_WINDOW);
  sDpClaim = hunanPlugin.apply(sDpClaim, 3, 'ron');
  assert.equal(sDpClaim.phase, PHASE.ENDED);
  assert.deepEqual(hunanPlugin.outcome(sDpClaim).winners, [3]);

  // 5C. 打出红中：即使 allowDianPao: true，也绝不允许他家碰、明杠或点炮荣和
  const redWall = buildHunanWallSpec(FIXTURE_NO_CLAIM_RED_DRAGON);
  const stRed = hunanPlugin.create({
    seats: 4,
    options: { wallSpec: redWall, allowDianPao: true },
  });
  const discard7z = findDiscardByCode(hunanPlugin.legal(stRed, 0), RED_DRAGON_CODE);
  assert.ok(discard7z);
  assert.equal(discard7z.isWildTile, true);
  const afterRedDiscard = hunanPlugin.apply(stRed, 0, discard7z.id);
  assert.equal(afterRedDiscard.phase, PHASE.PLAY_TURN);
  assert.equal(afterRedDiscard.currentSeat, 1);

  // 5D. 一炮多响（allowDianPao: true）：S1 和 S2 同时荣和 S0 的 5m（均无红中硬胡 4 分，0 鸟）
  const dblWall = buildHunanWallSpec(FIXTURE_DOUBLE_RON);
  let stDbl = hunanPlugin.create({
    seats: 4,
    options: { wallSpec: dblWall, allowDianPao: true },
  });
  stDbl = hunanPlugin.apply(stDbl, 0, findDiscardByCode(hunanPlugin.legal(stDbl, 0), '5m').id);
  assert.deepEqual(hunanPlugin.actors(stDbl).sort(), [1, 2]);
  stDbl = hunanPlugin.apply(stDbl, 2, 'ron');
  assert.equal(stDbl.phase, PHASE.CLAIM_WINDOW);
  stDbl = hunanPlugin.apply(stDbl, 1, 'ron');
  assert.equal(stDbl.phase, PHASE.ENDED);
  const outDbl = hunanPlugin.outcome(stDbl);
  assert.deepEqual(outDbl.winners, [1, 2]);
  assert.deepEqual(outDbl.scores, [-8, 4, 4, 0]);
  assert.equal(sumScores(outDbl.scores), 0);

  // 5E. 同巡过水不胡（allowDianPao: true）：S2 放弃 S0 的 5m 后，同巡不可荣和 S1 的 5m，摸牌后解封可自摸
  const lockWall = buildHunanWallSpec(FIXTURE_PASSED_WIN_LOCK);
  let stLock = hunanPlugin.create({
    seats: 4,
    options: { wallSpec: lockWall, allowDianPao: true },
  });
  stLock = hunanPlugin.apply(stLock, 0, findDiscardByCode(hunanPlugin.legal(stLock, 0), '5m').id);
  assert.deepEqual(hunanPlugin.actors(stLock), [2]);
  const passOpt = hunanPlugin.legal(stLock, 2).find((a) => a.id === 'pass');
  assert.equal(passOpt.forfeitsWin, true);
  assert.equal(passOpt.triggersSameTurnLock, true);
  stLock = hunanPlugin.apply(stLock, 2, 'pass');
  assert.equal(stLock.currentSeat, 1);

  // S1 打出同张 5m，S2 受同巡过水锁定不弹出荣和窗口，直接进入 S2 摸牌
  stLock = hunanPlugin.apply(stLock, 1, findDiscardByCode(hunanPlugin.legal(stLock, 1), '5m').id);
  assert.equal(stLock.phase, PHASE.PLAY_TURN);
  assert.equal(stLock.currentSeat, 2);
  assert.ok(
    hunanPlugin.legal(stLock, 2).some((a) => a.id === 'tsumo'),
    'Own draw clears same-turn passed-win lock and allows Tsumo',
  );
  stLock = hunanPlugin.apply(stLock, 2, 'tsumo');
  assert.equal(stLock.phase, PHASE.ENDED);
  assert.deepEqual(hunanPlugin.outcome(stLock).winners, [2]);
});

// ============================================================================
// 6. 抢补杠胡包三家、暗杠即时分 + 杠上开花、荒牌流局（保留杠分）
// ============================================================================

test('rob-kong works without DianPao and applies cover-all (包三家) zero-sum payout', () => {
  const robWall = buildHunanWallSpec(FIXTURE_ROB_KONG_COVER_ALL);
  let st = hunanPlugin.create({ seats: 4, options: { wallSpec: robWall, allowDianPao: false } });

  // S0 打 8s -> S1 碰 8s 打 9m
  st = hunanPlugin.apply(st, 0, findDiscardByCode(hunanPlugin.legal(st, 0), '8s').id);
  const pong8s = findActionByPrefix(hunanPlugin.legal(st, 1), 'pong:');
  assert.ok(pong8s);
  st = hunanPlugin.apply(st, 1, pong8s.id);
  st = hunanPlugin.apply(st, 1, findDiscardByCode(hunanPlugin.legal(st, 1), '9m').id);

  // S2 摸 7s 打 9p -> S3 摸打 1m -> S0 摸打 1m -> S1 摸 8s 补杠
  st = hunanPlugin.apply(st, 2, findDiscardByCode(hunanPlugin.legal(st, 2), '9p').id);
  st = hunanPlugin.apply(st, 3, findDiscardByCode(hunanPlugin.legal(st, 3), '1m').id);
  st = hunanPlugin.apply(st, 0, findDiscardByCode(hunanPlugin.legal(st, 0), '1m').id);

  const kakan = findActionByPrefix(hunanPlugin.legal(st, 1), 'kakan:');
  assert.ok(kakan);
  assert.equal(kakan.robKongRisk, true);
  assert.equal(kakan.kongPayoutTotal, 3);

  st = hunanPlugin.apply(st, 1, kakan.id);
  assert.equal(st.phase, PHASE.ROB_KONG_WINDOW);
  assert.deepEqual(hunanPlugin.actors(st), [2]);

  const legal2 = hunanPlugin.legal(st, 2);
  const robRon = legal2.find((a) => a.id === 'ron');
  assert.ok(robRon);
  assert.equal(robRon.isRobKong, true);
  assert.equal(robRon.robKongCoverAll, true);
  assert.equal(robRon.handUnitScore, 6); // 平胡 2 + 无红中硬胡 2 + 抢杠胡 2

  const sigs2 = hunanPlugin.signals(hunanPlugin.observe(st, 2), legal2);
  assert.equal(sigs2.canRobKong, 1);
  assert.equal(assertNoInformationLeak(hunanPlugin.observe(st, 2), st, 2).ok, true);

  st = hunanPlugin.apply(st, 2, 'ron');
  assert.equal(st.phase, PHASE.ENDED);
  const out = hunanPlugin.outcome(st);
  // 单家分 6 + 1 中鸟（1s）* 2 = 8；被抢杠者 S1 包三家：8 * 3 = 24 -> [0, -24, +24, 0]
  assert.deepEqual(out.winners, [2]);
  assert.deepEqual(out.scores, [0, -24, 24, 0]);
  assert.equal(out.seatResults[1].kongDelta, 0);
  assert.equal(out.seatResults[2].winDelta, 24);
  assert.equal(auditTileConservation(st).ok, true);
});

test('concealed kong instant payout stacks with kong-bloom (杠上开花) win and persists through exhaustive draw', () => {
  // 6A. 暗杠即时分（+6/-2/-2/-2）+ 杠上开花硬胡自摸（+18/-6/-6/-6）= [+24, -8, -8, -8]
  const bloomWall = buildSeat0WallSpec(FIXTURE_KONG_AND_BLOOM);
  let stB = hunanPlugin.create({ seats: 4, options: { wallSpec: bloomWall } });
  const ankan = findActionByPrefix(hunanPlugin.legal(stB, 0), 'ankan:3m');
  assert.ok(ankan);
  assert.equal(ankan.kongPayoutTotal, 6);
  assert.equal(ankan.robKongRisk, false);

  stB = hunanPlugin.apply(stB, 0, ankan.id);
  assert.deepEqual(
    stB.players.map((p) => p.score),
    [6, -2, -2, -2],
  );
  const bloomTsumo = hunanPlugin.legal(stB, 0).find((a) => a.id === 'tsumo');
  assert.ok(bloomTsumo);
  assert.ok(bloomTsumo.handTags.includes('杠上开花'));
  assert.equal(bloomTsumo.handUnitScore, 6); // 平胡 2 + 硬胡 2 + 杠开 2

  stB = hunanPlugin.apply(stB, 0, 'tsumo');
  const outB = hunanPlugin.outcome(stB);
  assert.deepEqual(outB.winners, [0]);
  assert.deepEqual(outB.scores, [24, -8, -8, -8]);
  assert.equal(outB.seatResults[0].kongDelta, 6);
  assert.equal(outB.seatResults[0].winDelta, 18);
  assert.equal(outB.seatResults[0].kongsDeclared, 1);
  assert.equal(auditTileConservation(stB).ok, true);

  // 6B. 荒牌流局：暗杠已落袋分保留，流局不查叫、无胡家
  const drawWall = buildHunanWallSpec(FIXTURE_EXHAUSTIVE_DRAW_WITH_KONG);
  let stD = hunanPlugin.create({ seats: 4, options: { wallSpec: drawWall } });
  stD = hunanPlugin.apply(stD, 0, 'ankan:3m');

  let steps = 0;
  while (hunanPlugin.outcome(stD) === null) {
    const seat = hunanPlugin.actors(stD)[0];
    const acts = hunanPlugin.legal(stD, seat);
    const tsumogiri = acts.find((a) => a.type === 'discard' && a.isTsumogiri);
    const chosen = tsumogiri || acts.find((a) => a.id === 'pass') || acts[0];
    stD = hunanPlugin.apply(stD, seat, chosen.id);
    assert.equal(auditTileConservation(stD).ok, true);
    steps += 1;
    assert.ok(steps < 200);
  }

  const outD = hunanPlugin.outcome(stD);
  assert.equal(outD.settlement.kind, 'exhaustive_draw');
  assert.deepEqual(outD.winners, []);
  assert.deepEqual(outD.settlement.scoreDeltas, [0, 0, 0, 0]);
  assert.deepEqual(outD.scores, [6, -2, -2, -2]);
  assert.equal(sumScores(outD.scores), 0);
  assert.ok(outD.seatResults.every((r) => r.result === 'draw' && r.winDelta === 0));
  assert.equal(outD.seatResults[0].kongDelta, 6);
});

// ============================================================================
// 7. 1..10 单调智能映射、真实 1/10 Bot 行为分化与变体 evaluate() 版本契约
// ============================================================================

function setupDeadVsLivePosition() {
  const wallSpec = buildHunanWallSpec(FIXTURE_BOT_INTELLIGENCE_DEAD_VS_LIVE);
  let st = hunanPlugin.create({ seats: 4, options: { wallSpec } });

  // S0 打 8m -> S1/S2/S3 依次打出 5m（桌面公开 3 张 5m）-> S0 摸进 9p
  st = hunanPlugin.apply(st, 0, findDiscardByCode(hunanPlugin.legal(st, 0), '8m').id);
  st = hunanPlugin.apply(st, 1, findDiscardByCode(hunanPlugin.legal(st, 1), '5m').id);
  st = hunanPlugin.apply(st, 2, findDiscardByCode(hunanPlugin.legal(st, 2), '5m').id);
  st = hunanPlugin.apply(st, 3, findDiscardByCode(hunanPlugin.legal(st, 3), '5m').id);

  assert.equal(st.phase, PHASE.PLAY_TURN);
  assert.equal(st.currentSeat, 0);

  const view0 = hunanPlugin.observe(st, 0);
  const legal0 = hunanPlugin.legal(st, 0);
  const discard5m = findDiscardByCode(legal0, '5m');
  const discard9p = findDiscardByCode(legal0, '9p');
  assert.ok(discard5m && discard9p);

  return { st, view0, legal0, discard5m, discard9p };
}

test('1..10 intelligence mapping is strictly monotonic across levels/budgets and eliminates multi-scale ambiguity', () => {
  assert.equal(INTELLIGENCE_MIN, 1);
  assert.equal(INTELLIGENCE_MAX, 10);

  const profiles = [];
  for (let lvl = 1; lvl <= 10; lvl += 1) {
    const pNum = normalizeIntelligence(lvl);
    const pObj = normalizeIntelligence({ intelligence: lvl });
    const pLvl = normalizeIntelligence({ level: lvl });
    const pSkill = normalizeIntelligence({ skill: lvl });
    const pStr = normalizeIntelligence(String(lvl));

    assert.deepEqual(pObj, pNum);
    assert.deepEqual(pLvl, pNum);
    assert.deepEqual(pSkill, pNum);
    assert.deepEqual(pStr, pNum);
    assert.equal(pNum.level, lvl);
    assert.equal(pNum.intelligence, lvl);
    profiles.push(pNum);
  }

  // 1 最低、10 最高
  assert.equal(profiles[0].level, 1);
  assert.equal(profiles[0].strength, 0);
  assert.equal(profiles[0].useUkeire, false);
  assert.equal(profiles[0].useLiveTenpaiWaits, false);
  assert.equal(profiles[0].ukeireCandidateBudget, 0);
  assert.equal(profiles[0].liveWaitCandidateBudget, 0);

  assert.equal(profiles[9].level, 10);
  assert.equal(profiles[9].strength, 1);
  assert.equal(profiles[9].useUkeire, true);
  assert.equal(profiles[9].useLiveTenpaiWaits, true);
  assert.equal(profiles[9].ukeireCandidateBudget, 14);
  assert.equal(profiles[9].liveWaitCandidateBudget, 14);

  // 每一级单调递增（候选搜索预算与战术权重均不得倒挂）
  for (let i = 1; i < profiles.length; i += 1) {
    const prev = profiles[i - 1];
    const curr = profiles[i];
    assert.ok(curr.level > prev.level);
    assert.ok(curr.intelligence > prev.intelligence);
    assert.ok(curr.strength > prev.strength);
    assert.ok(curr.searchBudget > prev.searchBudget);
    assert.ok(curr.pongReplyBudget >= prev.pongReplyBudget);
    assert.ok(curr.ukeireCandidateBudget >= prev.ukeireCandidateBudget);
    assert.ok(curr.liveWaitCandidateBudget >= prev.liveWaitCandidateBudget);
    assert.ok(Number(curr.useUkeire) >= Number(prev.useUkeire));
    assert.ok(Number(curr.useLiveTenpaiWaits) >= Number(prev.useLiveTenpaiWaits));
    assert.ok(curr.shantenWeight > prev.shantenWeight);
    assert.ok(curr.ukeireWeight >= prev.ukeireWeight);
    assert.ok(curr.liveWaitWeight >= prev.liveWaitWeight);
    assert.ok(curr.defenseWeight >= prev.defenseWeight);
    assert.ok(curr.robKongCaution >= prev.robKongCaution);
    assert.ok(curr.sevenPairsAwareness >= prev.sevenPairsAwareness);
    assert.ok(curr.pureSuitAwareness >= prev.pureSuitAwareness);
    assert.ok(curr.wildHoldBonus > prev.wildHoldBonus);
    assert.ok(curr.aggression > prev.aggression);
    assert.ok(curr.callTendency < prev.callTendency);
  }

  // 关键回归守卫：3 不能比 4 强，5 不能比 6 强（杜绝旧版 5->96、6->6 倒挂）
  assert.ok(profiles[2].intelligence < profiles[3].intelligence);
  assert.ok(profiles[2].searchBudget < profiles[3].searchBudget);
  assert.equal(profiles[2].useUkeire, false);
  assert.equal(profiles[3].useUkeire, true);

  assert.ok(profiles[4].intelligence < profiles[5].intelligence);
  assert.ok(profiles[4].searchBudget < profiles[5].searchBudget);
  assert.ok(profiles[4].ukeireCandidateBudget < profiles[5].ukeireCandidateBudget);
  assert.equal(profiles[4].useLiveTenpaiWaits, false);
  assert.equal(profiles[5].useLiveTenpaiWaits, true);

  // 清除 0..1 / 1..5 / 0..100 裸数字多尺度歧义：裸数字一律按 1..10 钳制
  assert.equal(normalizeIntelligence(0).level, 1);
  assert.equal(normalizeIntelligence(-5).level, 1);
  assert.equal(normalizeIntelligence(0.5).level, 1);
  assert.equal(normalizeIntelligence(0.9).level, 1);
  assert.equal(normalizeIntelligence({ intelligence: 0.9 }).level, 1);
  assert.equal(normalizeIntelligence(5).level, 5);
  assert.equal(normalizeIntelligence(6).level, 6);
  assert.equal(normalizeIntelligence(11).level, 10);
  assert.equal(normalizeIntelligence(100).level, 10);

  // 其他扩展尺度仅通过无歧义显式字段传入
  assert.equal(normalizeIntelligence({ intelligenceRatio: 0 }).level, 1);
  assert.equal(normalizeIntelligence({ intelligenceRatio: 0.5 }).level, 6);
  assert.equal(normalizeIntelligence({ intelligenceRatio: 1 }).level, 10);
  assert.equal(normalizeIntelligence({ intelligencePercent: 0 }).level, 1);
  assert.equal(normalizeIntelligence({ intelligencePercent: 50 }).level, 6);
  assert.equal(normalizeIntelligence({ intelligencePercent: 100 }).level, 10);
  assert.equal(normalizeIntelligence({ tier5: 1 }).level, 1);
  assert.equal(normalizeIntelligence({ tier5: 3 }).level, 6);
  assert.equal(normalizeIntelligence({ tier5: 5 }).level, 10);

  // 字符串预设同样保持严格单调
  assert.equal(normalizeIntelligence('easy').level, 2);
  assert.equal(normalizeIntelligence('normal').level, 5);
  assert.equal(normalizeIntelligence('hard').level, 8);
  assert.equal(normalizeIntelligence('expert').level, 10);
});

test('plugin Bot produces distinct legal actions for real level 1 vs level 10 on the same state without peeking', () => {
  const { st, view0, legal0, discard5m, discard9p } = setupDeadVsLivePosition();

  assert.equal(assertNoInformationLeak(view0, st, 0).ok, true);
  // 确认投影中不含任何他家暗手牌
  for (let s = 1; s < 4; s += 1) {
    assert.equal(view0.players[s].hand, null);
    assert.equal(view0.players[s].drawnTile, null);
  }

  // 实际平台档位 1 vs 10 在同一合法局面产生不同动作
  const actionLevel1 = hunanPlugin.bot(view0, legal0, 1);
  const actionLevel10 = hunanPlugin.bot(view0, legal0, 10);
  assert.equal(actionLevel1, discard9p.id);
  assert.equal(actionLevel10, discard5m.id);
  assert.notEqual(actionLevel1, actionLevel10);

  // 策略对象与字符串预设与对应整数档位一致
  assert.equal(hunanPlugin.bot(view0, legal0, { intelligence: 1 }), discard9p.id);
  assert.equal(hunanPlugin.bot(view0, legal0, { level: 1 }), discard9p.id);
  assert.equal(hunanPlugin.bot(view0, legal0, 'easy'), discard9p.id);

  assert.equal(hunanPlugin.bot(view0, legal0, { intelligence: 10 }), discard5m.id);
  assert.equal(hunanPlugin.bot(view0, legal0, { level: 10 }), discard5m.id);
  assert.equal(hunanPlugin.bot(view0, legal0, 'hard'), discard5m.id);
  assert.equal(hunanPlugin.bot(view0, legal0, 'expert'), discard5m.id);

  // 1..10 全档位在同局面上无退化反转，且 6..10 均避开桌面已绝张的 5m 死听
  let switchedToLiveWait = false;
  for (let lvl = 1; lvl <= 10; lvl += 1) {
    const chosen = hunanPlugin.bot(view0, legal0, lvl);
    assert.ok(
      chosen === discard9p.id || chosen === discard5m.id,
      `level ${lvl} should select a valid tenpai discard`,
    );
    if (chosen === discard5m.id) {
      switchedToLiveWait = true;
    } else {
      assert.equal(
        switchedToLiveWait,
        false,
        `level ${lvl} regressed from live wait back to dead wait`,
      );
    }
  }
  assert.equal(switchedToLiveWait, true);

  for (let lvl = 6; lvl <= 10; lvl += 1) {
    assert.equal(hunanPlugin.bot(view0, legal0, lvl), discard5m.id);
    assert.equal(hunanPlugin.bot(view0, legal0, { intelligence: lvl }), discard5m.id);
  }
});

test('variant evaluate() exposes stable variant-specific evaluatorVersion and honest calibrated:false on empty and normal action lists', () => {
  const { view0, legal0, discard5m, discard9p } = setupDeadVsLivePosition();

  // 空合法动作列表（[] 与省略参数）
  const evalEmpty = hunanPlugin.evaluate(view0, []);
  const evalOmitted = hunanPlugin.evaluate(view0);
  assert.equal(typeof evalEmpty.evaluatorVersion, 'string');
  assert.ok(evalEmpty.evaluatorVersion.length > 0);
  assert.equal(evalEmpty.evaluatorVersion, HUNAN_EVALUATOR_VERSION);
  assert.ok(evalEmpty.evaluatorVersion.startsWith('mj-hunan-'));
  assert.notEqual(evalEmpty.evaluatorVersion, hunanPlugin.version);
  assert.ok(!evalEmpty.evaluatorVersion.includes('mahjong-core'));
  assert.equal(evalEmpty.calibrated, false);
  assert.equal(evalEmpty.metric, 'expected_utility');
  assert.equal(evalEmpty.samples, 0);
  assert.deepEqual(evalEmpty.values, {});
  assert.equal(evalEmpty.bestAction, null);
  assert.deepEqual(evalOmitted, evalEmpty);

  // 正常合法动作列表（默认预算、10 档、1 档）
  const evalDefault = hunanPlugin.evaluate(view0, legal0);
  const eval10 = hunanPlugin.evaluate(view0, legal0, { intelligence: 10 });
  const eval1 = hunanPlugin.evaluate(view0, legal0, { intelligence: 1 });

  for (const res of [evalDefault, eval10, eval1]) {
    assert.equal(res.evaluatorVersion, HUNAN_EVALUATOR_VERSION);
    assert.equal(res.evaluatorVersion, evalEmpty.evaluatorVersion);
    assert.equal(res.calibrated, false);
    assert.equal(res.metric, 'expected_utility');
    assert.equal(res.samples, legal0.length);
    for (const act of legal0) {
      const val = res.values[act.id];
      assert.ok(typeof val === 'number' && Number.isFinite(val) && val >= 0 && val <= 1);
    }
  }

  assert.equal(evalDefault.bestAction, discard5m.id);
  assert.equal(eval10.bestAction, discard5m.id);
  assert.equal(eval1.bestAction, discard9p.id);
  assert.notEqual(eval1.bestAction, eval10.bestAction);
});

// ============================================================================
// 8. 真正全程对局（PVE 真人 + 全 Bot 多配置）与同样本确定性复演
// ============================================================================

test('full end-to-end PVE and all-Bot matches reach valid zero-sum outcomes with strict conservation and deterministic replay', () => {
  function runFullMatch({ name, seed, options = {}, mode = 'bots', seatLevels }) {
    let state = hunanPlugin.create({
      seats: 4,
      rng: createSeededRng(seed),
      options,
    });
    const transcript = [];
    let steps = 0;

    while (hunanPlugin.outcome(state) === null) {
      const acting = hunanPlugin.actors(state);
      assert.ok(acting.length > 0, `${name}: non-ended state must have actors`);
      const seat = acting[0];
      const legalActions = hunanPlugin.legal(state, seat);
      assert.ok(legalActions.length > 0, `${name}: actor ${seat} must have legal actions`);

      const view = hunanPlugin.observe(state, seat);
      assert.equal(
        assertNoInformationLeak(view, state, seat).ok,
        true,
        `${name} step ${steps}: private view leaked hidden data`,
      );

      if (steps % 12 === 0) {
        const specView = hunanPlugin.observe(state, null);
        assert.equal(specView.hand, null);
        assert.equal(
          assertNoInformationLeak(specView, state, null).ok,
          true,
          `${name} step ${steps}: spectator view leaked hidden data`,
        );

        const sigs = hunanPlugin.signals(view, legalActions);
        assert.deepEqual(Object.keys(sigs), hunanPlugin.botContract.signals);
        for (const [k, v] of Object.entries(sigs)) {
          assert.equal(Number.isFinite(v), true, `${name}: signal ${k} must be finite`);
        }
      }

      let actionId;
      if (mode === 'pve' && seat === 0) {
        // 模拟 0 号位真人玩家策略：有胡必胡，否则优先打出非红中孤立牌或跳过非必要鸣牌
        const winAct = legalActions.find((a) => a.type === 'tsumo' || a.type === 'ron');
        const nonWildDiscard = legalActions.find(
          (a) => a.type === 'discard' && !a.isWildTile,
        );
        const passAct = legalActions.find((a) => a.type === 'pass');
        actionId = (winAct || nonWildDiscard || passAct || legalActions[0]).id;
      } else {
        actionId = hunanPlugin.bot(view, legalActions, seatLevels[seat]);
      }

      assert.ok(
        legalActions.some((a) => a.id === actionId),
        `${name}: chosen action "${actionId}" is not in legalActions`,
      );

      state = hunanPlugin.apply(state, seat, actionId);
      transcript.push({ seat, actionId });
      steps += 1;

      assert.equal(
        auditTileConservation(state).ok,
        true,
        `${name} step ${steps}: tile conservation failed`,
      );
      assert.equal(
        sumScores(state.players.map((p) => p.score)),
        0,
        `${name} step ${steps}: scores must remain zero-sum`,
      );
      assert.ok(steps < 450, `${name}: exceeded step safety cap`);
    }

    const finalOutcome = hunanPlugin.outcome(state);
    assert.ok(finalOutcome !== null);
    assert.deepEqual(hunanPlugin.actors(state), []);
    assert.equal(finalOutcome.scores.length, 4);
    assert.equal(sumScores(finalOutcome.scores), 0);
    assert.equal(finalOutcome.seatResults.length, 4);
    for (const sr of finalOutcome.seatResults) {
      assert.equal(sr.winDelta + sr.kongDelta, sr.delta);
      assert.equal(sr.score, finalOutcome.scores[sr.seat]);
    }
    assert.equal(
      assertNoInformationLeak(hunanPlugin.observe(state, null), state, null).ok,
      true,
    );

    // 同样本输入确定性重放验证
    let replay = hunanPlugin.create({
      seats: 4,
      rng: createSeededRng(seed),
      options,
    });
    for (const move of transcript) {
      replay = hunanPlugin.apply(replay, move.seat, move.actionId);
    }
    assert.deepEqual(hunanPlugin.outcome(replay), finalOutcome);
    assert.deepEqual(replay, state);

    return { finalOutcome, steps };
  }

  const runs = [
    {
      name: 'PVE 112-tile Red Dragon (Seat 0 human + 1..10 intelligence Bots)',
      seed: 202610,
      mode: 'pve',
      options: { enableRedDragonWild: true, birdCount: 4, birdMode: '159' },
      seatLevels: [null, { intelligence: 1 }, { intelligence: 5 }, { intelligence: 10 }],
    },
    {
      name: 'All-Bot 112-tile Red Dragon default',
      seed: 202611,
      mode: 'bots',
      options: {},
      seatLevels: [1, 4, 7, 10],
    },
    {
      name: 'All-Bot 108-tile no-wild Yueyang Luanjiang',
      seed: 202612,
      mode: 'bots',
      options: { enableRedDragonWild: false, birdCount: 2, birdMode: '159' },
      seatLevels: ['easy', 'normal', 'hard', { intelligence: 9 }],
    },
    {
      name: 'All-Bot 112-tile allowDianPao + seat_mod4 birds',
      seed: 202613,
      mode: 'bots',
      options: { allowDianPao: true, birdCount: 6, birdMode: 'seat_mod4' },
      seatLevels: [{ intelligence: 2 }, { intelligence: 5 }, { intelligence: 8 }, { intelligence: 10 }],
    },
  ];

  for (const cfg of runs) {
    const res = runFullMatch(cfg);
    assert.ok(res.steps >= 1, `${cfg.name} should execute at least 1 step`);
  }
});
