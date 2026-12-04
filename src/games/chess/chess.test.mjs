import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import chessPlugin, {
  CHESS_BOT_TEMPLATE,
  CLAIM_DRAW_ACTION_ID,
  CLAIM_DRAW_MOVE_PREFIX,
  EVALUATOR_VERSION,
  INITIAL_FEN,
  LEGACY_NAMED_LEVELS,
  NUMERIC_LEVEL_BUDGETS,
  PUBLIC_OPTIONS,
  makeClaimDrawMoveActionId,
  parseClaimDrawActionId,
  resolveLevelConfig,
} from './index.mjs';
import { GOLDEN_FIXTURES } from './fixtures.mjs';
import { chooseBotAction, parseBotProfile } from '../../platform/bot.mjs';
import { compileStrategy } from '../../bot-authoring/index.mjs';
import { loadCatalog } from '../../server/catalog.mjs';
import { openRandom } from '../../server/random.mjs';
import { createMatchService } from '../../server/matches.mjs';
import { openStorage } from '../../server/storage.mjs';
import { assessDecision } from '../../events/analysis.mjs';

function playMoves(initialState, moves) {
  let state = initialState;
  for (const moveId of moves) {
    const activeActors = chessPlugin.actors(state);
    assert.equal(activeActors.length, 1, `执行着法 ${moveId} 前应恰好有 1 位行动者`);
    state = chessPlugin.apply(state, activeActors[0], moveId);
  }
  return state;
}

function getSquarePiece(view, square) {
  const c = square.charCodeAt(0) - 97;
  const r = 8 - Number.parseInt(square[1], 10);
  return view.board[r][c];
}

function legalIds(state, seat) {
  return chessPlugin.legal(state, seat).map((a) => a.id);
}

describe('国际象棋插件合同与状态完整性', () => {
  it('满足插件基础元信息、开局合法着法数、规则摘要与席位/FEN 边界校验', () => {
    assert.equal(chessPlugin.id, 'chess');
    assert.equal(chessPlugin.title, '国际象棋');
    assert.equal(chessPlugin.minSeats, 2);
    assert.equal(chessPlugin.maxSeats, 2);
    assert.equal(chessPlugin.evaluatorVersion, EVALUATOR_VERSION);
    assert.deepEqual(chessPlugin.publicOptions, [...PUBLIC_OPTIONS]);
    assert.ok(chessPlugin.publicOptions.includes('randomFirst'));
    assert.ok(chessPlugin.ruleSummary && typeof chessPlugin.ruleSummary === 'object');
    assert.deepEqual(JSON.parse(JSON.stringify(chessPlugin.ruleSummary)), chessPlugin.ruleSummary);

    assert.throws(() => chessPlugin.create({ seats: 1 }));
    assert.throws(() => chessPlugin.create({ seats: 3 }));
    assert.throws(() => chessPlugin.create({ seats: 0 }));
    assert.throws(() => chessPlugin.create({ seats: 2, options: { fen: 'invalid-fen' } }));
    assert.throws(
      () => chessPlugin.create({ seats: 2, options: { fen: '4k3/8/8/8/8/8/4R3/4K3 w - - 0 1' } }),
      '非行棋方的王已被将军的非法 FEN 必须被拒绝'
    );
    assert.throws(
      () => chessPlugin.create({ seats: 2, options: { fen: '4k3/8/8/8/8/8/8/4K3 w K - 0 1' } }),
      '缺少对应车却声明易位权的非法 FEN 必须被拒绝'
    );
    assert.throws(() => chessPlugin.create({ seats: 2, options: [] }));
    assert.throws(() => chessPlugin.create({ seats: 2, options: { randomFirst: 'yes' } }));
    assert.throws(() => chessPlugin.create({ seats: 2, options: { randomColors: 1 } }));

    const state = chessPlugin.create({ seats: 2 });
    assert.equal(state.fen, INITIAL_FEN);
    assert.deepEqual(chessPlugin.actors(state), [0]);
    assert.equal(chessPlugin.outcome(state), null);

    const whiteLegal = chessPlugin.legal(state, 0);
    assert.equal(whiteLegal.length, 20, '标准开局白方应恰好有 20 个合法着法');
    assert.deepEqual(chessPlugin.legal(state, 1), []);
    assert.equal(new Set(whiteLegal.map((a) => a.id)).size, 20);
    for (const action of whiteLegal) {
      assert.equal(typeof action.id, 'string');
      assert.equal(typeof action.label, 'string');
      assert.ok(action.label.length > 0);
    }

    const view0 = chessPlugin.observe(state, 0);
    const view1 = chessPlugin.observe(state, 1);
    const spectator = chessPlugin.observe(state, null);
    assert.equal(view0.kind, 'chess');
    assert.equal(view0.perspectiveColor, 'w');
    assert.equal(view1.perspectiveColor, 'b');
    assert.equal(spectator.seat, null);
    assert.equal(view0.board.length, 8);
    assert.equal(view0.board[0].length, 8);
    assert.throws(() => chessPlugin.observe(state, 2));
  });

  it('randomFirst 与 randomColors 优先使用 rng.forDomain("seats") 且兼容旧版 int/shuffle RNG', () => {
    const calls = {
      domains: [],
      rootInt: 0,
      rootShuffle: 0,
      seatsInt: 0,
      gameInt: 0,
      dealInt: 0,
    };
    const dealSeq = [2, 5, 9];
    let dealCursor = 0;

    const seatsStream = {
      int(n) {
        assert.equal(n, 2);
        calls.seatsInt += 1;
        return 1;
      },
      shuffle(arr) {
        return arr.slice().reverse();
      },
    };
    const gameStream = {
      int() {
        calls.gameInt += 1;
        return 0;
      },
    };
    const dealStream = {
      int() {
        calls.dealInt += 1;
        const val = dealSeq[dealCursor % dealSeq.length];
        dealCursor += 1;
        return val;
      },
      shuffle(arr) {
        calls.dealInt += 1;
        dealCursor += 1;
        return arr.slice();
      },
    };
    const domainRng = {
      int() {
        calls.rootInt += 1;
        return 0;
      },
      shuffle(arr) {
        calls.rootShuffle += 1;
        return arr.slice();
      },
      forDomain(domain) {
        calls.domains.push(domain);
        if (domain === 'seats') return seatsStream;
        if (domain === 'game') return gameStream;
        if (domain === 'deal') return dealStream;
        throw new Error(`unexpected rng domain: ${domain}`);
      },
    };

    const byRandomFirst = chessPlugin.create({
      seats: 2,
      rng: domainRng,
      options: { randomFirst: true },
    });
    assert.deepEqual(byRandomFirst.seatColors, ['b', 'w']);
    assert.deepEqual(byRandomFirst.colorSeats, { w: 1, b: 0 });
    assert.deepEqual(chessPlugin.actors(byRandomFirst), [1]);
    assert.deepEqual(calls.domains, ['seats']);
    assert.equal(calls.seatsInt, 1);
    assert.equal(calls.rootInt, 0, '存在 forDomain 时不得消耗根随机流');
    assert.equal(calls.rootShuffle, 0);
    assert.equal(calls.gameInt, 0, '不得扰动 game 随机流');
    assert.equal(calls.dealInt, 0, '不得扰动 deal 随机流');
    assert.equal(dealCursor, 0);

    // Confirm randomColors alias also uses seats domain stream
    const byRandomColors = chessPlugin.create({
      seats: 2,
      rng: domainRng,
      options: { randomColors: true },
    });
    assert.deepEqual(byRandomColors.seatColors, ['b', 'w']);
    assert.deepEqual(calls.domains, ['seats', 'seats']);
    assert.equal(calls.seatsInt, 2);
    assert.equal(calls.rootInt, 0);
    assert.equal(calls.gameInt, 0);
    assert.equal(calls.dealInt, 0);

    // Shuffle-only seats domain stream works without touching root/game/deal
    let shuffleRootCalls = 0;
    const shuffleDomainRng = {
      int() {
        shuffleRootCalls += 1;
        return 0;
      },
      forDomain(domain) {
        assert.equal(domain, 'seats');
        return {
          shuffle(arr) {
            return arr.slice().reverse();
          },
        };
      },
    };
    const byShuffleDomain = chessPlugin.create({
      seats: 2,
      rng: shuffleDomainRng,
      options: { randomFirst: true },
    });
    assert.deepEqual(byShuffleDomain.seatColors, ['b', 'w']);
    assert.equal(shuffleRootCalls, 0);

    // Legacy RNG with int only (no forDomain)
    const legacyIntRng = { int: (n) => (n === 2 ? 1 : 0) };
    const swappedLegacyFirst = chessPlugin.create({
      seats: 2,
      rng: legacyIntRng,
      options: { randomFirst: true },
    });
    assert.deepEqual(swappedLegacyFirst.seatColors, ['b', 'w']);
    assert.deepEqual(chessPlugin.actors(swappedLegacyFirst), [1]);

    const swappedLegacyColors = chessPlugin.create({
      seats: 2,
      rng: legacyIntRng,
      options: { randomColors: true },
    });
    assert.deepEqual(swappedLegacyColors.seatColors, ['b', 'w']);

    // Legacy RNG with shuffle only (no forDomain, no int)
    const legacyShuffleRng = {
      shuffle(arr) {
        return arr.slice().reverse();
      },
    };
    const swappedLegacyShuffle = chessPlugin.create({
      seats: 2,
      rng: legacyShuffleRng,
      options: { randomFirst: true },
    });
    assert.deepEqual(swappedLegacyShuffle.seatColors, ['b', 'w']);

    // Default / randomFirst:false and explicit whiteSeat must NOT touch rng
    let touched = false;
    const strictUntouchedRng = {
      int() {
        touched = true;
        return 1;
      },
      shuffle(arr) {
        touched = true;
        return arr.slice();
      },
      forDomain() {
        touched = true;
        return { int: () => 1 };
      },
    };
    const defaultState = chessPlugin.create({ seats: 2, rng: strictUntouchedRng });
    assert.deepEqual(defaultState.seatColors, ['w', 'b']);
    const explicit = chessPlugin.create({
      seats: 2,
      rng: strictUntouchedRng,
      options: { whiteSeat: 1, randomFirst: true },
    });
    assert.deepEqual(chessPlugin.actors(explicit), [1]);
    assert.equal(touched, false, '默认配置或显式 whiteSeat 不得消耗任何随机流');

    // Missing or invalid RNG when randomFirst is enabled must throw
    assert.throws(() => chessPlugin.create({ seats: 2, options: { randomFirst: true } }));
    assert.throws(() =>
      chessPlugin.create({ seats: 2, rng: { int: () => 2 }, options: { randomFirst: true } })
    );

    // State immutability & JSON round-trip consistency
    const s0 = chessPlugin.create({ seats: 2 });
    const s0Copy = JSON.parse(JSON.stringify(s0));
    const s1 = chessPlugin.apply(s0, 0, 'e2e4');
    assert.deepEqual(s0, s0Copy, 'apply 不得修改原状态');

    const s1RoundTrip = JSON.parse(JSON.stringify(s1));
    assert.deepEqual(s1RoundTrip, s1);
    const s2 = chessPlugin.apply(s1RoundTrip, 1, 'e7e5');
    assert.equal(s2.ply, 2);
    assert.equal(s2.moves.length, 2);
  });

  it('严格拒绝越权席位、非法着法字符串、终局后再提交与无效和棋申诉', () => {
    const s0 = chessPlugin.create({ seats: 2 });
    assert.throws(() => chessPlugin.apply(s0, 1, 'e7e5'), '非当前席位行动必须抛错');
    assert.throws(() => chessPlugin.apply(s0, 0, 'e2e5'), '非法走法必须抛错');
    assert.throws(() => chessPlugin.apply(s0, 0, 'Nf3'), '非规范 UCI 动作必须抛错');
    assert.throws(() => chessPlugin.apply(s0, 0, ''), '空动作必须抛错');
    assert.throws(() => chessPlugin.apply(s0, 0, CLAIM_DRAW_ACTION_ID), '不满足条件时申诉和棋必须抛错');
    assert.throws(() => chessPlugin.apply(s0, 0, `${CLAIM_DRAW_MOVE_PREFIX}g1f3`), '未达重复条件时声明着法申诉和棋必须抛错');
    assert.throws(() => chessPlugin.apply(s0, 0, CLAIM_DRAW_MOVE_PREFIX), '空声明着法必须抛错');
    assert.throws(() => chessPlugin.apply(s0, 0, `${CLAIM_DRAW_MOVE_PREFIX}Nf3`), '非 UCI 声明着法必须抛错');

    assert.equal(makeClaimDrawMoveActionId('g1f3'), 'claim_draw:g1f3');
    assert.deepEqual(parseClaimDrawActionId('claim_draw'), { mode: 'current', moveId: null });
    assert.deepEqual(parseClaimDrawActionId('claim_draw:f6g8'), { mode: 'intended_move', moveId: 'f6g8' });
    assert.equal(parseClaimDrawActionId('claim_draw:Nf3').mode, 'invalid');
    assert.equal(parseClaimDrawActionId('e2e4'), null);
  });
});

