import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import gomoku, {
  BOARD_SIZE,
  WIN_LENGTH,
  RULESET,
  formatActionId,
  formatCoord,
  parseActionId,
} from './index.mjs';

const fixtures = JSON.parse(
  readFileSync(new URL('./fixtures.json', import.meta.url), 'utf8'),
);

function replayMoves(moves, createArgs = { seats: 2 }) {
  let state = gomoku.create(createArgs);
  for (let i = 0; i < moves.length; i++) {
    const active = gomoku.actors(state);
    assert.equal(active.length, 1, `第 ${i + 1} 手前应有且仅有 1 个行动席位`);
    const seat = active[0];
    state = gomoku.apply(state, seat, moves[i]);
  }
  return state;
}

function makeBoardFromStones(stones) {
  const board = Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(null));
  for (const [row, col, seat] of stones) {
    board[row][col] = seat;
  }
  return board;
}

function runDeterministicSelfplay(level0 = 'normal', level1 = 'normal') {
  let state = gomoku.create({ seats: 2 });
  const moves = [];

  while (gomoku.outcome(state) === null) {
    const active = gomoku.actors(state);
    assert.equal(active.length, 1);
    const seat = active[0];
    const view = gomoku.observe(state, seat);
    const actions = gomoku.legal(state, seat);
    assert.ok(actions.length > 0, '未终局时必须存在合法动作');

    const level = seat === 0 ? level0 : level1;
    const chosen = gomoku.bot(view, actions, level);
    assert.ok(
      actions.some((a) => a.id === chosen),
      `Bot 返回动作 ${chosen} 必须属于 legal(state, ${seat})`,
    );

    state = gomoku.apply(state, seat, chosen);
    moves.push(chosen);
    assert.ok(moves.length <= BOARD_SIZE * BOARD_SIZE, '对局步数不得超过棋盘格数');
  }

  return {
    moves,
    state,
    outcome: gomoku.outcome(state),
  };
}

// ============================================================================
// 1. Contract Metadata, Creation & Seat Validation
// ============================================================================

test('contract metadata and create validation', () => {
  assert.equal(gomoku.id, 'gomoku');
  assert.equal(gomoku.title, '五子棋');
  assert.equal(gomoku.minSeats, 2);
  assert.equal(gomoku.maxSeats, 2);
  assert.equal(gomoku.ruleset, RULESET);

  for (const fn of ['create', 'observe', 'actors', 'legal', 'apply', 'outcome', 'bot', 'signals', 'evaluate', 'resolveAction']) {
    assert.equal(typeof gomoku[fn], 'function', `缺少接口方法 ${fn}`);
  }

  // Reject invalid seats
  for (const badSeats of [0, 1, 3, -1, 2.5, '2', null]) {
    assert.throws(() => gomoku.create({ seats: badSeats }), /席位/);
  }

  // Reject invalid options
  assert.throws(() => gomoku.create({ seats: 2, options: { boardSize: 19 } }));
  assert.throws(() => gomoku.create({ seats: 2, options: { winLength: 6 } }));
  assert.throws(() => gomoku.create({ seats: 2, options: { firstSeat: 2 } }));

  // Default creation starts with seat 0 (Black)
  const initial = gomoku.create({ seats: 2 });
  assert.deepEqual(gomoku.actors(initial), [0]);
  assert.equal(gomoku.outcome(initial), null);
  assert.equal(initial.size, BOARD_SIZE);
  assert.equal(initial.winLength, WIN_LENGTH);

  // Explicit firstSeat = 1
  const secondFirst = gomoku.create({ seats: 2, options: { firstSeat: 1 } });
  assert.deepEqual(gomoku.actors(secondFirst), [1]);
  assert.deepEqual(gomoku.observe(secondFirst, 1).colors, ['white', 'black']);

  // Optional randomizeFirst via rng.int(2)
  const rngSeat1 = { int(n) { assert.equal(n, 2); return 1; } };
  const drawn = gomoku.create({ seats: 2, rng: rngSeat1, options: { randomizeFirst: true } });
  assert.deepEqual(gomoku.actors(drawn), [1]);
});

// ============================================================================
// 2. Observation, Legal Action Descriptions, Immutability & JSON Serialization
// ============================================================================

