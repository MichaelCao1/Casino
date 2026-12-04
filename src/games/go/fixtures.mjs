// Independent seeded RNG, visible ASCII replay renderer,
// hand-verified rule goldens, and seeded Bot-vs-Bot replay harness.

import { COL_LETTERS } from './board.mjs';

/**
 * Unbiased deterministic seeded RNG honoring CONTRACT.md:
 * - rng.int(n): unbiased integer in [0, n) via rejection sampling
 * - rng.shuffle(array): returns a NEW shuffled array without mutating input
 */
export function createSeededRng(seed) {
  let state = (Number(seed) >>> 0) || 1;

  function nextU32() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  }

  function int(n) {
    if (!Number.isInteger(n) || n <= 0 || n > 0x100000000) {
      throw new RangeError(`rng.int(n) 需要正整数，收到: ${String(n)}`);
    }
    const limit = Math.floor(0x100000000 / n) * n;
    let r = nextU32();
    while (r >= limit) {
      r = nextU32();
    }
    return r % n;
  }

  function shuffle(array) {
    if (!Array.isArray(array)) {
      throw new TypeError('rng.shuffle(array) 需要数组参数');
    }
    const copy = array.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = int(i + 1);
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  return { int, shuffle };
}

/**
 * Render a visible ASCII diagram of a Go board matrix (null/0/1).
 * Seat 0 = 'X' ('x' if marked dead), Seat 1 = 'O' ('o' if marked dead), empty = '.'.
 */
export function renderBoardAscii(board, { deadBoard = null } = {}) {
  const size = board.length;
  const headerCols = Array.from({ length: size }, (_, c) => COL_LETTERS[c]).join(' ');
  const lines = [`   ${headerCols}`];
  for (let r = 0; r < size; r++) {
    const rowLabel = String(size - r).padStart(2, ' ');
    const cells = [];
    for (let c = 0; c < size; c++) {
      const v = board[r][c];
      const dead = Boolean(deadBoard && deadBoard[r] && deadBoard[r][c]);
      if (v === 0) cells.push(dead ? 'x' : 'X');
      else if (v === 1) cells.push(dead ? 'o' : 'O');
      else cells.push('.');
    }
    lines.push(`${rowLabel} ${cells.join(' ')} ${rowLabel}`);
  }
  lines.push(`   ${headerCols}`);
  return lines.join('\n');
}

/**
 * Replay an explicit event list against the game plugin.
 * Optionally JSON-roundtrips every state to verify strict serializability.
 */
export function runReplay(game, { seed = 1, options = {}, events = [], roundtripJson = true } = {}) {
  const rng = createSeededRng(seed);
  let state = game.create({ seats: 2, rng, options });
  if (roundtripJson) {
    state = JSON.parse(JSON.stringify(state));
  }

  const transcript = [];
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const seat = ev.seat;
    const actionId = ev.actionId;
    state = game.apply(state, seat, actionId);
    if (roundtripJson) {
      state = JSON.parse(JSON.stringify(state));
    }
    transcript.push({
      step: i + 1,
      ply: state.ply,
      seat,
      actionId,
      phase: state.phase,
    });
  }

  const view = game.observe(state, null);
  const finalOutcome = game.outcome(state);
  const boardAscii = renderBoardAscii(view.board, { deadBoard: view.deadBoard });
  return { state, view, outcome: finalOutcome, boardAscii, transcript };
}

/**
 * Run a deterministic seeded Bot-vs-Bot match to completion and produce
 * a self-contained visibly reproducible replay record.
 */
export function runSeededBotMatch(
  game,
  { seed = 20261202, options = {}, levels = [5, 5], maxPlies = 900, roundtripEvery = 25 } = {}
) {
  const rng = createSeededRng(seed);
  let state = game.create({ seats: 2, rng, options });
  const events = [];

  for (let step = 0; step < maxPlies; step++) {
    if (game.outcome(state) !== null) break;
    const active = game.actors(state);
    if (active.length === 0) break;
    const seat = active[0];
    const view = game.observe(state, seat);
    const legalActions = game.legal(state, seat);
    const actionId = game.bot(view, legalActions, levels[seat]);
    events.push({ ply: state.ply + 1, seat, actionId });
    state = game.apply(state, seat, actionId);
    if (roundtripEvery > 0 && (step + 1) % roundtripEvery === 0) {
      state = JSON.parse(JSON.stringify(state));
    }
  }

  const finalView = game.observe(state, null);
  const finalOutcome = game.outcome(state);
  return {
    seed,
    options: { ...options },
    levels: [...levels],
    rulesVersion: game.rulesVersion,
    plies: events.length,
    moveCount: finalView.moveCount,
    events,
    finalOutcome,
    finalView,
    finalBoardAscii: renderBoardAscii(finalView.board, { deadBoard: finalView.deadBoard }),
  };
}

