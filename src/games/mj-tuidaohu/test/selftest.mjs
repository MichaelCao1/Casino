/**
 * 山西太原推倒胡（`mj-tuidaohu`）Node 24 独立自测入口。
 *
 * 运行方式（由协调者在仓库根目录执行）：
 * - 独立聚焦核验：`node src/games/mj-tuidaohu/test/selftest.mjs`
 * - 完整黄金 + 规则 + 全程 PVE/Bot 套件：`node --test src/games/mj-tuidaohu/test/mj-tuidaohu.test.mjs`
 */

import assert from 'node:assert/strict';

import {
  PHASE,
  TILE_CODES_34,
  createSeededRng,
  auditTileConservation,
  assertNoInformationLeak,
  estimateShanten,
  countVisibleTiles,
  calculateUkeire,
} from '../../mahjong-core/index.mjs';

import mjTuidaohu, {
  GAME_VERSION,
  MIN_BOT_LEVEL,
  MAX_BOT_LEVEL,
  DEFAULT_BOT_LEVEL,
  EVALUATOR_VERSION,
  normalizeTuidaohuBotProfile,
} from '../index.mjs';

import {
  buildRiggedWallSpec,
  SCENARIO_BOT_INTELLIGENCE_SPLIT,
} from './fixtures.mjs';

function findDiscardByCode(actions, code) {
  return actions.find((a) => a.type === 'discard' && a.tile?.code === code);
}