test('observation shape, legal action descriptions (row/col), immutability and JSON roundtrip', () => {
  const s0 = gomoku.create({ seats: 2 });

  const view0 = gomoku.observe(s0, 0);
  const view1 = gomoku.observe(s0, 1);
  const spectator = gomoku.observe(s0, null);

  assert.equal(view0.kind, 'gomoku');
  assert.equal(view0.seat, 0);
  assert.equal(view1.seat, 1);
  assert.equal(spectator.seat, null);
  assert.equal(view0.turn, 0);
  assert.equal(view0.board.length, 15);
  for (let r = 0; r < 15; r++) {
    assert.equal(view0.board[r].length, 15);
    for (let c = 0; c < 15; c++) {
      assert.equal(view0.board[r][c], null);
    }
  }

  assert.throws(() => gomoku.observe(s0, 2));
  assert.throws(() => gomoku.observe(s0, -1));

  // Legal actions on empty board
  const legal0 = gomoku.legal(s0, 0);
  assert.equal(legal0.length, 225);
  assert.deepEqual(gomoku.legal(s0, 1), []);
  assert.deepEqual(gomoku.legal(s0, null), []);

  const idSet = new Set();
  for (const act of legal0) {
    assert.equal(typeof act.id, 'string');
    assert.equal(typeof act.label, 'string');
    assert.ok(Number.isInteger(act.row) && act.row >= 0 && act.row < 15);
    assert.ok(Number.isInteger(act.col) && act.col >= 0 && act.col < 15);
    assert.equal(act.id, formatActionId(act.row, act.col));
    assert.deepEqual(parseActionId(act.id), { row: act.row, col: act.col });
    assert.equal(act.coord, formatCoord(act.row, act.col));
    idSet.add(act.id);
  }
  assert.equal(idSet.size, 225);

  const center = legal0.find((a) => a.row === 7 && a.col === 7);
  assert.deepEqual(center, {
    id: 'r7c7',
    label: '落子 H8',
    row: 7,
    col: 7,
    coord: 'H8',
  });

  // resolveAction supports { row, col } and actionId string
  assert.deepEqual(gomoku.resolveAction(s0, 0, { row: 7, col: 7 }), center);
  assert.deepEqual(gomoku.resolveAction(s0, 0, 'r7c7'), center);

  // Defensive cloning / immutability checks
  view0.board[7][7] = 1;
  assert.equal(s0.board[7][7], null, '修改观测棋盘不得污染引擎状态');

  const s1 = gomoku.apply(s0, 0, 'r7c7');
  assert.equal(s0.board[7][7], null, 'apply 不得就地修改原状态');
  assert.equal(s0.moveCount, 0);
  assert.equal(s1.board[7][7], 0);
  assert.equal(s1.moveCount, 1);
  assert.deepEqual(gomoku.actors(s1), [1]);
  assert.equal(gomoku.legal(s1, 1).length, 224);
  assert.equal(gomoku.legal(s1, 0).length, 0);

  // JSON serializability roundtrip
  const restored = JSON.parse(JSON.stringify(s1));
  assert.deepEqual(restored, s1);
  const s2 = gomoku.apply(restored, 1, 'r7c8');
  assert.equal(s2.board[7][7], 0);
  assert.equal(s2.board[7][8], 1);
  assert.deepEqual(gomoku.actors(s2), [0]);
});

// ============================================================================
// 3. Golden Tests: Four Directions & Long Line (Overline >= 5)
// ============================================================================

test('golden fixtures: four winning directions and freestyle overline (6/7-in-a-row)', () => {
  assert.ok(fixtures.winFixtures.length >= 6);

  const coveredDirections = new Set();
  let coveredOverline = false;

  for (const fx of fixtures.winFixtures) {
    let state = gomoku.create({ seats: 2 });

    // Every move before the last must remain non-terminal
    for (let i = 0; i < fx.moves.length - 1; i++) {
      const seat = gomoku.actors(state)[0];
      state = gomoku.apply(state, seat, fx.moves[i]);
      assert.equal(gomoku.outcome(state), null, `${fx.name}: 第 ${i + 1} 手不应提前终局`);
    }

    // Final move triggers exact win
    const finalSeat = gomoku.actors(state)[0];
    state = gomoku.apply(state, finalSeat, fx.moves[fx.moves.length - 1]);

    const out = gomoku.outcome(state);
    assert.deepEqual(out, fx.expectedOutcome, `${fx.name}: 终局结果不符`);
    assert.deepEqual(gomoku.actors(state), [], `${fx.name}: 终局后 actors 必须为空`);
    assert.deepEqual(gomoku.legal(state, 0), [], `${fx.name}: 终局后 0 号位无合法动作`);
    assert.deepEqual(gomoku.legal(state, 1), [], `${fx.name}: 终局后 1 号位无合法动作`);

    const obs = gomoku.observe(state, null);
    assert.equal(obs.kind, 'gomoku');
    assert.equal(obs.turn, null);
    assert.equal(obs.winningDirection, fx.expectedDirection, `${fx.name}: 获胜方向不符`);
    assert.deepEqual(obs.winningLine, fx.expectedWinningLine, `${fx.name}: 连珠坐标不符`);
    assert.deepEqual(obs.outcome, fx.expectedOutcome);

    // Mutating returned outcome/view does not mutate state
    out.winners.push(99);
    assert.deepEqual(gomoku.outcome(state), fx.expectedOutcome);

    coveredDirections.add(fx.expectedDirection);
    if (fx.expectedWinningLine.length > 5) {
      coveredOverline = true;
    }
  }

  assert.deepEqual(
    [...coveredDirections].sort(),
    ['diag-down', 'diag-up', 'horizontal', 'vertical'],
    '必须覆盖全部四个连珠方向',
  );
  assert.equal(coveredOverline, true, '必须覆盖长连（>=6连）判胜');
});