describe('国际象棋金标夹具：将死（Checkmate）', () => {
  it('愚人杀：黑方 2 回合将死白方', () => {
    const fx = GOLDEN_FIXTURES.checkmate.foolsMate;
    const s0 = chessPlugin.create({ seats: 2 });
    const end = playMoves(s0, fx.moves);
    const res = chessPlugin.outcome(end);

    assert.ok(res);
    assert.deepEqual(res.winners, fx.expectedOutcome.winners);
    assert.deepEqual(res.scores, fx.expectedOutcome.scores);
    assert.equal(res.code, fx.expectedOutcome.code);
    assert.equal(res.winnerColor, fx.expectedOutcome.winnerColor);
    assert.deepEqual(chessPlugin.actors(end), []);
    assert.deepEqual(chessPlugin.legal(end, 0), []);
    assert.deepEqual(chessPlugin.legal(end, 1), []);
    assert.throws(() => chessPlugin.apply(end, 0, 'e2e4'));
  });

  it('学者杀：白方 4 回合将死黑方', () => {
    const fx = GOLDEN_FIXTURES.checkmate.scholarsMate;
    const s0 = chessPlugin.create({ seats: 2 });
    const end = playMoves(s0, fx.moves);
    const res = chessPlugin.outcome(end);

    assert.ok(res);
    assert.deepEqual(res.winners, fx.expectedOutcome.winners);
    assert.deepEqual(res.scores, fx.expectedOutcome.scores);
    assert.equal(res.code, fx.expectedOutcome.code);
    assert.equal(res.winnerColor, fx.expectedOutcome.winnerColor);
  });

  it('底线将死夹具', () => {
    const fx = GOLDEN_FIXTURES.checkmate.backRankMate;
    const s0 = chessPlugin.create({ seats: 2, options: { fen: fx.fen } });
    const end = chessPlugin.apply(s0, 0, fx.winningMove);
    const res = chessPlugin.outcome(end);

    assert.ok(res);
    assert.deepEqual(res.winners, fx.expectedOutcome.winners);
    assert.deepEqual(res.scores, fx.expectedOutcome.scores);
    assert.equal(res.code, 'checkmate');
  });
});

describe('国际象棋金标夹具：王车易位（Castling）', () => {
  it('合法白方王翼易位 O-O 与黑方后翼易位 O-O-O 正确移动王与车', () => {
    const fx = GOLDEN_FIXTURES.castling.legalKingsideAndQueenside;
    const s0 = chessPlugin.create({ seats: 2 });
    const end = playMoves(s0, fx.moves);
    const view = chessPlugin.observe(end, null);

    const wKing = getSquarePiece(view, fx.expectedWhiteKingSquare);
    const wRook = getSquarePiece(view, fx.expectedWhiteRookSquare);
    const bKing = getSquarePiece(view, fx.expectedBlackKingSquare);
    const bRook = getSquarePiece(view, fx.expectedBlackRookSquare);

    assert.equal(wKing?.code, 'wK');
    assert.equal(wRook?.code, 'wR');
    assert.equal(bKing?.code, 'bK');
    assert.equal(bRook?.code, 'bR');
    assert.equal(view.castling.w.kingSide, false);
    assert.equal(view.castling.w.queenSide, false);
    assert.equal(view.castling.b.kingSide, false);
    assert.equal(view.castling.b.queenSide, false);
  });

  it('穿越受攻格禁止王车易位（f1 受黑象攻击），另一侧安全易位允许', () => {
    const fx = GOLDEN_FIXTURES.castling.forbiddenThroughAttackedSquare;
    const s0 = chessPlugin.create({ seats: 2, options: { fen: fx.fen } });
    const ids = legalIds(s0, 0);

    assert.ok(!ids.includes(fx.forbiddenMove), '穿越受攻格 e1g1 必须被禁止');
    assert.ok(ids.includes(fx.allowedMove), '安全侧后翼易位 e1c1 应合法');
    assert.throws(() => chessPlugin.apply(s0, 0, fx.forbiddenMove));

    const s1 = chessPlugin.apply(s0, 0, fx.allowedMove);
    const view = chessPlugin.observe(s1, 0);
    assert.equal(getSquarePiece(view, 'c1')?.code, 'wK');
    assert.equal(getSquarePiece(view, 'd1')?.code, 'wR');
  });

  it('被将军时禁止借易位解将', () => {
    const fx = GOLDEN_FIXTURES.castling.forbiddenOutOfCheck;
    const s0 = chessPlugin.create({ seats: 2, options: { fen: fx.fen } });
    const ids = legalIds(s0, 0);
    for (const bad of fx.forbiddenMoves) {
      assert.ok(!ids.includes(bad));
      assert.throws(() => chessPlugin.apply(s0, 0, bad));
    }
  });

  it('目标格受攻击时禁止落入受攻格易位', () => {
    const fx = GOLDEN_FIXTURES.castling.forbiddenIntoCheck;
    const s0 = chessPlugin.create({ seats: 2, options: { fen: fx.fen } });
    const ids = legalIds(s0, 0);

    assert.ok(!ids.includes(fx.forbiddenMove));
    assert.ok(ids.includes(fx.allowedMove));
    assert.throws(() => chessPlugin.apply(s0, 0, fx.forbiddenMove));
  });

  it('王移动后回位仍永久丧失易位权', () => {
    const fx = GOLDEN_FIXTURES.castling.forbiddenAfterKingMoved;
    const s0 = chessPlugin.create({ seats: 2, options: { fen: fx.fen } });
    const sAfter = playMoves(s0, fx.moves);
    const ids = legalIds(sAfter, 0);

    for (const bad of fx.forbiddenMoves) {
      assert.ok(!ids.includes(bad));
      assert.throws(() => chessPlugin.apply(sAfter, 0, bad));
    }
  });
});

describe('国际象棋金标夹具：兵升变（Promotion）', () => {
  it('暴露后/车/象/马四种升变及吃子升变，支持低升变并拒绝省略升变子种', () => {
    const fx = GOLDEN_FIXTURES.promotion.fourChoicesAndCapture;
    const s0 = chessPlugin.create({ seats: 2, options: { fen: fx.fen } });
    const legal = chessPlugin.legal(s0, 0);
    const ids = legal.map((a) => a.id);

    for (const p of [...fx.expectedPushPromotions, ...fx.expectedCapturePromotions]) {
      assert.ok(ids.includes(p), `升变动作 ${p} 应合法`);
      const act = legal.find((a) => a.id === p);
      assert.equal(act.isPromotion, true);
    }

    for (const invalid of fx.invalidUnpromotedMoves) {
      assert.ok(!ids.includes(invalid));
      assert.throws(() => chessPlugin.apply(s0, 0, invalid));
    }

    const sUnder = chessPlugin.apply(s0, 0, fx.underpromotionMove);
    const vUnder = chessPlugin.observe(sUnder, 0);
    assert.equal(getSquarePiece(vUnder, 'g8')?.code, 'wN', '低升变应正确放置白马');

    const sCapturePromo = chessPlugin.apply(s0, 0, 'g7h8q');
    const vCap = chessPlugin.observe(sCapturePromo, 0);
    assert.equal(getSquarePiece(vCap, 'h8')?.code, 'wQ');
    assert.ok(vCap.captured.w.includes('r'));
  });
});

describe('国际象棋金标夹具：吃过路兵（En Passant）', () => {
  it('标准吃过路兵正确移除对方兵，且错过当回合后权利立即失效', () => {
    const fx = GOLDEN_FIXTURES.enPassant.standardAndExpiry;
    const s0 = chessPlugin.create({ seats: 2 });
    const sReady = playMoves(s0, fx.setupMoves);
    const readyLegal = chessPlugin.legal(sReady, 0);
    const epAction = readyLegal.find((a) => a.id === fx.enPassantMove);

    assert.ok(epAction, '紧邻回合应允许吃过路兵 e5d6');
    assert.equal(epAction.isEnPassant, true);
    assert.equal(epAction.isCapture, true);

    // Branch 1: execute en passant immediately
    const sTaken = chessPlugin.apply(sReady, 0, fx.enPassantMove);
    const vTaken = chessPlugin.observe(sTaken, 0);
    assert.equal(getSquarePiece(vTaken, 'd6')?.code, 'wP');
    assert.equal(getSquarePiece(vTaken, fx.capturedPawnSquare), null, '被吃的 d5 黑兵必须从棋盘移除');
    assert.ok(vTaken.captured.w.includes('p'));

    // Branch 2: skip en passant -> expired on next turn
    const sExpired = playMoves(sReady, fx.nonCaptureMoves);
    assert.ok(!legalIds(sExpired, 0).includes(fx.enPassantMove));
    assert.throws(() => chessPlugin.apply(sExpired, 0, fx.enPassantMove));
  });

  it('横向牵制下的吃过路兵暴露己方王，必须被禁止', () => {
    const fx = GOLDEN_FIXTURES.enPassant.forbiddenHorizontalPin;
    const s0 = chessPlugin.create({ seats: 2, options: { fen: fx.fen } });
    const s1 = chessPlugin.apply(s0, 1, fx.triggerMove);
    const ids = legalIds(s1, 0);

    assert.ok(!ids.includes(fx.forbiddenEnPassantMove), '横向牵制下的吃过路兵必须非法');
    assert.throws(() => chessPlugin.apply(s1, 0, fx.forbiddenEnPassantMove));
    assert.ok(ids.includes(fx.allowedPawnPush), '普通兵前进一步仍合法');
  });
});