// --- Hand-Verified Golden Fixtures ---

export const GOLDEN_CAPTURE_AND_SUICIDE = {
  name: '9x9 提子与禁自杀金标',
  seed: 1001,
  options: { boardSize: 9, komi: 7.5 },
  // Moves 1-8 capture Black E5, leaving E5 surrounded by White E6/E4/D5/F5 (suicide for Black)
  events: [
    { seat: 0, actionId: 'play:E5' },
    { seat: 1, actionId: 'play:E6' },
    { seat: 0, actionId: 'play:A9' },
    { seat: 1, actionId: 'play:E4' },
    { seat: 0, actionId: 'play:B9' },
    { seat: 1, actionId: 'play:D5' },
    { seat: 0, actionId: 'play:C9' },
    { seat: 1, actionId: 'play:F5' },
  ],
  forbiddenSuicideAction: 'play:E5',
  expectedCaptures: [0, 1],
};

export const GOLDEN_CAPTURE_BEATS_SUICIDE = {
  name: '9x9 角部提子优先于自杀（双块同时提子）',
  seed: 1002,
  options: { boardSize: 9, komi: 7.5 },
  events: [
    { seat: 0, actionId: 'play:G9' },
    { seat: 1, actionId: 'play:H9' },
    { seat: 0, actionId: 'play:H8' },
    { seat: 1, actionId: 'play:J8' },
    { seat: 0, actionId: 'play:J7' },
    { seat: 1, actionId: 'play:A1' },
    { seat: 0, actionId: 'play:J9' }, // Captures BOTH H9 and J8
  ],
  expectedCaptures: [2, 0],
};

export const GOLDEN_SIMPLE_KO = {
  name: '9x9 标准打劫与找劫应劫金标',
  seed: 1003,
  options: { boardSize: 9, komi: 7.5 },
  setupToKoCapture: [
    { seat: 0, actionId: 'play:D5' },
    { seat: 1, actionId: 'play:E5' },
    { seat: 0, actionId: 'play:E6' },
    { seat: 1, actionId: 'play:F6' },
    { seat: 0, actionId: 'play:E4' },
    { seat: 1, actionId: 'play:F4' },
    { seat: 0, actionId: 'play:A9' },
    { seat: 1, actionId: 'play:G5' },
    { seat: 0, actionId: 'play:F5' }, // Captures White E5; E5 is now ko forbidden for White
  ],
  forbiddenImmediateRecapture: 'play:E5',
  threatAndRecapture: [
    { seat: 1, actionId: 'play:J1' }, // Ko threat
    { seat: 0, actionId: 'play:J2' }, // Ko answer
    { seat: 1, actionId: 'play:E5' }, // Legal recapture of Black F5
  ],
  forbiddenCounterRecapture: 'play:F5',
};

export const GOLDEN_SNAPBACK = {
  name: '9x9 扑吃（倒扑）非劫合法金标',
  seed: 1004,
  options: { boardSize: 9, komi: 7.5 },
  events: [
    { seat: 0, actionId: 'play:A7' },
    { seat: 1, actionId: 'play:A8' },
    { seat: 0, actionId: 'play:B7' },
    { seat: 1, actionId: 'play:B8' },
    { seat: 0, actionId: 'play:C8' },
    { seat: 1, actionId: 'play:J1' },
    { seat: 0, actionId: 'play:C9' },
    { seat: 1, actionId: 'play:J2' },
    { seat: 0, actionId: 'play:A9' }, // Throw-in
    { seat: 1, actionId: 'play:B9' }, // White captures 1 Black stone at A9
    { seat: 0, actionId: 'play:A9' }, // Immediate snapback captures 3 White stones (A8, B8, B9)
  ],
  expectedCaptures: [3, 1],
};

export const GOLDEN_POSITIONAL_SUPERKO = {
  name: '5x5 全同再现禁止（多步跨停着超级劫）金标',
  seed: 1005,
  options: { boardSize: 5, komi: 7.5 },
  eventsToSuperko: [
    // Setup two independent edge kos (row 5 and row 1) -> reaches position S0 at move 10
    { seat: 0, actionId: 'play:A5' },
    { seat: 1, actionId: 'play:D5' },
    { seat: 0, actionId: 'play:B4' },
    { seat: 1, actionId: 'play:C4' },
    { seat: 0, actionId: 'play:A1' },
    { seat: 1, actionId: 'play:D1' },
    { seat: 0, actionId: 'play:B2' },
    { seat: 1, actionId: 'play:C2' },
    { seat: 0, actionId: 'play:C1' },
    { seat: 1, actionId: 'play:B5' }, // S0
    // 5-ply cycle attempting to return to S0 without triggering simple 1-step ko
    { seat: 0, actionId: 'play:C5' }, // S1: captures B5
    { seat: 1, actionId: 'play:B1' }, // S2: captures C1
    { seat: 0, actionId: 'pass' },    // S2 preserved, clears simple ko
    { seat: 1, actionId: 'play:B5' }, // S3: recaptures C5
  ],
  // Black playing C1 would recapture B1 and recreate S0 from 4 transitions earlier!
  forbiddenSuperkoAction: 'play:C1',
};

