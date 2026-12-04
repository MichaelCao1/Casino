/**
 * Tile identity, decks, wall building, deterministic RNG helpers,
 * Chinese display labels, and strict tile-conservation auditing.
 */

export const SUITS = Object.freeze(['m', 'p', 's', 'z', 'f']);
export const PLAYABLE_SUITS = Object.freeze(['m', 'p', 's']);

export const TILE_CODES_34 = Object.freeze([
  '1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m',
  '1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p',
  '1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s',
  '1z', '2z', '3z', '4z', '5z', '6z', '7z',
]);

export const TILE_CODE_TO_INDEX = Object.freeze(
  Object.fromEntries(TILE_CODES_34.map((code, idx) => [code, idx])),
);

export const FLOWER_CODES = Object.freeze([
  '1f', '2f', '3f', '4f', '5f', '6f', '7f', '8f',
]);

export const ORPHAN_CODES = Object.freeze([
  '1m', '9m', '1p', '9p', '1s', '9s',
  '1z', '2z', '3z', '4z', '5z', '6z', '7z',
]);

export const ORPHAN_INDICES = Object.freeze(
  ORPHAN_CODES.map((code) => TILE_CODE_TO_INDEX[code]),
);

export const WIND_CODES = Object.freeze(['1z', '2z', '3z', '4z']);
export const WIND_NAMES = Object.freeze({ E: '东', S: '南', W: '西', N: '北' });

export const TILE_SET_PRESETS = Object.freeze([
  '108',
  '112_red_dragon',
  '136',
  '136_aka3',
  '136_aka4',
  '144',
]);

const SUIT_ORDER = Object.freeze({ m: 0, p: 1, s: 2, z: 3, f: 4 });
const RANK_CN = Object.freeze(['', '一', '二', '三', '四', '五', '六', '七', '八', '九']);
const SUIT_CN = Object.freeze({ m: '万', p: '筒', s: '条' });
const HONOR_CN = Object.freeze({
  1: '东',
  2: '南',
  3: '西',
  4: '北',
  5: '白',
  6: '发',
  7: '中',
});
const FLOWER_CN = Object.freeze({
  1: '春',
  2: '夏',
  3: '秋',
  4: '冬',
  5: '梅',
  6: '兰',
  7: '竹',
  8: '菊',
});

export function parseTileCode(code) {
  if (typeof code !== 'string' || code.length !== 2) {
    throw new Error(`Invalid tile code: ${String(code)}`);
  }
  const rank = Number(code[0]);
  const suit = code[1];
  if (!Number.isInteger(rank) || !(suit in SUIT_ORDER)) {
    throw new Error(`Invalid tile code: ${code}`);
  }
  if ((suit === 'm' || suit === 'p' || suit === 's') && (rank < 1 || rank > 9)) {
    throw new Error(`Invalid suited tile rank: ${code}`);
  }
  if (suit === 'z' && (rank < 1 || rank > 7)) {
    throw new Error(`Invalid honor tile rank: ${code}`);
  }
  if (suit === 'f' && (rank < 1 || rank > 8)) {
    throw new Error(`Invalid flower tile rank: ${code}`);
  }
  return { code, suit, rank };
}

export function tileCodeToIndex(code) {
  return Object.prototype.hasOwnProperty.call(TILE_CODE_TO_INDEX, code)
    ? TILE_CODE_TO_INDEX[code]
    : -1;
}

export function indexToTileCode(index) {
  if (!Number.isInteger(index) || index < 0 || index >= 34) {
    throw new Error(`Invalid 34-tile index: ${String(index)}`);
  }
  return TILE_CODES_34[index];
}

export function formatTileLabel(code, red = false) {
  const { suit, rank } = parseTileCode(code);
  if (suit === 'z') return HONOR_CN[rank];
  if (suit === 'f') return FLOWER_CN[rank];
  const base = `${RANK_CN[rank]}${SUIT_CN[suit]}`;
  return red ? `赤${base}` : base;
}

