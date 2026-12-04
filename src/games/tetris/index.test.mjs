import test from 'node:test';
import assert from 'node:assert/strict';

import tetris, {
  BOT_EVAL_VERSION,
  EVALUATOR_VERSION,
  EVAL_METRIC,
  RULES_VERSION,
  botContract,
  publicOptionDetails,
  publicOptions,
} from './index.mjs';
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  TETROMINO_TYPES,
  computeBoardMetrics,
  computeLineClearScore,
  lockPieceOnBoard,
  spawnPiece,
} from './engine.mjs';
import {
  GOLDEN_BAGS,
  GOLDEN_BOARDS,
  GOLDEN_SEEDS,
  GOLDEN_SINGLE_CLEAR_ACTIONS,
  createScriptedBagRng,
  createTestRng,
  runBestTargetPolicy,
  runGreedyFastDropPolicy,
} from './fixtures.mjs';

function runToCompletion(initialState, chooser, { roundtripEachStep = false, maxSteps = 2500 } = {}) {
  let state = initialState;
  const actions = [];
  let steps = 0;

  while (tetris.outcome(state) === null) {
    assert.ok(steps < maxSteps, `超过最大步数上限 ${maxSteps} 仍未终局`);
    const activeActors = tetris.actors(state);
    assert.deepStrictEqual(activeActors, [0]);
    const view = tetris.observe(state, 0);
    const legal = tetris.legal(state, 0);
    assert.ok(legal.length > 0, '非终局状态下 0 号位必须存在合法动作');

    const actionId = chooser(view, legal, state, steps);
    assert.ok(
      legal.some((a) => a.id === actionId),
      `策略返回了非法动作: ${String(actionId)}`,
    );

    state = tetris.apply(state, 0, actionId);
    if (roundtripEachStep) {
      state = JSON.parse(JSON.stringify(state));
    }
    actions.push(actionId);
    steps += 1;
  }

  assert.deepStrictEqual(tetris.actors(state), []);
  assert.deepStrictEqual(tetris.legal(state, 0), []);
  return { state, actions, outcome: tetris.outcome(state) };
}

test('contract metadata, publicOptions, publicOptionDetails, evaluatorVersion, and botContract shape', () => {
  assert.equal(tetris.id, 'tetris');
  assert.equal(tetris.title, '俄罗斯方块');
  assert.equal(tetris.minSeats, 1);
  assert.equal(tetris.maxSeats, 1);
  assert.equal(tetris.rulesVersion, RULES_VERSION);
  assert.equal(tetris.evaluatorVersion, EVALUATOR_VERSION);
  assert.equal(EVALUATOR_VERSION, BOT_EVAL_VERSION);
  assert.equal(EVAL_METRIC, 'expectedScore');

  for (const fnName of ['create', 'observe', 'actors', 'legal', 'apply', 'outcome', 'bot', 'signals', 'evaluate']) {
    assert.equal(typeof tetris[fnName], 'function', `缺少合同函数 ${fnName}`);
  }

  const expectedOptionKeys = ['mode', 'ghostLevel', 'targetLines', 'maxPieces', 'timeLimitSec', 'previewCount'];
  assert.ok(Array.isArray(publicOptions) && publicOptions.length === expectedOptionKeys.length);
  for (const key of publicOptions) {
    assert.equal(typeof key, 'string', 'publicOptions 必须仅导出经过校验的字符串键名');
    assert.ok(key.length > 0);
  }
  assert.deepStrictEqual(publicOptions, expectedOptionKeys);
  assert.strictEqual(tetris.publicOptions, publicOptions);

  assert.ok(Array.isArray(publicOptionDetails) && publicOptionDetails.length === publicOptions.length);
  assert.strictEqual(tetris.publicOptionDetails, publicOptionDetails);
  assert.deepStrictEqual(
    publicOptionDetails.map((o) => o.key),
    publicOptions,
  );
  for (const detail of publicOptionDetails) {
    assert.equal(typeof detail, 'object');
    assert.equal(detail.id, detail.key);
    assert.equal(typeof detail.label, 'string');
    assert.ok(detail.label.length > 0);
    assert.equal(typeof detail.type, 'string');
    assert.notEqual(detail.default, undefined);
    assert.equal(typeof detail.description, 'string');
  }

  assert.strictEqual(tetris.botContract, botContract);
  assert.ok(Array.isArray(botContract.signals) && botContract.signals.length >= 15);
  assert.ok(Array.isArray(botContract.actions) && botContract.actions.length >= 7);
  for (const sig of botContract.signals) {
    assert.equal(typeof botContract.signalLabels[sig], 'string');
    assert.ok(botContract.signalLabels[sig].length > 0);
  }
  for (const act of botContract.actions) {
    assert.equal(typeof botContract.actionLabels[act], 'string');
    assert.ok(botContract.actionLabels[act].length > 0);
  }
});