// ============================================================================
// 4. Golden Test: Full-Board Draw (225 moves, no 5-in-a-row)
// ============================================================================

test('golden fixture: full 15x15 board draw (满盘和棋)', () => {
  const tile = fixtures.drawFixture.periodicTile4x4;
  const seat0Moves = [];
  const seat1Moves = [];

  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const owner = tile[r % 4][c % 4];
      const id = formatActionId(r, c);
      if (owner === 0) seat0Moves.push(id);
      else seat1Moves.push(id);
    }
  }

  assert.equal(seat0Moves.length, 113);
  assert.equal(seat1Moves.length, 112);

  let state = gomoku.create({ seats: 2 });
  let moveIdx = 0;

  for (let i = 0; i < seat1Moves.length; i++) {
    state = gomoku.apply(state, 0, seat0Moves[i]);
    moveIdx++;
    assert.equal(gomoku.outcome(state), null, `第 ${moveIdx} 手不应提前结束`);

    state = gomoku.apply(state, 1, seat1Moves[i]);
    moveIdx++;
    assert.equal(gomoku.outcome(state), null, `第 ${moveIdx} 手不应提前结束`);
  }

  // Before the 225th move, exactly 1 empty cell remains
  const lastLegal = gomoku.legal(state, 0);
  assert.equal(lastLegal.length, 1);
  assert.equal(lastLegal[0].id, seat0Moves[112]);

  // 225th move completes the board with a draw
  state = gomoku.apply(state, 0, seat0Moves[112]);
  assert.equal(state.moveCount, fixtures.drawFixture.expectedMoveCount);
  assert.deepEqual(gomoku.outcome(state), fixtures.drawFixture.expectedOutcome);
  assert.deepEqual(gomoku.actors(state), []);
  assert.deepEqual(gomoku.legal(state, 0), []);
  assert.deepEqual(gomoku.legal(state, 1), []);

  const obs = gomoku.observe(state, null);
  let emptyCells = 0;
  for (const row of obs.board) {
    for (const cell of row) {
      if (cell === null) emptyCells++;
    }
  }
  assert.equal(emptyCells, 0);

  // Post-draw move must throw
  assert.throws(() => gomoku.apply(state, 1, 'r0c0'));
});

// ============================================================================
// 5. Negative / Illegal Input Tests (Out-of-Turn, Occupied, Bounds, Post-Game)
// ============================================================================