describe('国际象棋金标夹具：逼和、子力不足、重复局面与和棋申诉', () => {
  it('逼和自动判和', () => {
    const fx = GOLDEN_FIXTURES.automaticDraws.stalemate;
    const s0 = chessPlugin.create({ seats: 2, options: { fen: fx.fen } });
    const end = chessPlugin.apply(s0, 0, fx.stalemateMove);
    const res = chessPlugin.outcome(end);

    assert.ok(res);
    assert.deepEqual(res.winners, fx.expectedOutcome.winners);
    assert.deepEqual(res.scores, fx.expectedOutcome.scores);
    assert.equal(res.code, 'stalemate');
    assert.deepEqual(chessPlugin.actors(end), []);
  });

  it('子力不足自动判和（单象对单王）', () => {
    const fx = GOLDEN_FIXTURES.automaticDraws.insufficientMaterial;
    const s0 = chessPlugin.create({ seats: 2, options: { fen: fx.fen } });
    const end = chessPlugin.apply(s0, 0, fx.triggerMove);
    const res = chessPlugin.outcome(end);

    assert.ok(res);
    assert.deepEqual(res.winners, []);
    assert.deepEqual(res.scores, [0.5, 0.5]);
    assert.equal(res.code, 'insufficient_material');
  });

  it('FIDE 9.2 三次重复：过早申诉拒绝、声明下一着申诉、当前局面申诉与五次重复自动判和', () => {
    const cycle = GOLDEN_FIXTURES.repetitionAndDrawClaims.knightDanceCycle;
    const s0 = chessPlugin.create({ seats: 2 });

    // After 1 cycle (ply 4): repetitionCount === 2, no move creates 3rd occurrence -> premature!
    const sRep2 = playMoves(s0, cycle);
    assert.equal(sRep2.repetitionCount, 2);
    assert.equal(sRep2.drawClaim.available, false);
    assert.equal(sRep2.drawClaim.current, false);
    assert.equal(sRep2.drawClaim.intended, false);
    assert.ok(!legalIds(sRep2, 0).includes(CLAIM_DRAW_ACTION_ID));
    assert.ok(!legalIds(sRep2, 0).includes(makeClaimDrawMoveActionId('g1f3')));
    assert.throws(() => chessPlugin.apply(sRep2, 0, CLAIM_DRAW_ACTION_ID));
    assert.throws(() => chessPlugin.apply(sRep2, 0, makeClaimDrawMoveActionId('g1f3')));

    // After ply 6 (g1f3, g8f6): still premature (f3g1 only creates 2nd occurrence of P3)
    const sPly6 = playMoves(sRep2, ['g1f3', 'g8f6']);
    assert.equal(sPly6.drawClaim.available, false);
    assert.throws(() => chessPlugin.apply(sPly6, 0, CLAIM_DRAW_ACTION_ID));
    assert.throws(() => chessPlugin.apply(sPly6, 0, makeClaimDrawMoveActionId('f3g1')));

    // After ply 7 (f3g1, Black to move):
    // Current position has occurred only twice (current claim NOT legal),
    // but Black declaring intended move f6g8 creates the 3rd occurrence of the initial position (FIDE 9.2.1.1)!
    const sPly7 = chessPlugin.apply(sPly6, 0, 'f3g1');
    const intendedId = makeClaimDrawMoveActionId('f6g8');
    const ply7Legal = chessPlugin.legal(sPly7, 1);
    const ply7Ids = ply7Legal.map((a) => a.id);

    assert.equal(sPly7.repetitionCount, 2);
    assert.equal(sPly7.drawClaim.available, true);
    assert.equal(sPly7.drawClaim.current, false);
    assert.equal(sPly7.drawClaim.intended, true);
    assert.equal(sPly7.drawClaim.threefold, true);
    assert.equal(sPly7.drawClaim.currentThreefold, false);
    assert.equal(sPly7.drawClaim.intendedThreefold, true);
    assert.deepEqual(
      sPly7.drawClaim.intendedMoves.map((m) => m.actionId),
      [intendedId]
    );
    assert.ok(!ply7Ids.includes(CLAIM_DRAW_ACTION_ID), '当前局面仅重复 2 次，不得直接申诉当前局面和棋');
    assert.ok(ply7Ids.includes(intendedId), '声明 f6g8 触发第三次重复的显式动作必须合法');
    assert.ok(!ply7Ids.includes(makeClaimDrawMoveActionId('e7e5')), '非重复着法 e7e5 不得申诉和棋');
    assert.ok(!ply7Ids.includes(makeClaimDrawMoveActionId('b8c6')), '非重复着法 b8c6 不得申诉和棋');
    assert.throws(() => chessPlugin.apply(sPly7, 1, CLAIM_DRAW_ACTION_ID));
    assert.throws(() => chessPlugin.apply(sPly7, 1, makeClaimDrawMoveActionId('e7e5')));
    assert.throws(() => chessPlugin.apply(sPly7, 1, makeClaimDrawMoveActionId('f6f5')));

    const intendedActionMeta = ply7Legal.find((a) => a.id === intendedId);
    assert.equal(intendedActionMeta.kind, 'claim_draw');
    assert.equal(intendedActionMeta.claimMode, 'intended_move');
    assert.equal(intendedActionMeta.intendedMove, 'f6g8');
    assert.equal(intendedActionMeta.intendedSan, 'Ng8');
    assert.equal(intendedActionMeta.threefold, true);
    assert.equal(intendedActionMeta.fiftyMove, false);
    assert.equal(intendedActionMeta.resultingRepetitionCount, 3);

    // Branch A1: Black claims draw by declaring intended move f6g8 (FIDE 9.2.1.1)
    const sClaimedIntended = chessPlugin.apply(sPly7, 1, intendedId);
    const resIntended = chessPlugin.outcome(sClaimedIntended);
    assert.ok(resIntended);
    assert.deepEqual(resIntended.winners, []);
    assert.deepEqual(resIntended.scores, [0.5, 0.5]);
    assert.equal(resIntended.code, 'threefold_repetition_claim');
    assert.equal(resIntended.claimedBy, 1);
    assert.equal(resIntended.claimMode, 'intended_move');
    assert.equal(resIntended.intendedMove, 'f6g8');
    assert.equal(resIntended.intendedSan, 'Ng8');
    assert.deepEqual(resIntended.claimReasons, ['threefold_repetition']);
    assert.equal(sClaimedIntended.repetitionCount, 3);
    assert.equal(sClaimedIntended.ply, 8);
    assert.deepEqual(chessPlugin.actors(sClaimedIntended), []);
    assert.deepEqual(chessPlugin.legal(sClaimedIntended, 0), []);
    assert.deepEqual(chessPlugin.legal(sClaimedIntended, 1), []);
    assert.deepEqual(JSON.parse(JSON.stringify(sClaimedIntended)), sClaimedIntended);
    const viewClaimedIntended = chessPlugin.observe(sClaimedIntended, null);
    assert.equal(viewClaimedIntended.lastMove.id, intendedId);
    assert.equal(viewClaimedIntended.lastMove.intendedMove, 'f6g8');
    assert.equal(viewClaimedIntended.moveHistory.at(-1).claimedDraw, true);

    // After 2 full cycles (ply 8): repetitionCount === 3 -> current claim_draw legal (FIDE 9.2.1.2)
    // AND intended g1f3 ALSO legal (creates 3rd occurrence of P1), while non-repeating e2e4 is NOT!
    const sRep3 = chessPlugin.apply(sPly7, 1, 'f6g8');
    assert.equal(sRep3.repetitionCount, 3);
    assert.equal(sRep3.drawClaim.available, true);
    assert.equal(sRep3.drawClaim.current, true);
    assert.equal(sRep3.drawClaim.threefold, true);
    assert.equal(sRep3.drawClaim.currentThreefold, true);
    assert.equal(chessPlugin.outcome(sRep3), null);
    const rep3Ids = legalIds(sRep3, 0);
    assert.ok(rep3Ids.includes(CLAIM_DRAW_ACTION_ID));
    assert.ok(rep3Ids.includes(makeClaimDrawMoveActionId('g1f3')));
    assert.ok(!rep3Ids.includes(makeClaimDrawMoveActionId('e2e4')));
    assert.throws(() => chessPlugin.apply(sRep3, 0, makeClaimDrawMoveActionId('e2e4')));

    // Branch A2: White claims draw on current position (FIDE 9.2.1.2)
    const sClaimed = chessPlugin.apply(sRep3, 0, CLAIM_DRAW_ACTION_ID);
    const resClaimed = chessPlugin.outcome(sClaimed);
    assert.ok(resClaimed);
    assert.deepEqual(resClaimed.winners, []);
    assert.deepEqual(resClaimed.scores, [0.5, 0.5]);
    assert.equal(resClaimed.code, 'threefold_repetition_claim');
    assert.equal(resClaimed.claimedBy, 0);
    assert.equal(resClaimed.claimMode, 'current');
    assert.equal(resClaimed.intendedMove, null);
    assert.deepEqual(chessPlugin.actors(sClaimed), []);

    // Branch B: decline draw claim by breaking repetition -> claim disappears
    const sBroken = chessPlugin.apply(sRep3, 0, 'e2e4');
    assert.equal(sBroken.drawClaim.available, false);
    assert.equal(sBroken.drawClaim.current, false);
    assert.equal(sBroken.drawClaim.intended, false);
    assert.ok(!legalIds(sBroken, 1).includes(CLAIM_DRAW_ACTION_ID));

    // Branch C: continue repeating to 5 occurrences -> automatic fivefold draw (FIDE 9.6.1)
    const sRep5 = playMoves(sRep3, [...cycle, ...cycle]);
    const resAuto = chessPlugin.outcome(sRep5);
    assert.ok(resAuto);
    assert.deepEqual(resAuto.winners, []);
    assert.deepEqual(resAuto.scores, [0.5, 0.5]);
    assert.equal(resAuto.code, 'fivefold_repetition');
    assert.equal(resAuto.claimedBy, null);
    assert.deepEqual(chessPlugin.actors(sRep5), []);
    assert.throws(() => chessPlugin.apply(sRep5, 0, CLAIM_DRAW_ACTION_ID));
  });

  it('FIDE 9.2.2 重复局面细则：吃过路兵权与易位权变化前后不计为同一局面', () => {
    // 1. En passant right difference (FIDE 9.2.2.1)
    const epFx = GOLDEN_FIXTURES.repetitionAndDrawClaims.enPassantRepetitionNuance;
    const sEpStart = playMoves(chessPlugin.create({ seats: 2 }), epFx.setupMoves);
    // 1 full cycle + 3 plies (ply 11, Black to move): f6g8 only produces 2nd non-EP occurrence!
    const sEpPly11 = playMoves(sEpStart, [...epFx.cycle, 'g1f3', 'g8f6', 'f3g1']);
    assert.equal(sEpPly11.drawClaim.available, false);
    assert.throws(() => chessPlugin.apply(sEpPly11, 1, makeClaimDrawMoveActionId('f6g8')));
    // After f6g8 (ply 12, White to move): current non-EP position is count 2 (no current claim),
    // while White's g1f3 creates the 3rd occurrence of P1 -> intended claim_draw:g1f3 IS legal!
    const sEpPly12 = chessPlugin.apply(sEpPly11, 1, 'f6g8');
    assert.equal(sEpPly12.repetitionCount, 2);
    assert.equal(sEpPly12.drawClaim.current, false);
    assert.equal(sEpPly12.drawClaim.intended, true);
    assert.throws(() => chessPlugin.apply(sEpPly12, 0, CLAIM_DRAW_ACTION_ID));
    const sEpClaimed = chessPlugin.apply(sEpPly12, 0, makeClaimDrawMoveActionId('g1f3'));
    assert.equal(chessPlugin.outcome(sEpClaimed)?.code, 'threefold_repetition_claim');
    assert.equal(sEpClaimed.repetitionCount, 3);

    // 2. Castling right difference (FIDE 9.2.2.2)
    const casFx = GOLDEN_FIXTURES.repetitionAndDrawClaims.castlingRightsRepetitionNuance;
    const sCasStart = chessPlugin.create({ seats: 2, options: { fen: casFx.fen } });
    // After 1 full cycle + 3 plies (ply 7, Black to move): d8e8 only produces 2nd no-castling occurrence!
    const sCasPly7 = playMoves(sCasStart, [...casFx.cycle, 'h1g1', 'e8d8', 'g1h1']);
    assert.equal(sCasPly7.drawClaim.available, false);
    assert.throws(() => chessPlugin.apply(sCasPly7, 1, makeClaimDrawMoveActionId('d8e8')));
    // After d8e8 (ply 8, White to move): current count is 2 (no current claim),
    // while White's h1g1 creates the 3rd occurrence of P1 -> intended claim_draw:h1g1 IS legal!
    const sCasPly8 = chessPlugin.apply(sCasPly7, 1, 'd8e8');
    assert.equal(sCasPly8.repetitionCount, 2);
    assert.equal(sCasPly8.drawClaim.current, false);
    assert.equal(sCasPly8.drawClaim.intended, true);
    assert.throws(() => chessPlugin.apply(sCasPly8, 0, CLAIM_DRAW_ACTION_ID));
    const sCasClaimed = chessPlugin.apply(sCasPly8, 0, makeClaimDrawMoveActionId('h1g1'));
    assert.equal(chessPlugin.outcome(sCasClaimed)?.code, 'threefold_repetition_claim');
    assert.equal(sCasClaimed.repetitionCount, 3);
  });

  it('FIDE 9.3 五十步规则：过早申诉、第 99 半步声明着法、吃子/兵进重置、易位与优先规则', () => {
    const fx50 = GOLDEN_FIXTURES.repetitionAndDrawClaims.fiftyMoveThreshold;

    // At halfmoveClock = 98: completely premature (neither current nor intended draw claim legal)
    const s98 = chessPlugin.create({ seats: 2, options: { fen: fx50.fen98 } });
    assert.equal(s98.halfmoveClock, 98);
    assert.equal(s98.drawClaim.available, false);
    assert.equal(s98.drawClaim.current, false);
    assert.equal(s98.drawClaim.intended, false);
    assert.throws(() => chessPlugin.apply(s98, 0, CLAIM_DRAW_ACTION_ID));
    assert.throws(() => chessPlugin.apply(s98, 0, makeClaimDrawMoveActionId(fx50.quietMoveTo100)));

    // At halfmoveClock = 99: current claim_draw is premature,
    // intended quiet move claim_draw:h1g1 is legal (reaches 100), pawn pushes a2a3/a2a4 are NOT!
    const s99 = chessPlugin.create({ seats: 2, options: { fen: fx50.fen } });
    const quietClaimId = makeClaimDrawMoveActionId(fx50.quietMoveTo100);
    const pawnClaimId = makeClaimDrawMoveActionId(fx50.whitePawnResetMove);
    const s99Ids = legalIds(s99, 0);

    assert.equal(s99.halfmoveClock, 99);
    assert.equal(s99.drawClaim.available, true);
    assert.equal(s99.drawClaim.current, false);
    assert.equal(s99.drawClaim.intended, true);
    assert.equal(s99.drawClaim.currentFiftyMove, false);
    assert.equal(s99.drawClaim.intendedFiftyMove, true);
    assert.ok(!s99Ids.includes(CLAIM_DRAW_ACTION_ID));
    assert.ok(s99Ids.includes(quietClaimId));
    assert.ok(!s99Ids.includes(pawnClaimId));
    assert.ok(!s99Ids.includes(makeClaimDrawMoveActionId('a2a4')));
    assert.throws(() => chessPlugin.apply(s99, 0, CLAIM_DRAW_ACTION_ID));
    assert.throws(() => chessPlugin.apply(s99, 0, pawnClaimId));

    // Branch 99-A: White declares h1g1 and claims 50-move draw (FIDE 9.3.1)
    const sClaimed99 = chessPlugin.apply(s99, 0, quietClaimId);
    const res99 = chessPlugin.outcome(sClaimed99);
    assert.ok(res99);
    assert.deepEqual(res99.winners, []);
    assert.deepEqual(res99.scores, [0.5, 0.5]);
    assert.equal(res99.code, 'fifty_move_claim');
    assert.equal(res99.claimedBy, 0);
    assert.equal(res99.claimMode, 'intended_move');
    assert.equal(res99.intendedMove, fx50.quietMoveTo100);
    assert.equal(res99.intendedSan, 'Rg1');
    assert.equal(sClaimed99.halfmoveClock, 100);
    assert.deepEqual(chessPlugin.actors(sClaimed99), []);

    // Branch 99-B: White plays plain h1g1 -> reaches halfmoveClock 100 (Black to move)
    const s100 = chessPlugin.apply(s99, 0, fx50.quietMoveTo100);
    const blackIntendedId = makeClaimDrawMoveActionId(fx50.blackQuietMove);
    const s100Ids = legalIds(s100, 1);
    assert.equal(s100.halfmoveClock, 100);
    assert.equal(s100.drawClaim.available, true);
    assert.equal(s100.drawClaim.current, true);
    assert.equal(s100.drawClaim.fiftyMove, true);
    assert.equal(s100.drawClaim.currentFiftyMove, true);
    assert.equal(chessPlugin.outcome(s100), null);
    assert.ok(s100Ids.includes(CLAIM_DRAW_ACTION_ID));
    assert.ok(s100Ids.includes(blackIntendedId));

    // Branch 100-A: Black claims 50-move draw on current position (FIDE 9.3.2)
    const sClaimed50 = chessPlugin.apply(s100, 1, CLAIM_DRAW_ACTION_ID);
    const res50 = chessPlugin.outcome(sClaimed50);
    assert.ok(res50);
    assert.deepEqual(res50.scores, [0.5, 0.5]);
    assert.equal(res50.code, 'fifty_move_claim');
    assert.equal(res50.claimedBy, 1);
    assert.equal(res50.claimMode, 'current');
    assert.equal(res50.intendedMove, null);

    // Branch 100-B: Black claims 50-move draw via intended quiet move e8d8 (reaches 101)
    const sClaimed101 = chessPlugin.apply(s100, 1, blackIntendedId);
    const res101 = chessPlugin.outcome(sClaimed101);
    assert.ok(res101);
    assert.deepEqual(res101.scores, [0.5, 0.5]);
    assert.equal(res101.code, 'fifty_move_claim');
    assert.equal(res101.claimMode, 'intended_move');
    assert.equal(res101.intendedMove, fx50.blackQuietMove);
    assert.equal(sClaimed101.halfmoveClock, 101);

    // Branch 100-C: Play on and push pawn -> clock resets to 0
    const s101 = chessPlugin.apply(s100, 1, fx50.blackQuietMove);
    assert.equal(s101.halfmoveClock, 101);
    const sReset = chessPlugin.apply(s101, 0, fx50.whitePawnResetMove);
    assert.equal(sReset.halfmoveClock, 0);
    assert.equal(sReset.drawClaim.available, false);
    assert.throws(() => chessPlugin.apply(sReset, 1, CLAIM_DRAW_ACTION_ID));

    // Capture resets 50-move clock: capture cannot be declared for intended claim at 99 or 100
    const capFx = GOLDEN_FIXTURES.repetitionAndDrawClaims.fiftyMoveIntendedCaptureReset;
    const sCap99 = chessPlugin.create({ seats: 2, options: { fen: capFx.fen99 } });
    const cap99Ids = legalIds(sCap99, 0);
    assert.ok(!cap99Ids.includes(CLAIM_DRAW_ACTION_ID));
    assert.ok(!cap99Ids.includes(makeClaimDrawMoveActionId(capFx.captureResetMove)));
    assert.throws(() =>
      chessPlugin.apply(sCap99, 0, makeClaimDrawMoveActionId(capFx.captureResetMove))
    );
    for (const qm of capFx.quietClaimMoves) {
      assert.ok(cap99Ids.includes(makeClaimDrawMoveActionId(qm)));
    }
    const sCap100 = chessPlugin.create({ seats: 2, options: { fen: capFx.fen100 } });
    const cap100Ids = legalIds(sCap100, 0);
    assert.ok(cap100Ids.includes(CLAIM_DRAW_ACTION_ID));
    assert.ok(!cap100Ids.includes(makeClaimDrawMoveActionId(capFx.captureResetMove)));
    assert.throws(() =>
      chessPlugin.apply(sCap100, 0, makeClaimDrawMoveActionId(capFx.captureResetMove))
    );

    // Castling at halfmoveClock = 99 does NOT reset the clock -> valid FIDE 9.3.1 intended claim
    const cas50Fx = GOLDEN_FIXTURES.repetitionAndDrawClaims.fiftyMoveIntendedCastling;
    const sCas99 = chessPlugin.create({ seats: 2, options: { fen: cas50Fx.fen } });
    const casClaimId = makeClaimDrawMoveActionId(cas50Fx.castlingMove);
    assert.ok(legalIds(sCas99, 0).includes(casClaimId));
    const sCasClaimed = chessPlugin.apply(sCas99, 0, casClaimId);
    assert.equal(chessPlugin.outcome(sCasClaimed)?.code, 'fifty_move_claim');
    assert.equal(chessPlugin.outcome(sCasClaimed)?.intendedSan, 'O-O');
    assert.equal(sCasClaimed.halfmoveClock, 100);

    // Precedence: checkmate overrides intended 50-move claim at 99 & 100 (FIDE 5.1.1 / 9.3.1)
    const mateFx = GOLDEN_FIXTURES.repetitionAndDrawClaims.checkmateOverridesIntendedFiftyMove;
    const sMate99 = chessPlugin.create({ seats: 2, options: { fen: mateFx.fen99 } });
    const mate99Ids = legalIds(sMate99, 0);
    assert.ok(!mate99Ids.includes(CLAIM_DRAW_ACTION_ID));
    assert.ok(
      !mate99Ids.includes(makeClaimDrawMoveActionId(mateFx.winningMove)),
      '将死着法不得用于声明和棋申诉'
    );
    assert.throws(() =>
      chessPlugin.apply(sMate99, 0, makeClaimDrawMoveActionId(mateFx.winningMove))
    );
    assert.ok(mate99Ids.includes(makeClaimDrawMoveActionId(mateFx.quietDrawClaimMove)));
    const sMate99Win = chessPlugin.apply(sMate99, 0, mateFx.winningMove);
    assert.equal(chessPlugin.outcome(sMate99Win)?.code, 'checkmate');
    assert.deepEqual(chessPlugin.outcome(sMate99Win)?.winners, [0]);
    assert.deepEqual(chessPlugin.outcome(sMate99Win)?.scores, [1, 0]);
    const sMate99QuietDraw = chessPlugin.apply(
      sMate99,
      0,
      makeClaimDrawMoveActionId(mateFx.quietDrawClaimMove)
    );
    assert.equal(chessPlugin.outcome(sMate99QuietDraw)?.code, 'fifty_move_claim');
    assert.equal(
      chessPlugin.bot(chessPlugin.observe(sMate99, 0), chessPlugin.legal(sMate99, 0), 3),
      mateFx.winningMove
    );

    const sMate100 = chessPlugin.create({ seats: 2, options: { fen: mateFx.fen100 } });
    const mate100Ids = legalIds(sMate100, 0);
    assert.ok(mate100Ids.includes(CLAIM_DRAW_ACTION_ID));
    assert.ok(!mate100Ids.includes(makeClaimDrawMoveActionId(mateFx.winningMove)));
    assert.throws(() =>
      chessPlugin.apply(sMate100, 0, makeClaimDrawMoveActionId(mateFx.winningMove))
    );
    assert.equal(
      chessPlugin.bot(chessPlugin.observe(sMate100, 0), chessPlugin.legal(sMate100, 0), 3),
      mateFx.winningMove
    );

    // Simultaneous 9.2.1.1 threefold + 9.3.1 fifty-move intended claim precedence
    const bothFx = GOLDEN_FIXTURES.repetitionAndDrawClaims.simultaneousThreefoldAndFiftyMove;
    const sBothPly7 = playMoves(
      chessPlugin.create({ seats: 2, options: { fen: bothFx.fen } }),
      bothFx.setupMovesToPly7
    );
    assert.equal(sBothPly7.halfmoveClock, 99);
    assert.equal(sBothPly7.repetitionCount, 2);
    assert.equal(sBothPly7.drawClaim.current, false);
    assert.throws(() => chessPlugin.apply(sBothPly7, 1, CLAIM_DRAW_ACTION_ID));

    const bothClaimAction = chessPlugin
      .legal(sBothPly7, 1)
      .find((a) => a.id === makeClaimDrawMoveActionId(bothFx.bothClaimMove));
    assert.ok(bothClaimAction);
    assert.equal(bothClaimAction.threefold, true);
    assert.equal(bothClaimAction.fiftyMove, true);
    assert.deepEqual(bothClaimAction.claimReasons, ['threefold_repetition', 'fifty_move_rule']);

    const sBothClaimed = chessPlugin.apply(
      sBothPly7,
      1,
      makeClaimDrawMoveActionId(bothFx.bothClaimMove)
    );
    const resBoth = chessPlugin.outcome(sBothClaimed);
    assert.equal(resBoth.code, 'threefold_repetition_claim');
    assert.deepEqual(resBoth.claimReasons, ['threefold_repetition', 'fifty_move_rule']);
    assert.equal(sBothClaimed.repetitionCount, 3);
    assert.equal(sBothClaimed.halfmoveClock, 100);

    const sFiftyOnlyClaimed = chessPlugin.apply(
      sBothPly7,
      1,
      makeClaimDrawMoveActionId(bothFx.fiftyOnlyClaimMove)
    );
    const resFiftyOnly = chessPlugin.outcome(sFiftyOnlyClaimed);
    assert.equal(resFiftyOnly.code, 'fifty_move_claim');
    assert.deepEqual(resFiftyOnly.claimReasons, ['fifty_move_rule']);

    // 75-move automatic draw (FIDE 9.6.2)
    const fx75 = GOLDEN_FIXTURES.repetitionAndDrawClaims.seventyFiveMoveAutoDraw;
    const s149 = chessPlugin.create({ seats: 2, options: { fen: fx75.fen } });
    const s150 = chessPlugin.apply(s149, 0, fx75.triggerMove);
    const res75 = chessPlugin.outcome(s150);
    assert.ok(res75);
    assert.deepEqual(res75.scores, [0.5, 0.5]);
    assert.equal(res75.code, 'seventy_five_move');
    assert.equal(res75.claimedBy, null);

    // Checkmate on 150th half-move overrides 75-move draw and cannot be claimed as draw
    const fxMate150 = GOLDEN_FIXTURES.repetitionAndDrawClaims.checkmateOverridesSeventyFiveMove;
    const sMate149 = chessPlugin.create({ seats: 2, options: { fen: fxMate150.fen } });
    assert.throws(() =>
      chessPlugin.apply(sMate149, 0, makeClaimDrawMoveActionId(fxMate150.winningMove))
    );
    const sMate150 = chessPlugin.apply(sMate149, 0, fxMate150.winningMove);
    const resMate150 = chessPlugin.outcome(sMate150);
    assert.ok(resMate150);
    assert.deepEqual(resMate150.winners, [0]);
    assert.deepEqual(resMate150.scores, [1, 0]);
    assert.equal(resMate150.code, 'checkmate');
  });
});