test('boundary and invalid input rejection (seats, rng, options, seat isolation, illegal actions)', () => {
  const rng = createTestRng(12345);

  // Only seat count === 1 is valid
  for (const badSeats of [0, 2, -1, 1.5, '1', null, undefined]) {
    assert.throws(() => tetris.create({ seats: badSeats, rng }));
  }

  // Invalid RNG
  assert.throws(() => tetris.create({ seats: 1, rng: null }));
  assert.throws(() => tetris.create({ seats: 1, rng: { int: () => 0 } }));
  assert.throws(() => tetris.create({ seats: 1, rng: { shuffle: (a) => a.slice() } }));

  // Invalid publicOptions values & unknown/private keys
  assert.throws(() => tetris.create({ seats: 1, rng, options: [] }));
  assert.throws(() => tetris.create({ seats: 1, rng, options: { seed: 123 } }));
  assert.throws(() => tetris.create({ seats: 1, rng, options: { unknownOption: true } }));
  assert.throws(() => tetris.create({ seats: 1, rng, options: { sequence: ['I'] } }));
  assert.throws(() => tetris.create({ seats: 1, rng, options: { mode: 'multiplayer-garbage' } }));
  assert.throws(() => tetris.create({ seats: 1, rng, options: { ghostLevel: 0 } }));
  assert.throws(() => tetris.create({ seats: 1, rng, options: { ghostLevel: 5 } }));
  assert.throws(() => tetris.create({ seats: 1, rng, options: { targetLines: 2 } }));
  assert.throws(() => tetris.create({ seats: 1, rng, options: { maxPieces: 7 } }));
  assert.throws(() => tetris.create({ seats: 1, rng, options: { timeLimitSec: 5 } }));
  assert.throws(() => tetris.create({ seats: 1, rng, options: { previewCount: 0 } }));
  assert.throws(() => tetris.create({ seats: 1, rng, options: { previewCount: 6 } }));

  const s0 = tetris.create({ seats: 1, rng: createTestRng(777) });

  // Seat isolation on observe/legal/apply
  assert.equal(tetris.observe(s0, 0).seat, 0);
  assert.equal(tetris.observe(s0, null).seat, null);
  assert.throws(() => tetris.observe(s0, 1));
  assert.throws(() => tetris.observe(s0, -1));
  assert.throws(() => tetris.observe(s0, '0'));
  assert.deepStrictEqual(tetris.legal(s0, 1), []);
  assert.deepStrictEqual(tetris.legal(s0, -1), []);

  assert.throws(() => tetris.apply(s0, 1, 'hard_drop'));
  assert.throws(() => tetris.apply(s0, 0, 'nonexistent_action'));
  assert.throws(() => tetris.apply(s0, 0, 'resume')); // Not paused
  assert.throws(() => tetris.apply(s0, 0, 'lock')); // Airborne

  // Immutability check: apply must not mutate input state
  const snapshotBefore = JSON.stringify(s0);
  const s1 = tetris.apply(s0, 0, 'hard_drop');
  assert.equal(JSON.stringify(s0), snapshotBefore);
  assert.notEqual(s1.step, s0.step);
});

test('standard 7-bag invariant, non-mutating rng.shuffle, serializable seed material, and hidden-state isolation', () => {
  const receivedInputs = [];
  const baseRng = createTestRng(GOLDEN_SEEDS.pveScore);
  const trackingRng = {
    int: (n) => baseRng.int(n),
    shuffle: (arr) => {
      const before = arr.slice();
      const out = baseRng.shuffle(arr);
      // Verify returning a new array (distinct reference) works cleanly
      assert.notStrictEqual(out, arr);
      assert.deepStrictEqual(arr, before);
      receivedInputs.push(before);
      return out;
    },
  };

  const state = tetris.create({
    seats: 1,
    rng: trackingRng,
    options: { mode: 'pve-score', maxPieces: 60, previewCount: 5 },
  });

  assert.ok(receivedInputs.length >= 10);
  assert.deepStrictEqual(TETROMINO_TYPES, ['I', 'O', 'T', 'S', 'Z', 'J', 'L']);

  // JSON roundtrip on initial state
  const roundtripped = JSON.parse(JSON.stringify(state));
  assert.deepStrictEqual(roundtripped, state);

  // Serializable seed material present internally
  assert.equal(state._private.seedMaterial.length, 4);
  for (const word of state._private.seedMaterial) {
    assert.ok(Number.isInteger(word) && word >= 0);
  }

  // Every 7-piece bag is an exact permutation of the 7 tetrominoes
  const seq = state._private.sequence;
  assert.equal(seq.length % 7, 0);
  for (let b = 0; b < seq.length; b += 7) {
    const bag = seq.slice(b, b + 7).sort();
    assert.deepStrictEqual(bag, [...TETROMINO_TYPES].sort());
  }

  // Public views must NEVER expose _private, seedMaterial, prngState, or future pieces beyond previewCount
  for (const viewer of [0, null]) {
    const view = tetris.observe(state, viewer);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(view)), view);
    assert.equal('_private' in view, false);
    assert.equal('seedMaterial' in view, false);
    assert.equal('prngState' in view, false);
    assert.equal(view.board.length, BOARD_HEIGHT);
    assert.equal(view.board[0].length, BOARD_WIDTH);
    assert.equal(view.config.width, BOARD_WIDTH);
    assert.equal(view.config.height, BOARD_HEIGHT);
    assert.equal(view.preview.length, 5);
    assert.deepStrictEqual(view.preview, seq.slice(1, 6));
    assert.equal(view.active.type, seq[0]);
    assert.deepStrictEqual(view.sameSequenceEvidence.sharedSequencePrefix, []);
  }
});

