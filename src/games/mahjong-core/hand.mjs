/**
 * Hand decomposition, win detection (standard 4-meld+pair, seven pairs,
 * thirteen orphans, custom variant win shapes, optional wildcards),
 * wait/tenpai analysis, wait pattern classification, exact shanten calculation,
 * and visible-tile ukeire evaluation.
 */

import {
  TILE_CODES_34,
  ORPHAN_INDICES,
  parseTileCode,
  tileCodeToIndex,
  indexToTileCode,
  is258Tile,
} from './tiles.mjs';

function tileCodeOf(t) {
  return typeof t === 'string' ? t : t.code;
}

/**
 * Counts tiles into a 34-slot canonical frequency array, separating out any
 * designated wildcard tile codes (e.g. `['7z']` for Red Dragon wildcard variants).
 */
export function countTiles34(tiles, wildCodes = []) {
  const counts = new Array(34).fill(0);
  const wildSet = wildCodes && wildCodes.length > 0 ? new Set(wildCodes) : null;
  let wildCount = 0;
  let totalTiles = 0;

  for (const t of tiles) {
    const code = tileCodeOf(t);
    if (wildSet && wildSet.has(code)) {
      wildCount += 1;
      totalTiles += 1;
      continue;
    }
    const idx = tileCodeToIndex(code);
    if (idx >= 0) {
      counts[idx] += 1;
      totalTiles += 1;
    }
  }

  return { counts, wildCount, totalTiles };
}

/**
 * Finds all distinct standard Mahjong decompositions (`meldsNeeded` triplets/sequences + 1 pair)
 * for a 34-slot tile count array plus optional wildcards.
 */
