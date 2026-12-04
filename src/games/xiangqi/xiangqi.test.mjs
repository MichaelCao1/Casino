import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import xiangqi, {
  EVALUATOR_VERSION,
  INITIAL_FEN,
  LEVEL_CONFIGS,
  PUBLIC_OPTIONS,
  RULE_SUMMARY,
  RULES_VERSION,
  botContract,
  choosePolicyAction,
  createPositionFromFen,
  searchBestMove,
} from './index.mjs';
import { GOLDEN_FIXTURES } from './golden.mjs';

function makeDeterministicRng(seed = 1) {
  let s = seed >>> 0;
  function nextU32() {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s;
  }
  return {
    int(n) {
      if (!Number.isInteger(n) || n <= 0) throw new RangeError('n must be positive int');
      return nextU32() % n;
    },
    shuffle(array) {
      const copy = [...array];
      for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = nextU32() % (i + 1);
        const tmp = copy[i];
        copy[i] = copy[j];
        copy[j] = tmp;
      }
      return copy;
    },
  };
}

function roundtripJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function legalIds(state, seat) {
  return xiangqi.legal(state, seat).map((a) => a.id);
}

describe('中国象棋插件合同与边界校验', () => {
  test('默认导出元数据、publicOptions 与 botContract 符合接口合同', () => {
    assert.equal(xiangqi.id, 'xiangqi');
    assert.equal(xiangqi.title, '中国象棋');
    assert.equal(xiangqi.minSeats, 2);
    assert.equal(xiangqi.maxSeats, 2);
    assert.equal(xiangqi.rulesVersion, RULES_VERSION);
    assert.deepEqual(xiangqi.publicOptions, [...PUBLIC_OPTIONS]);
    assert.ok(xiangqi.publicOptions.includes('randomFirst'));
    assert.ok(xiangqi.publicOptions.includes('noCaptureLimit'));

    assert.deepEqual(roundtripJson(xiangqi.ruleSummary), RULE_SUMMARY);
    assert.equal(xiangqi.ruleSummary.rulesVersion, RULES_VERSION);
    assert.ok(Array.isArray(xiangqi.ruleSummary.provenance) && xiangqi.ruleSummary.provenance.length >= 4);
    assert.ok(xiangqi.ruleSummary.provenance.some((entry) => entry.id === 'cxa-2020'));
    assert.ok(xiangqi.ruleSummary.provenance.some((entry) => entry.id === 'wxf-2018'));
    assert.ok(xiangqi.ruleSummary.provenance.some((entry) => entry.id === 'axf'));
    assert.ok(xiangqi.ruleSummary.provenance.some((entry) => entry.id === 'ucci-iccs'));

    assert.ok(Array.isArray(xiangqi.botContract.signals) && xiangqi.botContract.signals.length >= 10);
    assert.ok(Array.isArray(xiangqi.botContract.actions) && xiangqi.botContract.actions.length >= 5);
    for (const key of xiangqi.botContract.signals) {
      assert.equal(typeof xiangqi.botContract.signalLabels[key], 'string');
      assert.ok(xiangqi.botContract.signalLabels[key].length > 0);
    }
    for (const key of xiangqi.botContract.actions) {
      assert.equal(typeof xiangqi.botContract.actionLabels[key], 'string');
      assert.ok(xiangqi.botContract.actionLabels[key].length > 0);
    }
  });

  test('拒绝非法席位数、非法公开参数与非法观察席位', () => {
    for (const badSeats of [0, 1, 3, 4, -1, 1.5, '2']) {
      assert.throws(() => xiangqi.create({ seats: badSeats }));
    }
    assert.throws(() => xiangqi.create({ seats: 2, options: { randomFirst: 'yes' } }));
    assert.throws(() => xiangqi.create({ seats: 2, options: { noCaptureLimit: 4 } }));
    assert.throws(() => xiangqi.create({ seats: 2, options: { noCaptureLimit: 500 } }));
    assert.throws(() => xiangqi.create({ seats: 2, options: { randomFirst: true } }));

    const state = xiangqi.create({ seats: 2 });
    assert.throws(() => xiangqi.observe(state, -1));
    assert.throws(() => xiangqi.observe(state, 2));
  });

  test('randomFirst 使用 rng.shuffle 返回的新数组（不依赖原地修改）且按席位计分', () => {
    let observedInput = null;
    const nonMutatingReverseRng = {
      int() {
        return 0;
      },
      shuffle(arr) {
        observedInput = arr;
        // Return a brand-new reversed array without mutating input `arr`.
        return [...arr].reverse();
      },
    };

    const state = xiangqi.create({
      seats: 2,
      rng: nonMutatingReverseRng,
      options: { randomFirst: true },
    });

    assert.deepEqual(observedInput, [0, 1]);
    assert.deepEqual(state.seatSides, ['black', 'red']);
    assert.deepEqual(xiangqi.actors(state), [1]);
    assert.equal(xiangqi.legal(state, 0).length, 0);
    assert.equal(xiangqi.legal(state, 1).length, 44);
    assert.equal(xiangqi.observe(state, 0).perspective, 'black');
    assert.equal(xiangqi.observe(state, 1).perspective, 'red');
    assert.equal(xiangqi.observe(state, null).perspective, 'red');

    // Verify swapped-seat checkmate assigns winner & score to seat 1 (Red).
    const mateState = createPositionFromFen(GOLDEN_FIXTURES.CHECKMATE_IN_ONE.fen, {
      seatSides: ['black', 'red'],
    });
    assert.deepEqual(xiangqi.actors(mateState), [1]);
    const endState = xiangqi.apply(mateState, 1, GOLDEN_FIXTURES.CHECKMATE_IN_ONE.winningMove);
    assert.deepEqual(xiangqi.outcome(endState).winners, [1]);
    assert.deepEqual(xiangqi.outcome(endState).scores, [0, 1]);
    assert.deepEqual(xiangqi.actors(endState), []);
  });

  test('randomFirst 优先从 rng.forDomain("seats") 采样先手颜色，不扰动 deal/game 流且不回退旧流', () => {
    const calls = {
      domains: [],
      seatsShuffle: 0,
      seatsInt: 0,
      dealCalls: 0,
      gameCalls: 0,
    };

    const dealSequence = [10, 20, 30];
    let dealCursor = 0;
    const gameSequence = [1, 0, 1];
    let gameCursor = 0;

    const dealStream = {
      int() {
        calls.dealCalls += 1;
        const val = dealSequence[dealCursor % dealSequence.length];
        dealCursor += 1;
        return val;
      },
      shuffle(arr) {
        calls.dealCalls += 1;
        dealCursor += 1;
        return [...arr];
      },
    };

    const gameStream = {
      int() {
        calls.gameCalls += 1;
        const val = gameSequence[gameCursor % gameSequence.length];
        gameCursor += 1;
        return val;
      },
      shuffle(arr) {
        calls.gameCalls += 1;
        gameCursor += 1;
        return [...arr];
      },
    };

    const seatsStream = {
      int(n) {
        assert.equal(n, 2);
        calls.seatsInt += 1;
        return 1;
      },
      shuffle(arr) {
        assert.deepEqual(arr, [0, 1]);
        calls.seatsShuffle += 1;
        return [...arr].reverse();
      },
    };

    // Mirrors server openRandom(): top-level shuffle is bound to deal, top-level int to game.
    const domainRng = {
      int: gameStream.int,
      shuffle: dealStream.shuffle,
      forDomain(domain) {
        calls.domains.push(domain);
        if (domain === 'seats') return seatsStream;
        if (domain === 'deal') return dealStream;
        if (domain === 'game') return gameStream;
        throw new Error(`unexpected rng domain: ${domain}`);
      },
    };

    const state = xiangqi.create({
      seats: 2,
      rng: domainRng,
      options: { randomFirst: true },
    });

    assert.deepEqual(state.seatSides, ['black', 'red']);
    assert.deepEqual(xiangqi.actors(state), [1]);
    assert.deepEqual(calls.domains, ['seats']);
    assert.equal(calls.seatsShuffle, 1);
    assert.equal(calls.dealCalls, 0, 'must never perturb deal stream when domains exist');
    assert.equal(calls.gameCalls, 0, 'must never perturb game stream when domains exist');
    assert.equal(dealCursor, 0);
    assert.equal(gameCursor, 0);
    // Verify deal/game streams still start from their exact initial draws.
    assert.equal(domainRng.forDomain('deal').int(100), 10);
    assert.equal(domainRng.forDomain('deal').int(100), 20);
    assert.equal(domainRng.forDomain('game').int(2), 1);

    // Domain-only RNG with int-only seats stream also works without touching deal/game.
    let intOnlySeatsCalls = 0;
    const intOnlyDomainRng = {
      forDomain(domain) {
        assert.equal(domain, 'seats');
        return {
          int(n) {
            assert.equal(n, 2);
            intOnlySeatsCalls += 1;
            return 1;
          },
        };
      },
    };
    const intOnlyState = xiangqi.create({
      seats: 2,
      rng: intOnlyDomainRng,
      options: { randomFirst: true },
    });
    assert.deepEqual(intOnlyState.seatSides, ['black', 'red']);
    assert.equal(intOnlySeatsCalls, 1);

    // If domains exist but seats domain is invalid, must throw WITHOUT falling back to deal/game.
    let fallbackTouched = false;
    const brokenDomainRng = {
      int() {
        fallbackTouched = true;
        return 0;
      },
      shuffle(arr) {
        fallbackTouched = true;
        return [...arr];
      },
      forDomain() {
        return {};
      },
    };
    assert.throws(() =>
      xiangqi.create({ seats: 2, rng: brokenDomainRng, options: { randomFirst: true } }),
    );
    assert.equal(fallbackTouched, false, 'must not fall back to root deal/game stream when forDomain exists');

    // randomFirst: false must not touch any RNG stream or forDomain.
    let touchedWhenFalse = false;
    const strictRng = {
      int() {
        touchedWhenFalse = true;
        return 0;
      },
      shuffle(arr) {
        touchedWhenFalse = true;
        return [...arr];
      },
      forDomain() {
        touchedWhenFalse = true;
        return seatsStream;
      },
    };
    const defaultState = xiangqi.create({
      seats: 2,
      rng: strictRng,
      options: { randomFirst: false },
    });
    assert.deepEqual(defaultState.seatSides, ['red', 'black']);
    assert.equal(touchedWhenFalse, false);

    // Legacy int-only RNG without forDomain stays compatible.
    let legacyIntCalls = 0;
    const legacyIntRng = {
      int(n) {
        assert.equal(n, 2);
        legacyIntCalls += 1;
        return 1;
      },
    };
    const legacyState = xiangqi.create({
      seats: 2,
      rng: legacyIntRng,
      options: { randomFirst: true },
    });
    assert.deepEqual(legacyState.seatSides, ['black', 'red']);
    assert.equal(legacyIntCalls, 1);
  });

  test('标准 10x9 棋盘坐标、JSON 往返、不可变性与非法着法拒绝', () => {
    const state = xiangqi.create({ seats: 2, rng: makeDeterministicRng(42) });
    const roundtripped = roundtripJson(state);
    assert.deepEqual(roundtripped, state);

    const view0 = xiangqi.observe(roundtripped, 0);
    const viewSpec = xiangqi.observe(roundtripped, null);
    assert.equal(view0.kind, 'xiangqi');
    assert.equal(view0.rows, 10);
    assert.equal(view0.cols, 9);
    assert.equal(view0.board.length, 10);
    assert.equal(view0.board[0].length, 9);
    assert.equal(view0.grid.length, 10);
    assert.equal(view0.grid[9].length, 9);
    assert.deepEqual(view0.coords.files, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']);
    assert.deepEqual(view0.coords.ranks, ['9', '8', '7', '6', '5', '4', '3', '2', '1', '0']);
    assert.equal(view0.fen, INITIAL_FEN);
    assert.equal(view0.board[9][4].label, '帅');
    assert.equal(view0.board[9][4].coord, 'e0');
    assert.equal(view0.board[0][4].label, '将');
    assert.equal(view0.board[0][4].coord, 'e9');
    assert.equal(viewSpec.seat, null);
    assert.equal('rng' in view0, false);

    // Perft(1) = 44 in standard Chinese chess opening.
    const openingLegal = xiangqi.legal(roundtripped, 0);
    assert.equal(openingLegal.length, GOLDEN_FIXTURES.INITIAL_OPENING.expectedRedLegalCount);

    // Classic opening sequence + Chinese notation verification + immutability check.
    let cur = roundtripped;
    const beforeSnapshot = JSON.stringify(cur);
    for (const step of GOLDEN_FIXTURES.INITIAL_OPENING.sampleOpeningSequence) {
      const action = xiangqi.legal(cur, step.seat).find((a) => a.id === step.id);
      assert.ok(action, `Expected legal opening move ${step.id}`);
      assert.equal(action.label, step.label);
      cur = roundtripJson(xiangqi.apply(cur, step.seat, step.id));
    }
    assert.equal(JSON.stringify(roundtripped), beforeSnapshot, 'apply must not mutate prior state');
    assert.equal(cur.ply, GOLDEN_FIXTURES.INITIAL_OPENING.sampleOpeningSequence.length);
    assert.equal(xiangqi.outcome(cur), null);

    // Negative cases: out-of-turn, malformed id, empty square, moving enemy piece.
    assert.throws(() => xiangqi.apply(roundtripped, 1, 'h9g7'));
    assert.throws(() => xiangqi.apply(roundtripped, 0, 'z9z9'));
    assert.throws(() => xiangqi.apply(roundtripped, 0, 'e4e5'));
    assert.throws(() => xiangqi.apply(roundtripped, 0, 'h9g7'));
    assert.throws(() => xiangqi.apply(roundtripped, 0, 1234));
  });
});

describe('中国象棋核心规则金标判例', () => {
  test('蹩马腿：己方与敌方棋子均蹩马腿，马腿被蹩时不构成将军', () => {
    const f = GOLDEN_FIXTURES.HORSE_BLOCKING;
    const state = createPositionFromFen(f.fen);
    const horseMoves = legalIds(state, 0).filter((id) => id.startsWith(f.horseCoord));
    assert.deepEqual([...horseMoves].sort(), [...f.expectedLegalHorseMoves].sort());
    for (const blocked of f.expectedBlockedHorseMoves) {
      assert.equal(horseMoves.includes(blocked), false);
      assert.throws(() => xiangqi.apply(state, 0, blocked));
    }

    const legBlocked = createPositionFromFen(GOLDEN_FIXTURES.HORSE_CHECK_BLOCKED_BY_LEG.blockedFen);
    assert.equal(legBlocked.inCheck.black, false);
    const legOpen = createPositionFromFen(GOLDEN_FIXTURES.HORSE_CHECK_BLOCKED_BY_LEG.unblockedFen);
    assert.equal(legOpen.inCheck.black, true);
  });

  test('塞象眼与相/象不可过河', () => {
    const f = GOLDEN_FIXTURES.ELEPHANT_EYE_AND_RIVER;
    const state = createPositionFromFen(f.fen);
    const elephantMoves = legalIds(state, 0).filter((id) => id.startsWith(f.elephantCoord));
    assert.deepEqual(elephantMoves, f.expectedLegalElephantMoves);
    for (const illegal of f.expectedIllegalElephantMoves) {
      assert.throws(() => xiangqi.apply(state, 0, illegal));
    }
  });

  test('炮架规则：无架不可吃、隔一子可吃、隔二子不可吃、不可隔子落空位', () => {
    const f = GOLDEN_FIXTURES.CANNON_SCREEN;
    const state = createPositionFromFen(f.fen);
    const cannonMoves = legalIds(state, 0).filter((id) => id.startsWith(f.cannonCoord));
    assert.deepEqual([...cannonMoves].sort(), [...f.expectedLegalCannonMoves].sort());
    for (const illegal of f.expectedIllegalCannonMoves) {
      assert.equal(cannonMoves.includes(illegal), false);
      assert.throws(() => xiangqi.apply(state, 0, illegal));
    }
  });

  test('飞将规则：牵制棋子不可离纵线、帅不可直接照面', () => {
    const pin = GOLDEN_FIXTURES.FLYING_GENERALS_PIN;
    const pinState = createPositionFromFen(pin.fen);
    const pinLegal = legalIds(pinState, 0);
    for (const okMove of pin.legalVerticalMoves) {
      assert.ok(pinLegal.includes(okMove), `Expected ${okMove} legal along file`);
    }
    for (const badMove of pin.illegalOffFileMoves) {
      assert.equal(pinLegal.includes(badMove), false);
      assert.throws(() => xiangqi.apply(pinState, 0, badMove));
    }

    const kingStep = GOLDEN_FIXTURES.FLYING_GENERALS_KING_STEP;
    const ksState = createPositionFromFen(kingStep.fen);
    assert.ok(legalIds(ksState, 0).includes(kingStep.legalKingMove));
    assert.equal(legalIds(ksState, 0).includes(kingStep.illegalKingMove), false);
    assert.throws(() => xiangqi.apply(ksState, 0, kingStep.illegalKingMove));
  });

  test('自陷将与应将：被炮将时吃掉炮架仍处被将，仅垫第二子或避将合法', () => {
    const f = GOLDEN_FIXTURES.SELF_CHECK_CANNON_SCREEN;
    const state = createPositionFromFen(f.fen);
    assert.equal(state.inCheck.red, true);
    const legal = legalIds(state, 0);
    for (const okMove of f.legalMoves) {
      assert.ok(legal.includes(okMove), `Expected evasion ${okMove} to be legal`);
    }
    for (const badMove of f.illegalMoves) {
      assert.equal(legal.includes(badMove), false, `Expected ${badMove} illegal while in cannon check`);
      assert.throws(() => xiangqi.apply(state, 0, badMove));
    }
  });

  test('兵/卒过河前后规则与九宫边界限制', () => {
    const sf = GOLDEN_FIXTURES.SOLDIER_RIVER;
    let sState = createPositionFromFen(sf.fen);
    for (const bad of sf.illegalBeforeCross) {
      assert.throws(() => xiangqi.apply(sState, 0, bad));
    }
    sState = xiangqi.apply(sState, 0, sf.crossMove);
    sState = xiangqi.apply(sState, 1, sf.blackFillerMove);
    const afterLegal = legalIds(sState, 0);
    for (const ok of sf.legalAfterCross) {
      assert.ok(afterLegal.includes(ok), `Crossed soldier should allow ${ok}`);
    }
    for (const bad of sf.illegalAfterCross) {
      assert.equal(afterLegal.includes(bad), false);
      assert.throws(() => xiangqi.apply(sState, 0, bad));
    }

    const pf = GOLDEN_FIXTURES.PALACE_BOUNDS;
    let pState = createPositionFromFen(pf.fen);
    const advisorMoves = legalIds(pState, 0).filter((id) => id.startsWith('d2'));
    assert.deepEqual(advisorMoves, pf.legalAdvisorMoves);
    for (const bad of pf.illegalAdvisorMoves) {
      assert.throws(() => xiangqi.apply(pState, 0, bad));
    }
    pState = xiangqi.apply(pState, 0, pf.kingToRightCorner);
    pState = xiangqi.apply(pState, 1, 'd9e9');
    assert.throws(() => xiangqi.apply(pState, 0, pf.illegalKingOutOfPalace));
  });

  test('将死（双车错）与终局后拒绝继续行棋', () => {
    const f = GOLDEN_FIXTURES.CHECKMATE_IN_ONE;
    const state = createPositionFromFen(f.fen);
    const next = roundtripJson(xiangqi.apply(state, 0, f.winningMove));
    const res = xiangqi.outcome(next);
    assert.ok(res);
    assert.equal(next.terminationKind, f.expectedTerminationKind);
    assert.equal(next.inCheck.black, true);
    assert.deepEqual(res.winners, [f.expectedWinnerSeat]);
    assert.deepEqual(res.scores, [1, 0]);
    assert.match(res.reason, /将死/);
    assert.deepEqual(xiangqi.actors(next), []);
    assert.deepEqual(xiangqi.legal(next, 0), []);
    assert.deepEqual(xiangqi.legal(next, 1), []);
    assert.throws(() => xiangqi.apply(next, 1, 'e9d9'));
  });

  test('困毙判负：黑方未被将军但无合法着法时红方胜', () => {
    const f = GOLDEN_FIXTURES.STALEMATE_LOSS_IN_ONE;
    const state = createPositionFromFen(f.fen);
    const next = roundtripJson(xiangqi.apply(state, 0, f.winningMove));
    const res = xiangqi.outcome(next);
    assert.ok(res);
    assert.equal(next.inCheck.black, false);
    assert.equal(next.terminationKind, f.expectedTerminationKind);
    assert.deepEqual(res.winners, [f.expectedWinnerSeat]);
    assert.deepEqual(res.scores, [1, 0]);
    assert.match(res.reason, /困毙/);
    assert.deepEqual(xiangqi.actors(next), []);
  });

  test('长将规则：单方长将第 8 步警告，执意重将判负，变着则继续，且 Bot 自动避让', () => {
    const f = GOLDEN_FIXTURES.LONG_CHECK_PERPETUAL;
    let state = createPositionFromFen(f.fen);
    for (const moveId of f.movesBeforeDecision) {
      const seat = xiangqi.actors(state)[0];
      state = roundtripJson(xiangqi.apply(state, seat, moveId));
    }

    // After Black's 4th evasion returning to 3rd occurrence of P0: Red gets warned to vary.
    assert.equal(xiangqi.outcome(state), null);
    assert.ok(state.longCheckWarning);
    assert.equal(state.longCheckWarning.offender, 'red');

    // Branch A: Red insists on repeating check -> loses immediately by long-check violation!
    const violated = xiangqi.apply(state, 0, f.forbidRepeatingMove);
    const res = xiangqi.outcome(violated);
    assert.ok(res);
    assert.equal(violated.terminationKind, f.expectedTerminationKind);
    assert.deepEqual(res.winners, [f.expectedWinnerSeatOnViolation]);
    assert.deepEqual(res.scores, [0, 1]);
    assert.match(res.reason, /长将/);

    // Branch B: Red varies -> game continues normally without warning.
    const varied = xiangqi.apply(state, 0, f.safeVariationMove);
    assert.equal(xiangqi.outcome(varied), null);
    assert.equal(varied.longCheckWarning, null);

    // Branch C: Bot & evaluate recognize long-check risk and avoid committing suicide.
    const view0 = xiangqi.observe(state, 0);
    const legal0 = xiangqi.legal(state, 0);
    const sig = xiangqi.signals(view0, legal0);
    assert.equal(sig.longCheckRisk, 1);

    const botChoice = xiangqi.bot(view0, legal0, 2);
    assert.notEqual(botChoice, f.forbidRepeatingMove);

    const evalRes = xiangqi.evaluate(view0, legal0, { maxNodes: 800, depth: 1 });
    assert.equal(evalRes.values[f.forbidRepeatingMove], 0);
    assert.ok(evalRes.values[f.safeVariationMove] > evalRes.values[f.forbidRepeatingMove]);
  });

  test('双方长将循环不变作和、普通三次重复不变作和、自然限着与无进攻子力和棋', () => {
    // 1. Mutual long check draw
    let mutual = createPositionFromFen(GOLDEN_FIXTURES.MUTUAL_LONG_CHECK_DRAW.fen);
    for (const moveId of GOLDEN_FIXTURES.MUTUAL_LONG_CHECK_DRAW.cycleMoves) {
      const seat = xiangqi.actors(mutual)[0];
      mutual = xiangqi.apply(mutual, seat, moveId);
      assert.equal(mutual.lastMove.givesCheck, true, `Move ${moveId} must give check`);
    }
    assert.equal(mutual.terminationKind, GOLDEN_FIXTURES.MUTUAL_LONG_CHECK_DRAW.expectedTerminationKind);
    assert.deepEqual(xiangqi.outcome(mutual).winners, []);
    assert.deepEqual(xiangqi.outcome(mutual).scores, [0.5, 0.5]);

    // 2. Ordinary threefold repetition draw
    let rep = createPositionFromFen(GOLDEN_FIXTURES.REPETITION_DRAW.fen);
    for (const moveId of GOLDEN_FIXTURES.REPETITION_DRAW.cycleMoves) {
      const seat = xiangqi.actors(rep)[0];
      rep = xiangqi.apply(rep, seat, moveId);
    }
    assert.equal(rep.terminationKind, GOLDEN_FIXTURES.REPETITION_DRAW.expectedTerminationKind);
    assert.deepEqual(xiangqi.outcome(rep).winners, []);
    assert.deepEqual(xiangqi.outcome(rep).scores, [0.5, 0.5]);

    // 3. Natural limit draw (custom 10 half-moves limit)
    const nf = GOLDEN_FIXTURES.NATURAL_LIMIT_DRAW;
    let nat = createPositionFromFen(nf.fen, { noCaptureLimit: nf.noCaptureLimit });
    for (const moveId of nf.moves) {
      const seat = xiangqi.actors(nat)[0];
      nat = xiangqi.apply(nat, seat, moveId);
    }
    assert.equal(nat.terminationKind, nf.expectedTerminationKind);
    assert.deepEqual(xiangqi.outcome(nat).winners, []);
    assert.deepEqual(xiangqi.outcome(nat).scores, [0.5, 0.5]);

    // 4. Insufficient attacking material draw
    const imf = GOLDEN_FIXTURES.INSUFFICIENT_MATERIAL_DRAW;
    let ins = createPositionFromFen(imf.fen);
    assert.equal(xiangqi.outcome(ins), null);
    ins = xiangqi.apply(ins, 0, imf.captureLastAttackerMove);
    assert.equal(ins.terminationKind, imf.expectedTerminationKind);
    assert.deepEqual(xiangqi.outcome(ins).winners, []);
    assert.deepEqual(xiangqi.outcome(ins).scores, [0.5, 0.5]);
  });
});

describe('信号、估值、等级缩放 Bot 与完整有限对局', () => {
  test('signals 输出全部合同标量且反映真实战术态势', () => {
    const init = xiangqi.create({ seats: 2 });
    const initView = xiangqi.observe(init, 0);
    const initLegal = xiangqi.legal(init, 0);
    const initSignals = xiangqi.signals(initView, initLegal);

    for (const key of botContract.signals) {
      assert.equal(typeof initSignals[key], 'number', `Signal ${key} must be a number`);
      assert.ok(Number.isFinite(initSignals[key]), `Signal ${key} must be finite`);
    }
    assert.equal(initSignals.materialDiff, 0);
    assert.equal(initSignals.inCheck, 0);
    assert.equal(initSignals.canWinNow, 0);
    assert.equal(initSignals.mobility, 44);
    assert.equal(initSignals.chariotCount, 2);
    assert.equal(initSignals.cannonCount, 2);
    assert.equal(initSignals.horseCount, 2);
    assert.equal(initSignals.longCheckRisk, 0);

    const mate = createPositionFromFen(GOLDEN_FIXTURES.CHECKMATE_IN_ONE.fen);
    const mateSig = xiangqi.signals(xiangqi.observe(mate, 0), xiangqi.legal(mate, 0));
    assert.equal(mateSig.canWinNow, 1);
    assert.equal(mateSig.canCheck, 1);

    const chk = createPositionFromFen(GOLDEN_FIXTURES.SELF_CHECK_CANNON_SCREEN.fen);
    const chkSig = xiangqi.signals(xiangqi.observe(chk, 0), xiangqi.legal(chk, 0));
    assert.equal(chkSig.inCheck, 1);
  });

  test('evaluate 输出诚实指标（calibrated=false）、全覆盖合法动作且准确区分好坏着', () => {
    const f = GOLDEN_FIXTURES.TACTICAL_FREE_CHARIOT;
    const state = createPositionFromFen(f.fen);
    const view = xiangqi.observe(state, 0);
    const legal = xiangqi.legal(state, 0);

    const lowBudget = xiangqi.evaluate(view, legal, { maxNodes: legal.length, depth: 1 });
    const stdBudget = xiangqi.evaluate(view, legal, { maxNodes: 3000, depth: 2 });
    const stdBudgetRepeat = xiangqi.evaluate(view, legal, { maxNodes: 3000, depth: 2 });

    assert.deepEqual(stdBudgetRepeat, stdBudget, 'evaluate must be deterministic');
    assert.equal(stdBudget.metric, 'expectedScore');
    assert.equal(stdBudget.calibrated, false);
    assert.equal(stdBudget.version, EVALUATOR_VERSION);
    assert.ok(Number.isInteger(stdBudget.samples) && stdBudget.samples >= legal.length);
    assert.ok(stdBudget.samples >= lowBudget.samples);
    assert.equal(Object.keys(stdBudget.values).length, legal.length);

    for (const action of legal) {
      const v = stdBudget.values[action.id];
      assert.equal(typeof v, 'number');
      assert.ok(Number.isFinite(v) && v >= 0 && v <= 1);
    }

    assert.ok(
      stdBudget.values[f.bestMove] > stdBudget.values[f.tradeMove],
      `Free chariot ${f.bestMove} (${stdBudget.values[f.bestMove]}) should beat trade ${f.tradeMove} (${stdBudget.values[f.tradeMove]})`,
    );
    assert.ok(
      stdBudget.values[f.tradeMove] > stdBudget.values[f.blunderMove],
      `Trade ${f.tradeMove} (${stdBudget.values[f.tradeMove]}) should beat blunder ${f.blunderMove} (${stdBudget.values[f.blunderMove]})`,
    );
    for (const action of legal) {
      if (action.id === f.bestMove) continue;
      assert.ok(
        stdBudget.values[f.bestMove] > stdBudget.values[action.id],
        `Unique free chariot ${f.bestMove} (${stdBudget.values[f.bestMove]}) should beat every alternative ${action.id} (${stdBudget.values[action.id]})`,
      );
    }

    // Preserved poisoned-chariot position regression: 2-ply static evaluator still ranks e5c5 uniquely first.
    const trap = GOLDEN_FIXTURES.TACTICAL_POISONED_CHARIOT;
    const trapState = createPositionFromFen(trap.fen);
    const trapView = xiangqi.observe(trapState, 0);
    const trapLegal = xiangqi.legal(trapState, 0);
    const trapEval = xiangqi.evaluate(trapView, trapLegal, { maxNodes: 3000, depth: 2 });
    assert.ok(
      trapEval.values[trap.bestMove] > trapEval.values[trap.tradeMove],
      `Poisoned-chariot 2-ply eval ${trap.bestMove} (${trapEval.values[trap.bestMove]}) should beat trade ${trap.tradeMove} (${trapEval.values[trap.tradeMove]})`,
    );
    assert.ok(
      trapEval.values[trap.tradeMove] > trapEval.values[trap.blunderMove],
      `Poisoned-chariot 2-ply eval ${trap.tradeMove} (${trapEval.values[trap.tradeMove]}) should beat blunder ${trap.blunderMove} (${trapEval.values[trap.blunderMove]})`,
    );
    for (const action of trapLegal) {
      if (action.id === trap.bestMove) continue;
      assert.ok(
        trapEval.values[trap.bestMove] > trapEval.values[action.id],
        `Poisoned-chariot 2-ply eval ${trap.bestMove} (${trapEval.values[trap.bestMove]}) should beat alternative ${action.id} (${trapEval.values[action.id]})`,
      );
    }

    // Exact mate-in-1 scores 1.0
    const mateState = createPositionFromFen(GOLDEN_FIXTURES.CHECKMATE_IN_ONE.fen);
    const mateEval = xiangqi.evaluate(
      xiangqi.observe(mateState, 0),
      xiangqi.legal(mateState, 0),
      { maxNodes: 600, depth: 1 },
    );
    assert.equal(mateEval.values[GOLDEN_FIXTURES.CHECKMATE_IN_ONE.winningMove], 1);
  });

  test('等级缩放战术搜索工作量有界，能找到绝杀、困毙与免费吃子，且支持战术意图动作', () => {
    // Classic 1..3 configs remain intact while levels 6..10 have distinct strictly increasing bounded budgets.
    assert.equal(LEVEL_CONFIGS[1].maxDepth, 1);
    assert.equal(LEVEL_CONFIGS[1].maxNodes, 120);
    assert.equal(LEVEL_CONFIGS[2].maxDepth, 2);
    assert.equal(LEVEL_CONFIGS[2].maxNodes, 1800);
    assert.equal(LEVEL_CONFIGS[3].maxDepth, 3);
    assert.equal(LEVEL_CONFIGS[3].maxNodes, 5000);
    for (let lvl = 1; lvl <= 10; lvl += 1) {
      assert.ok(LEVEL_CONFIGS[lvl], `LEVEL_CONFIGS[${lvl}] must exist`);
      if (lvl > 1) {
        assert.ok(
          LEVEL_CONFIGS[lvl].maxNodes > LEVEL_CONFIGS[lvl - 1].maxNodes,
          `Level ${lvl} maxNodes (${LEVEL_CONFIGS[lvl].maxNodes}) must exceed level ${lvl - 1} (${LEVEL_CONFIGS[lvl - 1].maxNodes})`,
        );
      }
    }

    const init = xiangqi.create({ seats: 2 });
    const initView = xiangqi.observe(init, 0);
    const initLegal = xiangqi.legal(init, 0);
    const l1 = searchBestMove(initView, initLegal, 1);
    const l2 = searchBestMove(initView, initLegal, 2);
    const l3 = searchBestMove(initView, initLegal, 3);
    const l5 = searchBestMove(initView, initLegal, 5);
    const l6 = searchBestMove(initView, initLegal, 6);
    const l10 = searchBestMove(initView, initLegal, 10);

    assert.ok(l1.nodes <= LEVEL_CONFIGS[1].maxNodes);
    assert.ok(l2.nodes <= LEVEL_CONFIGS[2].maxNodes);
    assert.ok(l3.nodes <= LEVEL_CONFIGS[3].maxNodes);
    assert.ok(l5.nodes <= LEVEL_CONFIGS[5].maxNodes);
    assert.ok(l6.nodes <= LEVEL_CONFIGS[6].maxNodes);
    assert.ok(l10.nodes <= LEVEL_CONFIGS[10].maxNodes);
    assert.ok(l2.nodes >= l1.nodes);
    assert.ok(l3.nodes >= l2.nodes);
    assert.ok(l6.nodes >= l5.nodes);
    assert.ok(
      l10.nodes > LEVEL_CONFIGS[5].maxNodes,
      `Level 10 (${l10.nodes} nodes) must use a distinct budget above level 5 (${LEVEL_CONFIGS[5].maxNodes})`,
    );
    for (const res of [l1, l2, l3, l5, l6, l10]) {
      assert.ok(initLegal.some((a) => a.id === res.actionId));
    }

    // Simple undefended free-chariot capture is uniquely optimal across levels 1, 2, 3, and 5.
    const freeState = createPositionFromFen(GOLDEN_FIXTURES.TACTICAL_FREE_CHARIOT.fen);
    const freeView = xiangqi.observe(freeState, 0);
    const freeLegal = xiangqi.legal(freeState, 0);
    for (const lvl of [1, 2, 3, 5]) {
      assert.equal(
        xiangqi.bot(freeView, freeLegal, lvl),
        GOLDEN_FIXTURES.TACTICAL_FREE_CHARIOT.bestMove,
        `Level ${lvl} must find unique free chariot capture ${GOLDEN_FIXTURES.TACTICAL_FREE_CHARIOT.bestMove}`,
      );
    }

    // Preserved poisoned-chariot position: bounded quiescence recapture continuation resolves
    // 1. e5c5 e7f7+ 2. i1f1 f7f1+ 3. f0f1 cleanly at levels 2 and 3, while the 6-ply forced
    // refutation line (1. e5c5 a7a0+ 2. f0f1 e7f7+ 3. c5f5 f7f5#) proves the deeper tactical trap.
    const trap = GOLDEN_FIXTURES.TACTICAL_POISONED_CHARIOT;
    const trapState = createPositionFromFen(trap.fen);
    const trapView = xiangqi.observe(trapState, 0);
    const trapLegal = xiangqi.legal(trapState, 0);
    assert.equal(xiangqi.bot(trapView, trapLegal, 2), trap.bestMove);
    assert.equal(xiangqi.bot(trapView, trapLegal, 3), trap.bestMove);
    let trapRefutation = trapState;
    for (const moveId of trap.mateRefutationMoves) {
      const seat = xiangqi.actors(trapRefutation)[0];
      trapRefutation = roundtripJson(xiangqi.apply(trapRefutation, seat, moveId));
    }
    assert.equal(trapRefutation.terminationKind, trap.expectedRefutationTermination);
    assert.deepEqual(xiangqi.outcome(trapRefutation).winners, [1]);
    assert.deepEqual(xiangqi.outcome(trapRefutation).scores, [0, 1]);

    // Open-back-rank zwischenzug check i1i9+ is strictly stronger than immediate e5c5:
    // interposition 1...e7e9 loses to forced checkmate, and evasion 1...d9d8 still leaves e5c5 free.
    const zw = GOLDEN_FIXTURES.TACTICAL_ZWISCHENZUG;
    const zwState = createPositionFromFen(zw.fen);
    const zwView = xiangqi.observe(zwState, 0);
    const zwLegal = xiangqi.legal(zwState, 0);
    assert.equal(xiangqi.bot(zwView, zwLegal, 2), zw.zwischenzugMove);
    assert.equal(xiangqi.bot(zwView, zwLegal, 3), zw.zwischenzugMove);
    let zwRefutation = zwState;
    for (const moveId of zw.interposeRefutationMoves) {
      const seat = xiangqi.actors(zwRefutation)[0];
      zwRefutation = roundtripJson(xiangqi.apply(zwRefutation, seat, moveId));
    }
    assert.equal(zwRefutation.terminationKind, zw.expectedRefutationTermination);
    assert.deepEqual(xiangqi.outcome(zwRefutation).winners, [0]);
    assert.deepEqual(xiangqi.outcome(zwRefutation).scores, [1, 0]);

    let zwEvaded = xiangqi.apply(zwState, 0, zw.zwischenzugMove);
    zwEvaded = xiangqi.apply(zwEvaded, 1, zw.evasionReply);
    const followUpCapture = xiangqi.legal(zwEvaded, 0).find((a) => a.id === zw.immediateCaptureMove);
    assert.ok(followUpCapture, 'After 1. i1i9+ d9d8, 2. e5c5 must still be legal');
    assert.equal(followUpCapture.capture?.type, 'chariot');

    // Both CHECKMATE_IN_ONE and STALEMATE_LOSS_IN_ONE have multiple equal legal instant wins
    // under xiangqi rules; assert each fixture's designated golden move terminationKind separately
    // and verify bot / winNow each apply to an immediate seat-0 win by checkmate or stalemate.
    const assertInstantRedWin = (state, moveId, label) => {
      const next = xiangqi.apply(state, 0, moveId);
      const res = xiangqi.outcome(next);
      assert.ok(res, `${label} (${moveId}) must win immediately`);
      assert.deepEqual(res.winners, [0], `${label} (${moveId}) must award win to seat 0`);
      assert.deepEqual(res.scores, [1, 0], `${label} (${moveId}) must score [1, 0]`);
      assert.ok(
        next.terminationKind === 'checkmate' || next.terminationKind === 'stalemate',
        `${label} (${moveId}) must terminate by checkmate or stalemate, got ${String(next.terminationKind)}`,
      );
      return next;
    };

    const mateFixture = GOLDEN_FIXTURES.CHECKMATE_IN_ONE;
    const mateState = createPositionFromFen(mateFixture.fen);
    const mateGoldenEnd = assertInstantRedWin(mateState, mateFixture.winningMove, 'CHECKMATE_IN_ONE golden');
    assert.equal(mateGoldenEnd.terminationKind, mateFixture.expectedTerminationKind);
    const mateView = xiangqi.observe(mateState, 0);
    const mateLegal = xiangqi.legal(mateState, 0);
    assertInstantRedWin(mateState, xiangqi.bot(mateView, mateLegal, 2), 'CHECKMATE_IN_ONE bot(level 2)');
    assertInstantRedWin(
      mateState,
      choosePolicyAction(mateView, mateLegal, 'winNow', 1),
      'CHECKMATE_IN_ONE winNow',
    );

    const staleFixture = GOLDEN_FIXTURES.STALEMATE_LOSS_IN_ONE;
    const staleState = createPositionFromFen(staleFixture.fen);
    const staleGoldenEnd = assertInstantRedWin(staleState, staleFixture.winningMove, 'STALEMATE_LOSS_IN_ONE golden');
    assert.equal(staleGoldenEnd.terminationKind, staleFixture.expectedTerminationKind);
    const staleView = xiangqi.observe(staleState, 0);
    const staleLegal = xiangqi.legal(staleState, 0);
    assertInstantRedWin(staleState, xiangqi.bot(staleView, staleLegal, 2), 'STALEMATE_LOSS_IN_ONE bot(level 2)');
    assertInstantRedWin(
      staleState,
      choosePolicyAction(staleView, staleLegal, 'winNow', 1),
      'STALEMATE_LOSS_IN_ONE winNow',
    );

    // Every declarative action key in botContract.actions yields a legal move.
    for (const actionKey of botContract.actions) {
      const picked = xiangqi.bot(initView, initLegal, actionKey);
      assert.ok(initLegal.some((a) => a.id === picked), `Policy action ${actionKey} must return a legal move`);
    }
  });

  test('完整有限 Bot 对局至终局，且 JSON 往返与固定着法重放结果完全一致', () => {
    let state = xiangqi.create({ seats: 2, options: { noCaptureLimit: 40 } });
    const transcript = [];
    const maxPlies = 500;

    while (xiangqi.outcome(state) === null && transcript.length < maxPlies) {
      const activeSeats = xiangqi.actors(state);
      assert.equal(activeSeats.length, 1);
      const seat = activeSeats[0];
      const view = roundtripJson(xiangqi.observe(state, seat));
      const legal = xiangqi.legal(state, seat);
      assert.ok(legal.length > 0);

      // Seat 0 uses Level 2 tactical search; Seat 1 uses Level 1 to exercise asymmetric play.
      const level = seat === 0 ? 2 : 1;
      const moveId = xiangqi.bot(view, legal, level);
      assert.ok(legal.some((a) => a.id === moveId), `Bot returned illegal move ${moveId}`);

      transcript.push({ seat, moveId });
      state = roundtripJson(xiangqi.apply(state, seat, moveId));
    }

    const finalOutcome = xiangqi.outcome(state);
    assert.ok(finalOutcome !== null, `Bot game must finish within ${maxPlies} plies`);
    assert.ok(transcript.length >= 2);
    assert.deepEqual(xiangqi.actors(state), []);
    assert.equal(finalOutcome.scores.length, 2);
    assert.equal(finalOutcome.scores[0] + finalOutcome.scores[1], 1);
    assert.equal(typeof finalOutcome.reason, 'string');
    assert.ok(finalOutcome.reason.length > 0);

    // Deterministic replay from scratch must yield exact same state and outcome.
    let replayed = xiangqi.create({ seats: 2, options: { noCaptureLimit: 40 } });
    for (const step of transcript) {
      replayed = xiangqi.apply(replayed, step.seat, step.moveId);
    }
    assert.deepEqual(replayed, state);
    assert.deepEqual(xiangqi.outcome(replayed), finalOutcome);
  });

  test('真人（0号位）与 Bot（1号位）交替对局链路正常推进', () => {
    let state = xiangqi.create({ seats: 2 });
    const preferredHumanMoves = ['h2e2', 'h0g2', 'i0h0'];

    for (let turn = 0; turn < preferredHumanMoves.length; turn += 1) {
      assert.deepEqual(xiangqi.actors(state), [0]);
      const humanLegal = xiangqi.legal(state, 0);
      assert.ok(humanLegal.length > 0);
      const preferred = preferredHumanMoves[turn];
      if (turn === 0) {
        assert.ok(humanLegal.some((a) => a.id === preferred), 'Opening move h2e2 must be legal');
      }
      const humanMove = humanLegal.some((a) => a.id === preferred) ? preferred : humanLegal[0].id;
      state = roundtripJson(xiangqi.apply(state, 0, humanMove));
      if (xiangqi.outcome(state)) break;

      assert.deepEqual(xiangqi.actors(state), [1]);
      const botView = xiangqi.observe(state, 1);
      const botLegal = xiangqi.legal(state, 1);
      const botMove = xiangqi.bot(botView, botLegal, 2);
      assert.ok(botLegal.some((a) => a.id === botMove));
      state = roundtripJson(xiangqi.apply(state, 1, botMove));
    }

    assert.equal(state.ply, 6);
    assert.equal(xiangqi.observe(state, 0).fullMove, 4);
  });
});
