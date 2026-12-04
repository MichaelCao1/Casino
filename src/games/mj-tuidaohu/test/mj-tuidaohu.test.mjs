import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PHASE,
  TILE_CODES_34,
  createSeededRng,
  auditTileConservation,
  assertNoInformationLeak,
  detectSevenPairs,
  countTiles34,
  estimateShanten,
  countVisibleTiles,
  calculateUkeire,
} from '../../mahjong-core/index.mjs';

import {
  createCoreTestHarness,
  createRiichiHookHarness,
  createSichuanHookHarness,
  createChangshaHookHarness,
} from '../../mahjong-core/test/fixtures.mjs';

import mjTuidaohu, {
  GAME_ID,
  GAME_TITLE,
  GAME_VERSION,
  PUBLIC_OPTIONS,
  BOT_CONTRACT,
  MIN_BOT_LEVEL,
  MAX_BOT_LEVEL,
  DEFAULT_BOT_LEVEL,
  EVALUATOR_VERSION,
  normalizeTuidaohuBotProfile,
} from '../index.mjs';

import {
  buildRiggedWallSpec,
  buildSeat0WallSpec,
  SCENARIO_ROB_KONG,
  SCENARIO_TRIPLE_RON,
  SCENARIO_PINGHU_CROSS_VARIANT,
  SCENARIO_BIG_HAND_QINGYISE_RON,
  SCENARIO_DIRECT_KONG_AND_GANGSHANGPAO,
  SCENARIO_FORBID_ROB_CONCEALED_KONG,
  SCENARIO_GUOSHUI_PASS_LOCK,
  SCENARIO_BOT_INTELLIGENCE_SPLIT,
  SCENARIO_DRAW_KONG_REFUND,
} from './fixtures.mjs';

function findDiscardByCode(actions, code) {
  return actions.find((a) => a.type === 'discard' && a.tile?.code === code);
}

function findActionByPrefix(actions, prefix) {
  return actions.find((a) => a.id.startsWith(prefix));
}

function assertZeroSumOutcome(out, initialScore = 0) {
  assert.ok(out !== null, 'Outcome must be non-null');
  assert.equal(out.scores.length, 4);
  assert.equal(out.deltas.length, 4);
  const deltaSum = out.deltas.reduce((a, b) => a + b, 0);
  const scoreSum = out.scores.reduce((a, b) => a + b, 0);
  assert.equal(deltaSum, 0, `Deltas must be zero-sum, got [${out.deltas.join(', ')}]`);
  assert.equal(scoreSum, initialScore * 4, `Scores sum must equal ${initialScore * 4}`);
  assert.ok(Array.isArray(out.seatResults) && out.seatResults.length === 4);
  for (let s = 0; s < 4; s += 1) {
    assert.equal(out.seatResults[s].seat, s);
    assert.equal(out.seatResults[s].totalDelta, out.deltas[s]);
    assert.equal(out.seatResults[s].finalScore, out.scores[s]);
  }
}

// ============================================================================
// 1. 插件契约、安全桌规白名单、botContract、非法输入与 3/5 席拒收
// ============================================================================

test('plugin contract, ruleSummary, publicOptions guard, botContract parity & seat/action guards', () => {
  assert.equal(mjTuidaohu.id, GAME_ID);
  assert.equal(mjTuidaohu.id, 'mj-tuidaohu');
  assert.equal(mjTuidaohu.title, GAME_TITLE);
  assert.equal(mjTuidaohu.minSeats, 4);
  assert.equal(mjTuidaohu.maxSeats, 4);

  // ruleSummary 完整体现在插件元数据与开局观测中
  assert.ok(mjTuidaohu.ruleSummary.region.includes('山西太原'));
  assert.ok(mjTuidaohu.ruleSummary.chowRule.includes('禁止吃牌'));
  assert.ok(mjTuidaohu.ruleSummary.tileSet.includes('136'));
  assert.equal(mjTuidaohu.ruleSummary.sourceUrl, 'https://www.dtgames.cn/gonglue/30.html');

  // publicOptions 安全守卫：严禁开放 wallSpec / seed / deal / dice / tileSet / initialScores
  assert.ok(Array.isArray(mjTuidaohu.publicOptions) && mjTuidaohu.publicOptions.length > 0);
  assert.deepEqual(mjTuidaohu.publicOptions, [...PUBLIC_OPTIONS]);
  for (const forbidden of ['wallSpec', 'seed', 'deal', 'dice', 'tileSet', 'initialScores', 'rng', 'hands']) {
    assert.ok(
      !mjTuidaohu.publicOptions.includes(forbidden),
      `publicOptions must NEVER expose "${forbidden}"`,
    );
  }

  // 3 人与 5 人开局必须抛错
  assert.throws(() => mjTuidaohu.create({ seats: 3, rng: createSeededRng(1) }), /4 seats/);
  assert.throws(() => mjTuidaohu.create({ seats: 5, rng: createSeededRng(1) }), /4 seats/);

  // 非法桌规选项必须拒收
  assert.throws(
    () => mjTuidaohu.create({ seats: 4, rng: createSeededRng(1), options: { winSource: 'bogus' } }),
    /Invalid winSource/,
  );
  assert.throws(
    () => mjTuidaohu.create({ seats: 4, rng: createSeededRng(1), options: { basePoint: 99 } }),
    /Invalid basePoint/,
  );
  assert.throws(
    () => mjTuidaohu.create({ seats: 4, rng: createSeededRng(1), options: { allowRobKong: 'yes' } }),
    /Invalid boolean option/,
  );

  // 开局、JSON 往返、物理牌守恒、非法动作、botContract 与真实 signals 精确对齐
  const s0 = mjTuidaohu.create({ seats: 4, rng: createSeededRng(42) });
  assert.equal(s0.wall.deckSize, 136);
  assert.equal(s0.phase, PHASE.PLAY_TURN);
  assert.deepEqual(mjTuidaohu.actors(s0), [0]);
  assert.equal(auditTileConservation(s0).ok, true);
  assert.deepEqual(s0, JSON.parse(JSON.stringify(s0)));

  // 非法席位 / 非行动席位 / 非法动作 / 不允许的吃牌动作均抛错
  assert.throws(() => mjTuidaohu.apply(s0, 1, 'discard:0'), /not an active actor/i);
  assert.throws(() => mjTuidaohu.apply(s0, -1, 'discard:0'), /Invalid seat/i);
  assert.throws(() => mjTuidaohu.apply(s0, 4, 'discard:0'), /Invalid seat/i);
  assert.throws(() => mjTuidaohu.apply(s0, 0, 'chow:1,2'), /Illegal action/i);
  assert.throws(() => mjTuidaohu.apply(s0, 0, 'riichi:0'), /Illegal action/i);
  assert.throws(() => mjTuidaohu.apply(s0, 0, 'bogus_action'), /Illegal action/i);

  // botContract 与真实 signals 100% 键一致且标签完备
  const view0 = mjTuidaohu.observe(s0, 0);
  const legal0 = mjTuidaohu.legal(s0, 0);
  const sigs0 = mjTuidaohu.signals(view0, legal0);

  assert.deepEqual(
    Object.keys(sigs0).sort(),
    [...mjTuidaohu.botContract.signals].sort(),
    'signals() keys must match botContract.signals exactly',
  );
  for (const key of mjTuidaohu.botContract.signals) {
    assert.equal(Number.isFinite(sigs0[key]), true, `signal "${key}" must be finite`);
    assert.equal(typeof mjTuidaohu.botContract.signalLabels[key], 'string');
    assert.ok(mjTuidaohu.botContract.signalLabels[key].length > 0);
  }
  assert.ok(!mjTuidaohu.botContract.actions.includes('chow'), 'Tuidaohu must not declare chow action');
  assert.ok(!mjTuidaohu.botContract.actions.includes('riichi'), 'Tuidaohu must not declare riichi action');
  for (const actType of mjTuidaohu.botContract.actions) {
    assert.equal(typeof mjTuidaohu.botContract.actionLabels[actType], 'string');
  }

  // 验证 action metadata 真实附加在 legal() 输出中
  const sampleDiscard = legal0.find((a) => a.type === 'discard');
  assert.ok(sampleDiscard);
  assert.equal(sampleDiscard.metadata.ruleAction, 'discard');
  assert.equal(Number.isInteger(sampleDiscard.metadata.postShanten), true);
  assert.equal(typeof sampleDiscard.metadata.leavesTenpai, 'boolean');
  assert.ok(['low', 'medium', 'high'].includes(sampleDiscard.metadata.dangerLevel));

  // 108 张无风简化桌动态反映在 ruleSummary 和 deckSize 中
  const s108 = mjTuidaohu.create({
    seats: 4,
    rng: createSeededRng(42),
    options: { withWindTiles: false, winSource: 'zimo_only' },
  });
  assert.equal(s108.wall.deckSize, 108);
  assert.equal(auditTileConservation(s108).ok, true);
  const view108 = mjTuidaohu.observe(s108, 0);
  assert.ok(view108.ruleSummary.tileSet.includes('108'));
  assert.ok(view108.ruleSummary.winSource.includes('仅限自摸'));
  assert.equal(mjTuidaohu.signals(view108, mjTuidaohu.legal(s108, 0)).dianpaoAllowed, 0);
});