describe('战术 PvE Bot、特征信号与开发者估值接口', () => {
  it('能发现一步杀、两步杀、吃悬空后、马抽将捉后并避让受攻后', () => {
    const puzzles = GOLDEN_FIXTURES.tacticalBotPuzzles;

    // 1. Mate in 1 (levels 1, 2, 3)
    const sM1 = chessPlugin.create({ seats: 2, options: { fen: puzzles.mateInOne.fen } });
    const vM1 = chessPlugin.observe(sM1, 0);
    const lM1 = chessPlugin.legal(sM1, 0);
    for (const lvl of [1, 2, 3]) {
      assert.equal(chessPlugin.bot(vM1, lM1, lvl), puzzles.mateInOne.expectedMove);
    }

    // 2. Mate in 2 (Level 3 tactical bot)
    const sM2 = chessPlugin.create({ seats: 2, options: { fen: puzzles.mateInTwo.fen } });
    const vM2 = chessPlugin.observe(sM2, 0);
    const lM2 = chessPlugin.legal(sM2, 0);
    assert.equal(chessPlugin.bot(vM2, lM2, 3), puzzles.mateInTwo.expectedMove);

    // 3. Capture hanging Queen
    const sHQ = chessPlugin.create({ seats: 2, options: { fen: puzzles.hangingQueen.fen } });
    const vHQ = chessPlugin.observe(sHQ, 0);
    const lHQ = chessPlugin.legal(sHQ, 0);
    assert.equal(chessPlugin.bot(vHQ, lHQ, 2), puzzles.hangingQueen.expectedMove);
    assert.equal(chessPlugin.bot(vHQ, lHQ, 3), puzzles.hangingQueen.expectedMove);

    // 4. Knight royal fork (King + Queen)
    const sFork = chessPlugin.create({ seats: 2, options: { fen: puzzles.knightRoyalFork.fen } });
    const vFork = chessPlugin.observe(sFork, 0);
    const lFork = chessPlugin.legal(sFork, 0);
    assert.equal(chessPlugin.bot(vFork, lFork, 3), puzzles.knightRoyalFork.expectedMove);

    // 5. Save attacked Queen (must move d4 Queen to a safe square)
    const sSave = chessPlugin.create({ seats: 2, options: { fen: puzzles.saveAttackedQueen.fen } });
    const vSave = chessPlugin.observe(sSave, 0);
    const lSave = chessPlugin.legal(sSave, 0);
    const chosenSave = chessPlugin.bot(vSave, lSave, 3);
    assert.ok(chosenSave.startsWith('d4'), `应移动受攻白后 d4，实际选择了 ${chosenSave}`);
    assert.ok(
      !puzzles.saveAttackedQueen.unsafeDestinations.includes(chosenSave.slice(2, 4)),
      `白后应撤离至安全格，实际选择了 ${chosenSave}`
    );

    // Determinism & profile object support
    const repeatChoice = chessPlugin.bot(vSave, lSave, 3);
    assert.equal(repeatChoice, chosenSave, '相同可见视角与难度必须产生确定性输出');
    const aggressiveChoice = chessPlugin.bot(vSave, lSave, { level: 3, style: 'aggressive' });
    assert.ok(lSave.some((a) => a.id === aggressiveChoice));
  });

  it('Bot 在劣势可申诉和棋时主动申诉，在优势时拒绝申诉继续争胜（含当前局面与声明下一着、多档位、多风格、无兵残局与三次重复）', () => {
    const isAnyDrawClaim = (id) =>
      id === CLAIM_DRAW_ACTION_ID || id.startsWith(CLAIM_DRAW_MOVE_PREFIX);

    const loseFx = GOLDEN_FIXTURES.tacticalBotPuzzles.losingSideClaimsDraw;
    const sLose = chessPlugin.create({ seats: 2, options: { fen: loseFx.fen } });
    const vLose = chessPlugin.observe(sLose, 0);
    const lLose = chessPlugin.legal(sLose, 0);
    for (const lvl of [1, 2, 3, 4, 5, 10, '10', 'strong', { level: 3, style: 'aggressive' }, { level: 3, style: 'solid' }]) {
      const moveLose = chessPlugin.bot(vLose, lLose, lvl);
      assert.equal(moveLose, CLAIM_DRAW_ACTION_ID, `劣势方在配置 ${JSON.stringify(lvl)} 下应申诉和棋`);
    }

    // Losing side at halfmoveClock = 99 (FIDE 9.3.1 intended-move draw claim only)
    const lose99Fx = GOLDEN_FIXTURES.tacticalBotPuzzles.losingSideIntendedFiftyMove;
    const sLose99 = chessPlugin.create({ seats: 2, options: { fen: lose99Fx.fen } });
    const vLose99 = chessPlugin.observe(sLose99, 0);
    const lLose99 = chessPlugin.legal(sLose99, 0);
    assert.ok(!lLose99.some((a) => a.id === CLAIM_DRAW_ACTION_ID));
    for (const lvl of [1, 2, 3, 4, 5, 10, 'strong', chessPlugin.botContract.template]) {
      const moveLose99 = chessPlugin.bot(vLose99, lLose99, lvl);
      assert.ok(
        moveLose99.startsWith(CLAIM_DRAW_MOVE_PREFIX),
        `第 99 半步劣势方在配置 ${JSON.stringify(lvl)} 下应主动声明下一着申诉和棋，实际为 ${moveLose99}`
      );
      const afterDraw = chessPlugin.apply(sLose99, 0, moveLose99);
      assert.equal(chessPlugin.outcome(afterDraw)?.code, 'fifty_move_claim');
      assert.deepEqual(chessPlugin.outcome(afterDraw)?.scores, [0.5, 0.5]);
    }

    const winFx = GOLDEN_FIXTURES.tacticalBotPuzzles.winningSideDeclinesDraw;
    const sWin = chessPlugin.create({ seats: 2, options: { fen: winFx.fen } });
    const vWin = chessPlugin.observe(sWin, 0);
    const lWin = chessPlugin.legal(sWin, 0);
    for (const lvl of [1, 2, 3, 4, 5, 10, 'strong', { level: 3, style: 'aggressive' }, { level: 3, style: 'solid' }]) {
      const moveWin = chessPlugin.bot(vWin, lWin, lvl);
      assert.ok(!isAnyDrawClaim(moveWin), `优势方在配置 ${JSON.stringify(lvl)} 下不得申诉和棋`);
      assert.ok(
        winFx.expectedResetMoves.includes(moveWin),
        `优势方应通过推兵重置五十步时钟继续争胜，配置 ${JSON.stringify(lvl)} 实际选择了 ${moveWin}`
      );
    }

    // Winning side at halfmoveClock = 99 must also decline all intended draw claims and push pawn
    const win99Fx = GOLDEN_FIXTURES.tacticalBotPuzzles.winningSideDeclinesIntendedFiftyMove;
    const sWin99 = chessPlugin.create({ seats: 2, options: { fen: win99Fx.fen } });
    const vWin99 = chessPlugin.observe(sWin99, 0);
    const lWin99 = chessPlugin.legal(sWin99, 0);
    for (const lvl of [1, 2, 3, 5, 10, 'strong', chessPlugin.botContract.template]) {
      const moveWin99 = chessPlugin.bot(vWin99, lWin99, lvl);
      assert.ok(!isAnyDrawClaim(moveWin99), `第 99 半步优势方不得声明和棋，实际为 ${moveWin99}`);
      assert.ok(
        win99Fx.expectedResetMoves.includes(moveWin99),
        `第 99 半步优势方应推兵重置时钟，配置 ${JSON.stringify(lvl)} 实际选择了 ${moveWin99}`
      );
    }

    // Non-alphabetically-first pawn reset (h-file pawn vs b4 queen moves)
    const sWinHPawn = chessPlugin.create({
      seats: 2,
      options: { fen: '4k3/8/8/8/1Q6/8/7P/4K3 w - - 100 60' },
    });
    for (const lvl of [3, 'strong']) {
      const moveH = chessPlugin.bot(
        chessPlugin.observe(sWinHPawn, 0),
        chessPlugin.legal(sWinHPawn, 0),
        lvl
      );
      assert.ok(!isAnyDrawClaim(moveH));
      assert.ok(['h2h3', 'h2h4'].includes(moveH), `h 线兵重置着法应优先于静态着法，实际选择了 ${moveH}`);
    }

    // Winning K+Q vs K at 50-move threshold (both 99 and 100) with NO pawn/capture reset available:
    // Must still decline all draw claims and must not hang the Queen (b4e7/b4f8).
    for (const hm of [99, 100]) {
      const sWinNoPawn = chessPlugin.create({
        seats: 2,
        options: { fen: `4k3/8/8/8/1Q6/8/8/4K3 w - - ${hm} 60` },
      });
      for (const lvl of [3, 'strong', { level: 3, style: 'solid' }]) {
        const moveNoPawn = chessPlugin.bot(
          chessPlugin.observe(sWinNoPawn, 0),
          chessPlugin.legal(sWinNoPawn, 0),
          lvl
        );
        assert.ok(!isAnyDrawClaim(moveNoPawn), `无兵残局在半步 ${hm} 必须拒绝和棋申诉`);
        assert.ok(
          moveNoPawn !== 'b4e7' && moveNoPawn !== 'b4f8',
          `无兵残局拒和时不得送后（半步 ${hm}），实际选择了 ${moveNoPawn}`
        );
      }
    }

    // Threefold repetition (current & intended): winning side declines draw, losing side claims draw
    const sRepWinStart = chessPlugin.create({
      seats: 2,
      options: { fen: '4k3/8/8/8/8/8/5PPP/3Q2K1 w - - 0 1' },
    });
    const winRepCycle = ['d1d2', 'e8f8', 'd2d1', 'f8e8'];
    const sRepWin3 = playMoves(sRepWinStart, [...winRepCycle, ...winRepCycle]);
    assert.equal(sRepWin3.repetitionCount, 3);
    assert.equal(sRepWin3.drawClaim.threefold, true);
    for (const lvl of [3, 'strong']) {
      const moveRepWin = chessPlugin.bot(
        chessPlugin.observe(sRepWin3, 0),
        chessPlugin.legal(sRepWin3, 0),
        lvl
      );
      assert.ok(!isAnyDrawClaim(moveRepWin), '三次重复优势方不得申诉和棋');
    }

    // Intended-only threefold repetition for winning White (ply 7, White to move)
    const sRepWinIntended = playMoves(
      chessPlugin.create({
        seats: 2,
        options: { fen: '4k3/8/8/8/8/8/5PPP/3Q2K1 b - - 0 1' },
      }),
      ['e8f8', 'd1d2', 'f8e8', 'd2d1', 'e8f8', 'd1d2', 'f8e8']
    );
    assert.equal(sRepWinIntended.drawClaim.current, false);
    assert.equal(sRepWinIntended.drawClaim.intended, true);
    for (const lvl of [3, 'strong']) {
      const moveRepWinInt = chessPlugin.bot(
        chessPlugin.observe(sRepWinIntended, 0),
        chessPlugin.legal(sRepWinIntended, 0),
        lvl
      );
      assert.ok(!isAnyDrawClaim(moveRepWinInt), '声明着法三次重复优势方不得申诉和棋');
    }

    const sRepLoseStart = chessPlugin.create({
      seats: 2,
      options: { fen: '4k3/8/8/1q6/8/8/8/4K3 w - - 0 1' },
    });
    const loseRepCycle = ['e1d1', 'e8d8', 'd1e1', 'd8e8'];
    const sRepLose3 = playMoves(sRepLoseStart, [...loseRepCycle, ...loseRepCycle]);
    assert.equal(sRepLose3.repetitionCount, 3);
    assert.equal(sRepLose3.drawClaim.threefold, true);
    for (const lvl of [3, 'strong']) {
      const moveRepLose = chessPlugin.bot(
        chessPlugin.observe(sRepLose3, 0),
        chessPlugin.legal(sRepLose3, 0),
        lvl
      );
      assert.equal(moveRepLose, CLAIM_DRAW_ACTION_ID, '三次重复少后劣势方应主动申诉和棋');
    }

    // Intended-only threefold repetition for losing White (ply 7, White to move -> claim_draw:d1e1)
    const sRepLoseIntended = playMoves(
      chessPlugin.create({
        seats: 2,
        options: { fen: '4k3/8/8/1q6/8/8/8/4K3 b - - 0 1' },
      }),
      ['e8d8', 'e1d1', 'd8e8', 'd1e1', 'e8d8', 'e1d1', 'd8e8']
    );
    assert.equal(sRepLoseIntended.drawClaim.current, false);
    assert.equal(sRepLoseIntended.drawClaim.intended, true);
    for (const lvl of [3, 'strong']) {
      const moveRepLoseInt = chessPlugin.bot(
        chessPlugin.observe(sRepLoseIntended, 0),
        chessPlugin.legal(sRepLoseIntended, 0),
        lvl
      );
      assert.equal(
        moveRepLoseInt,
        makeClaimDrawMoveActionId('d1e1'),
        '声明着法三次重复少后劣势方应主动通过 FIDE 9.2.1.1 申诉和棋'
      );
    }
  });

  it('signals 与 evaluate 输出规范化 expectedScore、evaluatorVersion/version，并精准量化漏后决策损失与和棋申诉估值', () => {
    const fx = GOLDEN_FIXTURES.tacticalBotPuzzles.saveAttackedQueen;
    const s = chessPlugin.create({ seats: 2, options: { fen: fx.fen } });
    const view = chessPlugin.observe(s, 0);
    const actions = chessPlugin.legal(s, 0);

    const sigs = chessPlugin.signals(view, actions);
    assert.ok(sigs && typeof sigs === 'object');
    for (const signalId of chessPlugin.botContract.signals) {
      assert.equal(typeof signalId, 'string');
      assert.ok(signalId in sigs, `signals 必须包含已声明的标量 ${signalId}`);
      assert.equal(typeof sigs[signalId], 'number');
      assert.ok(Number.isFinite(sigs[signalId]), `信号 ${signalId} 必须为有限数字`);
    }
    assert.equal(sigs.inCheck, 0);
    assert.equal(sigs.materialAdvantage, 4);
    assert.equal(sigs.attackedValue, 9);
    assert.equal(sigs.legalCount, actions.length);
    assert.equal(sigs.canCapture, 1);
    assert.equal(sigs.isMyTurn, 1);

    const evaluation = chessPlugin.evaluate(view, actions, { depth: 2, nodes: 3000 });
    assert.equal(evaluation.metric, 'expectedScore');
    assert.equal(evaluation.calibrated, false);
    assert.equal(evaluation.evaluatorVersion, EVALUATOR_VERSION);
    assert.equal(evaluation.version, EVALUATOR_VERSION);
    assert.ok(evaluation.samples > 0);
    assert.ok(evaluation.bestAction);

    for (const action of actions) {
      const q = evaluation.values[action.id];
      assert.equal(typeof q, 'number');
      assert.ok(q >= 0 && q <= 1, `预期得分必须在 [0,1] 范围内，收到 ${q}`);
    }

    const blunderQ = evaluation.values[fx.blunderMove];
    const decisionLoss = evaluation.bestValue - blunderQ;
    assert.ok(
      decisionLoss > 0.25,
      `漏后误着 ${fx.blunderMove} 的决策损失应显著高于 0.25，实际为 ${decisionLoss.toFixed(4)}`
    );

    // Fallback evaluate paths (empty actions / invalid FEN / missing view) also normalize metric & version
    for (const fallback of [
      chessPlugin.evaluate(view, [], 128),
      chessPlugin.evaluate(null, actions, 128),
      chessPlugin.evaluate({ fen: 'bad-fen' }, actions, 128),
    ]) {
      assert.equal(fallback.metric, 'expectedScore');
      assert.equal(fallback.calibrated, false);
      assert.equal(fallback.evaluatorVersion, EVALUATOR_VERSION);
      assert.equal(fallback.version, EVALUATOR_VERSION);
      assert.equal(fallback.samples, 0);
      assert.deepEqual(fallback.values, {});
    }

    // Platform default numeric budget (128) covers all actions including intended draw claims
    const s99 = chessPlugin.create({
      seats: 2,
      options: { fen: GOLDEN_FIXTURES.repetitionAndDrawClaims.fiftyMoveThreshold.fen },
    });
    const v99 = chessPlugin.observe(s99, 0);
    const l99 = chessPlugin.legal(s99, 0);
    const sig99 = chessPlugin.signals(v99, l99);
    assert.equal(sig99.canClaimDraw, 1);
    assert.equal(sig99.canClaimCurrentDraw, 0);
    assert.equal(sig99.canClaimIntendedDraw, 1);

    const eval99 = chessPlugin.evaluate(v99, l99, 128);
    assert.equal(eval99.metric, 'expectedScore');
    assert.equal(eval99.calibrated, false);
    assert.equal(eval99.evaluatorVersion, EVALUATOR_VERSION);
    assert.equal(eval99.version, EVALUATOR_VERSION);
    assert.ok(eval99.samples > 0);
    for (const action of l99) {
      assert.ok(Object.hasOwn(eval99.values, action.id), `evaluate 必须覆盖合法动作 ${action.id}`);
      assert.ok(Number.isFinite(eval99.values[action.id]));
      if (action.kind === 'claim_draw') {
        assert.equal(eval99.values[action.id], 0.5);
      }
    }
  });

  it('botContract 提供稳定的席位视角数值信号、中文别名、可选语义动作与不依赖槽位的有效兜底', () => {
    const contract = chessPlugin.botContract;
    assert.ok(contract && typeof contract === 'object');
    assert.equal(contract.game, 'chess');
    assert.ok(Array.isArray(contract.signals) && contract.signals.length >= 10);
    assert.ok(Array.isArray(contract.actions) && contract.actions.length >= 10);
    assert.ok(contract.signals.every((s) => typeof s === 'string' && typeof contract.signalLabels[s] === 'string'));
    assert.ok(contract.actions.every((a) => typeof a === 'string' && typeof contract.actionLabels[a] === 'string'));
    assert.ok(Array.isArray(contract.signalSpecs) && contract.signalSpecs.length === contract.signals.length);
    assert.ok(Array.isArray(contract.actionSpecs) && contract.actionSpecs.length === contract.actions.length);
    assert.equal(contract.defaultFallback, 'tactical');
    assert.ok(Array.isArray(contract.fallbacks) && contract.fallbacks.includes('tactical'));

    // Contract metadata must be cleanly JSON-serializable for server API endpoints
    const serialized = JSON.parse(JSON.stringify(contract));
    assert.equal(serialized.game, 'chess');
    assert.equal(serialized.signals.length, contract.signals.length);
    assert.equal(serialized.actions.length, contract.actions.length);

    // Chinese aliases resolve deterministically for both signals and actions
    assert.equal(contract.resolveSignalName('被将军'), 'inCheck');
    assert.equal(contract.resolveSignalName('子力优势'), 'materialAdvantage');
    assert.equal(contract.resolveSignalName('可申诉和棋'), 'canClaimDraw');
    assert.equal(contract.resolveSignalName('受攻最高子力'), 'attackedValue');
    assert.equal(contract.resolveActionName('吃子'), 'capture');
    assert.equal(contract.resolveActionName('占中心'), 'center');
    assert.equal(contract.resolveActionName('出子'), 'develop');
    assert.equal(contract.resolveActionName('王车易位'), 'castle');
    assert.equal(contract.resolveActionName('申诉和棋'), 'claim_draw');
    assert.equal(contract.resolveActionName('安全解将'), 'evade_check');
    assert.equal(contract.resolveActionName('积极进攻'), 'aggressive');
    assert.equal(contract.resolveActionName('稳健防守'), 'defensive');
    assert.equal(contract.resolveActionName('战术最优'), 'tactical');

    // Seat-perspective numeric signals (default whiteSeat=0 AND swapped whiteSeat=1)
    const loseFen = GOLDEN_FIXTURES.tacticalBotPuzzles.losingSideClaimsDraw.fen;
    const sDefault = chessPlugin.create({ seats: 2, options: { fen: loseFen } });
    const sigW0 = chessPlugin.signals(chessPlugin.observe(sDefault, 0), chessPlugin.legal(sDefault, 0));
    const sigB1 = chessPlugin.signals(chessPlugin.observe(sDefault, 1), chessPlugin.legal(sDefault, 1));
    assert.equal(sigW0.materialAdvantage, -9);
    assert.equal(sigW0.myMaterial, 0);
    assert.equal(sigW0.opponentMaterial, 9);
    assert.equal(sigW0.canClaimDraw, 1);
    assert.equal(sigW0.isMyTurn, 1);
    assert.equal(sigB1.materialAdvantage, 9);
    assert.equal(sigB1.myMaterial, 9);
    assert.equal(sigB1.opponentMaterial, 0);
    assert.equal(sigB1.isMyTurn, 0);

    const sSwapped = chessPlugin.create({ seats: 2, options: { fen: loseFen, whiteSeat: 1 } });
    const sigB0Swap = chessPlugin.signals(chessPlugin.observe(sSwapped, 0), chessPlugin.legal(sSwapped, 0));
    const sigW1Swap = chessPlugin.signals(chessPlugin.observe(sSwapped, 1), chessPlugin.legal(sSwapped, 1));
    assert.equal(sigB0Swap.materialAdvantage, 9);
    assert.equal(sigB0Swap.isMyTurn, 0);
    assert.equal(sigW1Swap.materialAdvantage, -9);
    assert.equal(sigW1Swap.canClaimDraw, 1);
    assert.equal(sigW1Swap.isMyTurn, 1);

    // inCheck signal from checked vs unchecked seat
    const sCheck = chessPlugin.create({
      seats: 2,
      options: { fen: GOLDEN_FIXTURES.castling.forbiddenOutOfCheck.fen },
    });
    const sigChecked = chessPlugin.signals(chessPlugin.observe(sCheck, 0), chessPlugin.legal(sCheck, 0));
    const sigChecker = chessPlugin.signals(chessPlugin.observe(sCheck, 1), chessPlugin.legal(sCheck, 1));
    assert.equal(sigChecked.inCheck, 1);
    assert.equal(sigChecked.materialAdvantage, 5);
    assert.equal(sigChecked.canCastle, 0);
    assert.equal(sigChecker.inCheck, 0);
    assert.equal(sigChecker.materialAdvantage, -5);

    // Uploaded strategies with distinct actions affect play on the exact same board
    const sInit = chessPlugin.create({ seats: 2 });
    const vInit = chessPlugin.observe(sInit, 0);
    const lInit = chessPlugin.legal(sInit, 0);
    const centerMove = chessPlugin.bot(vInit, lInit, {
      level: 2,
      rules: [{ when: [{ signal: '开局阶段', op: '>=', value: 1 }], action: '占中心' }],
      fallback: 'tactical',
    });
    const developMove = chessPlugin.bot(vInit, lInit, {
      level: 2,
      rules: [{ when: [{ signal: '开局阶段', op: '>=', value: 1 }], action: '出子' }],
      fallback: 'tactical',
    });
    assert.ok(['d2d4', 'e2e4'].includes(centerMove), `占中心策略应走出中心兵，实际为 ${centerMove}`);
    assert.ok(
      ['b1a3', 'b1c3', 'g1f3', 'g1h3'].includes(developMove),
      `出子策略应出动轻子，实际为 ${developMove}`
    );
    assert.notEqual(centerMove, developMove, '不同上传策略必须在同一局面产生可区分的合法走法');

    // Rule actions with Chinese aliases on tactical fixtures
    const sHQ = chessPlugin.create({
      seats: 2,
      options: { fen: GOLDEN_FIXTURES.tacticalBotPuzzles.hangingQueen.fen },
    });
    const vHQ = chessPlugin.observe(sHQ, 0);
    const lHQ = chessPlugin.legal(sHQ, 0);
    assert.equal(contract.resolveAction(vHQ, lHQ, '吃子'), 'c3d5');
    assert.equal(contract.resolveAction('吃子', vHQ, lHQ), 'c3d5');
    const quietHQ = contract.resolveAction(vHQ, lHQ, '稳健调子');
    assert.ok(quietHQ && quietHQ !== 'c3d5' && lHQ.some((a) => a.id === quietHQ));

    // Castling semantic action
    const sCastle = chessPlugin.create({
      seats: 2,
      options: { fen: GOLDEN_FIXTURES.castling.forbiddenThroughAttackedSquare.fen },
    });
    assert.equal(
      contract.resolveAction(
        chessPlugin.observe(sCastle, 0),
        chessPlugin.legal(sCastle, 0),
        '王车易位'
      ),
      'e1c1'
    );

    // Check evasion semantic action
    const evadeMove = chessPlugin.bot(
      chessPlugin.observe(sCheck, 0),
      chessPlugin.legal(sCheck, 0),
      {
        level: 2,
        rules: [{ when: [{ signal: '被将军', op: '>=', value: 1 }], action: '安全解将' }],
        fallback: 'tactical',
      }
    );
    assert.equal(evadeMove, 'e1e2');

    // Meaningful slot-independent fallback: stale coordinate slot 'e2e4' or unavailable 'castle'
    // on hangingQueen must still select tactical winning move 'c3d5', NOT blind legal[0] ('a2a3')
    assert.equal(lHQ[0].id, 'a2a3');
    assert.equal(contract.resolveFallback(vHQ, lHQ, 'e2e4', 2), 'c3d5');
    assert.equal(contract.resolveFallback(vHQ, lHQ, 'castle', 2), 'c3d5');
    assert.equal(contract.resolveFallback(vHQ, lHQ, '战术最优', 2), 'c3d5');

    // Built-in strategy template runs cleanly across tactical & draw-claim scenarios
    const vLoseTpl = chessPlugin.observe(sDefault, 0);
    const lLoseTpl = chessPlugin.legal(sDefault, 0);
    const winFxTpl = GOLDEN_FIXTURES.tacticalBotPuzzles.winningSideDeclinesDraw;
    const sWinTpl = chessPlugin.create({ seats: 2, options: { fen: winFxTpl.fen } });
    const vWinTpl = chessPlugin.observe(sWinTpl, 0);
    const lWinTpl = chessPlugin.legal(sWinTpl, 0);

    assert.equal(chessPlugin.bot(vHQ, lHQ, contract.template), 'c3d5');
    assert.equal(chessPlugin.bot(vLoseTpl, lLoseTpl, contract.template), CLAIM_DRAW_ACTION_ID);
    const tplWinMove = chessPlugin.bot(vWinTpl, lWinTpl, contract.template);
    assert.notEqual(tplWinMove, CLAIM_DRAW_ACTION_ID);
    assert.ok(winFxTpl.expectedResetMoves.includes(tplWinMove));
  });
});