test('golden SRS wall kicks: T left-wall kick, I left-wall +2 kick, and I floor -2 kick + grounded lock', () => {
  // 1. T-piece Left Wall Kick (1 -> 2 shifts x from -1 to 0 via kickOffset [1, 0])
  {
    let s = tetris.create({
      seats: 1,
      rng: createScriptedBagRng(GOLDEN_BAGS.tLeftWallKick),
      options: { mode: 'classic', maxPieces: 14 },
    });
    assert.equal(tetris.observe(s, 0).active.type, 'T');
    s = tetris.apply(s, 0, 'rotate_cw'); // rot 1, x=3, y=0
    for (let i = 0; i < 4; i += 1) {
      s = tetris.apply(s, 0, 'left');
    }
    const atWall = tetris.observe(s, 0);
    assert.equal(atWall.active.x, -1);
    assert.equal(atWall.active.y, 1); // 5th move triggered level-1 gravity
    assert.equal(atWall.active.rot, 1);

    const legalAtWall = tetris.legal(s, 0);
    assert.equal(legalAtWall.some((a) => a.id === 'left'), false);
    assert.throws(() => tetris.apply(s, 0, 'left'));

    const cwMeta = legalAtWall.find((a) => a.id === 'rotate_cw');
    assert.ok(cwMeta);
    assert.equal(cwMeta.wallKick, true);
    assert.equal(cwMeta.kickIndex, 1);
    assert.deepStrictEqual(cwMeta.kickOffset, [1, 0]);

    s = tetris.apply(s, 0, 'rotate_cw');
    const kicked = tetris.observe(s, 0);
    assert.equal(kicked.active.x, 0);
    assert.equal(kicked.active.rot, 2);
    assert.equal(kicked.active.wallKickUsed, true);

    s = tetris.apply(s, 0, 'hard_drop');
    assert.equal(tetris.observe(s, 0).player.stats.wallKicksUsed, 1);
  }

  // 2. I-piece Left Wall Kick (1 -> 0 kickIndex 1 [2,0] and 1 -> 2 kickIndex 2 [2,0])
  {
    let s = tetris.create({
      seats: 1,
      rng: createScriptedBagRng(GOLDEN_BAGS.iWallAndFloorKick),
      options: { mode: 'classic', maxPieces: 14 },
    });
    assert.equal(tetris.observe(s, 0).active.type, 'I');
    s = tetris.apply(s, 0, 'rotate_cw'); // rot 1
    for (let i = 0; i < 5; i += 1) {
      s = tetris.apply(s, 0, 'left');
    }
    const atLeft = tetris.observe(s, 0);
    assert.equal(atLeft.active.x, -2);
    assert.equal(atLeft.active.y, 0);

    const legalAtLeft = tetris.legal(s, 0);
    assert.equal(legalAtLeft.some((a) => a.id === 'left'), false);

    const ccwMeta = legalAtLeft.find((a) => a.id === 'rotate_ccw');
    assert.equal(ccwMeta.wallKick, true);
    assert.equal(ccwMeta.kickIndex, 1);
    assert.deepStrictEqual(ccwMeta.kickOffset, [2, 0]);

    const cwMeta = legalAtLeft.find((a) => a.id === 'rotate_cw');
    assert.equal(cwMeta.wallKick, true);
    assert.equal(cwMeta.kickIndex, 2);
    assert.deepStrictEqual(cwMeta.kickOffset, [2, 0]);

    const sCw = tetris.apply(s, 0, 'rotate_cw');
    assert.equal(tetris.observe(sCw, 0).active.x, 0);
    assert.equal(tetris.observe(sCw, 0).active.rot, 2);
  }

  // 3. I-piece Floor Kick (0 -> 1 kickIndex 4 [1, -2]) + soft_drop + grounded lock
  {
    let s = tetris.create({
      seats: 1,
      rng: createScriptedBagRng(GOLDEN_BAGS.iWallAndFloorKick),
      options: { mode: 'classic', maxPieces: 14 },
    });
    for (let i = 0; i < 19; i += 1) {
      s = tetris.apply(s, 0, 'soft_drop');
    }
    const onFloor = tetris.observe(s, 0);
    assert.equal(onFloor.active.y, 18);
    assert.equal(onFloor.player.score, 19);

    // On floor: soft_drop is illegal, lock is legal, rotate_cw uses kick #4 [1, -2]
    const legalFloor = tetris.legal(s, 0);
    assert.equal(legalFloor.some((a) => a.id === 'soft_drop'), false);
    assert.equal(legalFloor.some((a) => a.id === 'lock'), true);
    assert.throws(() => tetris.apply(s, 0, 'soft_drop'));

    const cwFloor = legalFloor.find((a) => a.id === 'rotate_cw');
    assert.equal(cwFloor.wallKick, true);
    assert.equal(cwFloor.kickIndex, 4);
    assert.deepStrictEqual(cwFloor.kickOffset, [1, -2]);

    s = tetris.apply(s, 0, 'rotate_cw');
    const lifted = tetris.observe(s, 0);
    assert.equal(lifted.active.x, 4);
    assert.equal(lifted.active.y, 16);
    assert.equal(lifted.active.rot, 1);

    // Still touching floor at row 19 -> lock succeeds with 0 extra drop points
    s = tetris.apply(s, 0, 'lock');
    const afterLock = tetris.observe(s, 0);
    assert.equal(afterLock.player.piecesLocked, 1);
    assert.equal(afterLock.player.score, 19);
    assert.equal(afterLock.player.stats.softDropCells, 19);
    assert.equal(afterLock.player.stats.hardDropCells, 0);
    assert.equal(afterLock.player.stats.wallKicksUsed, 1);
  }
});

test('golden line clear (Single = 242 exact score), holes detection, Tetris + B2B + Perfect Clear', () => {
  // 1. Exact 4-piece Single line clear through public plugin API
  let s = tetris.create({
    seats: 1,
    rng: createScriptedBagRng(GOLDEN_BAGS.singleLineClear),
    options: { mode: 'classic', maxPieces: 14 },
  });
  for (const act of GOLDEN_SINGLE_CLEAR_ACTIONS) {
    s = tetris.apply(s, 0, act);
  }
  const v = tetris.observe(s, 0);
  assert.equal(v.player.piecesLocked, 4);
  assert.equal(v.player.lines, 1);
  assert.equal(v.player.score, 242);
  assert.equal(v.player.combo, 0);
  assert.equal(v.player.stats.singles, 1);
  assert.equal(v.player.metrics.holes, 0);
  // Cell conservation: 4 pieces * 4 cells - 1 cleared line * 10 cells = 6 cells
  assert.equal(v.player.metrics.filledCells, 6);

  // 2. Holes metric: dropping upside-down T (rot 2) on empty floor creates exactly 2 holes
  let sHoles = tetris.create({
    seats: 1,
    rng: createScriptedBagRng(GOLDEN_BAGS.tLeftWallKick),
    options: { mode: 'classic', maxPieces: 14 },
  });
  sHoles = tetris.apply(sHoles, 0, 'rotate_cw');
  sHoles = tetris.apply(sHoles, 0, 'rotate_cw');
  sHoles = tetris.apply(sHoles, 0, 'hard_drop');
  const vh = tetris.observe(sHoles, 0);
  assert.equal(vh.player.metrics.holes, 2);
  assert.equal(vh.player.metrics.maxHeight, 2);
  assert.equal(vh.player.metrics.filledCells, 4);

  // 3. Golden 4-line Tetris + Perfect Clear + Back-to-Back scoring
  const tetrisLock = lockPieceOnBoard(GOLDEN_BOARDS.tetrisReady4Rows, {
    type: 'I',
    rot: 1,
    x: 7,
    y: 16,
  });
  assert.equal(tetrisLock.linesCleared, 4);
  assert.equal(tetrisLock.perfectClear, true);
  assert.equal(computeBoardMetrics(tetrisLock.board).filledCells, 0);

  const firstTetris = computeLineClearScore({
    linesCleared: 4,
    gameLevel: 1,
    prevCombo: -1,
    prevBackToBack: false,
    perfectClear: true,
  });
  assert.equal(firstTetris.scoreDelta, 800 + 1800);
  assert.equal(firstTetris.nextBackToBack, true);
  assert.equal(firstTetris.nextCombo, 0);

  const b2bTetris = computeLineClearScore({
    linesCleared: 4,
    gameLevel: 2,
    prevCombo: 0,
    prevBackToBack: true,
    perfectClear: false,
  });
  // B2B Tetris at L2 = 800*2*1.5 (2400) + combo 1 (50*1*2 = 100) = 2500
  assert.equal(b2bTetris.scoreDelta, 2500);
  assert.equal(b2bTetris.isBackToBackBonus, true);
  assert.equal(b2bTetris.nextCombo, 1);

  const pcSingle = lockPieceOnBoard(GOLDEN_BOARDS.perfectClearI, {
    type: 'I',
    rot: 0,
    x: 6,
    y: 18,
  });
  assert.equal(pcSingle.linesCleared, 1);
  assert.equal(pcSingle.perfectClear, true);
});