// ============================================================================
// 2. 跨地区规则冲突判例（同一手牌与日麻、长沙、川麻、广东及内部桌规结果不同）
// ============================================================================

test('cross-variant conflict fixtures: same hand diverges across Shanxi Tuidaohu vs Riichi/Changsha/Sichuan/Guangdong and winSource modes', () => {
  // A. 山西太原推倒胡默认桌规（zimo_and_dianpao）：禁吃 + 推倒即胡无门槛
  const tdWall = buildRiggedWallSpec({ ...SCENARIO_PINGHU_CROSS_VARIANT, tileSet: '136' });
  let td = mjTuidaohu.create({ seats: 4, options: { wallSpec: tdWall } });
  td = mjTuidaohu.apply(td, 0, findDiscardByCode(mjTuidaohu.legal(td, 0), '5m').id);

  assert.equal(td.phase, PHASE.CLAIM_WINDOW);
  assert.deepEqual(
    mjTuidaohu.actors(td),
    [3],
    'Seat 1 must NOT be allowed to Chow 5m in Shanxi Tuidaohu; only Seat 3 can Ron',
  );
  const s3Legal = mjTuidaohu.legal(td, 3);
  const ronAction = s3Legal.find((a) => a.id === 'ron');
  assert.ok(ronAction);
  assert.equal(ronAction.metadata.ruleAction, 'win');
  assert.deepEqual(ronAction.metadata.patterns, ['平胡']);
  assert.equal(ronAction.metadata.estimatedGain, 2);

  td = mjTuidaohu.apply(td, 3, 'ron');
  assert.equal(td.phase, PHASE.ENDED);
  const tdOut = mjTuidaohu.outcome(td);
  assert.deepEqual(tdOut.winners, [3]);
  assert.deepEqual(tdOut.scores, [-2, 0, 0, 2]);
  assertZeroSumOutcome(tdOut);
  assert.equal(auditTileConservation(td).ok, true);

  // B. 同一手牌在「仅自摸（zimo_only）」桌规下：普通点炮被禁止，跳过响应窗口直接轮到 Seat 1
  let tdZimoOnly = mjTuidaohu.create({
    seats: 4,
    options: { wallSpec: tdWall, winSource: 'zimo_only' },
  });
  tdZimoOnly = mjTuidaohu.apply(
    tdZimoOnly,
    0,
    findDiscardByCode(mjTuidaohu.legal(tdZimoOnly, 0), '5m').id,
  );
  assert.equal(tdZimoOnly.phase, PHASE.PLAY_TURN);
  assert.equal(tdZimoOnly.currentSeat, 1);

  // C. 同一手牌在「平胡限自摸、大牌可点炮（big_hand_dianpao）」下：平胡点炮同样被拒
  let tdBigOnly = mjTuidaohu.create({
    seats: 4,
    options: { wallSpec: tdWall, winSource: 'big_hand_dianpao' },
  });
  tdBigOnly = mjTuidaohu.apply(
    tdBigOnly,
    0,
    findDiscardByCode(mjTuidaohu.legal(tdBigOnly, 0), '5m').id,
  );
  assert.equal(tdBigOnly.phase, PHASE.PLAY_TURN);
  assert.equal(tdBigOnly.currentSeat, 1);

  // D. 同一手牌在立直麻将（Riichi）：Seat 1 允许吃牌，Seat 3 因无役禁止荣和！
  const riichi = createRiichiHookHarness();
  const riichiWall = buildRiggedWallSpec({
    ...SCENARIO_PINGHU_CROSS_VARIANT,
    tileSet: '136_aka3',
    deadWallSize: 14,
  });
  let rState = riichi.create({ seats: 4, options: { wallSpec: riichiWall } });
  rState = riichi.apply(rState, 0, findDiscardByCode(riichi.legal(rState, 0), '5m').id);
  assert.equal(rState.phase, PHASE.CLAIM_WINDOW);
  assert.deepEqual(riichi.actors(rState), [1], 'In Riichi, Seat 1 can Chow while Seat 3 is blocked by 无役');
  assert.ok(riichi.legal(rState, 1).some((a) => a.type === 'chow'));

  // E. 同一手牌在长沙麻将（108 张）：Seat 1 允许吃牌，Seat 3 因 1m1m 非二五八将禁止平胡！
  const changsha = createChangshaHookHarness();
  const wall108 = buildRiggedWallSpec({ ...SCENARIO_PINGHU_CROSS_VARIANT, tileSet: '108' });
  let csState = changsha.create({
    seats: 4,
    options: { wallSpec: wall108, enableOpeningHu: false },
  });
  csState = changsha.apply(csState, 0, findDiscardByCode(changsha.legal(csState, 0), '5m').id);
  assert.equal(csState.phase, PHASE.CLAIM_WINDOW);
  assert.deepEqual(
    changsha.actors(csState),
    [1],
    'In Changsha, Seat 1 can Chow while Seat 3 is rejected for non-258 pair',
  );
  assert.ok(changsha.legal(csState, 1).some((a) => a.type === 'chow'));

  // F. 同一手牌在四川麻将（108 张定缺）：三门数牌全在手，无论缺哪一门均不可胡！
  const sichuan = createSichuanHookHarness();
  let scState = sichuan.create({
    seats: 4,
    options: { wallSpec: wall108, swapThree: false, dingQue: true },
  });
  scState = sichuan.apply(scState, 0, 'void:s');
  scState = sichuan.apply(scState, 1, 'void:m');
  scState = sichuan.apply(scState, 2, 'void:p');
  scState = sichuan.apply(scState, 3, 'void:p');
  scState = sichuan.apply(scState, 0, findDiscardByCode(sichuan.legal(scState, 0), '5m').id);
  assert.equal(scState.phase, PHASE.PLAY_TURN, 'In Sichuan, Seat 3 holding void suit cannot Ron');

  // G. 同一手牌对比广东 3 番起胡门槛：无番鸡胡在 3 番门槛下不可胡，在山西推倒胡可胡
  const gd3Fan = createCoreTestHarness({
    id: 'test-gd-3fan-compare',
    tileSet: '136',
    hooks: {
      validateWin() {
        return { ok: false, reason: '未达3番起胡门槛' };
      },
    },
  });
  let gdState = gd3Fan.create({ seats: 4, options: { wallSpec: tdWall } });
  gdState = gd3Fan.apply(gdState, 0, findDiscardByCode(gd3Fan.legal(gdState, 0), '5m').id);
  assert.ok(!gd3Fan.actors(gdState).includes(3), '3-fan min gate blocks chicken hand Ron');
});