describe('国际象棋确定性自博弈（Selfplay）与完整复演', () => {
  it('单后杀单王残局自博弈能将对方逼至边缘并完成将死', () => {
    const fx = GOLDEN_FIXTURES.tacticalBotPuzzles.endgameMopUpKQvsK;
    let state = chessPlugin.create({ seats: 2, options: { fen: fx.fen } });

    let steps = 0;
    while (!chessPlugin.outcome(state) && steps < 80) {
      const [seat] = chessPlugin.actors(state);
      const view = chessPlugin.observe(state, seat);
      const legal = chessPlugin.legal(state, seat);
      assert.ok(legal.length > 0);
      const level = seat === 0 ? 3 : 1;
      const moveId = chessPlugin.bot(view, legal, level);
      assert.ok(legal.some((a) => a.id === moveId));
      state = chessPlugin.apply(state, seat, moveId);
      steps += 1;
    }

    const res = chessPlugin.outcome(state);
    assert.ok(res, '单后杀单王残局应在 80 半步内终局');
    assert.equal(res.code, 'checkmate', `白方应完成将死，实际终局原因为 ${res.code}`);
    assert.deepEqual(res.winners, [0]);
    assert.deepEqual(res.scores, [1, 0]);
    assert.deepEqual(chessPlugin.actors(state), []);
  });

  it('从标准开局完整自博弈至合法终局，且按历史动作重放结果完全一致', () => {
    let state = chessPlugin.create({ seats: 2 });
    const recordedActions = [];
    const maxPlies = 320;

    while (!chessPlugin.outcome(state) && recordedActions.length < maxPlies) {
      const active = chessPlugin.actors(state);
      assert.equal(active.length, 1);
      const seat = active[0];
      const view = chessPlugin.observe(state, seat);
      const legal = chessPlugin.legal(state, seat);
      assert.ok(legal.length > 0);

      // Level 2 vs Level 1 produces decisive tactical play quickly while exercising full rules
      const level = seat === 0 ? 2 : 1;
      const actionId = chessPlugin.bot(view, legal, level);
      assert.ok(legal.some((a) => a.id === actionId), `Bot 返回动作 ${actionId} 必须在合法集合中`);

      recordedActions.push({ seat, actionId });
      state = chessPlugin.apply(state, seat, actionId);
      // Periodically verify JSON serialization round-trip preserves full engine state
      if (recordedActions.length % 10 === 0) {
        state = JSON.parse(JSON.stringify(state));
      }
    }

    const finalOutcome = chessPlugin.outcome(state);
    assert.ok(finalOutcome, `自博弈应在 ${maxPlies} 半步内抵达合法终局`);
    assert.deepEqual(chessPlugin.actors(state), []);
    assert.equal(finalOutcome.scores.length, 2);
    assert.equal(finalOutcome.scores[0] + finalOutcome.scores[1], 1);

    // Deterministic replay verification from initial state
    let replayed = chessPlugin.create({ seats: 2 });
    for (const step of recordedActions) {
      replayed = chessPlugin.apply(replayed, step.seat, step.actionId);
    }
    assert.equal(replayed.fen, state.fen);
    assert.deepEqual(chessPlugin.outcome(replayed), finalOutcome);
  });
});