test('top-out (Block-Out and Lock-Out) terminates cleanly and deterministically', () => {
  // Unit checks for Block-Out and Lock-Out
  assert.equal(spawnPiece(GOLDEN_BOARDS.nearTopOutBlocked, 'T').blocked, true);
  const lockOutRes = lockPieceOnBoard(GOLDEN_BOARDS.nearTopOutBlocked, {
    type: 'I',
    rot: 1,
    x: 3,
    y: -1,
  });
  assert.equal(lockOutRes.lockedAboveTop, true);

  // Full game API: repeatedly hard-dropping in center must top out cleanly
  const initial = tetris.create({
    seats: 1,
    rng: createTestRng(GOLDEN_SEEDS.classic),
    options: { mode: 'classic', maxPieces: 60 },
  });
  const { state, outcome } = runToCompletion(initial, () => 'hard_drop', { maxSteps: 40 });
  assert.equal(outcome.result, 'loss');
  assert.deepStrictEqual(outcome.winners, []);
  assert.deepStrictEqual(outcome.seatResults, ['loss']);
  assert.equal(outcome.scores.length, 1);
  assert.equal(outcome.player.toppedOut, true);
  assert.ok(outcome.player.topOutReason === 'block-out' || outcome.player.topOutReason === 'lock-out');
  assert.deepStrictEqual(tetris.observe(state, 0).sameSequenceEvidence, outcome.sameSequenceEvidence);
  assert.throws(() => tetris.apply(state, 0, 'hard_drop'));
});

test('pause/resume freezes state and clock, enforces legal actions, and replays identically', () => {
  const options = { mode: 'pve-score', maxPieces: 21, ghostLevel: 2 };
  const baseActions = [
    'left', 'rotate_cw', 'hard_drop',
    'right', 'soft_drop', 'hard_drop',
    'left', 'left', 'hard_drop',
    'rotate_ccw', 'hard_drop',
  ];

  // Run A: no pauses
  let stateA = tetris.create({
    seats: 1,
    rng: createTestRng(GOLDEN_SEEDS.pauseReplay),
    options,
  });
  for (const act of baseActions) {
    stateA = JSON.parse(JSON.stringify(tetris.apply(stateA, 0, act)));
  }

  // Run B: pause/resume inserted before, mid-piece, and after locks
  let stateB = tetris.create({
    seats: 1,
    rng: createTestRng(GOLDEN_SEEDS.pauseReplay),
    options,
  });

  // Pause at start
  stateB = JSON.parse(JSON.stringify(tetris.apply(stateB, 0, 'pause')));
  const pausedView = tetris.observe(stateB, 0);
  assert.equal(pausedView.paused, true);
  assert.equal(pausedView.pauseCount, 1);
  assert.deepStrictEqual(tetris.legal(stateB, 0).map((a) => a.id), ['resume']);
  assert.equal(tetris.bot(pausedView, tetris.legal(stateB, 0), 3), 'resume');
  assert.equal(tetris.signals(pausedView, tetris.legal(stateB, 0)).isPaused, 1);
  assert.throws(() => tetris.apply(stateB, 0, 'hard_drop'));
  assert.throws(() => tetris.apply(stateB, 0, 'pause'));

  stateB = JSON.parse(JSON.stringify(tetris.apply(stateB, 0, 'resume')));
  assert.equal(tetris.observe(stateB, 0).paused, false);
  assert.throws(() => tetris.apply(stateB, 0, 'resume'));

  for (let i = 0; i < baseActions.length; i += 1) {
    stateB = JSON.parse(JSON.stringify(tetris.apply(stateB, 0, baseActions[i])));
    if (i === 1 || i === 5) {
      const msBefore = stateB.player.elapsedMs;
      stateB = JSON.parse(JSON.stringify(tetris.apply(stateB, 0, 'pause')));
      assert.equal(stateB.player.elapsedMs, msBefore);
      stateB = JSON.parse(JSON.stringify(tetris.apply(stateB, 0, 'resume')));
      assert.equal(stateB.player.elapsedMs, msBefore);
    }
  }

  const viewA = tetris.observe(stateA, 0);
  const viewB = tetris.observe(stateB, 0);
  assert.equal(viewB.pauseCount, 3);
  assert.equal(viewA.pauseCount, 0);
  assert.deepStrictEqual(viewB.player, viewA.player);
  assert.deepStrictEqual(viewB.ghost, viewA.ghost);
  assert.deepStrictEqual(viewB.sameSequenceEvidence, viewA.sameSequenceEvidence);
});