test('big_hand_dianpao allows pure-suit (清一色 ×3) Ron and switches shooter_only vs shooter_pays_all zero-sum payout', () => {
  const wallSpec = buildRiggedWallSpec(SCENARIO_BIG_HAND_QINGYISE_RON);

  // 模式 1：平胡限自摸大牌可点炮 + 放炮单出（dealerDouble=true，0号位庄放炮给3号位闲清一色 ×3 → ±6）
  let stSingle = mjTuidaohu.create({
    seats: 4,
    options: { wallSpec, winSource: 'big_hand_dianpao', dianpaoPayMode: 'shooter_only' },
  });
  stSingle = mjTuidaohu.apply(stSingle, 0, findDiscardByCode(mjTuidaohu.legal(stSingle, 0), '5m').id);
  assert.equal(stSingle.phase, PHASE.CLAIM_WINDOW);
  assert.deepEqual(mjTuidaohu.actors(stSingle), [3]);
  stSingle = mjTuidaohu.apply(stSingle, 3, 'ron');
  const outSingle = mjTuidaohu.outcome(stSingle);
  assert.deepEqual(outSingle.winners, [3]);
  assert.deepEqual(outSingle.scores, [-6, 0, 0, 6]);
  assert.deepEqual(outSingle.seatResults[3].patterns, ['清一色']);
  assert.equal(outSingle.seatResults[3].patternMultiplier, 3);
  assertZeroSumOutcome(outSingle);

  // 模式 2：点炮包三家（3号位闲赢清一色 ×3：0号庄份 6 + 1号闲份 3 + 2号闲份 3 = 12，全由放炮者0号位包赔）
  let stAll = mjTuidaohu.create({
    seats: 4,
    options: { wallSpec, winSource: 'big_hand_dianpao', dianpaoPayMode: 'shooter_pays_all' },
  });
  stAll = mjTuidaohu.apply(stAll, 0, findDiscardByCode(mjTuidaohu.legal(stAll, 0), '5m').id);
  stAll = mjTuidaohu.apply(stAll, 3, 'ron');
  const outAll = mjTuidaohu.outcome(stAll);
  assert.deepEqual(outAll.scores, [-12, 0, 0, 12]);
  assertZeroSumOutcome(outAll);
});

// ============================================================================
// 3. 山西太原推倒胡专属牌型倍率表（1/3/6/9 体系与真假一条龙/豪华七对/十三幺）
// ============================================================================

test('Shanxi 1/3/6/9 pattern multipliers: true vs false 一条龙, 清龙, 七小对, 豪华七小对 (vs Riichi strict), 清豪华七对 & 十三幺', () => {
  const cases = [
    {
      name: '真一条龙 (×3，庄自摸含带庄 ×2 → 每家 12，共 +36)',
      hand: ['1m', '2m', '3m', '4m', '6m', '7m', '8m', '9m', '2p', '3p', '4p', '5z', '5z'],
      draw: '5m',
      options: { dealerDouble: true, basePoint: 1 },
      expectedPatterns: ['一条龙'],
      expectedMult: 3,
      expectedScores: [36, -12, -12, -12],
    },
    {
      name: '假一条龙（凑齐 1-9 万但拆为 123/345/678/999，仅平胡 ×1）',
      hand: ['1m', '2m', '3m', '3m', '4m', '5m', '6m', '7m', '8m', '9m', '9m', '9m', '5p'],
      draw: '5p',
      options: { dealerDouble: true, basePoint: 1 },
      expectedPatterns: ['平胡'],
      expectedMult: 1,
      expectedScores: [12, -4, -4, -4],
    },
    {
      name: '清一色 + 一条龙（清龙 ×9，平庄自摸每家 18，共 +54）',
      hand: ['1m', '2m', '3m', '4m', '6m', '7m', '8m', '9m', '2m', '3m', '4m', '9m', '9m'],
      draw: '5m',
      options: { dealerDouble: false, basePoint: 1 },
      expectedPatterns: ['清一色', '一条龙'],
      expectedMult: 9,
      expectedScores: [54, -18, -18, -18],
    },
    {
      name: '七小对 (×3，平庄自摸底分 2 → 每家 12，共 +36)',
      hand: ['1m', '1m', '3m', '3m', '5p', '5p', '7p', '7p', '2s', '2s', '8s', '8s', '1z'],
      draw: '1z',
      options: { dealerDouble: false, basePoint: 2 },
      expectedPatterns: ['七小对'],
      expectedMult: 3,
      expectedScores: [36, -12, -12, -12],
    },
    {
      name: '豪华七小对 (×6，含 4 张 1m；冲突对比：日麻严格七对子判不成立)',
      hand: ['1m', '1m', '1m', '1m', '3m', '3m', '5p', '5p', '7p', '7p', '2s', '2s', '8s'],
      draw: '8s',
      options: { dealerDouble: false, basePoint: 1 },
      expectedPatterns: ['豪华七小对'],
      expectedMult: 6,
      expectedScores: [36, -12, -12, -12],
    },
    {
      name: '清一色豪华七小对 (×18，平庄自摸每家 36，共 +108)',
      hand: ['1m', '1m', '1m', '1m', '2m', '2m', '4m', '4m', '6m', '6m', '8m', '8m', '9m'],
      draw: '9m',
      options: { dealerDouble: false, basePoint: 1 },
      expectedPatterns: ['清一色', '豪华七小对'],
      expectedMult: 18,
      expectedScores: [108, -36, -36, -36],
    },
    {
      name: '十三幺 (×9，136 张带风箭，平庄自摸每家 18，共 +54)',
      hand: ['1m', '9m', '1p', '9p', '1s', '9s', '1z', '2z', '3z', '4z', '5z', '6z', '7z'],
      draw: '7z',
      options: { dealerDouble: false, basePoint: 1 },
      expectedPatterns: ['十三幺'],
      expectedMult: 9,
      expectedScores: [54, -18, -18, -18],
    },
  ];

  for (const c of cases) {
    const wallSpec = buildSeat0WallSpec({
      tileSet: '136',
      seat0Hand: c.hand,
      dealerDraw: c.draw,
    });
    let st = mjTuidaohu.create({ seats: 4, options: { ...c.options, wallSpec } });
    const tsumoAct = mjTuidaohu.legal(st, 0).find((a) => a.id === 'tsumo');
    assert.ok(tsumoAct, `${c.name}: must offer tsumo`);
    assert.deepEqual(tsumoAct.metadata.patterns, c.expectedPatterns, `${c.name}: metadata patterns`);
    assert.equal(tsumoAct.metadata.patternMultiplier, c.expectedMult, `${c.name}: metadata multiplier`);

    st = mjTuidaohu.apply(st, 0, 'tsumo');
    const out = mjTuidaohu.outcome(st);
    assert.deepEqual(out.winners, [0], c.name);
    assert.deepEqual(out.scores, c.expectedScores, `${c.name}: exact zero-sum scores`);
    assert.deepEqual(out.seatResults[0].patterns, c.expectedPatterns, c.name);
    assertZeroSumOutcome(out);
    assert.equal(auditTileConservation(st).ok, true);
  }

  // 显式核验豪华七小对在日麻 strictDistinctPairs=true 下不成立的规则差异
  const quadHand = ['1m', '1m', '1m', '1m', '3m', '3m', '5p', '5p', '7p', '7p', '2s', '2s', '8s', '8s'];
  assert.equal(
    detectSevenPairs(countTiles34(quadHand).counts, 0, { strictDistinctPairs: true }),
    null,
    'Riichi strict seven pairs must reject 4-of-a-kind',
  );
});

// ============================================================================
// 4. 真实开杠分（暗杠/直杠/补杠）、杠上开花、杠上炮与荒庄退杠
// ============================================================================

