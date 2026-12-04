import { BOARD_HEIGHT, BOARD_WIDTH, TETROMINO_TYPES } from './engine.mjs';

// Deterministic unbiased test RNG whose shuffle() ALWAYS returns a new array without mutating input.
export function createTestRng(seed = 20261202) {
  let a = (seed >>> 0) || 1;
  let b = ((seed ^ 0x9e3779b9) >>> 0) || 2;
  let c = ((seed ^ 0x85ebca6b) >>> 0) || 3;
  let d = 1;

  function nextUint32() {
    const t = (a + b) >>> 0;
    a = (b ^ (b >>> 9)) >>> 0;
    b = (c + (c << 3)) >>> 0;
    c = (((c << 21) | (c >>> 11)) + t) >>> 0;
    d = (d + 1) >>> 0;
    return (t + d) >>> 0;
  }

  for (let i = 0; i < 12; i += 1) {
    nextUint32();
  }

  function int(n) {
    if (!Number.isInteger(n) || n <= 0) {
      throw new Error(`rng.int(n) 需要正整数，收到 ${String(n)}`);
    }
    if (n === 1) return 0;
    const limit = Math.floor(0x100000000 / n) * n;
    let r = nextUint32();
    while (r >= limit) {
      r = nextUint32();
    }
    return r % n;
  }

  function shuffle(array) {
    const copy = Array.from(array);
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = int(i + 1);
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  return { int, shuffle };
}

// Deterministic scripted 7-bag RNG for exact golden coordinate & score assertions.
// Never mutates the input array passed to shuffle(array).
export function createScriptedBagRng(bags, seedBase = 104729) {
  let intCalls = 0;
  let shuffleCalls = 0;
  const normalizedBags = bags.map((bag) => Array.from(bag));

  return {
    int(n) {
      intCalls += 1;
      const val = ((seedBase + intCalls * 7919) >>> 0) % n;
      return val;
    },
    shuffle(array) {
      if (!Array.isArray(array) || array.length !== TETROMINO_TYPES.length) {
        return Array.from(array);
      }
      const chosen = normalizedBags[shuffleCalls % normalizedBags.length];
      shuffleCalls += 1;
      return chosen.slice();
    },
  };
}

export function buildBoardFromRows(bottomRows) {
  const board = [];
  const emptyCount = BOARD_HEIGHT - bottomRows.length;
  for (let r = 0; r < emptyCount; r += 1) {
    board.push(new Array(BOARD_WIDTH).fill(null));
  }
  for (let i = 0; i < bottomRows.length; i += 1) {
    const line = bottomRows[i];
    if (line.length !== BOARD_WIDTH) {
      throw new Error(`棋盘样本行宽度必须为 ${BOARD_WIDTH}，收到 ${line.length}`);
    }
    const row = new Array(BOARD_WIDTH);
    for (let c = 0; c < BOARD_WIDTH; c += 1) {
      const ch = line[c];
      row[c] = ch === '.' ? null : ch;
    }
    board.push(row);
  }
  return board;
}

export const GOLDEN_SEEDS = Object.freeze({
  pveScore: 20261202,
  pveRace: 20261209,
  pveTimer: 20261216,
  classic: 20261223,
  pauseReplay: 20261230,
  levelBenchmark: Object.freeze([101, 202, 303, 404]),
});

// Exact scripted 7-bag sequences for deterministic golden evidence.
export const GOLDEN_BAGS = Object.freeze({
  tLeftWallKick: Object.freeze([
    Object.freeze(['T', 'I', 'O', 'J', 'L', 'S', 'Z']),
    Object.freeze(['I', 'O', 'T', 'S', 'Z', 'J', 'L']),
  ]),
  iWallAndFloorKick: Object.freeze([
    Object.freeze(['I', 'T', 'O', 'J', 'L', 'S', 'Z']),
    Object.freeze(['O', 'I', 'T', 'J', 'L', 'S', 'Z']),
  ]),
  singleLineClear: Object.freeze([
    Object.freeze(['I', 'O', 'J', 'T', 'L', 'S', 'Z']),
    Object.freeze(['I', 'O', 'T', 'J', 'L', 'S', 'Z']),
  ]),
  hiddenBagA: Object.freeze([
    Object.freeze(['T', 'I', 'O', 'J', 'L', 'S', 'Z']),
    Object.freeze(['I', 'O', 'J', 'L', 'T', 'S', 'Z']),
  ]),
  hiddenBagB: Object.freeze([
    Object.freeze(['T', 'I', 'O', 'J', 'L', 'S', 'Z']),
    Object.freeze(['Z', 'S', 'L', 'J', 'O', 'I', 'T']),
  ]),
});

// Scripted sequence that performs valid plays on GOLDEN_BAGS.singleLineClear
// and clears row 19 on piece #3 (T) for exact score 242.
export const GOLDEN_SINGLE_CLEAR_ACTIONS = Object.freeze([
  // Piece 0: I -> cols 0..3 (+38)
  'left', 'left', 'left', 'hard_drop',
  // Piece 1: O -> cols 4..5 (+36)
  'hard_drop',
  // Piece 2: J -> cols 6..8 (+36)
  'right', 'right', 'right', 'hard_drop',
  // Piece 3: T -> rot 3, col 9 (+32 drop + 100 single = +132; total = 242)
  'rotate_ccw', 'right', 'right', 'right', 'right', 'right', 'hard_drop',
]);

// Golden board layouts for unit verification of line clears, B2B, Perfect Clear, and holes.
export const GOLDEN_BOARDS = Object.freeze({
  tetrisReady4Rows: buildBoardFromRows([
    'JJJJJLLLL.',
    'JJJJJLLLL.',
    'OOOOOSSSS.',
    'OOOOOZZZZ.',
  ]),
  perfectClearI: buildBoardFromRows([
    'TTTTTT....',
  ]),
  nearTopOutBlocked: buildBoardFromRows([
    '...TTTT...',
    '...TTTT...',
    '...TTTT...',
    '...TTTT...',
    '...TTTT...',
    '...TTTT...',
    '...TTTT...',
    '...TTTT...',
    '...TTTT...',
    '...TTTT...',
    '...TTTT...',
    '...TTTT...',
    '...TTTT...',
    '...TTTT...',
    '...TTTT...',
    '...TTTT...',
    '...TTTT...',
    '...TTTT...',
    '...TTTT...',
    '...TTTT...',
  ]),
});

// Two distinct declarative tactical bot policies built purely on botContract signals & actions.
export function runBestTargetPolicy(sigs, legalIds) {
  if (sigs.isPaused === 1 && legalIds.includes('resume')) return 'resume';
  if (sigs.atBestTarget === 1 && legalIds.includes('hard_drop')) return 'hard_drop';
  if (sigs.bestTargetRotDelta === 1 && legalIds.includes('rotate_cw')) return 'rotate_cw';
  if (sigs.bestTargetRotDelta === -1 && legalIds.includes('rotate_ccw')) return 'rotate_ccw';
  if (sigs.bestTargetRotDelta === 2) {
    if (legalIds.includes('rotate_cw')) return 'rotate_cw';
    if (legalIds.includes('rotate_ccw')) return 'rotate_ccw';
  }
  if (sigs.bestTargetDx < 0 && legalIds.includes('left')) return 'left';
  if (sigs.bestTargetDx > 0 && legalIds.includes('right')) return 'right';
  return legalIds.includes('hard_drop') ? 'hard_drop' : legalIds[0];
}

export function runGreedyFastDropPolicy(sigs, legalIds) {
  if (sigs.isPaused === 1 && legalIds.includes('resume')) return 'resume';
  if (sigs.canClearNow >= 1 && legalIds.includes('hard_drop')) return 'hard_drop';
  if (sigs.dropAddsHoles <= 0 && sigs.dropLandingHeight <= 8 && legalIds.includes('hard_drop')) {
    return 'hard_drop';
  }
  if (sigs.bestTargetDx < 0 && legalIds.includes('left')) return 'left';
  if (sigs.bestTargetDx > 0 && legalIds.includes('right')) return 'right';
  return legalIds.includes('hard_drop') ? 'hard_drop' : legalIds[0];
}