describe('平台真实 API 集成回归：catalog / compileStrategy / parseBotProfile / chooseBotAction / rng.fork / 1..10 单调预算', () => {
  it('公开 catalog 的 botContract 仅以字符串 ID 数组暴露 signals/actions，字典独立且 v1 模板通过真实 parseBotProfile 与 chooseBotAction', async () => {
    const gamesDir = fileURLToPath(new URL('..', import.meta.url));
    const catalog = await loadCatalog(gamesDir);
    const chessRow = catalog.games.find((g) => g.id === 'chess');
    assert.ok(chessRow && chessRow.ready === true, 'chess 必须在公开目录中处于 ready 状态');

    // Simulate HTTP GET /api/catalog JSON serialization
    const publicContract = JSON.parse(JSON.stringify(chessRow.botContract));
    assert.equal(publicContract.game, 'chess');
    assert.ok(Array.isArray(publicContract.signals) && publicContract.signals.length >= 10);
    assert.ok(Array.isArray(publicContract.actions) && publicContract.actions.length >= 10);
    assert.ok(Array.isArray(publicContract.fallbacks) && publicContract.fallbacks.length >= 1);

    // Strictly string IDs only (no rich descriptor objects in ID arrays; server uses new Set)
    assert.ok(
      publicContract.signals.every((id) => typeof id === 'string' && id.length > 0),
      'botContract.signals 必须全为非空字符串 ID'
    );
    assert.ok(
      publicContract.actions.every((id) => typeof id === 'string' && id.length > 0),
      'botContract.actions 必须全为非空字符串 ID'
    );
    assert.ok(
      publicContract.fallbacks.every((id) => typeof id === 'string' && publicContract.actions.includes(id)),
      'botContract.fallbacks 必须全为有效动作字符串 ID'
    );
    assert.equal(new Set(publicContract.signals).size, publicContract.signals.length);
    assert.equal(new Set(publicContract.actions).size, publicContract.actions.length);

    // Labels, descriptions and aliases live in separate dictionaries
    for (const signalId of publicContract.signals) {
      assert.equal(typeof publicContract.signalLabels[signalId], 'string');
      assert.ok(publicContract.signalLabels[signalId].length > 0);
      assert.equal(typeof publicContract.signalDescriptions[signalId], 'string');
      assert.ok(publicContract.signalDescriptions[signalId].length > 0);
    }
    for (const actionId of publicContract.actions) {
      assert.equal(typeof publicContract.actionLabels[actionId], 'string');
      assert.ok(publicContract.actionLabels[actionId].length > 0);
      assert.equal(typeof publicContract.actionDescriptions[actionId], 'string');
      assert.ok(publicContract.actionDescriptions[actionId].length > 0);
    }
    assert.ok(publicContract.signalAliases && typeof publicContract.signalAliases === 'object');
    assert.ok(publicContract.actionAliases && typeof publicContract.actionAliases === 'object');
    for (const target of Object.values(publicContract.signalAliases)) {
      assert.ok(publicContract.signals.includes(target));
    }
    for (const target of Object.values(publicContract.actionAliases)) {
      assert.ok(publicContract.actions.includes(target));
    }

    // Real v1 template schema validation via platform parseBotProfile
    const tpl = publicContract.template;
    assert.deepEqual(tpl, CHESS_BOT_TEMPLATE);
    assert.equal(tpl.version, 1);
    assert.equal(tpl.game, 'chess');
    assert.equal(typeof tpl.name, 'string');
    assert.ok(Number.isInteger(tpl.intelligence) && tpl.intelligence >= 1 && tpl.intelligence <= 10);
    assert.equal(tpl.fallback, 'tactical');
    assert.ok(
      tpl.rules.some(
        (r) =>
          r.action === 'evade_check' &&
          r.when?.signal === 'inCheck' &&
          r.when?.op === 'eq' &&
          r.when?.value === 1
      ),
      'v1 模板必须包含 inCheck eq 1 -> evade_check 规则'
    );

    const parsedTpl = parseBotProfile(JSON.stringify(tpl), publicContract);
    assert.equal(parsedTpl.version, 1);
    assert.equal(parsedTpl.game, 'chess');
    assert.equal(parsedTpl.fallback, 'tactical');

    // Execute parsed v1 template with actual server chooseBotAction across tactical & FIDE scenarios
    const sCheck = chessPlugin.create({
      seats: 2,
      options: { fen: GOLDEN_FIXTURES.castling.forbiddenOutOfCheck.fen },
    });
    const lCheck = chessPlugin.legal(sCheck, 0);
    const sigCheck = chessPlugin.signals(chessPlugin.observe(sCheck, 0), lCheck);
    assert.equal(chooseBotAction(parsedTpl, sigCheck, lCheck), 'e1e2');

    const sMate = chessPlugin.create({
      seats: 2,
      options: { fen: GOLDEN_FIXTURES.tacticalBotPuzzles.mateInOne.fen },
    });
    const lMate = chessPlugin.legal(sMate, 0);
    const sigMate = chessPlugin.signals(chessPlugin.observe(sMate, 0), lMate);
    assert.equal(
      chooseBotAction(parsedTpl, sigMate, lMate),
      GOLDEN_FIXTURES.tacticalBotPuzzles.mateInOne.expectedMove
    );

    const sHQ = chessPlugin.create({
      seats: 2,
      options: { fen: GOLDEN_FIXTURES.tacticalBotPuzzles.hangingQueen.fen },
    });
    const lHQ = chessPlugin.legal(sHQ, 0);
    const sigHQ = chessPlugin.signals(chessPlugin.observe(sHQ, 0), lHQ);
    assert.equal(
      chooseBotAction(parsedTpl, sigHQ, lHQ),
      GOLDEN_FIXTURES.tacticalBotPuzzles.hangingQueen.expectedMove
    );

    const sPromo = chessPlugin.create({
      seats: 2,
      options: { fen: GOLDEN_FIXTURES.promotion.fourChoicesAndCapture.fen },
    });
    const lPromo = chessPlugin.legal(sPromo, 0);
    const sigPromo = chessPlugin.signals(chessPlugin.observe(sPromo, 0), lPromo);
    assert.equal(chooseBotAction(parsedTpl, sigPromo, lPromo), 'g7h8q');

    const saveFx = GOLDEN_FIXTURES.tacticalBotPuzzles.saveAttackedQueen;
    const sSave = chessPlugin.create({ seats: 2, options: { fen: saveFx.fen } });
    const lSave = chessPlugin.legal(sSave, 0);
    const sigSave = chessPlugin.signals(chessPlugin.observe(sSave, 0), lSave);
    const saveChoice = chooseBotAction(parsedTpl, sigSave, lSave);
    assert.ok(saveChoice.startsWith('d4'), `v1 模板防守规则应撤离受攻 d4 白后，实际为 ${saveChoice}`);
    assert.ok(!saveFx.unsafeDestinations.includes(saveChoice.slice(2, 4)));

    const sLose100 = chessPlugin.create({
      seats: 2,
      options: { fen: GOLDEN_FIXTURES.tacticalBotPuzzles.losingSideClaimsDraw.fen },
    });
    const lLose100 = chessPlugin.legal(sLose100, 0);
    const sigLose100 = chessPlugin.signals(chessPlugin.observe(sLose100, 0), lLose100);
    assert.equal(chooseBotAction(parsedTpl, sigLose100, lLose100), CLAIM_DRAW_ACTION_ID);

    const sLose99 = chessPlugin.create({
      seats: 2,
      options: { fen: GOLDEN_FIXTURES.tacticalBotPuzzles.losingSideIntendedFiftyMove.fen },
    });
    const lLose99 = chessPlugin.legal(sLose99, 0);
    const sigLose99 = chessPlugin.signals(chessPlugin.observe(sLose99, 0), lLose99);
    const lose99Choice = chooseBotAction(parsedTpl, sigLose99, lLose99);
    assert.ok(lose99Choice.startsWith(CLAIM_DRAW_MOVE_PREFIX));

    const winFx = GOLDEN_FIXTURES.tacticalBotPuzzles.winningSideDeclinesDraw;
    const sWin100 = chessPlugin.create({ seats: 2, options: { fen: winFx.fen } });
    const lWin100 = chessPlugin.legal(sWin100, 0);
    const sigWin100 = chessPlugin.signals(chessPlugin.observe(sWin100, 0), lWin100);
    const win100Choice = chooseBotAction(parsedTpl, sigWin100, lWin100);
    assert.ok(
      winFx.expectedResetMoves.includes(win100Choice),
      `v1 模板 fallback=tactical 在优势五十步局面应推兵重置时钟，实际为 ${win100Choice}`
    );
  });

  it('完整链路：public catalog -> compileStrategy 自然语言 -> parseBotProfile -> 真实服务端 chooseBotAction 改变实测走法', async () => {
    const gamesDir = fileURLToPath(new URL('..', import.meta.url));
    const catalog = await loadCatalog(gamesDir);
    const chessRow = catalog.games.find((g) => g.id === 'chess');
    const publicContract = JSON.parse(JSON.stringify(chessRow.botContract));

    const centerDraft = compileStrategy(
      {
        game: 'chess',
        name: '中心优先策略',
        intelligence: 5,
        text: '如果 开局阶段，则 争夺中心。\n否则 战术最优',
      },
      publicContract
    );
    assert.equal(centerDraft.ready, true, JSON.stringify(centerDraft.diagnostics));
    assert.deepEqual(centerDraft.diagnostics, []);

    const developDraft = compileStrategy(
      {
        game: 'chess',
        name: '轻子出子策略',
        intelligence: 5,
        text: '如果 开局阶段，则 出子展开。\n否则 战术最优',
      },
      publicContract
    );
    assert.equal(developDraft.ready, true, JSON.stringify(developDraft.diagnostics));
    assert.deepEqual(developDraft.diagnostics, []);

    const parsedCenter = parseBotProfile(JSON.stringify(centerDraft.profile), publicContract);
    const parsedDevelop = parseBotProfile(JSON.stringify(developDraft.profile), publicContract);

    const sInit = chessPlugin.create({ seats: 2 });
    const lInit = chessPlugin.legal(sInit, 0);
    const sigInit = chessPlugin.signals(chessPlugin.observe(sInit, 0), lInit);
    const directCenterMove = chooseBotAction(parsedCenter, sigInit, lInit);
    const directDevelopMove = chooseBotAction(parsedDevelop, sigInit, lInit);
    assert.ok(['d2d4', 'e2e4'].includes(directCenterMove), `争夺中心应走中心兵，实际为 ${directCenterMove}`);
    assert.ok(['b1c3', 'g1f3'].includes(directDevelopMove), `出子展开应出动轻子，实际为 ${directDevelopMove}`);
    assert.notEqual(directCenterMove, directDevelopMove);

    // Also prove capture vs quiet natural-text strategies change the move on hangingQueen
    const capDraft = compileStrategy(
      {
        game: 'chess',
        name: '有子必吃',
        intelligence: 5,
        text: '如果 可吃子，则 吃子。\n否则 战术最优',
      },
      publicContract
    );
    const quietDraft = compileStrategy(
      {
        game: 'chess',
        name: '稳健不吃',
        intelligence: 5,
        text: '如果 可吃子，则 稳健调子。\n否则 战术最优',
      },
      publicContract
    );
    assert.equal(capDraft.ready, true);
    assert.equal(quietDraft.ready, true);
    const sHQ = chessPlugin.create({
      seats: 2,
      options: { fen: GOLDEN_FIXTURES.tacticalBotPuzzles.hangingQueen.fen },
    });
    const lHQ = chessPlugin.legal(sHQ, 0);
    const sigHQ = chessPlugin.signals(chessPlugin.observe(sHQ, 0), lHQ);
    const capChoice = chooseBotAction(
      parseBotProfile(JSON.stringify(capDraft.profile), publicContract),
      sigHQ,
      lHQ
    );
    const quietChoice = chooseBotAction(
      parseBotProfile(JSON.stringify(quietDraft.profile), publicContract),
      sigHQ,
      lHQ
    );
    assert.equal(capChoice, 'c3d5');
    assert.notEqual(quietChoice, 'c3d5');
    assert.ok(lHQ.some((a) => a.id === quietChoice && !a.isCapture));

    // Exercise actual server match service (botDraft compile/validate + createMatch + act step)
    const tempDir = mkdtempSync(join(tmpdir(), 'arena-chess-test-'));
    const store = openStorage(tempDir);
    try {
      const service = createMatchService({
        catalog,
        store,
        eventsModule: { assessDecision },
        botAuthoring: { compileStrategy },
      });

      const srvCompiledCenter = service.botDraft('compile', {
        game: 'chess',
        name: '服务端中心策略',
        intelligence: 5,
        text: '如果 开局阶段，则 占中心。\n否则 战术最优',
      });
      const srvCompiledDevelop = service.botDraft('compile', {
        game: 'chess',
        name: '服务端出子策略',
        intelligence: 5,
        text: '如果 开局阶段，则 出子。\n否则 战术最优',
      });
      assert.equal(srvCompiledCenter.ready, true);
      assert.equal(srvCompiledDevelop.ready, true);

      const validatedTpl = service.botDraft('validate', {
        game: 'chess',
        profile: publicContract.template,
      });
      assert.equal(validatedTpl.profile.version, 1);
      assert.equal(validatedTpl.profile.game, 'chess');

      const m1 = service.createMatch({
        game: 'chess',
        seats: 2,
        mode: 'bots',
        profiles: { '0': srvCompiledCenter.profile },
      });
      const m2 = service.createMatch({
        game: 'chess',
        seats: 2,
        mode: 'bots',
        profiles: { '0': srvCompiledDevelop.profile },
      });

      const step1 = service.act(m1.id, m1.token, 'step', { sequence: 0, key: 'k1' });
      const step2 = service.act(m2.id, m2.token, 'step', { sequence: 0, key: 'k1' });

      assert.equal(step1.sequence, 1);
      assert.equal(step2.sequence, 1);
      assert.equal(store.events(m1.id)[0].issue, undefined, '服务端执行策略不应触发 bot-fallback');
      assert.equal(store.events(m2.id)[0].issue, undefined, '服务端执行策略不应触发 bot-fallback');
      assert.ok(['d2d4', 'e2e4'].includes(step1.view.lastMove.id));
      assert.ok(['b1c3', 'g1f3'].includes(step2.view.lastMove.id));
      assert.notEqual(
        step1.view.lastMove.id,
        step2.view.lastMove.id,
        '两条经由真实服务端编译与执行的策略必须改变开局走法'
      );

      // Verify real assessDecision integration on saveAttackedQueen blunder
      const saveFx = GOLDEN_FIXTURES.tacticalBotPuzzles.saveAttackedQueen;
      const sSave = chessPlugin.create({ seats: 2, options: { fen: saveFx.fen } });
      const decision = assessDecision({
        adapter: chessPlugin,
        view: chessPlugin.observe(sSave, 0),
        legal: chessPlugin.legal(sSave, 0),
        action: saveFx.blunderMove,
        seat: 0,
        sequence: 1,
        matchId: 'chess-decision-regression',
        level: 5,
      });
      assert.equal(decision.metric, 'expectedScore');
      assert.equal(decision.calibrated, false);
      assert.equal(decision.estimator, EVALUATOR_VERSION);
      assert.ok(Number.isFinite(decision.loss) && decision.loss > 0.25);

      // Verify randomFirst public option works through real match service
      const mRandom = service.createMatch({
        game: 'chess',
        seats: 2,
        mode: 'bots',
        options: { randomFirst: true },
      });
      assert.ok(mRandom.turn === 0 || mRandom.turn === 1);
    } finally {
      store.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('rng.fork("seats") 抽签随机执白保持 deal 与 game 随机流完全独立（并验证真实 openRandom）', () => {
    const calls = {
      forkDomains: [],
      rootInt: 0,
      rootShuffle: 0,
      seatsInt: 0,
      gameInt: 0,
      dealShuffle: 0,
    };
    const seatsStream = {
      int(n) {
        assert.equal(n, 2);
        calls.seatsInt += 1;
        return 1;
      },
    };
    const gameStream = {
      int() {
        calls.gameInt += 1;
        return 0;
      },
    };
    const dealStream = {
      shuffle(arr) {
        calls.dealShuffle += 1;
        return arr.slice();
      },
    };
    const forkRng = {
      int() {
        calls.rootInt += 1;
        return 0;
      },
      shuffle(arr) {
        calls.rootShuffle += 1;
        return arr.slice();
      },
      fork(domain) {
        calls.forkDomains.push(domain);
        if (domain === 'seats') return seatsStream;
        if (domain === 'game') return gameStream;
        if (domain === 'deal') return dealStream;
        throw new Error(`unexpected fork domain: ${domain}`);
      },
    };

    const sFirst = chessPlugin.create({
      seats: 2,
      rng: forkRng,
      options: { randomFirst: true },
    });
    assert.deepEqual(sFirst.seatColors, ['b', 'w']);
    assert.deepEqual(sFirst.colorSeats, { w: 1, b: 0 });
    assert.deepEqual(chessPlugin.actors(sFirst), [1]);
    assert.deepEqual(calls.forkDomains, ['seats']);
    assert.equal(calls.seatsInt, 1);
    assert.equal(calls.rootInt, 0, '不得消耗根/game 随机流');
    assert.equal(calls.rootShuffle, 0, '不得消耗根/deal 随机流');
    assert.equal(calls.gameInt, 0);
    assert.equal(calls.dealShuffle, 0);

    const sColors = chessPlugin.create({
      seats: 2,
      rng: forkRng,
      options: { randomColors: true },
    });
    assert.deepEqual(sColors.seatColors, ['b', 'w']);
    assert.deepEqual(calls.forkDomains, ['seats', 'seats']);
    assert.equal(calls.seatsInt, 2);
    assert.equal(calls.rootInt, 0);
    assert.equal(calls.rootShuffle, 0);

    // Default and explicit whiteSeat must NOT invoke rng.fork
    let forkTouched = false;
    const untouchedForkRng = {
      int() {
        forkTouched = true;
        return 1;
      },
      shuffle(arr) {
        forkTouched = true;
        return arr.slice();
      },
      fork() {
        forkTouched = true;
        return { int: () => 1 };
      },
    };
    chessPlugin.create({ seats: 2, rng: untouchedForkRng });
    chessPlugin.create({ seats: 2, rng: untouchedForkRng, options: { whiteSeat: 1, randomFirst: true } });
    assert.equal(forkTouched, false);

    // Actual platform openRandom: seats draw leaves game and deal streams identical
    const seed = '2a'.repeat(32);
    const ctx = { id: 'chess-rng-independence', game: 'chess', seats: 2 };
    const rWithDraw = openRandom(seed, ctx);
    const rBaseline = openRandom(seed, ctx);

    const sPlatformRandom = chessPlugin.create({
      seats: 2,
      rng: rWithDraw.rng,
      options: { randomFirst: true },
    });
    assert.ok(sPlatformRandom.colorSeats.w === 0 || sPlatformRandom.colorSeats.w === 1);
    assert.equal(rWithDraw.rng.int(100000), rBaseline.rng.int(100000), 'game 随机流必须保持独立');
    assert.deepEqual(
      rWithDraw.rng.shuffle(['a', 'b', 'c', 'd', 'e', 'f']),
      rBaseline.rng.shuffle(['a', 'b', 'c', 'd', 'e', 'f']),
      'deal 随机流必须保持独立'
    );

    const seenWhiteSeats = new Set();
    for (let i = 0; i < 32; i += 1) {
      const hex = i.toString(16).padStart(2, '0').repeat(32);
      const { rng } = openRandom(hex, ctx);
      const st = chessPlugin.create({ seats: 2, rng, options: { randomFirst: true } });
      seenWhiteSeats.add(st.colorSeats.w);
    }
    assert.deepEqual([...seenWhiteSeats].sort(), [0, 1], '跨种子抽签应能产生 0 与 1 两种执白先手');
  });

  it('数字难度 1..10 单调递增映射到实际搜索预算，且旧版命名难度独立保留原有语义', () => {
    let prev = null;
    for (let lvl = 1; lvl <= 10; lvl += 1) {
      const cfg = resolveLevelConfig(lvl);
      const strCfg = resolveLevelConfig(String(lvl));
      const intelCfg = resolveLevelConfig({ intelligence: lvl });
      assert.equal(cfg.level, lvl);
      assert.equal(cfg.maxDepth, NUMERIC_LEVEL_BUDGETS[lvl].maxDepth);
      assert.equal(cfg.quiescenceDepth, NUMERIC_LEVEL_BUDGETS[lvl].quiescenceDepth);
      assert.equal(cfg.nodeBudget, NUMERIC_LEVEL_BUDGETS[lvl].nodeBudget);
      assert.equal(strCfg.nodeBudget, cfg.nodeBudget);
      assert.equal(intelCfg.nodeBudget, cfg.nodeBudget);
      assert.equal(intelCfg.maxDepth, cfg.maxDepth);

      if (prev !== null) {
        assert.ok(
          cfg.nodeBudget > prev.nodeBudget,
          `等级 ${lvl} 节点预算 (${cfg.nodeBudget}) 必须严格高于等级 ${lvl - 1} (${prev.nodeBudget})`
        );
        assert.ok(
          cfg.maxDepth >= prev.maxDepth,
          `等级 ${lvl} 搜索深度 (${cfg.maxDepth}) 不得低于等级 ${lvl - 1} (${prev.maxDepth})`
        );
        assert.ok(
          cfg.quiescenceDepth >= prev.quiescenceDepth,
          `等级 ${lvl} 静态延伸深度 (${cfg.quiescenceDepth}) 不得低于等级 ${lvl - 1} (${prev.quiescenceDepth})`
        );
      }
      prev = cfg;
    }

    assert.ok(resolveLevelConfig(10).maxDepth > resolveLevelConfig(1).maxDepth);
    assert.ok(resolveLevelConfig(10).quiescenceDepth > resolveLevelConfig(1).quiescenceDepth);

    // Legacy named levels preserve separate legacy semantics
    for (const [name, expected] of Object.entries(LEGACY_NAMED_LEVELS)) {
      const cfg = resolveLevelConfig(name);
      assert.equal(cfg.maxDepth, expected.maxDepth, `命名档位 ${name} maxDepth`);
      assert.equal(cfg.quiescenceDepth, expected.quiescenceDepth, `命名档位 ${name} quiescenceDepth`);
      assert.equal(cfg.nodeBudget, expected.nodeBudget, `命名档位 ${name} nodeBudget`);
    }
    assert.equal(resolveLevelConfig('strong').nodeBudget, 6000);
    assert.notEqual(resolveLevelConfig('strong').nodeBudget, resolveLevelConfig(4).nodeBudget);
    assert.equal(resolveLevelConfig('expert').nodeBudget, 12000);
    assert.notEqual(resolveLevelConfig('expert').nodeBudget, resolveLevelConfig(5).nodeBudget);
    assert.equal(resolveLevelConfig({ level: 'strong', style: 'aggressive' }).nodeBudget, 6000);

    // Bot executes deterministically across all numeric levels 1..10 and legacy names
    const sM2 = chessPlugin.create({
      seats: 2,
      options: { fen: GOLDEN_FIXTURES.tacticalBotPuzzles.mateInTwo.fen },
    });
    const vM2 = chessPlugin.observe(sM2, 0);
    const lM2 = chessPlugin.legal(sM2, 0);
    for (let lvl = 1; lvl <= 10; lvl += 1) {
      const move = chessPlugin.bot(vM2, lM2, lvl);
      assert.ok(lM2.some((a) => a.id === move));
      if (lvl >= 3) {
        assert.equal(move, GOLDEN_FIXTURES.tacticalBotPuzzles.mateInTwo.expectedMove);
      }
    }
    assert.equal(
      chessPlugin.bot(vM2, lM2, 'strong'),
      GOLDEN_FIXTURES.tacticalBotPuzzles.mateInTwo.expectedMove
    );
    assert.equal(
      chessPlugin.bot(vM2, lM2, 'expert'),
      GOLDEN_FIXTURES.tacticalBotPuzzles.mateInTwo.expectedMove
    );
  });
});