export const GOLDEN_SCORING_DEAD_STONES_AND_RESUME = {
  name: '5x5 双停、死子整块标记、争议恢复与终局中国数子金标',
  seed: 1006,
  options: { boardSize: 5, komi: 7.5 },
  events: [
    { seat: 0, actionId: 'play:C5' },
    { seat: 1, actionId: 'play:D5' },
    { seat: 0, actionId: 'play:C4' },
    { seat: 1, actionId: 'play:D4' },
    { seat: 0, actionId: 'play:C3' },
    { seat: 1, actionId: 'play:D3' },
    { seat: 0, actionId: 'play:C2' },
    { seat: 1, actionId: 'play:D2' },
    { seat: 0, actionId: 'play:C1' },
    { seat: 1, actionId: 'play:D1' },
    { seat: 0, actionId: 'play:B3' },
    { seat: 1, actionId: 'play:A5' },
    { seat: 0, actionId: 'play:B4' },
    { seat: 1, actionId: 'play:A4' },
    { seat: 0, actionId: 'pass' },
    { seat: 1, actionId: 'pass' },          // Enters scoring (turn 0)
    { seat: 0, actionId: 'mark_dead:A4' },  // Marks whole connected group {A5, A4}
    { seat: 0, actionId: 'agree_score' },   // Seat 0 agrees -> turn 1
    { seat: 1, actionId: 'resume_play' },   // Dispute! Resumes play (turn 1, deadStones cleared)
    { seat: 1, actionId: 'play:A3' },       // White tries extending dead group
    { seat: 0, actionId: 'play:B5' },       // Black seals liberty
    { seat: 1, actionId: 'pass' },
    { seat: 0, actionId: 'pass' },          // Enters scoring again (turn 1)
    { seat: 1, actionId: 'mark_dead:A3' },  // White concedes 3-stone group {A5, A4, A3}
    { seat: 1, actionId: 'agree_score' },   // Seat 1 agrees -> turn 0
    { seat: 0, actionId: 'agree_score' },   // Both agreed -> finished!
  ],
  expectedOutcome: {
    winners: [1],
    scores: [15, 17.5],
    blackArea: 15,
    whiteArea: 10,
    neutralPoints: 0,
  },
};

/**
 * Build exact 19x19 komi 7.5 threshold game (38 moves + double pass + mutual agreement):
 * - blackTopRows = 14 -> Black 185 vs White 176 (+7.5 = 183.5) -> Black wins by 1.5 (0.75 zi)
 * - blackTopRows = 13 -> Black 184 vs White 177 (+7.5 = 184.5) -> White wins by 0.5 (0.25 zi)
 */
export function build19x19KomiThresholdEvents(blackTopRows) {
  const events = [];
  for (let i = 0; i < 19; i++) {
    const rowNum = 19 - i;
    const blackCol = i < blackTopRows ? 'K' : 'J';
    const whiteCol = i < blackTopRows ? 'L' : 'K';
    events.push({ seat: 0, actionId: `play:${blackCol}${rowNum}` });
    events.push({ seat: 1, actionId: `play:${whiteCol}${rowNum}` });
  }
  events.push({ seat: 0, actionId: 'pass' });
  events.push({ seat: 1, actionId: 'pass' });
  events.push({ seat: 0, actionId: 'agree_score' });
  events.push({ seat: 1, actionId: 'agree_score' });
  return events;
}

export const SEEDED_BOT_GOLDEN_CONFIGS = [
  {
    id: 'go-19x19-L4vL6-seed-20261202',
    seed: 20261202,
    options: { boardSize: 19, komi: 7.5 },
    levels: [4, 6],
  },
  {
    id: 'go-19x19-L1vL10-seed-19019',
    seed: 19019,
    options: { boardSize: 19, komi: 7.5 },
    levels: [1, 10],
  },
  {
    id: 'go-9x9-L8vL8-randomFirst-seed-90909',
    seed: 90909,
    options: { boardSize: 9, komi: 7.5, randomFirst: true },
    levels: [8, 8],
  },
];