test('negative cases: out-of-turn, occupied cell, out-of-bounds, malformed id, post-game', () => {
  const s0 = gomoku.create({ seats: 2 });

  // Out-of-turn on opening move
  assert.throws(() => gomoku.apply(s0, 1, 'r7c7'), /行动顺序/);
  // Invalid seats
  for (const badSeat of [null, undefined, -1, 2, '0']) {
    assert.throws(() => gomoku.apply(s0, badSeat, 'r7c7'));
  }

  // Malformed or out-of-bounds action IDs
  for (const badId of ['', 'H8', 'r07c07', 'R7C7', 'r7c7 ', 'r-1c0', 'r15c0', 'r0c15', 'r99c99', null, 42]) {
    assert.throws(() => gomoku.apply(s0, 0, badId));
  }

  // Valid opening move
  const s1 = gomoku.apply(s0, 0, 'r7c7');
  // Out-of-turn consecutive move by seat 0
  assert.throws(() => gomoku.apply(s1, 0, 'r7c8'), /行动顺序/);
  // Occupied cell (opponent tries to play on seat 0's stone)
  assert.throws(() => gomoku.apply(s1, 1, 'r7c7'), /占用/);

  const s2 = gomoku.apply(s1, 1, 'r7c8');
  // Occupied cell (seat 0 tries to play on own stone and on opponent's stone)
  assert.throws(() => gomoku.apply(s2, 0, 'r7c7'), /占用/);
  assert.throws(() => gomoku.apply(s2, 0, 'r7c8'), /占用/);

  // State remains unmutated after thrown errors
  assert.equal(s2.moveCount, 2);
  assert.equal(s2.board[7][7], 0);
  assert.equal(s2.board[7][8], 1);
  assert.deepEqual(gomoku.actors(s2), [0]);

  // Post-win move must throw
  const finished = replayMoves(fixtures.winFixtures[0].moves);
  assert.notEqual(gomoku.outcome(finished), null);
  assert.throws(() => gomoku.apply(finished, 1, 'r14c14'), /已结束/);
  assert.throws(() => gomoku.apply(finished, 0, 'r14c14'), /已结束/);
});

// ============================================================================
// 6. Tactical PVE Bot Tests (Visible Board Only)
// ============================================================================

test('tactical PVE bot solves golden tactical fixtures across difficulty levels', () => {
  // Opening move picks center H8 (r7c7) deterministically
  const start = gomoku.create({ seats: 2 });
  const startView = gomoku.observe(start, 0);
  const startLegal = gomoku.legal(start, 0);
  for (const level of ['easy', 'normal', 'hard', 1, 2, 3]) {
    assert.equal(gomoku.bot(startView, startLegal, level), 'r7c7');
  }

  // Golden tactical fixtures
  for (const fx of fixtures.tacticalFixtures) {
    const state = replayMoves(fx.moves);
    assert.equal(gomoku.outcome(state), null, `${fx.name}: 战术测试局面不应已终局`);
    assert.deepEqual(gomoku.actors(state), [fx.expectedTurn]);

    const view = gomoku.observe(state, fx.expectedTurn);
    const legalActions = gomoku.legal(state, fx.expectedTurn);

    for (const level of ['easy', 'normal', 'hard']) {
      const move1 = gomoku.bot(view, legalActions, level);
      const move2 = gomoku.bot(view, legalActions, level);
      assert.equal(move1, move2, `${fx.name} (${level}): Bot 必须完全确定性`);
      assert.ok(
        fx.expectedBotActions.includes(move1),
        `${fx.name} (${level}): 期望 ${fx.expectedBotActions.join('/')}，实际返回 ${move1}`,
      );
    }
  }
});

test('tactical PVE bot blocks jump open three and works with minimal visible-board-only view', () => {
  // Jump open three for seat 0: . X . X X . at row 7 cols 5, 7, 8 (gap at col 6)
  const board = makeBoardFromStones([
    [7, 5, 0],
    [7, 7, 0],
    [7, 8, 0],
    [2, 2, 1],
    [12, 12, 1],
  ]);

  // Pass ONLY minimal visible board (no hidden state, no moves history)
  const minimalView = { kind: 'gomoku', board, seat: 1, turn: 1 };
  const allEmpty = [];
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (board[r][c] === null) {
        allEmpty.push({ id: formatActionId(r, c), label: `落子 ${formatCoord(r, c)}`, row: r, col: c });
      }
    }
  }

  for (const level of ['easy', 'normal', 'hard']) {
    assert.equal(gomoku.bot(minimalView, allEmpty, level), 'r7c6');
  }

  // Respects restricted legalActions subset
  const restricted = [
    { id: 'r0c0', label: '落子 A15', row: 0, col: 0 },
    { id: 'r7c9', label: '落子 J8', row: 7, col: 9 },
  ];
  const pick = gomoku.bot(minimalView, restricted, 'normal');
  assert.ok(restricted.some((a) => a.id === pick));
});

// ============================================================================
// 7. Optional `signals` & `evaluate` (Visible Board Only, Decision-Loss Clarity)
// ============================================================================