test('all 4 finite modes complete deterministically with same-sequence independent-board evidence', () => {
  // 1. Classic single-player survival to maxPieces + cell conservation
  {
    const s0 = tetris.create({
      seats: 1,
      rng: createTestRng(GOLDEN_SEEDS.classic),
      options: { mode: 'classic', maxPieces: 28 },
    });
    assert.equal(tetris.observe(s0, 0).ghost, null);
    const { state, outcome } = runToCompletion(s0, (v, l) => tetris.bot(v, l, 3), {
      roundtripEachStep: true,
    });
    assert.equal(outcome.mode, 'classic');
    assert.equal(outcome.ghost, null);
    assert.equal(outcome.scores.length, 1);
    assert.equal(outcome.scores[0], outcome.player.score);
    assert.deepStrictEqual(outcome.seatResults, [outcome.result]);
    if (!outcome.player.toppedOut) {
      assert.deepStrictEqual(outcome.winners, [0]);
      assert.deepStrictEqual(outcome.seatResults, ['win']);
      assert.equal(outcome.player.piecesLocked, 28);
      const metrics = computeBoardMetrics(state.player.board);
      assert.equal(metrics.filledCells, outcome.player.piecesLocked * 4 - outcome.player.lines * 10);
    }
  }

  // 2. PVE Score (matched-sequence Ghost vs Bot)
  {
    const s0 = tetris.create({
      seats: 1,
      rng: createTestRng(GOLDEN_SEEDS.pveScore),
      options: { mode: 'pve-score', maxPieces: 28, ghostLevel: 2 },
    });
    const { state, actions, outcome } = runToCompletion(s0, (v, l) => tetris.bot(v, l, 4), {
      roundtripEachStep: true,
    });
    assert.equal(outcome.mode, 'pve-score');
    assert.equal(outcome.scores.length, 1);
    assert.ok(outcome.winners.every((w) => w === 0));
    assert.deepStrictEqual(outcome.seatResults, [outcome.result]);
    assert.ok(outcome.ghost !== null);
    assert.equal(outcome.sameSequenceEvidence.sequenceAligned, true);
    assert.ok(outcome.sameSequenceEvidence.sharedPiecesCompared >= 14);
    assert.deepStrictEqual(tetris.observe(state, 0).sameSequenceEvidence, outcome.sameSequenceEvidence);

    // Exact replay determinism check
    let replay = tetris.create({
      seats: 1,
      rng: createTestRng(GOLDEN_SEEDS.pveScore),
      options: { mode: 'pve-score', maxPieces: 28, ghostLevel: 2 },
    });
    for (const act of actions) {
      replay = tetris.apply(replay, 0, act);
    }
    assert.deepStrictEqual(tetris.outcome(replay), outcome);
    assert.deepStrictEqual(replay.player.board, state.player.board);
    assert.deepStrictEqual(replay.ghost.board, state.ghost.board);
  }

  // 3. PVE Race (first to targetLines)
  {
    const s0 = tetris.create({
      seats: 1,
      rng: createTestRng(GOLDEN_SEEDS.pveRace),
      options: { mode: 'pve-race', targetLines: 4, maxPieces: 42, ghostLevel: 2 },
    });
    const { state, outcome } = runToCompletion(s0, (v, l) => tetris.bot(v, l, 3));
    assert.equal(outcome.mode, 'pve-race');
    assert.equal(outcome.scores.length, 1);
    assert.deepStrictEqual(outcome.seatResults, [outcome.result]);
    assert.equal(outcome.sameSequenceEvidence.sequenceAligned, true);
    assert.deepStrictEqual(tetris.observe(state, 0).sameSequenceEvidence, outcome.sameSequenceEvidence);
    assert.ok(
      outcome.player.lines >= 4 ||
      outcome.ghost.lines >= 4 ||
      outcome.player.toppedOut ||
      outcome.ghost.toppedOut ||
      outcome.player.piecesLocked >= 42,
    );
  }

  // 4. PVE Timer (deterministic virtual clock, no hidden future-piece leak during play)
  {
    const s0 = tetris.create({
      seats: 1,
      rng: createTestRng(GOLDEN_SEEDS.pveTimer),
      options: { mode: 'pve-timer', timeLimitSec: 30, ghostLevel: 2 },
    });
    const { state, outcome } = runToCompletion(s0, (v, l, st) => {
      // During live play, ghost must NEVER advance past player's pieceIndex
      assert.ok(
        st.ghost.pieceIndex <= st.player.pieceIndex,
        `幽灵对手在局中越界提前看到了未公开方块 (${st.ghost.pieceIndex} > ${st.player.pieceIndex})`,
      );
      return tetris.bot(v, l, 3);
    });
    assert.equal(outcome.mode, 'pve-timer');
    assert.equal(outcome.scores.length, 1);
    assert.deepStrictEqual(outcome.seatResults, [outcome.result]);
    assert.equal(outcome.sameSequenceEvidence.sequenceAligned, true);
    assert.deepStrictEqual(tetris.observe(state, 0).sameSequenceEvidence, outcome.sameSequenceEvidence);
    assert.ok(outcome.player.elapsedMs >= 30000 || outcome.player.toppedOut);
    assert.ok(outcome.ghost.piecesLocked > 0);
  }
});

test('level-scaled Bot strength and declarative tactical bot policies via botContract + signals', () => {
  // Multi-seed benchmark: L3 & L4 clearly outperform L1 on identical 7-bag sequences
  const totals = { 1: { score: 0, holes: 0 }, 3: { score: 0, holes: 0 }, 4: { score: 0, holes: 0 } };

  for (const seed of GOLDEN_SEEDS.levelBenchmark) {
    for (const lvl of [1, 3, 4]) {
      const s0 = tetris.create({
        seats: 1,
        rng: createTestRng(seed),
        options: { mode: 'classic', maxPieces: 35 },
      });
      const { outcome } = runToCompletion(s0, (v, l) => tetris.bot(v, l, lvl));
      totals[lvl].score += outcome.player.score;
      totals[lvl].holes += outcome.player.holes;
    }
  }

  assert.ok(
    totals[3].score > totals[1].score,
    `期望 L3 总分 (${totals[3].score}) 高于 L1 (${totals[1].score})`,
  );
  assert.ok(
    totals[4].score > totals[1].score,
    `期望 L4 总分 (${totals[4].score}) 高于 L1 (${totals[1].score})`,
  );
  assert.ok(
    totals[4].holes <= totals[1].holes,
    `期望 L4 空洞总数 (${totals[4].holes}) 不高于 L1 (${totals[1].holes})`,
  );

  // String level aliases work cleanly
  const sampleState = tetris.create({ seats: 1, rng: createTestRng(555) });
  const sampleView = tetris.observe(sampleState, 0);
  const sampleLegal = tetris.legal(sampleState, 0);
  for (const alias of ['easy', 'normal', 'hard', 'master', 1, 2, 3, 4]) {
    const act = tetris.bot(sampleView, sampleLegal, alias);
    assert.ok(sampleLegal.some((a) => a.id === act));
    assert.notEqual(act, 'pause');
  }

  // Signals cover every declared key in botContract.signals with finite numbers
  const sigMap = tetris.signals(sampleView, sampleLegal);
  for (const key of botContract.signals) {
    assert.equal(typeof sigMap[key], 'number', `信号 ${key} 必须为数值`);
    assert.ok(Number.isFinite(sigMap[key]), `信号 ${key} 必须为有限数`);
  }

  // Two declarative policies driven solely by signals + botContract produce distinct trajectories
  const runPolicy = (policyFn) => {
    const init = tetris.create({
      seats: 1,
      rng: createTestRng(GOLDEN_SEEDS.pveScore),
      options: { mode: 'classic', maxPieces: 21 },
    });
    return runToCompletion(init, (view, legal) => {
      const sigs = tetris.signals(view, legal);
      const legalIds = legal.map((a) => a.id);
      return policyFn(sigs, legalIds);
    });
  };

  const bestTargetRun = runPolicy(runBestTargetPolicy);
  const greedyRun = runPolicy(runGreedyFastDropPolicy);
  assert.notDeepStrictEqual(bestTargetRun.actions, greedyRun.actions);
  assert.ok(
    bestTargetRun.outcome.player.holes <= greedyRun.outcome.player.holes ||
    bestTargetRun.outcome.player.score >= greedyRun.outcome.player.score,
  );
});