export function decomposeStandardHand(counts34, meldsNeeded, wildCount = 0, options = {}) {
  const { require258Pair = false, maxResults = 64 } = options;
  const totalNonWild = counts34.reduce((a, b) => a + b, 0);
  const expected = meldsNeeded * 3 + 2;
  if (totalNonWild + wildCount !== expected) return [];

  const c = [...counts34];
  const results = [];
  const seenKeys = new Set();

  function record(pairInfo, melds) {
    const meldKeys = melds
      .map((m) => `${m.type}:${m.codes.join(',')}`)
      .sort();
    const key = `${pairInfo.code}|${meldKeys.join(';')}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);

    let totalWildUsed = pairInfo.wildUsed;
    for (const m of melds) totalWildUsed += m.wildUsed;

    results.push({
      shape: 'standard',
      pair: pairInfo,
      has258Pair: Boolean(pairInfo.isWildPair) || is258Tile(pairInfo.code),
      melds: melds.map((m) => ({
        type: m.type,
        codes: [...m.codes],
        wildUsed: m.wildUsed,
        ...(m.isWildMeld ? { isWildMeld: true } : {}),
      })),
      wildUsed: totalWildUsed,
    });
  }

  function solveMelds(remainingMelds, wildLeft, acc, pairInfo) {
    if (results.length >= maxResults) return;

    let first = -1;
    for (let i = 0; i < 34; i += 1) {
      if (c[i] > 0) {
        first = i;
        break;
      }
    }

    if (first === -1) {
      if (remainingMelds === 0 && wildLeft === 0) {
        record(pairInfo, acc);
      } else if (remainingMelds > 0 && wildLeft === remainingMelds * 3) {
        const extra = [];
        for (let k = 0; k < remainingMelds; k += 1) {
          extra.push({
            type: 'pong',
            codes: ['wild', 'wild', 'wild'],
            wildUsed: 3,
            isWildMeld: true,
          });
        }
        record(pairInfo, [...acc, ...extra]);
      }
      return;
    }

    if (remainingMelds === 0) return;

    const code = indexToTileCode(first);

    // 1. Triplet (Pong) covering `first`
    const useForPong = Math.min(3, c[first]);
    const pongWild = 3 - useForPong;
    if (pongWild <= wildLeft) {
      c[first] -= useForPong;
      acc.push({ type: 'pong', codes: [code, code, code], wildUsed: pongWild });
      solveMelds(remainingMelds - 1, wildLeft - pongWild, acc, pairInfo);
      acc.pop();
      c[first] += useForPong;
    }

    // 2. Sequence (Chow) covering `first` (suited tiles only: indices 0..26)
    if (first < 27) {
      const rank0 = first % 9;

      // 2a. Chow starting at `first`: [first, first+1, first+2]
      if (rank0 <= 6) {
        const u1 = c[first + 1] > 0 ? 1 : 0;
        const u2 = c[first + 2] > 0 ? 1 : 0;
        const chowWild = 2 - u1 - u2;
        if (chowWild <= wildLeft) {
          c[first] -= 1;
          c[first + 1] -= u1;
          c[first + 2] -= u2;
          acc.push({
            type: 'chow',
            codes: [
              indexToTileCode(first),
              indexToTileCode(first + 1),
              indexToTileCode(first + 2),
            ],
            wildUsed: chowWild,
          });
          solveMelds(remainingMelds - 1, wildLeft - chowWild, acc, pairInfo);
          acc.pop();
          c[first] += 1;
          c[first + 1] += u1;
          c[first + 2] += u2;
        }
      }

      // 2b. Chow centered at `first`: [first-1 (wild), first, first+1]
      if (wildLeft >= 1 && rank0 >= 1 && rank0 <= 7) {
        const u2 = c[first + 1] > 0 ? 1 : 0;
        const chowWild = 1 + (1 - u2);
        if (chowWild <= wildLeft) {
          c[first] -= 1;
          c[first + 1] -= u2;
          acc.push({
            type: 'chow',
            codes: [
              indexToTileCode(first - 1),
              indexToTileCode(first),
              indexToTileCode(first + 1),
            ],
            wildUsed: chowWild,
          });
          solveMelds(remainingMelds - 1, wildLeft - chowWild, acc, pairInfo);
          acc.pop();
          c[first] += 1;
          c[first + 1] += u2;
        }
      }

      // 2c. Chow ending at `first`: [first-2 (wild), first-1 (wild), first]
      if (wildLeft >= 2 && rank0 >= 2) {
        c[first] -= 1;
        acc.push({
          type: 'chow',
          codes: [
            indexToTileCode(first - 2),
            indexToTileCode(first - 1),
            indexToTileCode(first),
          ],
          wildUsed: 2,
        });
        solveMelds(remainingMelds - 1, wildLeft - 2, acc, pairInfo);
        acc.pop();
        c[first] += 1;
      }
    }
  }

  // Try choosing a concrete pair from each index 0..33
  for (let i = 0; i < 34; i += 1) {
    if (results.length >= maxResults) break;
    if (c[i] === 0) continue;
    const code = indexToTileCode(i);
    if (require258Pair && !is258Tile(code)) continue;

    if (c[i] >= 2) {
      c[i] -= 2;
      solveMelds(meldsNeeded, wildCount, [], { code, wildUsed: 0 });
      c[i] += 2;
    } else if (c[i] === 1 && wildCount >= 1) {
      c[i] -= 1;
      solveMelds(meldsNeeded, wildCount - 1, [], { code, wildUsed: 1 });
      c[i] += 1;
    }
  }

  // Try choosing a pure-wildcard pair (can stand in for any valid pair, including 258)
  if (wildCount >= 2 && results.length < maxResults) {
    solveMelds(meldsNeeded, wildCount - 2, [], {
      code: require258Pair ? '2m' : 'wild',
      wildUsed: 2,
      isWildPair: true,
    });
  }

  return results;
}

/**
 * Detects Seven Pairs (七对 / 七小对).
 * - `strictDistinctPairs: true` (Riichi): forbids 4 copies of one tile acting as 2 pairs.
 * - `strictDistinctPairs: false` (Sichuan/Guangdong/Changsha/etc.): allows 4-of-a-kind
 *   and reports `quadCount` (根 / 龙七对 / 豪华七对 count).
 */
export function detectSevenPairs(counts34, wildCount = 0, options = {}) {
  const { strictDistinctPairs = false } = options;
  const totalNonWild = counts34.reduce((a, b) => a + b, 0);
  if (totalNonWild + wildCount !== 14) return null;

  let oddCount = 0;
  let naturalQuads = 0;
  const pairs = [];

  for (let i = 0; i < 34; i += 1) {
    const cnt = counts34[i];
    if (cnt === 0) continue;
    if (cnt > 4) return null;
    if (strictDistinctPairs && cnt > 2) return null;
    const code = indexToTileCode(i);
    if (cnt === 4) {
      naturalQuads += 1;
      pairs.push(code, code);
    } else if (cnt === 3) {
      pairs.push(code, code);
      oddCount += 1;
    } else if (cnt === 2) {
      pairs.push(code);
    } else if (cnt === 1) {
      pairs.push(code);
      oddCount += 1;
    }
  }

  if (oddCount > wildCount) return null;
  const remainingWild = wildCount - oddCount;
  if (remainingWild % 2 !== 0) return null;

  const extraWildPairs = remainingWild / 2;
  for (let k = 0; k < extraWildPairs; k += 1) {
    pairs.push('wild');
  }

  if (pairs.length !== 7) return null;

  // Count total quads (including 3-of-a-kind completed by wild, or 2+2 wild)
  let quadCount = naturalQuads;
  for (let i = 0; i < 34; i += 1) {
    if (counts34[i] === 3) quadCount += 1;
  }

  return {
    shape: 'seven_pairs',
    pairs,
    quadCount,
    wildUsed: wildCount,
  };
}

/**
 * Detects Thirteen Orphans (国士无双 / 十三幺).
 */
export function detectThirteenOrphans(counts34, wildCount = 0, winCode = null) {
  const totalNonWild = counts34.reduce((a, b) => a + b, 0);
  if (totalNonWild + wildCount !== 14) return null;

  const orphanSet = new Set(ORPHAN_INDICES);
  for (let i = 0; i < 34; i += 1) {
    if (counts34[i] > 0 && !orphanSet.has(i)) return null;
    if (counts34[i] > 2) return null;
  }

  let missingOrphans = 0;
  let pairCode = null;
  let pairCount = 0;

  for (const idx of ORPHAN_INDICES) {
    if (counts34[idx] === 0) {
      missingOrphans += 1;
    } else if (counts34[idx] === 2) {
      pairCount += 1;
      pairCode = indexToTileCode(idx);
    }
  }

  if (pairCount > 1) return null;
  const needWild = missingOrphans + (pairCount === 0 ? 1 : 0);
  if (needWild > wildCount) return null;

  let isThirteenWayWait = false;
  if (winCode && pairCode === winCode && wildCount === 0) {
    isThirteenWayWait = true;
  }

  return {
    shape: 'thirteen_orphans',
    pairCode: pairCode || 'wild',
    isThirteenWayWait,
    wildUsed: wildCount,
  };
}

/**
 * Classifies wait pattern(s) for a standard decomposition given the winning tile code.
 * Returns `{ primary, all }` where values are among:
 * `'ryanmen' | 'shanpon' | 'tanki' | 'kanchan' | 'penchan' | 'special'`.
 */
export function classifyWait(decomp, winCode) {
  if (!decomp || decomp.shape !== 'standard' || !winCode) {
    return { primary: 'special', all: ['special'] };
  }

  const found = new Set();
  if (decomp.pair && (decomp.pair.code === winCode || decomp.pair.isWildPair)) {
    found.add('tanki');
  }

  for (const meld of decomp.melds) {
    if (!meld.codes.includes(winCode)) continue;
    if (meld.type === 'pong') {
      found.add('shanpon');
    } else if (meld.type === 'chow') {
      const rank0 = Number(meld.codes[0][0]);
      if (meld.codes[1] === winCode) {
        found.add('kanchan');
      } else if (
        (meld.codes[2] === winCode && rank0 === 1) ||
        (meld.codes[0] === winCode && rank0 === 7)
      ) {
        found.add('penchan');
      } else {
        found.add('ryanmen');
      }
    }
  }

  if (found.size === 0) {
    return { primary: 'special', all: ['special'] };
  }

  const priority = ['ryanmen', 'shanpon', 'tanki', 'kanchan', 'penchan', 'special'];
  const all = priority.filter((t) => found.has(t));
  return { primary: all[0], all };
}

/**
 * Unified structural win check across standard 4-meld+pair, seven pairs,
 * thirteen orphans, and any variant-supplied `customWinShapes` (e.g. Changsha 将将胡).
 *
 * @param {Array} handTiles - Concealed tiles (including the winning tile).
 * @param {Array} melds - Existing exposed/concealed melds (`melds.length` in `0..4`).
 * @param {object} options - Structural options & optional `customWinShapes` hook.
 */
export function checkWin(handTiles, melds = [], options = {}) {
  const {
    allowSevenPairs = true,
    strictSevenPairs = false,
    allowThirteenOrphans = false,
    require258Pair = false,
    wildCodes = [],
    winCode = null,
    customWinShapes = null,
    customContext = null,
  } = options;

  const openMeldCount = Array.isArray(melds) ? melds.length : 0;
  const meldsNeeded = 4 - openMeldCount;
  const { counts, wildCount, totalTiles } = countTiles34(handTiles, wildCodes);

  const standardDecomps =
    meldsNeeded >= 0 && totalTiles === meldsNeeded * 3 + 2
      ? decomposeStandardHand(counts, meldsNeeded, wildCount, { require258Pair })
      : [];

  const sevenPairs =
    allowSevenPairs && openMeldCount === 0 && totalTiles === 14
      ? detectSevenPairs(counts, wildCount, { strictDistinctPairs: strictSevenPairs })
      : null;

  const thirteenOrphans =
    allowThirteenOrphans && openMeldCount === 0 && totalTiles === 14
      ? detectThirteenOrphans(counts, wildCount, winCode)
      : null;

  let customShapes = [];
  if (typeof customWinShapes === 'function') {
    const res = customWinShapes({
      handTiles,
      melds,
      counts,
      wildCount,
      winCode,
      ...(customContext || {}),
    });
    if (Array.isArray(res)) {
      customShapes = res.filter(Boolean);
    }
  }

  const shapes = [];
  if (standardDecomps.length > 0) shapes.push('standard');
  if (sevenPairs) shapes.push('seven_pairs');
  if (thirteenOrphans) shapes.push('thirteen_orphans');
  for (const cs of customShapes) {
    shapes.push(cs.shape || 'custom');
  }

  return {
    isWin: shapes.length > 0,
    shapes,
    standardDecomps,
    sevenPairs,
    thirteenOrphans,
    customShapes,
    counts,
    wildCount,
  };
}

/**
 * Finds all winning wait tile codes for a 13-tile (or `13 - 3 * melds.length`) hand.
 * Enforces that a player cannot wait on a 5th copy of a tile already held 4 times in hand.
 *
 * @param {Array} handTiles - Concealed tiles waiting for 1 tile.
 * @param {Array} melds - Existing melds.
 * @param {object} options - Passed to `checkWin`, plus optional `allowedCodes` & `winValidator`.
 */
export function findWaits(handTiles, melds = [], options = {}) {
  const {
    allowedCodes = TILE_CODES_34,
    winValidator = null,
    ...winOptions
  } = options;

  // Count actual non-wild copies in concealed hand + melds (for 4-copy physical limit)
  const rawCounts = new Array(34).fill(0);
  for (const t of handTiles) {
    const idx = tileCodeToIndex(tileCodeOf(t));
    if (idx >= 0) rawCounts[idx] += 1;
  }
  if (Array.isArray(melds)) {
    for (const m of melds) {
      if (Array.isArray(m?.tiles)) {
        for (const t of m.tiles) {
          const idx = tileCodeToIndex(tileCodeOf(t));
          if (idx >= 0) rawCounts[idx] += 1;
        }
      }
    }
  }

  const waits = [];
  for (const code of allowedCodes) {
    const idx = tileCodeToIndex(code);
    if (idx < 0) continue;
    // Cannot hold 5 copies of the same tile type
    if (rawCounts[idx] >= 4) continue;

    const parsed = parseTileCode(code);
    const candidateHand = [
      ...handTiles,
      { code: parsed.code, suit: parsed.suit, rank: parsed.rank, red: false },
    ];
    const winResult = checkWin(candidateHand, melds, {
      ...winOptions,
      winCode: code,
    });
    if (!winResult.isWin) continue;

    if (typeof winValidator === 'function') {
      const check = winValidator(code, winResult, candidateHand);
      if (!check) continue;
    }

    const waitTypesSet = new Set();
    for (const d of winResult.standardDecomps) {
      for (const wt of classifyWait(d, code).all) waitTypesSet.add(wt);
    }
    if (winResult.sevenPairs) waitTypesSet.add('tanki');
    if (winResult.thirteenOrphans) {
      waitTypesSet.add(winResult.thirteenOrphans.isThirteenWayWait ? 'kokushi13' : 'special');
    }
    if (winResult.customShapes.length > 0) waitTypesSet.add('special');

    waits.push({
      code,
      winResult,
      waitTypes: [...waitTypesSet],
    });
  }

  return waits;
}

/**
 * Given a 14-tile (or `14 - 3 * melds.length`) hand, returns a map of
 * `{ [discardCode]: waitsArray }` for every discard that leaves the hand tenpai.
 */
export function findTenpaiDiscards(handTiles, melds = [], options = {}) {
  const result = {};
  const checkedCodes = new Set();

  for (let i = 0; i < handTiles.length; i += 1) {
    const code = tileCodeOf(handTiles[i]);
    if (checkedCodes.has(code)) continue;
    checkedCodes.add(code);

    const remaining = [...handTiles.slice(0, i), ...handTiles.slice(i + 1)];
    const waits = findWaits(remaining, melds, options);
    if (waits.length > 0) {
      result[code] = waits;
    }
  }

  return result;
}

/**
 * Exact suit-factorized Pareto solver for standard shanten inside a single 9-rank suit.
 * Returns `maxTaatsuByMelds` array of length 5 (index = melds 0..4, value = max taatsu or -1).
 */
function solveSuitPareto(suitCounts) {
  const best = [-1, -1, -1, -1, -1];
  const c = [...suitCounts];

  function dfs(idx, melds, taatsu) {
    while (idx < 9 && c[idx] === 0) idx += 1;
    if (idx === 9) {
      if (taatsu > best[melds]) best[melds] = taatsu;
      return;
    }

    // Complete triplet
    if (c[idx] >= 3) {
      c[idx] -= 3;
      dfs(idx, melds + 1, taatsu);
      c[idx] += 3;
    }

    // Complete sequence
    if (idx <= 6 && c[idx] >= 1 && c[idx + 1] >= 1 && c[idx + 2] >= 1) {
      c[idx] -= 1;
      c[idx + 1] -= 1;
      c[idx + 2] -= 1;
      dfs(idx, melds + 1, taatsu);
      c[idx] += 1;
      c[idx + 1] += 1;
      c[idx + 2] += 1;
    }

    // Pair taatsu
    if (c[idx] >= 2) {
      c[idx] -= 2;
      dfs(idx, melds, taatsu + 1);
      c[idx] += 2;
    }

    // Adjacent ryanmen/penchan taatsu
    if (idx <= 7 && c[idx] >= 1 && c[idx + 1] >= 1) {
      c[idx] -= 1;
      c[idx + 1] -= 1;
      dfs(idx, melds, taatsu + 1);
      c[idx] += 1;
      c[idx + 1] += 1;
    }

    // Gap kanchan taatsu
    if (idx <= 6 && c[idx] >= 1 && c[idx + 2] >= 1) {
      c[idx] -= 1;
      c[idx + 2] -= 1;
      dfs(idx, melds, taatsu + 1);
      c[idx] += 1;
      c[idx + 2] += 1;
    }

    // Skip single isolated tile at `idx`
    c[idx] -= 1;
    dfs(idx, melds, taatsu);
    c[idx] += 1;
  }

  dfs(0, 0, 0);
  return best;
}

function solveSuitWithPairPareto(suitCounts) {
  const best = [-1, -1, -1, -1, -1];
  const c = [...suitCounts];
  for (let i = 0; i < 9; i += 1) {
    if (c[i] >= 2) {
      c[i] -= 2;
      const sub = solveSuitPareto(c);
      for (let m = 0; m <= 4; m += 1) {
        if (sub[m] > best[m]) best[m] = sub[m];
      }
      c[i] += 2;
    }
  }
  return best;
}

function solveHonorsPareto(honorCounts) {
  let melds = 0;
  let taatsu = 0;
  for (let i = 0; i < 7; i += 1) {
    if (honorCounts[i] >= 3) melds += 1;
    else if (honorCounts[i] === 2) taatsu += 1;
  }
  const noPair = [-1, -1, -1, -1, -1];
  noPair[Math.min(4, melds)] = taatsu;

  const withPair = [-1, -1, -1, -1, -1];
  for (let i = 0; i < 7; i += 1) {
    if (honorCounts[i] >= 2) {
      const c = [...honorCounts];
      c[i] -= 2;
      let m2 = 0;
      let t2 = 0;
      for (let j = 0; j < 7; j += 1) {
        if (c[j] >= 3) m2 += 1;
        else if (c[j] === 2) t2 += 1;
      }
      if (t2 > withPair[Math.min(4, m2)]) withPair[Math.min(4, m2)] = t2;
    }
  }

  return { noPair, withPair };
}

function combineStandardShanten(groups, maxMelds, hasPair) {
  let best = 2 * maxMelds;
  const [g0, g1, g2, g3] = groups;

  for (let m0 = 0; m0 <= 4; m0 += 1) {
    if (g0[m0] < 0) continue;
    for (let m1 = 0; m1 <= 4 - m0; m1 += 1) {
      if (g1[m1] < 0) continue;
      for (let m2 = 0; m2 <= 4 - m0 - m1; m2 += 1) {
        if (g2[m2] < 0) continue;
        for (let m3 = 0; m3 <= 4 - m0 - m1 - m2; m3 += 1) {
          if (g3[m3] < 0) continue;
          const totalMelds = m0 + m1 + m2 + m3;
          if (totalMelds > maxMelds) continue;
          const totalTaatsu = g0[m0] + g1[m1] + g2[m2] + g3[m3];
          const effectiveTaatsu = Math.min(totalTaatsu, maxMelds - totalMelds);
          const sh = 2 * maxMelds - 2 * totalMelds - effectiveTaatsu - (hasPair ? 1 : 0);
          if (sh < best) best = sh;
        }
      }
    }
  }
  return best;
}

/**
 * Exact Mahjong shanten calculator (`-1` = winning hand, `0` = tenpai, `>= 1` = tiles away).
 * Evaluates standard 4-meld+pair, optional Seven Pairs, optional Thirteen Orphans,
 * and adjusts accurately for wildcard tiles when `wildCodes` is provided.
 */
export function estimateShanten(tiles, openMeldCount = 0, options = {}) {
  const {
    allowSevenPairs = true,
    strictSevenPairs = false,
    allowThirteenOrphans = false,
    wildCodes = [],
  } = options;

  const { counts, wildCount } = countTiles34(tiles, wildCodes);
  const maxMelds = Math.max(0, 4 - openMeldCount);

  // If wildcards are present and total tiles match a winning count, verify exact win directly
  if (wildCount > 0 && tiles.length === maxMelds * 3 + 2) {
    const winCheck = checkWin(tiles, new Array(openMeldCount).fill({}), {
      allowSevenPairs,
      strictSevenPairs,
      allowThirteenOrphans,
      wildCodes,
    });
    if (winCheck.isWin) return -1;
  }

  const mCounts = counts.slice(0, 9);
  const pCounts = counts.slice(9, 18);
  const sCounts = counts.slice(18, 27);
  const zCounts = counts.slice(27, 34);

  const mNo = solveSuitPareto(mCounts);
  const pNo = solveSuitPareto(pCounts);
  const sNo = solveSuitPareto(sCounts);
  const zRes = solveHonorsPareto(zCounts);

  const mPair = solveSuitWithPairPareto(mCounts);
  const pPair = solveSuitWithPairPareto(pCounts);
  const sPair = solveSuitWithPairPareto(sCounts);

  let standardShanten = Math.min(
    combineStandardShanten([mNo, pNo, sNo, zRes.noPair], maxMelds, false),
    combineStandardShanten([mPair, pNo, sNo, zRes.noPair], maxMelds, true),
    combineStandardShanten([mNo, pPair, sNo, zRes.noPair], maxMelds, true),
    combineStandardShanten([mNo, pNo, sPair, zRes.noPair], maxMelds, true),
    combineStandardShanten([mNo, pNo, sNo, zRes.withPair], maxMelds, true),
  );

  let best = standardShanten;

  // Seven Pairs shanten (only when closed / 0 open melds)
  if (allowSevenPairs && openMeldCount === 0) {
    let pairs = 0;
    let uniqueTypes = 0;
    for (let i = 0; i < 34; i += 1) {
      if (counts[i] > 0) uniqueTypes += 1;
      if (strictSevenPairs) {
        if (counts[i] >= 2) pairs += 1;
      } else {
        pairs += Math.floor(counts[i] / 2);
      }
    }
    let spShanten = 6 - pairs;
    if (strictSevenPairs && uniqueTypes < 7) {
      spShanten += 7 - uniqueTypes;
    }
    if (spShanten < best) best = spShanten;
  }

  // Thirteen Orphans shanten (only when closed / 0 open melds)
  if (allowThirteenOrphans && openMeldCount === 0) {
    let uniqueOrphans = 0;
    let hasOrphanPair = false;
    for (const idx of ORPHAN_INDICES) {
      if (counts[idx] >= 1) uniqueOrphans += 1;
      if (counts[idx] >= 2) hasOrphanPair = true;
    }
    const kokushiShanten = 13 - uniqueOrphans - (hasOrphanPair ? 1 : 0);
    if (kokushiShanten < best) best = kokushiShanten;
  }

  // Each wildcard strictly advances hand completion by up to 1 step
  if (wildCount > 0) {
    const floorVal = tiles.length === maxMelds * 3 + 2 ? 0 : 0;
    best = Math.max(floorVal, best - wildCount);
  }

  return best;
}

/**
 * Builds a 34-slot count array of all tiles publicly visible in a sanitized observation
 * (own concealed hand/drawnTile, all players' exposed melds & discards, revealed dora indicators).
 */
export function countVisibleTiles(view) {
  const counts = new Array(34).fill(0);
  const addTile = (t) => {
    if (!t) return;
    const code = tileCodeOf(t);
    const idx = tileCodeToIndex(code);
    if (idx >= 0) counts[idx] += 1;
  };
  const addList = (arr) => {
    if (Array.isArray(arr)) {
      for (const t of arr) addTile(t);
    }
  };

  addList(view.hand);
  addTile(view.drawnTile);
  addList(view.doraIndicators);
  if (view.pendingDiscard?.tile) addTile(view.pendingDiscard.tile);

  if (Array.isArray(view.players)) {
    for (const p of view.players) {
      addList(p.discards);
      if (Array.isArray(p.melds)) {
        for (const m of p.melds) {
          addList(m.tiles);
        }
      }
    }
  }

  return counts;
}

/**
 * Calculates effective tiles (ukeire / 进张数) that strictly improve a 13-tile hand's shanten,
 * subtracting tiles already visible on the table.
 */
export function calculateUkeire(hand13Tiles, openMeldCount, visibleCounts34, options = {}) {
  const { allowedCodes = TILE_CODES_34, ...shantenOpts } = options;
  const baseShanten = estimateShanten(hand13Tiles, openMeldCount, shantenOpts);
  const effectiveCodes = [];
  let totalRemaining = 0;

  for (const code of allowedCodes) {
    const idx = tileCodeToIndex(code);
    if (idx < 0) continue;
    const rem = Math.max(0, 4 - (visibleCounts34 ? visibleCounts34[idx] : 0));
    if (rem === 0) continue;

    const nextShanten = estimateShanten(
      [...hand13Tiles, { code }],
      openMeldCount,
      shantenOpts,
    );
    if (nextShanten < baseShanten) {
      effectiveCodes.push({ code, remaining: rem });
      totalRemaining += rem;
    }
  }

  return {
    shanten: baseShanten,
    effectiveCodes,
    totalRemaining,
  };
}