test('concealed kong (暗杠 +6/-2/-2/-2) + 杠上开花 (×2) and direct kong (直杠 +3/-3) + 杠上炮 (×2)', () => {
  // 4A. 暗杠 + 杠上开花
  const gkWall = buildSeat0WallSpec({
    tileSet: '136',
    seat0Hand: ['1z', '1z', '1z', '1m', '2m', '3m', '4m', '6m', '2p', '3p', '4p', '9s', '9s'],
    dealerDraw: '1z',
    tailDraws: ['5m'],
  });
  let gk = mjTuidaohu.create({ seats: 4, options: { wallSpec: gkWall, dealerDouble: true, basePoint: 1 } });
  const ankanAct = mjTuidaohu.legal(gk, 0).find((a) => a.id === 'ankan:1z');
  assert.ok(ankanAct);
  assert.equal(ankanAct.metadata.kongCategory, 'concealed_kong');
  assert.equal(ankanAct.metadata.kongImmediateGain, 6);
  assert.equal(ankanAct.metadata.canBeRobbed, false);

  gk = mjTuidaohu.apply(gk, 0, 'ankan:1z');
  // 暗杠即时入账：[+6, -2, -2, -2]
  assert.deepEqual(gk.players.map((p) => p.score), [6, -2, -2, -2]);
  assert.equal(mjTuidaohu.signals(mjTuidaohu.observe(gk, 0), mjTuidaohu.legal(gk, 0)).kongScoreNet, 6);

  // 补摸 5m 后杠上开花自摸（平胡 ×1，杠上开花 ×2，自摸 ×2，庄家 ×2 → 每家 8，共 +24）
  const gkTsumo = mjTuidaohu.legal(gk, 0).find((a) => a.id === 'tsumo');
  assert.ok(gkTsumo);
  assert.equal(gkTsumo.metadata.totalMultiplier, 2);
  gk = mjTuidaohu.apply(gk, 0, 'tsumo');
  const gkOut = mjTuidaohu.outcome(gk);
  assert.deepEqual(gkOut.scores, [30, -10, -10, -10]);
  assert.equal(gkOut.seatResults[0].kongScoreDelta, 6);
  assert.equal(gkOut.seatResults[0].winScoreDelta, 24);
  assert.ok(gkOut.reason.includes('杠上开花'));
  assertZeroSumOutcome(gkOut);
  assert.equal(auditTileConservation(gk).ok, true);

  // 4B. 直杠点杠（点杠者 Seat 0 -3，Seat 1 +3）+ 补摸打出 5m 被 Seat 2 杠上炮（一条龙 ×3 × 杠上炮 ×2 = ×6）
  const gpWall = buildRiggedWallSpec(SCENARIO_DIRECT_KONG_AND_GANGSHANGPAO);
  let gp = mjTuidaohu.create({ seats: 4, options: { wallSpec: gpWall, dealerDouble: true, basePoint: 1 } });
  gp = mjTuidaohu.apply(gp, 0, findDiscardByCode(mjTuidaohu.legal(gp, 0), '7z').id);
  assert.equal(gp.phase, PHASE.CLAIM_WINDOW);
  const kongAct = mjTuidaohu.legal(gp, 1).find((a) => a.id === 'kong');
  assert.ok(kongAct);
  assert.equal(kongAct.metadata.kongCategory, 'direct_kong');
  assert.equal(kongAct.metadata.kongImmediateGain, 3);

  gp = mjTuidaohu.apply(gp, 1, 'kong');
  assert.deepEqual(gp.players.map((p) => p.score), [-3, 3, 0, 0]);
  gp = mjTuidaohu.apply(gp, 1, findDiscardByCode(mjTuidaohu.legal(gp, 1), '5m').id);
  assert.equal(gp.phase, PHASE.CLAIM_WINDOW);
  assert.deepEqual(mjTuidaohu.actors(gp), [2]);
  gp = mjTuidaohu.apply(gp, 2, 'ron');

  const gpOut = mjTuidaohu.outcome(gp);
  assert.deepEqual(gpOut.winners, [2]);
  assert.deepEqual(gpOut.scores, [-3, -3, 6, 0]);
  assert.equal(gpOut.seatResults[1].kongScoreDelta, 3);
  assert.equal(gpOut.seatResults[1].winScoreDelta, -6);
  assert.equal(gpOut.seatResults[2].winScoreDelta, 6);
  assert.ok(gpOut.reason.includes('杠上炮'));
  assertZeroSumOutcome(gpOut);
  assert.equal(auditTileConservation(gp).ok, true);
});

test('exhaustive draw kong refund rule: 荒庄退杠 (default true) zeroes kong scores vs false preserves kong scores', () => {
  const wallSpec = buildSeat0WallSpec(SCENARIO_DRAW_KONG_REFUND);

  const playToDrawAfterAnkan = (kongRefundOnDraw) => {
    let st = mjTuidaohu.create({
      seats: 4,
      options: { wallSpec, winSource: 'zimo_only', kongRefundOnDraw },
    });
    // Seat 0 先开暗杠 1z（即时 +6 / -2 / -2 / -2）
    st = mjTuidaohu.apply(st, 0, 'ankan:1z');
    assert.deepEqual(st.players.map((p) => p.score), [6, -2, -2, -2]);

    // 全桌合法摸切 / 过，推进到牌墙摸空荒牌流局
    let guard = 0;
    while (mjTuidaohu.outcome(st) === null) {
      const seat = mjTuidaohu.actors(st)[0];
      const legal = mjTuidaohu.legal(st, seat);
      const passAct = legal.find((a) => a.id === 'pass');
      const tsumogiri = legal.find((a) => a.type === 'discard' && a.isTsumogiri);
      const anyDiscard = legal.find((a) => a.type === 'discard');
      const pick = passAct || tsumogiri || anyDiscard || legal[0];
      st = mjTuidaohu.apply(st, seat, pick.id);
      guard += 1;
      assert.ok(guard < 600, 'Exhaustive draw loop safety guard');
    }
    assert.equal(auditTileConservation(st).ok, true);
    return st;
  };

  // 默认荒庄退杠：流局后全场回归 [0, 0, 0, 0]
  const refundedState = playToDrawAfterAnkan(true);
  const refundedOut = mjTuidaohu.outcome(refundedState);
  assert.equal(refundedState.settlement.kind, 'exhaustive_draw');
  assert.deepEqual(refundedOut.winners, []);
  assert.deepEqual(refundedOut.scores, [0, 0, 0, 0]);
  assert.equal(refundedOut.seatResults[0].kongScoreDelta, 6);
  assert.equal(refundedOut.seatResults[0].kongRefundDelta, -6);
  assert.equal(refundedOut.seatResults[0].totalDelta, 0);
  assertZeroSumOutcome(refundedOut);

  // 关闭荒庄退杠：保留已落袋暗杠分 [+6, -2, -2, -2]
  const keptState = playToDrawAfterAnkan(false);
  const keptOut = mjTuidaohu.outcome(keptState);
  assert.equal(keptState.settlement.kind, 'exhaustive_draw');
  assert.deepEqual(keptOut.winners, []);
  assert.deepEqual(keptOut.scores, [6, -2, -2, -2]);
  assert.equal(keptOut.seatResults[0].kongRefundDelta, 0);
  assert.equal(keptOut.seatResults[0].totalDelta, 6);
  assertZeroSumOutcome(keptOut);
});

// ============================================================================
// 5. 抢补杠胡（包三家 + 补杠作废）、关闭抢杠负例、暗杠禁抢负例、过水不胡与一炮多响
// ============================================================================