test('evaluate() returns honest expectedScore metrics, scales with budget, detects decision loss, and leaks zero hidden bags', () => {
  // 1. Contract & budget scaling
  const s0 = tetris.create({
    seats: 1,
    rng: createTestRng(GOLDEN_SEEDS.pveScore),
    options: { mode: 'pve-score', maxPieces: 42, previewCount: 5 },
  });
  const view0 = tetris.observe(s0, 0);
  const legal0 = tetris.legal(s0, 0);

  const evalLow = tetris.evaluate(view0, legal0, 60);
  const evalHigh = tetris.evaluate(view0, legal0, 900);

  for (const ev of [evalLow, evalHigh]) {
    assert.equal(ev.metric, EVAL_METRIC);
    assert.equal(ev.evaluatorVersion, EVALUATOR_VERSION);
    assert.equal(ev.calibrated, false);
    assert.equal(ev.version, BOT_EVAL_VERSION);
    assert.ok(Number.isInteger(ev.samples) && ev.samples > 0);
    assert.deepStrictEqual(
      Object.keys(ev.values).sort(),
      legal0.map((a) => a.id).sort(),
    );
    for (const id of Object.keys(ev.values)) {
      assert.ok(Number.isFinite(ev.values[id]));
      assert.ok(ev.values[id] >= view0.player.score);
    }
    assert.ok(legal0.some((a) => a.id === ev.bestAction));
    assert.deepStrictEqual(JSON.parse(JSON.stringify(ev)), ev);
  }
  assert.ok(evalHigh.samples > evalLow.samples);

  const evalEmpty = tetris.evaluate(view0, [], 60);
  assert.equal(evalEmpty.metric, EVAL_METRIC);
  assert.equal(evalEmpty.evaluatorVersion, EVALUATOR_VERSION);
  assert.equal(evalEmpty.version, BOT_EVAL_VERSION);
  assert.equal(evalEmpty.calibrated, false);
  assert.equal(evalEmpty.samples, 0);
  assert.equal(evalEmpty.bestAction, null);
  assert.deepStrictEqual(evalEmpty.values, {});

  // 2. Zero hidden-knowledge proof: identical Bag 0 (visible piece + 5 preview) but completely different hidden Bag 1
  const sA = tetris.create({
    seats: 1,
    rng: createScriptedBagRng(GOLDEN_BAGS.hiddenBagA, 9001),
    options: { mode: 'pve-score', maxPieces: 28, previewCount: 5 },
  });
  const sB = tetris.create({
    seats: 1,
    rng: createScriptedBagRng(GOLDEN_BAGS.hiddenBagB, 9001),
    options: { mode: 'pve-score', maxPieces: 28, previewCount: 5 },
  });
  // Confirm hidden bags truly differ while visible views match
  assert.notDeepStrictEqual(sA._private.sequence.slice(7, 14), sB._private.sequence.slice(7, 14));
  const vA = tetris.observe(sA, 0);
  const vB = tetris.observe(sB, 0);
  assert.deepStrictEqual(vA, vB);
  assert.deepStrictEqual(
    tetris.evaluate(vA, tetris.legal(sA, 0), 600),
    tetris.evaluate(vB, tetris.legal(sB, 0), 600),
  );
  assert.deepStrictEqual(
    tetris.signals(vA, tetris.legal(sA, 0)),
    tetris.signals(vB, tetris.legal(sB, 0)),
  );
  assert.equal(
    tetris.bot(vA, tetris.legal(sA, 0), 4),
    tetris.bot(vB, tetris.legal(sB, 0), 4),
  );

  // 3. Decision-loss clarity: on piece #3 of singleLineClear, immediate hard_drop creates a hole and misses the clear
  let sSetup = tetris.create({
    seats: 1,
    rng: createScriptedBagRng(GOLDEN_BAGS.singleLineClear),
    options: { mode: 'classic', maxPieces: 28 },
  });
  // Place first 3 pieces (I, O, J) leaving col 9 open on row 19
  for (const act of GOLDEN_SINGLE_CLEAR_ACTIONS.slice(0, 9)) {
    sSetup = tetris.apply(sSetup, 0, act);
  }
  const setupView = tetris.observe(sSetup, 0);
  assert.equal(setupView.active.type, 'T');
  const setupLegal = tetris.legal(sSetup, 0);
  const setupEval = tetris.evaluate(setupView, setupLegal, 300);
  assert.ok(
    setupEval.values.rotate_ccw > setupEval.values.hard_drop,
    `期望转向消行 (${setupEval.values.rotate_ccw}) 显著优于原地硬降造洞 (${setupEval.values.hard_drop})`,
  );
});