export function isSuitTile(code) {
  const s = code[1];
  return s === 'm' || s === 'p' || s === 's';
}

export function isHonorTile(code) {
  return code[1] === 'z';
}

export function isWindTile(code) {
  return code[1] === 'z' && Number(code[0]) >= 1 && Number(code[0]) <= 4;
}

export function isDragonTile(code) {
  return code[1] === 'z' && Number(code[0]) >= 5 && Number(code[0]) <= 7;
}

export function isFlowerTile(code) {
  return code[1] === 'f';
}

export function isTerminalTile(code) {
  if (!isSuitTile(code)) return false;
  const r = Number(code[0]);
  return r === 1 || r === 9;
}

export function isTerminalOrHonor(code) {
  return isHonorTile(code) || isTerminalTile(code);
}

export function isSimpleTile(code) {
  if (!isSuitTile(code)) return false;
  const r = Number(code[0]);
  return r >= 2 && r <= 8;
}

export function is258Tile(code) {
  if (!isSuitTile(code)) return false;
  const r = Number(code[0]);
  return r === 2 || r === 5 || r === 8;
}

/**
 * Given a dora indicator tile code (Riichi Mahjong), returns the actual dora tile code.
 */
export function nextDoraCode(indicatorCode) {
  const { suit, rank } = parseTileCode(indicatorCode);
  if (suit === 'm' || suit === 'p' || suit === 's') {
    return `${rank === 9 ? 1 : rank + 1}${suit}`;
  }
  if (suit === 'z') {
    if (rank <= 4) return `${rank === 4 ? 1 : rank + 1}z`;
    return `${rank === 7 ? 5 : rank + 1}z`;
  }
  return indicatorCode;
}

export function compareTiles(a, b) {
  const sa = SUIT_ORDER[a.suit] ?? 99;
  const sb = SUIT_ORDER[b.suit] ?? 99;
  if (sa !== sb) return sa - sb;
  if (a.rank !== b.rank) return a.rank - b.rank;
  if (Boolean(a.red) !== Boolean(b.red)) return a.red ? 1 : -1;
  return a.id - b.id;
}

export function sortTiles(tiles) {
  return [...tiles].sort(compareTiles);
}

/**
 * Builds an unshuffled canonical deck where every physical tile receives a unique
 * integer `id` in `0..N-1` plus `{ id, code, suit, rank, copy, red }`.
 *
 * @param {string|Function|Array} tileSet - Preset name, generator function, or explicit tile specs.
 */
export function buildTileDeck(tileSet) {
  let rawSpecs;

  if (typeof tileSet === 'function') {
    rawSpecs = tileSet();
  } else if (Array.isArray(tileSet)) {
    rawSpecs = tileSet;
  } else if (typeof tileSet === 'string') {
    rawSpecs = buildPresetSpecs(tileSet);
  } else {
    throw new Error(`Unsupported tileSet definition: ${String(tileSet)}`);
  }

  if (!Array.isArray(rawSpecs) || rawSpecs.length < 56) {
    throw new Error(`Tile deck must contain at least 56 tiles, got ${rawSpecs?.length}`);
  }

  const copyCounts = Object.create(null);
  return rawSpecs.map((spec, id) => {
    const code = typeof spec === 'string' ? spec : spec.code;
    const red = typeof spec === 'object' && spec !== null ? Boolean(spec.red) : false;
    const parsed = parseTileCode(code);
    const copy = copyCounts[code] ?? 0;
    copyCounts[code] = copy + 1;
    return {
      id,
      code: parsed.code,
      suit: parsed.suit,
      rank: parsed.rank,
      copy,
      red,
    };
  });
}