test('rob added kong (抢补杠包三家 + 补杠作废 even under zimo_only) & negative cases (allowRobKong=false and concealed kong)', () => {
  const robWall = buildRiggedWallSpec(SCENARIO_ROB_KONG);

  const reachBeforeKakan = (options) => {
    let st = mjTuidaohu.create({ seats: 4, options: { wallSpec: robWall, ...options } });
    st = mjTuidaohu.apply(st, 0, findDiscardByCode(mjTuidaohu.legal(st, 0), '8s').id);
    st = mjTuidaohu.apply(st, 1, findActionByPrefix(mjTuidaohu.legal(st, 1), 'pong:').id);
    st = mjTuidaohu.apply(st, 1, findDiscardByCode(mjTuidaohu.legal(st, 1), '4z').id);
    st = mjTuidaohu.apply(st, 2, findDiscardByCode(mjTuidaohu.legal(st, 2), '3z').id);
    st = mjTuidaohu.apply(st, 3, findDiscardByCode(mjTuidaohu.legal(st, 3), '2z').id);
    st = mjTuidaohu.apply(st, 0, findDiscardByCode(mjTuidaohu.legal(st, 0), '4z').id);
    return st;
  };

  // 5A. 正例：开启抢杠（且在 zimo_only 模式下依然允许抢补杠胡！），被抢杠者包三家且补杠作废无杠分
  let robSt = reachBeforeKakan({ winSource: 'zimo_only', allowRobKong: true, dealerDouble: true });
  const kakanAct = findActionByPrefix(mjTuidaohu.legal(robSt, 1), 'kakan:');
  assert.ok(kakanAct);
  assert.equal(kakanAct.metadata.canBeRobbed, true);
  robSt = mjTuidaohu.apply(robSt, 1, kakanAct.id);

  assert.equal(robSt.phase, PHASE.ROB_KONG_WINDOW);
  assert.deepEqual(mjTuidaohu.actors(robSt), [2]);
  const s2View = mjTuidaohu.observe(robSt, 2);
  const s2Legal = mjTuidaohu.legal(robSt, 2);
  assert.equal(mjTuidaohu.signals(s2View, s2Legal).canRobKong, 1);
  const robWinAct = s2Legal.find((a) => a.id === 'ron');
  assert.ok(robWinAct && robWinAct.isRobKong);
  assert.equal(robWinAct.metadata.paysAllThree, true);
  assert.equal(robWinAct.metadata.estimatedGain, 8);

  robSt = mjTuidaohu.apply(robSt, 2, 'ron');
  const robOut = mjTuidaohu.outcome(robSt);
  assert.deepEqual(robOut.winners, [2]);
  // 补杠被抢作废无杠分；Seat 1 包三家支付 4(庄0)+2(闲1)+2(闲3)=8 分给 Seat 2
  assert.deepEqual(robOut.scores, [0, -8, 8, 0]);
  assert.equal(robOut.seatResults[1].role, 'robbed_kong');
  assert.equal(robOut.seatResults[1].kongScoreDelta, 0);
  assertZeroSumOutcome(robOut);
  assert.equal(auditTileConservation(robSt).ok, true);

  // 5B. 负例 1：桌规关闭抢杠（allowRobKong: false）→ 补杠不被抢，直接完成补杠并收三家各 1 底分！
  let noRobSt = reachBeforeKakan({ allowRobKong: false, basePoint: 1 });
  const kakanSafe = findActionByPrefix(mjTuidaohu.legal(noRobSt, 1), 'kakan:');
  assert.equal(kakanSafe.metadata.canBeRobbed, false);
  noRobSt = mjTuidaohu.apply(noRobSt, 1, kakanSafe.id);
  assert.equal(noRobSt.phase, PHASE.PLAY_TURN, 'Kakan must complete immediately when allowRobKong=false');
  assert.equal(noRobSt.currentSeat, 1);
  assert.deepEqual(noRobSt.players.map((p) => p.score), [-1, 3, -1, -1]);
  assert.equal(auditTileConservation(noRobSt).ok, true);

  // 5C. 负例 2：暗杠严禁抢杠（即使 Seat 1 听十三幺 7z），并与日麻国士抢暗杠形成鲜明规则冲突！
  const ankanWall = buildRiggedWallSpec(SCENARIO_FORBID_ROB_CONCEALED_KONG);
  let tdAnkan = mjTuidaohu.create({ seats: 4, options: { wallSpec: ankanWall, allowRobKong: true } });
  tdAnkan = mjTuidaohu.apply(tdAnkan, 0, 'ankan:7z');
  assert.equal(
    tdAnkan.phase,
    PHASE.PLAY_TURN,
    'Shanxi Tuidaohu forbids robbing concealed kong even for Thirteen Orphans',
  );
  assert.deepEqual(tdAnkan.players.map((p) => p.score), [6, -2, -2, -2]);
  assert.equal(auditTileConservation(tdAnkan).ok, true);

  const riichi = createRiichiHookHarness();
  const riichiAnkanWall = buildRiggedWallSpec({
    ...SCENARIO_FORBID_ROB_CONCEALED_KONG,
    tileSet: '136_aka3',
    deadWallSize: 14,
  });
  let rAnkan = riichi.create({ seats: 4, options: { wallSpec: riichiAnkanWall } });
  rAnkan = riichi.apply(rAnkan, 0, 'ankan:7z');
  assert.equal(rAnkan.phase, PHASE.ROB_KONG_WINDOW, 'Riichi allows Kokushi Musou to rob concealed kong');
  assert.deepEqual(riichi.actors(rAnkan), [1]);
});

test('same-turn pass lock (过水不胡) blocks repeat Ron until own draw, while allowing Tsumo; multi-win all vs head_bump', () => {
  // A. 过水不胡锁定与自摸解封
  const gsWall = buildRiggedWallSpec(SCENARIO_GUOSHUI_PASS_LOCK);
  let gs = mjTuidaohu.create({ seats: 4, options: { wallSpec: gsWall, dealerDouble: true } });
  gs = mjTuidaohu.apply(gs, 0, findDiscardByCode(mjTuidaohu.legal(gs, 0), '5m').id);
  assert.equal(gs.phase, PHASE.CLAIM_WINDOW);
  assert.deepEqual(mjTuidaohu.actors(gs), [3]);
  const passAct = mjTuidaohu.legal(gs, 3).find((a) => a.id === 'pass');
  assert.equal(passAct.metadata.triggersPassLock, true);

  // Seat 3 弃胡 → 触发同巡过水锁定
  gs = mjTuidaohu.apply(gs, 3, 'pass');
  assert.equal(gs.players[3].tempFuriten, true);
  assert.equal(mjTuidaohu.signals(mjTuidaohu.observe(gs, 3), []).isPassLocked, 1);

  // Seat 1 同巡打出另一张 5m → Seat 3 因过水不胡被锁定，无法点炮，直接进入 Seat 2！
  gs = mjTuidaohu.apply(gs, 1, findDiscardByCode(mjTuidaohu.legal(gs, 1), '5m').id);
  assert.equal(gs.phase, PHASE.PLAY_TURN, 'Pass-locked seat must be blocked from Ron in same turn');
  assert.equal(gs.currentSeat, 2);

  // Seat 2 打出 1z → 轮到 Seat 3 自己摸到 5m → 解除过水锁并自摸一条龙 (×3)
  gs = mjTuidaohu.apply(gs, 2, findDiscardByCode(mjTuidaohu.legal(gs, 2), '1z').id);
  assert.equal(gs.currentSeat, 3);
  assert.equal(gs.players[3].tempFuriten, false);
  assert.ok(mjTuidaohu.legal(gs, 3).some((a) => a.id === 'tsumo'));
  gs = mjTuidaohu.apply(gs, 3, 'tsumo');
  const gsOut = mjTuidaohu.outcome(gs);
  assert.deepEqual(gsOut.winners, [3]);
  // Seat 3（闲）自摸一条龙 ×3：0(庄)付 12，1(闲)付 6，2(闲)付 6 → [-12, -6, -6, +24]
  assert.deepEqual(gsOut.scores, [-12, -6, -6, 24]);
  assertZeroSumOutcome(gsOut);

  // B. 一炮多响 vs 头跳截胡
  const trWall = buildRiggedWallSpec(SCENARIO_TRIPLE_RON);

  let stAll = mjTuidaohu.create({ seats: 4, options: { wallSpec: trWall, multiWinMode: 'all' } });
  stAll = mjTuidaohu.apply(stAll, 0, findDiscardByCode(mjTuidaohu.legal(stAll, 0), '5m').id);
  assert.deepEqual(mjTuidaohu.actors(stAll).sort(), [1, 2, 3]);
  stAll = mjTuidaohu.apply(stAll, 3, 'ron');
  stAll = mjTuidaohu.apply(stAll, 1, 'ron');
  stAll = mjTuidaohu.apply(stAll, 2, 'ron');
  const outAll = mjTuidaohu.outcome(stAll);
  assert.deepEqual(outAll.winners, [1, 2, 3]);
  // Seat 1 一条龙(×3×庄2=6)，Seat 2/3 平胡(×1×庄2=2) → [-10, +6, +2, +2]
  assert.deepEqual(outAll.scores, [-10, 6, 2, 2]);
  assertZeroSumOutcome(outAll);

  let stHead = mjTuidaohu.create({ seats: 4, options: { wallSpec: trWall, multiWinMode: 'head_bump' } });
  stHead = mjTuidaohu.apply(stHead, 0, findDiscardByCode(mjTuidaohu.legal(stHead, 0), '5m').id);
  stHead = mjTuidaohu.apply(stHead, 2, 'ron');
  assert.equal(stHead.phase, PHASE.CLAIM_WINDOW, 'Head bump must wait for closer seat 1');
  stHead = mjTuidaohu.apply(stHead, 1, 'ron');
  const outHead = mjTuidaohu.outcome(stHead);
  assert.deepEqual(outHead.winners, [1]);
  assert.deepEqual(outHead.scores, [-6, 6, 0, 0]);
  assertZeroSumOutcome(outHead);
});