test('complete matches distinguish loss and draw via outcome.seatResults while preserving 7-bag, identical sequences, and frozen RNG seed', () => {
  const frozenSeed = GOLDEN_SEEDS.pveScore;
  const scoreOptions = { mode: 'pve-score', maxPieces: 14, ghostLevel: 2, previewCount: 5 };

  const initDraw = tetris.create({
    seats: 1,
    rng: createTestRng(frozenSeed),
    options: scoreOptions,
  });
  const initLoss = tetris.create({
    seats: 1,
    rng: createTestRng(frozenSeed),
    options: scoreOptions,
  });

  // Frozen RNG seed produces identical sequence fingerprint, seed material, and 7-bag bags
  assert.equal(initDraw.sequenceFingerprint, initLoss.sequenceFingerprint);
  assert.deepStrictEqual(initDraw._private.seedMaterial, initLoss._private.seedMaterial);
  assert.deepStrictEqual(initDraw._private.sequence, initLoss._private.sequence);
  assert.equal(initDraw._private.sequence.length % 7, 0);
  for (let b = 0; b < initDraw._private.sequence.length; b += 7) {
    assert.deepStrictEqual(
      initDraw._private.sequence.slice(b, b + 7).sort(),
      [...TETROMINO_TYPES].sort(),
    );
  }

  // Match A: player plays identical L2 policy on the shared sequence -> complete draw
  const drawRun = runToCompletion(initDraw, (v, l) => tetris.bot(v, l, 2), {
    roundtripEachStep: true,
  });
  // Match B: player hard-drops center stack -> early top-out loss against independent ghost
  const lossRun = runToCompletion(initLoss, () => 'hard_drop', {
    roundtripEachStep: true,
    maxSteps: 40,
  });

  // Both draw and loss keep winners=[] for backwards compatibility, while seatResults distinguishes them
  assert.deepStrictEqual(drawRun.outcome.winners, []);
  assert.deepStrictEqual(lossRun.outcome.winners, []);
  assert.equal(drawRun.outcome.result, 'draw');
  assert.equal(lossRun.outcome.result, 'loss');
  assert.deepStrictEqual(drawRun.outcome.seatResults, ['draw']);
  assert.deepStrictEqual(lossRun.outcome.seatResults, ['loss']);
  assert.notDeepStrictEqual(drawRun.outcome.seatResults, lossRun.outcome.seatResults);

  // Draw reflects identical actual performance against the independent ghost
  assert.equal(drawRun.outcome.scores[0], drawRun.outcome.player.score);
  assert.equal(drawRun.outcome.player.score, drawRun.outcome.ghost.score);
  assert.equal(drawRun.outcome.player.lines, drawRun.outcome.ghost.lines);
  assert.equal(drawRun.outcome.player.toppedOut, false);
  assert.equal(drawRun.outcome.ghost.toppedOut, false);
  assert.deepStrictEqual(drawRun.state.player.board, drawRun.state.ghost.board);
  assert.equal(drawRun.outcome.sameSequenceEvidence.sequenceAligned, true);
  assert.equal(drawRun.outcome.sameSequenceEvidence.sharedPiecesCompared, 14);
  assert.deepStrictEqual(drawRun.outcome.sameSequenceEvidence.delta, {
    score: 0,
    lines: 0,
    holes: 0,
    maxHeight: 0,
  });

  // Loss reflects actual player defeat while independent ghost completes identically on the frozen sequence
  assert.equal(lossRun.outcome.scores[0], lossRun.outcome.player.score);
  assert.equal(lossRun.outcome.player.toppedOut, true);
  assert.equal(lossRun.outcome.ghost.toppedOut, false);
  assert.ok(lossRun.outcome.player.score < lossRun.outcome.ghost.score);
  assert.equal(lossRun.outcome.ghost.score, drawRun.outcome.ghost.score);
  assert.equal(lossRun.outcome.ghost.lines, drawRun.outcome.ghost.lines);
  assert.equal(lossRun.outcome.ghost.piecesLocked, drawRun.outcome.ghost.piecesLocked);
  assert.deepStrictEqual(lossRun.state.ghost.board, drawRun.state.ghost.board);
  assert.deepStrictEqual(
    lossRun.outcome.sameSequenceEvidence.sharedSequencePrefix,
    drawRun.outcome.sameSequenceEvidence.sharedSequencePrefix,
  );
  assert.deepStrictEqual(tetris.observe(drawRun.state, 0).outcome, drawRun.outcome);
  assert.deepStrictEqual(tetris.observe(lossRun.state, 0).outcome, lossRun.outcome);

  // Win case against independent ghost (pve-race: identical placements, lower virtual elapsedMs)
  const initWin = tetris.create({
    seats: 1,
    rng: createTestRng(GOLDEN_SEEDS.pveRace),
    options: { mode: 'pve-race', targetLines: 4, maxPieces: 42, ghostLevel: 2, previewCount: 5 },
  });
  const winRun = runToCompletion(initWin, (v, l) => tetris.bot(v, l, 2));
  assert.equal(winRun.outcome.result, 'win');
  assert.deepStrictEqual(winRun.outcome.winners, [0]);
  assert.deepStrictEqual(winRun.outcome.seatResults, ['win']);
  assert.equal(winRun.outcome.player.lines, winRun.outcome.ghost.lines);
  assert.ok(winRun.outcome.player.lines >= 4);
  assert.ok(winRun.outcome.player.elapsedMs < winRun.outcome.ghost.elapsedMs);
});