function buildPresetSpecs(preset) {
  const specs = [];
  const pushCopies = (code, count, redCount = 0) => {
    for (let c = 0; c < count; c += 1) {
      specs.push({ code, red: c < redCount });
    }
  };

  if (preset === '108') {
    for (let i = 0; i < 27; i += 1) pushCopies(TILE_CODES_34[i], 4);
    return specs;
  }

  if (preset === '112_red_dragon') {
    for (let i = 0; i < 27; i += 1) pushCopies(TILE_CODES_34[i], 4);
    pushCopies('7z', 4);
    return specs;
  }

  if (preset === '136') {
    for (const code of TILE_CODES_34) pushCopies(code, 4);
    return specs;
  }

  if (preset === '136_aka3') {
    for (const code of TILE_CODES_34) {
      const redCount = code === '5m' || code === '5p' || code === '5s' ? 1 : 0;
      pushCopies(code, 4, redCount);
    }
    return specs;
  }

  if (preset === '136_aka4') {
    for (const code of TILE_CODES_34) {
      const redCount = code === '5p' ? 2 : (code === '5m' || code === '5s' ? 1 : 0);
      pushCopies(code, 4, redCount);
    }
    return specs;
  }

  if (preset === '144') {
    for (const code of TILE_CODES_34) pushCopies(code, 4);
    for (const f of FLOWER_CODES) pushCopies(f, 1);
    return specs;
  }

  throw new Error(
    `Unknown tileSet preset "${preset}". Expected one of: ${TILE_SET_PRESETS.join(', ')}`,
  );
}

/**
 * Deterministic unbiased PRNG implementing CONTRACT.md `{ int(n), shuffle(arr) }`.
 * Intended for deterministic golden tests, fixtures, and seeded simulations.
 * Never reads Math.random() or wall-clock time.
 */
export function createSeededRng(seed = 1) {
  let state = (Number(seed) >>> 0) || 0x9e3779b9;

  function nextUint32() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  }

  function int(n) {
    if (!Number.isInteger(n) || n <= 0) {
      throw new Error(`rng.int(n) requires positive integer n, got ${String(n)}`);
    }
    // Rejection sampling eliminates modulo bias.
    const limit = Math.floor(0x100000000 / n) * n;
    let r = nextUint32();
    while (r >= limit) {
      r = nextUint32();
    }
    return r % n;
  }

  function shuffle(array) {
    const copy = [...array];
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

/**
 * Validates and normalizes an external RNG object from CONTRACT.md `create({ rng })`.
 */
export function normalizeRng(rng) {
  if (!rng || typeof rng.int !== 'function') {
    throw new Error('Mahjong create() requires an rng with rng.int(n) (or options.wallSpec for fixtures)');
  }
  const intFn = (n) => {
    const v = rng.int(n);
    if (!Number.isInteger(v) || v < 0 || v >= n) {
      throw new Error(`rng.int(${n}) returned out-of-range value: ${String(v)}`);
    }
    return v;
  };
  const shuffleFn = typeof rng.shuffle === 'function'
    ? (arr) => {
        const res = rng.shuffle([...arr]);
        if (!Array.isArray(res) || res.length !== arr.length) {
          throw new Error('rng.shuffle(arr) must return a new array of equal length');
        }
        return [...res];
      }
    : (arr) => {
        const copy = [...arr];
        for (let i = copy.length - 1; i > 0; i -= 1) {
          const j = intFn(i + 1);
          const tmp = copy[i];
          copy[i] = copy[j];
          copy[j] = tmp;
        }
        return copy;
      };
  return { int: intFn, shuffle: shuffleFn };
}

/**
 * Matches a caller-supplied deterministic `wallSpec` (array of tile codes or `{ code, red }`
 * specs) against the canonical deck, ensuring exact multiset conservation and unique entity IDs.
 */
function arrangeDeckFromWallSpec(deck, wallSpec) {
  if (!Array.isArray(wallSpec) || wallSpec.length !== deck.length) {
    throw new Error(
      `wallSpec must contain exactly ${deck.length} entries to match deck size, got ${wallSpec?.length}`,
    );
  }
  const buckets = new Map();
  for (const tile of deck) {
    const key = `${tile.code}|${tile.red ? 'r' : 'n'}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(tile);
  }
  const fallbackByCode = new Map();
  for (const tile of deck) {
    if (!fallbackByCode.has(tile.code)) fallbackByCode.set(tile.code, []);
    fallbackByCode.get(tile.code).push(tile);
  }
  for (const list of fallbackByCode.values()) {
    list.sort((a, b) => Number(a.red) - Number(b.red) || a.id - b.id);
  }

  const parsedEntries = wallSpec.map((entry, i) => {
    const code = typeof entry === 'string' ? entry : entry?.code;
    const explicitRed =
      typeof entry === 'object' && entry !== null && 'red' in entry
        ? Boolean(entry.red)
        : null;
    parseTileCode(code);
    return { index: i, code, explicitRed };
  });

  const usedIds = new Set();
  const arranged = new Array(wallSpec.length);

  // Pass 1: satisfy explicit `{ code, red }` entries first so unspecified strings cannot starve red/non-red copies
  for (const item of parsedEntries) {
    if (item.explicitRed === null) continue;
    const exactKey = `${item.code}|${item.explicitRed ? 'r' : 'n'}`;
    const list = buckets.get(exactKey) || [];
    while (list.length > 0 && usedIds.has(list[0].id)) list.shift();
    const chosen = list.shift() || null;
    if (!chosen) {
      throw new Error(
        `wallSpec entry #${item.index} (${item.code}${item.explicitRed ? ' red' : ' non-red'}) exceeds deck multiset`,
      );
    }
    usedIds.add(chosen.id);
    arranged[item.index] = chosen;
  }

  // Pass 2: satisfy remaining unspecified-red entries from unused copies of that code
  for (const item of parsedEntries) {
    if (item.explicitRed !== null) continue;
    const list = fallbackByCode.get(item.code) || [];
    while (list.length > 0 && usedIds.has(list[0].id)) list.shift();
    const chosen = list.shift() || null;
    if (!chosen) {
      throw new Error(
        `wallSpec entry #${item.index} (${item.code}) exceeds deck multiset`,
      );
    }
    usedIds.add(chosen.id);
    arranged[item.index] = chosen;
  }

  return arranged;
}