// ============================================================================
// 6. 旁观隐藏手牌、隐私隔离、整数 1..10 档位单调预算映射、可见牌进张与未校准估值版本
// ============================================================================

test('spectator & seat observation hide all private hands/wall, integer 1..10 levels map monotonically to search budgets & diverge on real position, and evaluate returns variant version + uncalibrated flag', () => {
  const splitWall = buildRiggedWallSpec(SCENARIO_BOT_INTELLIGENCE_SPLIT);
  let st = mjTuidaohu.create({ seats: 4, options: { wallSpec: splitWall } });

  // 验证旁观视角 (seat=null) 及全部 4 席零泄露
  for (const viewer of [0, 1, 2, 3, null]) {
    const view = mjTuidaohu.observe(st, viewer);
    assert.deepEqual(view, JSON.parse(JSON.stringify(view)));
    const leak = assertNoInformationLeak(view, st, viewer);
    assert.equal(leak.ok, true, `Leak for viewer=${viewer}: ${leak.issues.join('; ')}`);
    if (viewer === null) {
      assert.equal(view.hand, null);
      assert.equal(view.drawnTile, null);
      for (const p of view.players) {
        assert.equal(p.hand, null);
        assert.equal(p.drawnTile, null);
      }
    } else {
      assert.ok(Array.isArray(view.hand));
      for (const p of view.players) {
        if (p.seat !== viewer) {
          assert.equal(p.hand, null);
          assert.equal(p.drawnTile, null);
        }
      }
    }
  }

  // 推进一巡让公开弃牌河出现 3 张 4s，再轮到 Seat 0 摸 3s 面对 5s(5进张两面听) vs 2s(1进张嵌张听) vs 3s(退回1向听)
  st = mjTuidaohu.apply(st, 0, findDiscardByCode(mjTuidaohu.legal(st, 0), '1z').id);
  st = mjTuidaohu.apply(st, 1, findDiscardByCode(mjTuidaohu.legal(st, 1), '4s').id);
  st = mjTuidaohu.apply(st, 2, findDiscardByCode(mjTuidaohu.legal(st, 2), '4s').id);
  st = mjTuidaohu.apply(st, 3, findDiscardByCode(mjTuidaohu.legal(st, 3), '4s').id);

  assert.equal(st.phase, PHASE.PLAY_TURN);
  assert.equal(st.currentSeat, 0);

  const view0 = mjTuidaohu.observe(st, 0);
  const legal0 = mjTuidaohu.legal(st, 0);
  assert.equal(assertNoInformationLeak(view0, st, 0).ok, true);

  // 基于本席脱敏可见牌精确验证 5s / 2s / 3s 三个候选的向听与有效进张
  const concealed0 = [...view0.hand, view0.drawnTile];
  const visible0 = countVisibleTiles(view0);
  const shantenOpts = {
    allowSevenPairs: true,
    strictSevenPairs: false,
    allowThirteenOrphans: true,
    wildCodes: [],
    allowedCodes: TILE_CODES_34,
  };
  const act5s = findDiscardByCode(legal0, '5s');
  const act2s = findDiscardByCode(legal0, '2s');
  const act3s = findDiscardByCode(legal0, '3s');
  assert.ok(act5s && act2s && act3s, '5s, 2s, 3s must all be legal discards');

  const rem5s = concealed0.filter((t) => t.id !== act5s.tile.id);
  const rem2s = concealed0.filter((t) => t.id !== act2s.tile.id);
  const rem3s = concealed0.filter((t) => t.id !== act3s.tile.id);

  assert.equal(estimateShanten(rem5s, 0, shantenOpts), 0, 'Discarding 5s keeps 0-shanten tenpai');
  assert.equal(estimateShanten(rem2s, 0, shantenOpts), 0, 'Discarding 2s keeps 0-shanten tenpai');
  assert.equal(estimateShanten(rem3s, 0, shantenOpts), 1, 'Discarding 3s breaks tenpai back to 1-shanten');

  const uke5s = calculateUkeire(rem5s, 0, visible0, shantenOpts);
  const uke2s = calculateUkeire(rem2s, 0, visible0, shantenOpts);
  const uke3s = calculateUkeire(rem3s, 0, visible0, shantenOpts);
  assert.equal(uke5s.totalRemaining, 5, 'Visible-tile ukeire after discarding 5s is 5 (4x 1s + 1x 4s)');
  assert.equal(uke2s.totalRemaining, 1, 'Visible-tile ukeire after discarding 2s is 1 (1x 4s)');
  assert.ok(
    uke3s.totalRemaining >= 18 && uke3s.totalRemaining > uke5s.totalRemaining,
    `1-shanten raw ukeire after discarding 3s (${uke3s.totalRemaining}) exceeds 5-out tenpai count, yet represents 0 immediate winning tiles`,
  );

  // 校验整数 1..10 严格单调（1 最低、10 最高，3 < 4，5 < 6，每一级搜索与行为预算均单调）
  assert.equal(MIN_BOT_LEVEL, 1);
  assert.equal(MAX_BOT_LEVEL, 10);
  assert.equal(DEFAULT_BOT_LEVEL, 6);
  const profiles = [];
  for (let lvl = MIN_BOT_LEVEL; lvl <= MAX_BOT_LEVEL; lvl += 1) {
    const pDirect = normalizeTuidaohuBotProfile(lvl);
    const pIntel = normalizeTuidaohuBotProfile({ intelligence: lvl });
    const pStrategy = normalizeTuidaohuBotProfile({ strategy: { intelligence: lvl } });
    const pLevelObj = normalizeTuidaohuBotProfile({ level: lvl });
    assert.deepEqual(pIntel, pDirect);
    assert.deepEqual(pStrategy, pDirect);
    assert.deepEqual(pLevelObj, pDirect);
    assert.equal(pDirect.level, lvl);
    assert.equal(pDirect.intelligence, lvl);
    profiles.push(pDirect);
  }
  assert.equal(profiles[0].strengthRatio, 0);
  assert.equal(profiles[0].useUkeire, false);
  assert.equal(profiles[9].strengthRatio, 1);
  assert.equal(profiles[9].useUkeire, true);
  assert.equal(profiles[9].searchBudget.lookaheadDepth, 2);

  for (let i = 0; i < profiles.length - 1; i += 1) {
    const lo = profiles[i];
    const hi = profiles[i + 1];
    assert.ok(lo.strengthRatio < hi.strengthRatio, `L${lo.level} < L${hi.level} strengthRatio`);
    assert.ok(lo.searchBudget.evalBudget < hi.searchBudget.evalBudget, `L${lo.level} < L${hi.level} evalBudget`);
    assert.ok(lo.searchBudget.maxCandidates <= hi.searchBudget.maxCandidates);
    assert.ok(lo.searchBudget.ukeireCandidates <= hi.searchBudget.ukeireCandidates);
    assert.ok(lo.searchBudget.lookaheadDepth <= hi.searchBudget.lookaheadDepth);
    assert.ok(lo.searchBudget.lookaheadCandidates <= hi.searchBudget.lookaheadCandidates);
    assert.ok(lo.searchBudget.lookaheadDrawBranches <= hi.searchBudget.lookaheadDrawBranches);
    assert.ok(lo.shantenWeight < hi.shantenWeight, `L${lo.level} < L${hi.level} shantenWeight`);
    assert.ok(lo.ukeireWeight <= hi.ukeireWeight, `L${lo.level} <= L${hi.level} ukeireWeight`);
    assert.ok(lo.bigHandFocus < hi.bigHandFocus, `L${lo.level} < L${hi.level} bigHandFocus`);
    assert.ok(lo.defense <= hi.defense, `L${lo.level} <= L${hi.level} defense`);
    assert.ok(lo.callDiscipline < hi.callDiscipline, `L${lo.level} < L${hi.level} callDiscipline`);
    assert.ok(lo.naiveEdgeBias > hi.naiveEdgeBias, `L${lo.level} > L${hi.level} naiveEdgeBias`);
  }
  // 显式核验关键档位界限：3 严禁强于 4，5 严禁强于 6
  assert.ok(profiles[2].searchBudget.evalBudget < profiles[3].searchBudget.evalBudget, '3 < 4 evalBudget');
  assert.ok(profiles[2].ukeireWeight < profiles[3].ukeireWeight, '3 < 4 ukeireWeight');
  assert.ok(profiles[4].searchBudget.evalBudget < profiles[5].searchBudget.evalBudget, '5 < 6 evalBudget');
  assert.ok(profiles[4].ukeireWeight < profiles[5].ukeireWeight, '5 < 6 ukeireWeight');

  // 清除 0..1 / 1..5 / 0..100 数值歧义：level / intelligence 严格拒绝非 1..10 整数
  const invalidLevels = [
    0,
    -1,
    0.1,
    0.5,
    0.95,
    1.5,
    3.5,
    11,
    50,
    95,
    100,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    'easy',
    'normal',
    'hard',
    '5',
    { intelligence: 0 },
    { intelligence: 0.5 },
    { intelligence: 1.5 },
    { intelligence: 11 },
    { intelligence: 95 },
    { intelligence: 'hard' },
    { strategy: { intelligence: 0.1 } },
    { strategy: { intelligence: 95 } },
    { level: 0.5 },
    { level: 11 },
    { difficulty: 'hard' },
    { intelligence: 5, strengthRatio: 0.5 },
    { strengthRatio: 0.5, strengthPercent: 50 },
    { intelligence: 3, level: 4 },
    { strengthRatio: 1.2 },
    { strengthPercent: 101 },
    { preset: 'bogus' },
  ];
  for (const bad of invalidLevels) {
    assert.throws(
      () => normalizeTuidaohuBotProfile(bad),
      RangeError,
      `Must reject ambiguous/invalid input: ${String(bad)}`,
    );
  }
  assert.throws(() => mjTuidaohu.bot(view0, legal0, 0.5), RangeError);
  assert.throws(() => mjTuidaohu.bot(view0, legal0, { intelligence: 95 }), RangeError);
  assert.throws(() => mjTuidaohu.evaluate(view0, legal0, { intelligence: 0 }), RangeError);

  // 显式无歧义扩展尺度字段正常映射
  assert.equal(normalizeTuidaohuBotProfile({ strengthRatio: 0 }).level, 1);
  assert.equal(normalizeTuidaohuBotProfile({ strengthRatio: 1 }).level, 10);
  assert.equal(normalizeTuidaohuBotProfile({ strengthPercent: 0 }).level, 1);
  assert.equal(normalizeTuidaohuBotProfile({ strengthPercent: 100 }).level, 10);
  assert.equal(normalizeTuidaohuBotProfile({ preset: 'easy' }).level, 2);
  assert.equal(normalizeTuidaohuBotProfile({ preset: 'normal' }).level, 5);
  assert.equal(normalizeTuidaohuBotProfile({ preset: 'hard' }).level, 8);
  assert.equal(normalizeTuidaohuBotProfile({ preset: 'expert' }).level, 10);

  // 同一合法局面下，检验全部 1..10 实际档位：确定性、绝不退向听弃 3s、低/高实际档位产生不同有效动作
  const evalMargins = [];
  for (let lvl = MIN_BOT_LEVEL; lvl <= MAX_BOT_LEVEL; lvl += 1) {
    const idDirect = mjTuidaohu.bot(view0, legal0, lvl);
    const idRepeat = mjTuidaohu.bot(view0, legal0, lvl);
    const idIntel = mjTuidaohu.bot(view0, legal0, { intelligence: lvl });
    const idStrategy = mjTuidaohu.bot(view0, legal0, { strategy: { intelligence: lvl } });
    assert.equal(idDirect, idRepeat, `L${lvl} must be deterministic`);
    assert.equal(idDirect, idIntel, `L${lvl} direct and { intelligence } must agree`);
    assert.equal(idDirect, idStrategy, `L${lvl} direct and { strategy.intelligence } must agree`);

    const chosen = legal0.find((a) => a.id === idDirect);
    assert.ok(chosen, `L${lvl} must return legal action`);
    assert.notEqual(chosen.tile.code, '3s', `L${lvl} must never break tenpai to discard 3s`);
    if (lvl <= 3) {
      assert.equal(chosen.tile.code, '2s', `Low level L${lvl} discards 2s by naive edge bias`);
    } else {
      assert.equal(chosen.tile.code, '5s', `Mid/High level L${lvl} discards 5s to keep 5-out ryanmen wait`);
    }

    const ev = mjTuidaohu.evaluate(view0, legal0, { intelligence: lvl });
    assert.equal(ev.metric, 'expected_utility');
    assert.equal(ev.evaluatorVersion, EVALUATOR_VERSION);
    assert.equal(ev.version, EVALUATOR_VERSION);
    assert.ok(ev.evaluatorVersion.startsWith('mj-tuidaohu-'));
    assert.notEqual(ev.evaluatorVersion, GAME_VERSION);
    assert.equal(ev.calibrated, false);
    assert.equal(ev.calibrationStatus, 'uncalibrated');
    assert.equal(typeof ev.calibrationNote, 'string');
    assert.ok(ev.calibrationNote.includes('未校准'));
    assert.equal(ev.level, lvl);
    assert.equal(ev.bestAction, idDirect);
    assert.equal(ev.samples, legal0.length);
    for (const act of legal0) {
      const val = ev.values[act.id];
      assert.ok(typeof val === 'number' && Number.isFinite(val) && val >= 0 && val <= 1);
    }
    evalMargins.push(ev.values[act5s.id] - ev.values[act2s.id]);
  }

  // 验证实际档位 2 vs 9、1 vs 10、3 vs 4 在同一合法局面产生不同有效动作
  assert.notEqual(
    mjTuidaohu.bot(view0, legal0, 1),
    mjTuidaohu.bot(view0, legal0, 10),
    'Actual API levels 1 vs 10 must produce different valid actions on same legal state',
  );
  assert.notEqual(
    mjTuidaohu.bot(view0, legal0, { intelligence: 2 }),
    mjTuidaohu.bot(view0, legal0, { intelligence: 9 }),
    'Actual API intelligence 2 vs 9 must produce different valid actions on same legal state',
  );
  assert.notEqual(
    mjTuidaohu.bot(view0, legal0, 3),
    mjTuidaohu.bot(view0, legal0, 4),
    'Actual API levels 3 vs 4 must diverge in favor of 5-out wait at level 4',
  );

  // 验证 5s 相对 2s 的未校准相对效用差在 1..10 每一级均严格单调递增（含 3->4 与 5->6）
  for (let i = 0; i < evalMargins.length - 1; i += 1) {
    assert.ok(
      evalMargins[i] < evalMargins[i + 1],
      `L${i + 1} (${evalMargins[i]}) < L${i + 2} (${evalMargins[i + 1]}) utility preference for 5s`,
    );
  }
  const evalMax = mjTuidaohu.evaluate(view0, legal0, { intelligence: 10 });
  assert.ok(evalMax.values[act5s.id] > evalMax.values[act2s.id]);
  assert.ok(evalMax.values[act2s.id] > evalMax.values[act3s.id]);

  // 验证空合法动作列表下 evaluate() 同样返回变体专属稳定版本与未校准声明
  const evalEmpty = mjTuidaohu.evaluate(view0, []);
  assert.equal(evalEmpty.metric, 'expected_utility');
  assert.equal(evalEmpty.evaluatorVersion, EVALUATOR_VERSION);
  assert.equal(evalEmpty.version, EVALUATOR_VERSION);
  assert.ok(evalEmpty.evaluatorVersion.startsWith('mj-tuidaohu-'));
  assert.notEqual(evalEmpty.evaluatorVersion, GAME_VERSION);
  assert.equal(evalEmpty.calibrated, false);
  assert.equal(evalEmpty.calibrationStatus, 'uncalibrated');
  assert.equal(evalEmpty.samples, 0);
  assert.deepEqual(evalEmpty.values, {});
  assert.equal(evalEmpty.bestAction, null);
});