test('end-of-game sameSequenceEvidence reconciles observe and outcome after early human top-out while preserving hidden future sequence during play', () => {
  // 1. Hidden future sequence preservation during live play (before and after locking piece 0)
  {
    const opts = { mode: 'pve-score', maxPieces: 35, ghostLevel: 2, previewCount: 5 };
    let sA = tetris.create({
      seats: 1,
      rng: createScriptedBagRng(GOLDEN_BAGS.hiddenBagA, 9001),
      options: opts,
    });
    let sB = tetris.create({
      seats: 1,
      rng: createScriptedBagRng(GOLDEN_BAGS.hiddenBagB, 9001),
      options: opts,
    });
    assert.deepStrictEqual(tetris.observe(sA, 0), tetris.observe(sB, 0));
    assert.deepStrictEqual(tetris.observe(sA, 0).sameSequenceEvidence.sharedSequencePrefix, []);

    sA = tetris.apply(sA, 0, 'hard_drop');
    sB = tetris.apply(sB, 0, 'hard_drop');
    assert.equal(tetris.outcome(sA), null);
    const vA1 = tetris.observe(sA, 0);
    const vB1 = tetris.observe(sB, 0);
    assert.equal(vA1.sameSequenceEvidence.sharedSequencePrefix.length, 1);
    assert.deepStrictEqual(vA1.sameSequenceEvidence.sharedSequencePrefix, ['T']);
    assert.deepStrictEqual(vA1.preview, ['O', 'J', 'L', 'S', 'Z']);
    assert.deepStrictEqual(vA1, vB1);
  }

  // 2. Exact 11-vs-35 reproduction: human hard-drops 11 and tops out while ghost finishes all 35 pieces
  {
    let state = tetris.create({
      seats: 1,
      rng: createScriptedBagRng([TETROMINO_TYPES]),
      options: { mode: 'pve-score', maxPieces: 35, ghostLevel: 2, previewCount: 5 },
    });

    let drops = 0;
    while (tetris.outcome(state) === null) {
      assert.ok(drops < 20, '中心直落应在 20 步内堆顶');
      const liveView = tetris.observe(state, 0);
      assert.equal(liveView.finished, false);
      assert.equal(liveView.outcome, null);
      assert.equal(liveView.sameSequenceEvidence.sharedSequencePrefix.length, state.player.pieceIndex);
      assert.ok(liveView.sameSequenceEvidence.sharedSequencePrefix.length < 35);
      assert.ok(liveView.ghost.pieceIndex <= state.player.pieceIndex);
      assert.equal(liveView.preview.length, 5);
      assert.equal('_private' in liveView, false);

      state = tetris.apply(state, 0, 'hard_drop');
      drops += 1;
    }

    const finalOutcome = tetris.outcome(state);
    const playerView = tetris.observe(state, 0);
    const spectatorView = tetris.observe(state, null);

    assert.equal(drops, 11);
    assert.equal(state.player.pieceLog.length, 11);
    assert.equal(finalOutcome.player.piecesLocked, 11);
    assert.equal(finalOutcome.player.toppedOut, true);
    assert.equal(finalOutcome.player.topOutReason, 'block-out');
    assert.equal(state.ghost.pieceLog.length, 35);
    assert.equal(finalOutcome.ghost.piecesLocked, 35);
    assert.equal(finalOutcome.ghost.toppedOut, false);
    assert.equal(finalOutcome.result, 'loss');
    assert.deepStrictEqual(finalOutcome.winners, []);
    assert.deepStrictEqual(finalOutcome.seatResults, ['loss']);

    // Both outcome and observe must report the full reconciled 35-piece prefix after finalization
    assert.equal(finalOutcome.sameSequenceEvidence.sharedPiecesCompared, 11);
    assert.equal(finalOutcome.sameSequenceEvidence.sharedSequencePrefix.length, 35);
    assert.equal(playerView.sameSequenceEvidence.sharedSequencePrefix.length, 35);
    assert.equal(spectatorView.sameSequenceEvidence.sharedSequencePrefix.length, 35);
    assert.equal(finalOutcome.sameSequenceEvidence.sequenceAligned, true);
    assert.deepStrictEqual(finalOutcome.sameSequenceEvidence, playerView.sameSequenceEvidence);
    assert.deepStrictEqual(finalOutcome.sameSequenceEvidence, spectatorView.sameSequenceEvidence);
    assert.deepStrictEqual(playerView.outcome.sameSequenceEvidence, finalOutcome.sameSequenceEvidence);
    assert.deepStrictEqual(
      finalOutcome.sameSequenceEvidence.sharedSequencePrefix,
      state._private.sequence.slice(0, 35),
    );
    assert.deepStrictEqual(playerView.preview, []);

    // Verify 5 complete 7-bags across the reconciled 35-piece sequence
    for (let b = 0; b < 35; b += 7) {
      assert.deepStrictEqual(
        finalOutcome.sameSequenceEvidence.sharedSequencePrefix.slice(b, b + 7).sort(),
        [...TETROMINO_TYPES].sort(),
      );
    }
  }

  // 3. Frozen RNG seed check in pve-score (maxPieces: 35) and pve-timer (60s) early top-out
  for (const modeOptions of [
    { mode: 'pve-score', maxPieces: 35, ghostLevel: 2, previewCount: 5 },
    { mode: 'pve-timer', timeLimitSec: 60, ghostLevel: 2, previewCount: 5 },
  ]) {
    let state = tetris.create({
      seats: 1,
      rng: createTestRng(GOLDEN_SEEDS.pveScore),
      options: modeOptions,
    });
    while (tetris.outcome(state) === null) {
      const liveView = tetris.observe(state, 0);
      assert.equal(liveView.sameSequenceEvidence.sharedSequencePrefix.length, state.player.pieceIndex);
      assert.ok(liveView.ghost.pieceIndex <= state.player.pieceIndex);
      state = tetris.apply(state, 0, 'hard_drop');
    }

    const finalOutcome = tetris.outcome(state);
    const playerView = tetris.observe(state, 0);
    const spectatorView = tetris.observe(state, null);
    const expectedConsumed = Math.max(state.player.pieceLog.length, state.ghost.pieceLog.length);
    const expectedCompared = Math.min(state.player.pieceLog.length, state.ghost.pieceLog.length);

    assert.equal(finalOutcome.result, 'loss');
    assert.deepStrictEqual(finalOutcome.winners, []);
    assert.deepStrictEqual(finalOutcome.seatResults, ['loss']);
    assert.ok(state.ghost.pieceLog.length > state.player.pieceLog.length);
    assert.equal(finalOutcome.sameSequenceEvidence.sharedPiecesCompared, expectedCompared);
    assert.equal(finalOutcome.sameSequenceEvidence.sharedSequencePrefix.length, expectedConsumed);
    assert.deepStrictEqual(finalOutcome.sameSequenceEvidence, playerView.sameSequenceEvidence);
    assert.deepStrictEqual(finalOutcome.sameSequenceEvidence, spectatorView.sameSequenceEvidence);
    assert.deepStrictEqual(playerView.outcome.sameSequenceEvidence, finalOutcome.sameSequenceEvidence);
    assert.equal(finalOutcome.sameSequenceEvidence.sequenceAligned, true);
  }
});