function validateDiceOverride(diceOverride) {
  if (diceOverride === null || diceOverride === undefined) return null;
  if (
    !Array.isArray(diceOverride) ||
    diceOverride.length !== 2 ||
    !diceOverride.every((d) => Number.isInteger(d) && d >= 1 && d <= 6)
  ) {
    throw new Error(`Invalid diceOverride: expected two integers in 1..6, got ${JSON.stringify(diceOverride)}`);
  }
  return [diceOverride[0], diceOverride[1]];
}

/**
 * Generates a complete wall (live wall + optional dead wall with rinshan/dora/ura-dora slots)
 * and two deterministic dice rolls.
 */
export function buildWall({
  tileSet,
  rng = null,
  wallSpec = null,
  diceOverride = null,
  deadWallSize = 0,
  initialDoraCount = 0,
}) {
  const deck = buildTileDeck(tileSet);
  let ordered;
  let dice;

  const validDice = validateDiceOverride(diceOverride);

  if (wallSpec) {
    ordered = arrangeDeckFromWallSpec(deck, wallSpec);
    if (validDice) {
      dice = validDice;
    } else if (rng) {
      const norm = normalizeRng(rng);
      dice = [norm.int(6) + 1, norm.int(6) + 1];
    } else {
      dice = [1, 1];
    }
  } else {
    const norm = normalizeRng(rng);
    ordered = norm.shuffle(deck);
    dice = validDice || [norm.int(6) + 1, norm.int(6) + 1];
  }

  if (!Number.isInteger(deadWallSize) || deadWallSize < 0 || deadWallSize > ordered.length - 53) {
    throw new Error(`Invalid deadWallSize: ${String(deadWallSize)}`);
  }

  const liveCount = ordered.length - deadWallSize;
  const liveWall = ordered.slice(0, liveCount);
  const deadSlice = ordered.slice(liveCount);

  let rinshanTiles = [];
  let doraIndicatorsPool = [];
  let uraDoraIndicatorsPool = [];
  let deadWallOverflow = [];

  if (deadWallSize === 14) {
    // Canonical Riichi 14-tile dead wall (王牌): 4 rinshan + 5 dora + 5 ura-dora.
    rinshanTiles = deadSlice.slice(0, 4);
    doraIndicatorsPool = deadSlice.slice(4, 9);
    uraDoraIndicatorsPool = deadSlice.slice(9, 14);
  } else if (deadWallSize > 0) {
    const rinshanCount = Math.min(4, deadWallSize);
    rinshanTiles = deadSlice.slice(0, rinshanCount);
    const remaining = deadSlice.slice(rinshanCount);
    const doraCount = Math.min(5, Math.max(initialDoraCount, Math.floor(remaining.length / 2)));
    doraIndicatorsPool = remaining.slice(0, doraCount);
    const afterDora = remaining.slice(doraCount);
    const uraCount = Math.min(doraCount, afterDora.length);
    uraDoraIndicatorsPool = afterDora.slice(0, uraCount);
    deadWallOverflow = afterDora.slice(uraCount);
  }

  const revealedDoraCount = Math.min(initialDoraCount, doraIndicatorsPool.length);

  return {
    deckSize: deck.length,
    liveWall,
    rinshanTiles,
    doraIndicatorsPool,
    uraDoraIndicatorsPool,
    deadWallOverflow,
    revealedDoraCount,
    dice,
  };
}