// ============================================================================
// 7. 真正全程对局测试（PVE 模拟 + 全 Bot 多桌规 + 同样本确定性与完整重放一致）
// ============================================================================

test('full end-to-end matches (PVE human seat 0 + multi-intelligence Bots, 136/108/zimo_only) with conservation, zero-leak & deterministic replay', () => {
  const runs = [
    {
      name: 'PVE 模拟（0号位真人策略 + 1..3号位不同整数 1..10 intelligence Bot，太原 136 张经典）',
      seed: 2026101,
      options: { winSource: 'zimo_and_dianpao', withWindTiles: true, allowRobKong: true },
      seatMode: ['human', { intelligence: 2 }, { intelligence: 6 }, { intelligence: 10 }],
    },
    {
      name: '全 Bot 太原 136 张大牌点炮 + 点炮包三家（整数档位 1/4/7/10）',
      seed: 2026102,
      options: { winSource: 'big_hand_dianpao', dianpaoPayMode: 'shooter_pays_all', basePoint: 2 },
      seatMode: [1, 4, 7, 10],
    },
    {
      name: '全 Bot 晋中/无风 108 张纯自摸桌规（显式扩展尺度 + strategy.intelligence）',
      seed: 2026103,
      options: { winSource: 'zimo_only', withWindTiles: false, dealerDouble: false },
      seatMode: [{ preset: 'easy' }, { strengthRatio: 0.45 }, { strengthPercent: 78 }, { strategy: { intelligence: 9 } }],
    },
  ];

  for (const run of runs) {
    let state = mjTuidaohu.create({
      seats: 4,
      rng: createSeededRng(run.seed),
      options: run.options,
    });
    const transcript = [];
    let steps = 0;

    while (mjTuidaohu.outcome(state) === null) {
      const acting = mjTuidaohu.actors(state);
      assert.ok(acting.length > 0, `${run.name}: live state must have actors`);
      const seat = acting[0];
      const legalActions = mjTuidaohu.legal(state, seat);
      assert.ok(legalActions.length > 0, `${run.name}: actor ${seat} must have legal actions`);
      assert.ok(
        !legalActions.some((a) => a.type === 'chow'),
        `${run.name}: chow must never appear in legal actions`,
      );

      const view = mjTuidaohu.observe(state, seat);
      const leak = assertNoInformationLeak(view, state, seat);
      assert.equal(leak.ok, true, `${run.name} step ${steps}: ${leak.issues.join('; ')}`);

      // 每隔 12 步验证旁观视角、signals 与 evaluate
      if (steps % 12 === 0) {
        const specView = mjTuidaohu.observe(state, null);
        assert.equal(assertNoInformationLeak(specView, state, null).ok, true);
        assert.equal(specView.hand, null);

        const sigs = mjTuidaohu.signals(view, legalActions);
        assert.deepEqual(Object.keys(sigs).sort(), [...BOT_CONTRACT.signals].sort());
        for (const v of Object.values(sigs)) {
          assert.equal(Number.isFinite(v), true);
        }

        const evalRes = mjTuidaohu.evaluate(view, legalActions, { intelligence: 8 });
        assert.equal(evalRes.evaluatorVersion, EVALUATOR_VERSION);
        assert.equal(evalRes.version, EVALUATOR_VERSION);
        assert.equal(evalRes.calibrated, false);
        assert.equal(evalRes.calibrationStatus, 'uncalibrated');
        assert.equal(evalRes.level, 8);
        assert.equal(evalRes.samples, legalActions.length);
        assert.ok(legalActions.some((a) => a.id === evalRes.bestAction));
      }

      let chosenId;
      const controller = run.seatMode[seat];
      if (controller === 'human') {
        // 模拟真人在 0 号位根据 legalActions metadata 做合法决策（胡 > 听牌弃牌/最小向听弃牌 > 碰/杠/过）
        const winAct = legalActions.find((a) => a.type === 'tsumo' || a.type === 'ron');
        if (winAct) {
          chosenId = winAct.id;
        } else {
          const discards = legalActions.filter((a) => a.type === 'discard');
          if (discards.length > 0) {
            discards.sort((a, b) => a.metadata.postShanten - b.metadata.postShanten);
            chosenId = discards[0].id;
          } else {
            const passAct = legalActions.find((a) => a.id === 'pass');
            chosenId = passAct ? passAct.id : legalActions[0].id;
          }
        }
      } else {
        chosenId = mjTuidaohu.bot(view, legalActions, controller);
      }

      assert.ok(
        legalActions.some((a) => a.id === chosenId),
        `${run.name}: selected action "${chosenId}" must be legal`,
      );

      state = mjTuidaohu.apply(state, seat, chosenId);
      transcript.push({ seat, actionId: chosenId });
      steps += 1;

      const audit = auditTileConservation(state);
      assert.equal(audit.ok, true, `${run.name} step ${steps}: conservation failed`);
      assert.ok(steps < 600, `${run.name}: exceeded step safety cap`);
    }

    const finalOutcome = mjTuidaohu.outcome(state);
    assert.ok(finalOutcome !== null);
    assert.deepEqual(mjTuidaohu.actors(state), []);
    assert.equal(typeof finalOutcome.reason, 'string');
    assertZeroSumOutcome(finalOutcome);

    // 终局后再提交动作必须抛错
    assert.throws(() => mjTuidaohu.apply(state, 0, 'pass'), /ended/i);

    // 同样本固定种子完整重放稳定性校验（包括 JSON 序列化往返）
    let replay = mjTuidaohu.create({
      seats: 4,
      rng: createSeededRng(run.seed),
      options: run.options,
    });
    for (const step of transcript) {
      replay = mjTuidaohu.apply(replay, step.seat, step.actionId);
    }
    assert.deepEqual(mjTuidaohu.outcome(replay), finalOutcome);
    assert.deepEqual(replay, state);
    assert.deepEqual(replay, JSON.parse(JSON.stringify(replay)));
  }
});