test('signals and evaluate operate strictly from visible board and separate tactical decisions', () => {
  // 1) Immediate win beats block
  const winState = replayMoves(fixtures.tacticalFixtures[0].moves);
  const winObs = gomoku.observe(winState, 0);
  const winLegal = gomoku.legal(winState, 0);

  // Strip to minimal visible board view
  const minimalWinView = { kind: 'gomoku', board: winObs.board, turn: 0 };
  const winSig = gomoku.signals(minimalWinView, winLegal);
  for (const [key, val] of Object.entries(winSig)) {
    assert.equal(typeof val, 'number', `signals.${key} 必须为标量数值`);
    assert.ok(Number.isFinite(val), `signals.${key} 必须为有限数值`);
  }
  assert.equal(winSig.canWinNow, 1);
  assert.equal(winSig.winningMoves, 1);
  assert.equal(winSig.mustBlockNow, 0);
  assert.equal(winSig.winEstimate, 1);

  const winEval1 = gomoku.evaluate(minimalWinView, winLegal, 64);
  const winEval2 = gomoku.evaluate(minimalWinView, winLegal, 64);
  assert.deepEqual(winEval1, winEval2, 'evaluate 必须完全确定性');
  assert.equal(winEval1.metric, 'expected_score');
  assert.equal(winEval1.calibrated, false);
  assert.ok(Number.isInteger(winEval1.samples) && winEval1.samples >= winLegal.length);
  assert.equal(winEval1.bestAction, 'r7c8');
  assert.equal(winEval1.values.r7c8, 1);
  assert.ok(winEval1.values.r7c8 - winEval1.values.r0c0 >= 0.9, '漏杀决策损失应清晰可辨');

  // Every legal action has a valid [0, 1] estimate
  assert.equal(Object.keys(winEval1.values).length, winLegal.length);
  for (const act of winLegal) {
    const v = winEval1.values[act.id];
    assert.ok(typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1);
  }

  // 2) Must-block gapped four (XX.XX)
  const blockState = replayMoves(fixtures.tacticalFixtures[1].moves);
  const blockObs = gomoku.observe(blockState, 1);
  const blockLegal = gomoku.legal(blockState, 1);
  const minimalBlockView = { kind: 'gomoku', board: blockObs.board }; // infers turn=1 from stone count (4 vs 3)!

  const blockSig = gomoku.signals(minimalBlockView, blockLegal);
  assert.equal(blockSig.canWinNow, 0);
  assert.equal(blockSig.mustBlockNow, 1);
  assert.equal(blockSig.urgentBlocks, 1);

  const blockEval = gomoku.evaluate(minimalBlockView, blockLegal, { depth: 2, maxCandidates: 10 });
  assert.equal(blockEval.bestAction, 'r7c7');
  assert.ok(
    blockEval.values.r7c7 - blockEval.values.r0c0 >= 0.3,
    `漏防决策损失过小: block=${blockEval.values.r7c7}, blunder=${blockEval.values.r0c0}`,
  );

  // 3) Terminal state evaluation returns empty values safely
  const doneState = replayMoves(fixtures.winFixtures[0].moves);
  const doneView = gomoku.observe(doneState, 0);
  const doneEval = gomoku.evaluate(doneView, []);
  assert.deepEqual(doneEval.values, {});
  assert.equal(doneEval.bestAction, null);
  assert.equal(doneEval.samples, 0);
});

// ============================================================================
// 8. Deterministic AI Selfplay & Replay Consistency
// ============================================================================

test('deterministic AI selfplay reproduces identically and replays consistently', () => {
  const runA = runDeterministicSelfplay('normal', 'normal');
  const runB = runDeterministicSelfplay('normal', 'normal');

  assert.notEqual(runA.outcome, null);
  assert.ok(runA.moves.length >= 9, '正常双方战术对抗不可能少于 9 手');
  assert.ok(runA.moves.length <= 225);
  assert.deepEqual(runA.moves, runB.moves, '相同难度自博弈必须生成完全一致的棋谱');
  assert.deepEqual(runA.outcome, runB.outcome);
  assert.deepEqual(runA.state.board, runB.state.board);

  // Full replay with JSON roundtrip matches terminal state exactly
  let replayed = gomoku.create({ seats: 2 });
  for (const moveId of runA.moves) {
    replayed = JSON.parse(JSON.stringify(replayed));
    const seat = gomoku.actors(replayed)[0];
    replayed = gomoku.apply(replayed, seat, moveId);
  }
  assert.deepEqual(replayed, runA.state);
  assert.deepEqual(gomoku.outcome(replayed), runA.outcome);

  // Cross-level selfplay (easy vs hard) also terminates legally and deterministically
  const crossA = runDeterministicSelfplay('easy', 'hard');
  const crossB = runDeterministicSelfplay('easy', 'hard');
  assert.notEqual(crossA.outcome, null);
  assert.deepEqual(crossA.moves, crossB.moves);
  assert.deepEqual(crossA.outcome, crossB.outcome);
});