function runSelfTest() {
  // 1. 构造 test/mj-tuidaohu.test.mjs:673 的真实脱敏观测局面
  const splitWall = buildRiggedWallSpec(SCENARIO_BOT_INTELLIGENCE_SPLIT);
  let st = mjTuidaohu.create({ seats: 4, options: { wallSpec: splitWall } });
  st = mjTuidaohu.apply(st, 0, findDiscardByCode(mjTuidaohu.legal(st, 0), '1z').id);
  st = mjTuidaohu.apply(st, 1, findDiscardByCode(mjTuidaohu.legal(st, 1), '4s').id);
  st = mjTuidaohu.apply(st, 2, findDiscardByCode(mjTuidaohu.legal(st, 2), '4s').id);
  st = mjTuidaohu.apply(st, 3, findDiscardByCode(mjTuidaohu.legal(st, 3), '4s').id);

  assert.equal(st.phase, PHASE.PLAY_TURN);
  assert.equal(st.currentSeat, 0);

  const view0 = mjTuidaohu.observe(st, 0);
  const legal0 = mjTuidaohu.legal(st, 0);
  assert.equal(assertNoInformationLeak(view0, st, 0).ok, true);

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
  assert.ok(act5s && act2s && act3s);

  const rem5s = concealed0.filter((t) => t.id !== act5s.tile.id);
  const rem2s = concealed0.filter((t) => t.id !== act2s.tile.id);
  const rem3s = concealed0.filter((t) => t.id !== act3s.tile.id);

  const ukeAudit = {
    discard5s: {
      postShanten: estimateShanten(rem5s, 0, shantenOpts),
      visibleUkeire: calculateUkeire(rem5s, 0, visible0, shantenOpts).totalRemaining,
    },
    discard2s: {
      postShanten: estimateShanten(rem2s, 0, shantenOpts),
      visibleUkeire: calculateUkeire(rem2s, 0, visible0, shantenOpts).totalRemaining,
    },
    discard3s: {
      postShanten: estimateShanten(rem3s, 0, shantenOpts),
      visibleUkeire: calculateUkeire(rem3s, 0, visible0, shantenOpts).totalRemaining,
    },
  };

  assert.equal(ukeAudit.discard5s.postShanten, 0);
  assert.equal(ukeAudit.discard5s.visibleUkeire, 5);
  assert.equal(ukeAudit.discard2s.postShanten, 0);
  assert.equal(ukeAudit.discard2s.visibleUkeire, 1);
  assert.equal(ukeAudit.discard3s.postShanten, 1);
  assert.ok(
    ukeAudit.discard3s.visibleUkeire >= 18 &&
      ukeAudit.discard3s.visibleUkeire > ukeAudit.discard5s.visibleUkeire,
  );

  // 2. 校验整数 1..10 严格单调与候选搜索预算映射
  const levelAudit = [];
  for (let lvl = MIN_BOT_LEVEL; lvl <= MAX_BOT_LEVEL; lvl += 1) {
    const profile = normalizeTuidaohuBotProfile(lvl);
    assert.deepEqual(normalizeTuidaohuBotProfile({ intelligence: lvl }), profile);
    assert.deepEqual(normalizeTuidaohuBotProfile({ strategy: { intelligence: lvl } }), profile);

    const chosenId = mjTuidaohu.bot(view0, legal0, lvl);
    const chosenCode = legal0.find((a) => a.id === chosenId).tile.code;
    assert.notEqual(chosenCode, '3s');
    assert.equal(chosenCode, lvl <= 3 ? '2s' : '5s');

    const ev = mjTuidaohu.evaluate(view0, legal0, { intelligence: lvl });
    assert.equal(ev.evaluatorVersion, EVALUATOR_VERSION);
    assert.equal(ev.version, EVALUATOR_VERSION);
    assert.ok(ev.evaluatorVersion.startsWith('mj-tuidaohu-'));
    assert.notEqual(ev.evaluatorVersion, GAME_VERSION);
    assert.equal(ev.calibrated, false);
    assert.equal(ev.calibrationStatus, 'uncalibrated');
    assert.equal(ev.bestAction, chosenId);

    levelAudit.push({
      level: lvl,
      strengthRatio: profile.strengthRatio,
      evalBudget: profile.searchBudget.evalBudget,
      maxCandidates: profile.searchBudget.maxCandidates,
      ukeireCandidates: profile.searchBudget.ukeireCandidates,
      lookaheadDepth: profile.searchBudget.lookaheadDepth,
      chosenCode,
      margin5sOver2s: Number((ev.values[act5s.id] - ev.values[act2s.id]).toFixed(4)),
    });
  }

  for (let i = 0; i < levelAudit.length - 1; i += 1) {
    assert.ok(levelAudit[i].strengthRatio < levelAudit[i + 1].strengthRatio);
    assert.ok(levelAudit[i].evalBudget < levelAudit[i + 1].evalBudget);
    assert.ok(levelAudit[i].margin5sOver2s < levelAudit[i + 1].margin5sOver2s);
  }
  // 同一合法局面实际档位动作分歧
  assert.notEqual(mjTuidaohu.bot(view0, legal0, 2), mjTuidaohu.bot(view0, legal0, 9));
  assert.notEqual(mjTuidaohu.bot(view0, legal0, 3), mjTuidaohu.bot(view0, legal0, 4));

  // 3. 校验消除 0..1 / 1..5 / 0..100 数值歧义 & 显式扩展尺度
  for (const invalid of [0, 0.5, 1.5, 11, 95, 'normal', { intelligence: 0.5 }, { intelligence: 95 }]) {
    assert.throws(() => normalizeTuidaohuBotProfile(invalid), RangeError);
  }
  assert.equal(normalizeTuidaohuBotProfile({ strengthRatio: 0 }).level, 1);
  assert.equal(normalizeTuidaohuBotProfile({ strengthRatio: 1 }).level, 10);
  assert.equal(normalizeTuidaohuBotProfile({ strengthPercent: 100 }).level, 10);
  assert.equal(normalizeTuidaohuBotProfile({ preset: 'hard' }).level, 8);
  assert.equal(normalizeTuidaohuBotProfile().level, DEFAULT_BOT_LEVEL);

  // 4. 校验空动作列表 evaluate() 的专属版本与未校准字段
  const evalEmpty = mjTuidaohu.evaluate(view0, []);
  assert.equal(evalEmpty.evaluatorVersion, EVALUATOR_VERSION);
  assert.equal(evalEmpty.version, EVALUATOR_VERSION);
  assert.equal(evalEmpty.calibrated, false);
  assert.equal(evalEmpty.calibrationStatus, 'uncalibrated');
  assert.equal(evalEmpty.samples, 0);
  assert.equal(evalEmpty.bestAction, null);

  // 5. 快速一局完整 PVE + Bot 零和守恒与零泄露冒烟
  let match = mjTuidaohu.create({ seats: 4, rng: createSeededRng(20261202) });
  const levels = [null, 2, 6, 10];
  let steps = 0;
  while (mjTuidaohu.outcome(match) === null) {
    const seat = mjTuidaohu.actors(match)[0];
    const legal = mjTuidaohu.legal(match, seat);
    const view = mjTuidaohu.observe(match, seat);
    assert.equal(assertNoInformationLeak(view, match, seat).ok, true);
    let actId;
    if (levels[seat] === null) {
      const win = legal.find((a) => a.type === 'tsumo' || a.type === 'ron');
      if (win) {
        actId = win.id;
      } else {
        const discards = legal.filter((a) => a.type === 'discard');
        if (discards.length > 0) {
          discards.sort((a, b) => a.metadata.postShanten - b.metadata.postShanten);
          actId = discards[0].id;
        } else {
          actId = (legal.find((a) => a.id === 'pass') || legal[0]).id;
        }
      }
    } else {
      actId = mjTuidaohu.bot(view, legal, { intelligence: levels[seat] });
    }
    match = mjTuidaohu.apply(match, seat, actId);
    assert.equal(auditTileConservation(match).ok, true);
    steps += 1;
    assert.ok(steps < 600);
  }
  const outcome = mjTuidaohu.outcome(match);
  assert.equal(outcome.deltas.reduce((a, b) => a + b, 0), 0);

  return {
    ok: true,
    nodeVersion: process.version,
    gameId: mjTuidaohu.id,
    gameVersion: mjTuidaohu.version,
    evaluatorVersion: EVALUATOR_VERSION,
    ukeAudit,
    levelAudit,
    emptyEvaluate: {
      evaluatorVersion: evalEmpty.evaluatorVersion,
      version: evalEmpty.version,
      calibrated: evalEmpty.calibrated,
      calibrationStatus: evalEmpty.calibrationStatus,
      samples: evalEmpty.samples,
      bestAction: evalEmpty.bestAction,
    },
    pveSmokeMatch: {
      steps,
      winners: outcome.winners,
      scores: outcome.scores,
      reason: outcome.reason,
    },
  };
}

const summary = runSelfTest();
console.log(JSON.stringify(summary, null, 2));