/**
 * Collects every physical tile entity ID present anywhere in an engine state.
 */
export function collectAllTileIds(state) {
  const ids = [];
  const pushTile = (t) => {
    if (t && typeof t.id === 'number') ids.push(t.id);
  };
  const pushList = (arr) => {
    if (Array.isArray(arr)) {
      for (const t of arr) pushTile(t);
    }
  };

  if (state.wall) {
    pushList(state.wall.liveWall);
    pushList(state.wall.rinshanTiles);
    pushList(state.wall.doraIndicatorsPool);
    pushList(state.wall.uraDoraIndicatorsPool);
    pushList(state.wall.deadWallOverflow);
  }

  if (state.pendingDiscard?.tile) pushTile(state.pendingDiscard.tile);
  if (state.pendingKong?.tile) pushTile(state.pendingKong.tile);
  pushList(state.tableWonTiles);

  if (Array.isArray(state.players)) {
    for (const p of state.players) {
      pushList(p.hand);
      pushTile(p.drawnTile);
      pushList(p.discards);
      pushList(p.flowers);
      pushList(p.pendingSwapTiles);
      if (Array.isArray(p.melds)) {
        for (const meld of p.melds) {
          pushList(meld.tiles);
        }
      }
    }
  }

  return ids;
}

/**
 * Audits strict physical tile conservation: every entity ID `0..deckSize-1`
 * must appear once and only once across the entire state.
 */
export function auditTileConservation(state) {
  const expectedCount = state.wall?.deckSize ?? 0;
  const ids = collectAllTileIds(state);
  const seen = new Set();
  const duplicateIds = [];
  const unexpectedIds = [];

  for (const id of ids) {
    if (!Number.isInteger(id) || id < 0 || id >= expectedCount) {
      unexpectedIds.push(id);
    } else if (seen.has(id)) {
      duplicateIds.push(id);
    } else {
      seen.add(id);
    }
  }

  const missingIds = [];
  for (let id = 0; id < expectedCount; id += 1) {
    if (!seen.has(id)) missingIds.push(id);
  }

  return {
    ok:
      ids.length === expectedCount &&
      missingIds.length === 0 &&
      duplicateIds.length === 0 &&
      unexpectedIds.length === 0,
    expectedCount,
    actualCount: ids.length,
    missingIds,
    duplicateIds,
    unexpectedIds,
  };
}
