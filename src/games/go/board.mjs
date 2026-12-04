// Pure 19x19 (and configurable 5x5-19x19) Go board mechanics,
// Chinese area scoring, captures, suicide prohibition, positional superko,
// and tactical/territorial board analysis. Pure browser-compatible ESM.

export const COL_LETTERS = 'ABCDEFGHJKLMNOPQRST'; // 19 columns, skipping 'I'
export const DEFAULT_BOARD_SIZE = 19;
export const MIN_BOARD_SIZE = 5;
export const MAX_BOARD_SIZE = 19;
export const DEFAULT_KOMI = 7.5;

const MAX_CELLS = MAX_BOARD_SIZE * MAX_BOARD_SIZE;

function createZobristTable(maxCells) {
  let s = 0x9e3779b9;
  function nextU32() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  }
  const hi = [new Uint32Array(maxCells), new Uint32Array(maxCells)];
  const lo = [new Uint32Array(maxCells), new Uint32Array(maxCells)];
  for (let seat = 0; seat < 2; seat++) {
    for (let i = 0; i < maxCells; i++) {
      hi[seat][i] = nextU32();
      lo[seat][i] = nextU32();
    }
  }
  return { hi, lo };
}

export const ZOBRIST = createZobristTable(MAX_CELLS);

export function hashKey(hi, lo) {
  return `${(hi >>> 0).toString(36)}_${(lo >>> 0).toString(36)}`;
}

export function toCoord(row, col, size) {
  if (row < 0 || row >= size || col < 0 || col >= size) {
    throw new RangeError(`坐标越界: (${row}, ${col}) for ${size}x${size}`);
  }
  return `${COL_LETTERS[col]}${size - row}`;
}

export function idxToCoord(idx, size) {
  const row = (idx / size) | 0;
  const col = idx - row * size;
  return toCoord(row, col, size);
}

export function fromCoord(coord, size) {
  if (typeof coord !== 'string') return null;
  const match = /^([A-HJ-T])(\d{1,2})$/.exec(coord);
  if (!match) return null;
  const col = COL_LETTERS.indexOf(match[1]);
  const rowNum = Number(match[2]);
  if (col < 0 || col >= size || !Number.isInteger(rowNum) || rowNum < 1 || rowNum > size) {
    return null;
  }
  const row = size - rowNum;
  return { row, col, idx: row * size + col };
}

export function getCoordsMeta(size) {
  const cols = [];
  const rows = [];
  for (let i = 0; i < size; i++) {
    cols.push(COL_LETTERS[i]);
    rows.push(size - i);
  }
  return { cols, rows };
}

export function getStarPoints(size) {
  const pts = [];
  const seen = new Set();
  const add = (r, c) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    const idx = r * size + c;
    if (seen.has(idx)) return;
    seen.add(idx);
    pts.push({ row: r, col: c, coord: toCoord(r, c, size), idx });
  };

  if (size === 19) {
    for (const r of [3, 9, 15]) {
      for (const c of [3, 9, 15]) add(r, c);
    }
    return pts;
  }
  if (size === 13) {
    add(3, 3);
    add(3, 9);
    add(6, 6);
    add(9, 3);
    add(9, 9);
    return pts;
  }
  if (size === 9) {
    add(2, 2);
    add(2, 6);
    add(4, 4);
    add(6, 2);
    add(6, 6);
    return pts;
  }

  const offset = size >= 11 ? 3 : (size >= 7 ? 2 : 1);
  if (offset < size - 1 - offset) {
    add(offset, offset);
    add(offset, size - 1 - offset);
    add(size - 1 - offset, offset);
    add(size - 1 - offset, size - 1 - offset);
  }
  if (size % 2 === 1) {
    const mid = (size - 1) / 2;
    add(mid, mid);
  }
  return pts;
}

export function cellsToMatrix(cells, size) {
  const matrix = new Array(size);
  for (let r = 0; r < size; r++) {
    const row = new Array(size);
    const base = r * size;
    for (let c = 0; c < size; c++) {
      const v = cells[base + c];
      row[c] = v === 0 || v === 1 ? v : null;
    }
    matrix[r] = row;
  }
  return matrix;
}

export function matrixToFlat(board) {
  const size = board.length;
  const flat = new Int8Array(size * size);
  for (let r = 0; r < size; r++) {
    const row = board[r];
    const base = r * size;
    for (let c = 0; c < size; c++) {
      const v = row[c];
      flat[base + c] = v === 0 ? 0 : (v === 1 ? 1 : -1);
    }
  }
  return flat;
}

export function cellsToFlat(cells) {
  const n = cells.length;
  const flat = new Int8Array(n);
  for (let i = 0; i < n; i++) {
    const v = cells[i];
    flat[i] = v === 0 ? 0 : (v === 1 ? 1 : -1);
  }
  return flat;
}

export function encodeBoard(cells) {
  const n = cells.length;
  let out = '';
  let i = 0;
  while (i < n) {
    const v = cells[i];
    const ch = v === 0 ? '0' : (v === 1 ? '1' : '.');
    let j = i + 1;
    while (j < n) {
      const vj = cells[j];
      const chj = vj === 0 ? '0' : (vj === 1 ? '1' : '.');
      if (chj !== ch) break;
      j++;
    }
    const run = j - i;
    out += run > 1 ? `${run}${ch}` : ch;
    i = j;
  }
  return out;
}

export function computeBoardHash(cells) {
  let hi = 0;
  let lo = 0;
  for (let i = 0; i < cells.length; i++) {
    const v = cells[i];
    if (v === 0 || v === 1) {
      hi = (hi ^ ZOBRIST.hi[v][i]) >>> 0;
      lo = (lo ^ ZOBRIST.lo[v][i]) >>> 0;
    }
  }
  return { hi, lo, key: hashKey(hi, lo) };
}

export function analyzeGroups(flat, size) {
  const total = size * size;
  const groupId = new Int32Array(total).fill(-1);
  const libSeen = new Int32Array(total).fill(-1);
  const stack = new Int32Array(total);
  const groups = [];

  for (let i = 0; i < total; i++) {
    const color = flat[i];
    if (color < 0 || groupId[i] !== -1) continue;
    const gid = groups.length;
    const stones = [];
    const libs = [];
    let sp = 0;
    stack[sp++] = i;
    groupId[i] = gid;
    let anchor = i;

    while (sp > 0) {
      const cur = stack[--sp];
      stones.push(cur);
      if (cur < anchor) anchor = cur;
      const r = (cur / size) | 0;
      const c = cur - r * size;

      if (r > 0) {
        const nb = cur - size;
        const nc = flat[nb];
        if (nc === color) {
          if (groupId[nb] === -1) { groupId[nb] = gid; stack[sp++] = nb; }
        } else if (nc < 0 && libSeen[nb] !== gid) {
          libSeen[nb] = gid;
          libs.push(nb);
        }
      }
      if (r + 1 < size) {
        const nb = cur + size;
        const nc = flat[nb];
        if (nc === color) {
          if (groupId[nb] === -1) { groupId[nb] = gid; stack[sp++] = nb; }
        } else if (nc < 0 && libSeen[nb] !== gid) {
          libSeen[nb] = gid;
          libs.push(nb);
        }
      }
      if (c > 0) {
        const nb = cur - 1;
        const nc = flat[nb];
        if (nc === color) {
          if (groupId[nb] === -1) { groupId[nb] = gid; stack[sp++] = nb; }
        } else if (nc < 0 && libSeen[nb] !== gid) {
          libSeen[nb] = gid;
          libs.push(nb);
        }
      }
      if (c + 1 < size) {
        const nb = cur + 1;
        const nc = flat[nb];
        if (nc === color) {
          if (groupId[nb] === -1) { groupId[nb] = gid; stack[sp++] = nb; }
        } else if (nc < 0 && libSeen[nb] !== gid) {
          libSeen[nb] = gid;
          libs.push(nb);
        }
      }
    }

    groups.push({
      id: gid,
      seat: color,
      stones,
      libs,
      libCount: libs.length,
      anchor,
    });
  }

  return { groupId, groups };
}

export function computeGroupHashes(groups) {
  const n = groups.length;
  const groupHi = new Uint32Array(n);
  const groupLo = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const g = groups[i];
    const zHi = ZOBRIST.hi[g.seat];
    const zLo = ZOBRIST.lo[g.seat];
    let hi = 0;
    let lo = 0;
    for (let j = 0; j < g.stones.length; j++) {
      const idx = g.stones[j];
      hi = (hi ^ zHi[idx]) >>> 0;
      lo = (lo ^ zLo[idx]) >>> 0;
    }
    groupHi[i] = hi;
    groupLo[i] = lo;
  }
  return { groupHi, groupLo };
}

/**
 * Check legality and effect of placing `seat`'s stone at `idx`.
 * Enforces: empty intersection, captures before suicide check, suicide prohibition,
 * and full Positional Superko (against `positionMap`).
 */
export function evaluatePlayAt(
  flat,
  size,
  seat,
  idx,
  groupData,
  groupHashes,
  hashHi,
  hashLo,
  positionMap
) {
  if (idx < 0 || idx >= flat.length) {
    return { legal: false, reason: 'out_of_bounds' };
  }
  if (flat[idx] >= 0) {
    return { legal: false, reason: 'occupied' };
  }

  const opp = 1 - seat;
  const r = (idx / size) | 0;
  const c = idx - r * size;
  const { groupId, groups } = groupData;

  let hasEmpty = false;
  let hasFriendlySafe = false;
  let capCount = 0;
  const capGids = [-1, -1, -1, -1];

  const inspectNeighbor = (nb) => {
    const nc = flat[nb];
    if (nc < 0) {
      hasEmpty = true;
      return;
    }
    const gid = groupId[nb];
    if (nc === seat) {
      if (groups[gid].libCount >= 2) hasFriendlySafe = true;
    } else if (nc === opp) {
      if (groups[gid].libCount === 1) {
        for (let k = 0; k < capCount; k++) {
          if (capGids[k] === gid) return;
        }
        capGids[capCount++] = gid;
      }
    }
  };

  if (r > 0) inspectNeighbor(idx - size);
  if (r + 1 < size) inspectNeighbor(idx + size);
  if (c > 0) inspectNeighbor(idx - 1);
  if (c + 1 < size) inspectNeighbor(idx + 1);

  if (capCount === 0 && !hasEmpty && !hasFriendlySafe) {
    return { legal: false, reason: 'suicide' };
  }

  let nextHi = (hashHi ^ ZOBRIST.hi[seat][idx]) >>> 0;
  let nextLo = (hashLo ^ ZOBRIST.lo[seat][idx]) >>> 0;
  for (let k = 0; k < capCount; k++) {
    const gid = capGids[k];
    nextHi = (nextHi ^ groupHashes.groupHi[gid]) >>> 0;
    nextLo = (nextLo ^ groupHashes.groupLo[gid]) >>> 0;
  }

  const nextKey = hashKey(nextHi, nextLo);
  const bucket = positionMap ? positionMap[nextKey] : null;
  if (bucket && bucket.length > 0) {
    const cand = flat.slice();
    cand[idx] = seat;
    for (let k = 0; k < capCount; k++) {
      const stones = groups[capGids[k]].stones;
      for (let s = 0; s < stones.length; s++) {
        cand[stones[s]] = -1;
      }
    }
    const encoded = encodeBoard(cand);
    if (bucket.includes(encoded)) {
      return { legal: false, reason: 'superko' };
    }
  }

  const capturedGroups = [];
  const capturedStones = [];
  for (let k = 0; k < capCount; k++) {
    const g = groups[capGids[k]];
    capturedGroups.push(g);
    for (let s = 0; s < g.stones.length; s++) {
      capturedStones.push(g.stones[s]);
    }
  }

  return {
    legal: true,
    reason: null,
    capturedGroups,
    capturedStones,
    nextHi,
    nextLo,
    nextKey,
  };
}

/**
 * Lightweight board simulation for tactical bot lookahead (no full positionMap needed;
 * rejects simple ko if `forbiddenFlat` is supplied).
 */
export function simulatePlayFlat(flat, size, seat, idx, groupData, forbiddenFlat = null) {
  if (flat[idx] >= 0) return null;
  const opp = 1 - seat;
  const r = (idx / size) | 0;
  const c = idx - r * size;
  const { groupId, groups } = groupData;

  let hasEmpty = false;
  let hasFriendlySafe = false;
  let capCount = 0;
  const capGids = [-1, -1, -1, -1];

  const inspect = (nb) => {
    const nc = flat[nb];
    if (nc < 0) {
      hasEmpty = true;
      return;
    }
    const gid = groupId[nb];
    if (nc === seat) {
      if (groups[gid].libCount >= 2) hasFriendlySafe = true;
    } else if (nc === opp && groups[gid].libCount === 1) {
      for (let k = 0; k < capCount; k++) {
        if (capGids[k] === gid) return;
      }
      capGids[capCount++] = gid;
    }
  };

  if (r > 0) inspect(idx - size);
  if (r + 1 < size) inspect(idx + size);
  if (c > 0) inspect(idx - 1);
  if (c + 1 < size) inspect(idx + 1);

  if (capCount === 0 && !hasEmpty && !hasFriendlySafe) return null;

  const nextFlat = flat.slice();
  nextFlat[idx] = seat;
  let capturedCount = 0;
  for (let k = 0; k < capCount; k++) {
    const stones = groups[capGids[k]].stones;
    capturedCount += stones.length;
    for (let s = 0; s < stones.length; s++) {
      nextFlat[stones[s]] = -1;
    }
  }

  if (forbiddenFlat) {
    let same = true;
    for (let i = 0; i < nextFlat.length; i++) {
      if (nextFlat[i] !== forbiddenFlat[i]) {
        same = false;
        break;
      }
    }
    if (same) return null;
  }

  // Compute liberties and size of newly placed stone's group in nextFlat
  const total = size * size;
  const visited = new Uint8Array(total);
  const libVisited = new Uint8Array(total);
  const stack = [idx];
  visited[idx] = 1;
  let ownSize = 0;
  let ownLibs = 0;

  while (stack.length > 0) {
    const cur = stack.pop();
    ownSize++;
    const cr = (cur / size) | 0;
    const cc = cur - cr * size;
    const check = (nb) => {
      const nv = nextFlat[nb];
      if (nv === seat) {
        if (!visited[nb]) {
          visited[nb] = 1;
          stack.push(nb);
        }
      } else if (nv < 0 && !libVisited[nb]) {
        libVisited[nb] = 1;
        ownLibs++;
      }
    };
    if (cr > 0) check(cur - size);
    if (cr + 1 < size) check(cur + size);
    if (cc > 0) check(cur - 1);
    if (cc + 1 < size) check(cur + 1);
  }

  return { nextFlat, capturedCount, ownSize, ownLibs };
}

/**
 * Identify a simple 1-stone ko point (informational UI/tactical hint).
 * Actual legality is always enforced by full Positional Superko.
 */
export function findSimpleKoPoint(size, seat, placedIdx, capturedStones, nextFlat) {
  if (capturedStones.length !== 1) return null;
  const capIdx = capturedStones[0];
  const r = (placedIdx / size) | 0;
  const c = placedIdx - r * size;
  let libs = 0;
  let sameNeighbors = 0;
  const inspect = (nb) => {
    const v = nextFlat[nb];
    if (v < 0) libs++;
    else if (v === seat) sameNeighbors++;
  };
  if (r > 0) inspect(placedIdx - size);
  if (r + 1 < size) inspect(placedIdx + size);
  if (c > 0) inspect(placedIdx - 1);
  if (c + 1 < size) inspect(placedIdx + 1);

  if (libs === 1 && sameNeighbors === 0) {
    const kr = (capIdx / size) | 0;
    const kc = capIdx - kr * size;
    return { row: kr, col: kc, coord: toCoord(kr, kc, size), idx: capIdx };
  }
  return null;
}

/**
 * Exact Chinese Area Scoring (中国数子规则):
 * Alive stones on board + completely enclosed empty territory + White's komi.
 * Dead stones (if provided in `deadIndices`) are removed prior to flood-fill.
 */
export function scoreChineseArea(flat, size, { blackSeat = 0, whiteSeat = 1, komi = DEFAULT_KOMI, deadIndices = null } = {}) {
  const total = size * size;
  const eff = flat.slice();
  const deadCounts = [0, 0];

  if (deadIndices) {
    for (const idx of deadIndices) {
      if (idx >= 0 && idx < total && eff[idx] >= 0) {
        deadCounts[eff[idx]]++;
        eff[idx] = -1;
      }
    }
  }

  const stonesBySeat = [0, 0];
  const ownerMap = new Int8Array(total).fill(-1);
  for (let i = 0; i < total; i++) {
    const v = eff[i];
    if (v === 0 || v === 1) {
      stonesBySeat[v]++;
      ownerMap[i] = v;
    }
  }

  const visited = new Uint8Array(total);
  const stack = new Int32Array(total);
  const territoryBySeat = [0, 0];
  let neutralPoints = 0;

  for (let i = 0; i < total; i++) {
    if (eff[i] >= 0 || visited[i]) continue;
    let sp = 0;
    stack[sp++] = i;
    visited[i] = 1;
    const region = [];
    let touches0 = false;
    let touches1 = false;

    while (sp > 0) {
      const cur = stack[--sp];
      region.push(cur);
      const r = (cur / size) | 0;
      const c = cur - r * size;

      const visitNb = (nb) => {
        const nv = eff[nb];
        if (nv < 0) {
          if (!visited[nb]) {
            visited[nb] = 1;
            stack[sp++] = nb;
          }
        } else if (nv === 0) {
          touches0 = true;
        } else if (nv === 1) {
          touches1 = true;
        }
      };

      if (r > 0) visitNb(cur - size);
      if (r + 1 < size) visitNb(cur + size);
      if (c > 0) visitNb(cur - 1);
      if (c + 1 < size) visitNb(cur + 1);
    }

    if (touches0 && !touches1) {
      territoryBySeat[0] += region.length;
      for (let j = 0; j < region.length; j++) ownerMap[region[j]] = 0;
    } else if (touches1 && !touches0) {
      territoryBySeat[1] += region.length;
      for (let j = 0; j < region.length; j++) ownerMap[region[j]] = 1;
    } else {
      neutralPoints += region.length;
    }
  }

  const area = [
    stonesBySeat[0] + territoryBySeat[0],
    stonesBySeat[1] + territoryBySeat[1],
  ];

  const roundScore = (x) => Math.round(x * 1000) / 1000;
  const scores = [
    roundScore(area[0] + (whiteSeat === 0 ? komi : 0)),
    roundScore(area[1] + (whiteSeat === 1 ? komi : 0)),
  ];

  const blackScore = scores[blackSeat];
  const whiteScore = scores[whiteSeat];
  const diff = roundScore(blackScore - whiteScore);
  const margin = Math.abs(diff);
  const blackZi = roundScore(diff / 2);

  let winners;
  if (diff > 0) winners = [blackSeat];
  else if (diff < 0) winners = [whiteSeat];
  else winners = [0, 1];

  return {
    komi,
    blackSeat,
    whiteSeat,
    blackStones: stonesBySeat[blackSeat],
    blackTerritory: territoryBySeat[blackSeat],
    blackArea: area[blackSeat],
    whiteStones: stonesBySeat[whiteSeat],
    whiteTerritory: territoryBySeat[whiteSeat],
    whiteArea: area[whiteSeat],
    neutralPoints,
    deadCounts,
    scores,
    blackScore,
    whiteScore,
    diff,
    margin,
    blackZi,
    winners,
    ownerMap,
  };
}

/**
 * Determine whether empty intersection `idx` is a true eye for `seat`.
 */
export function isTrueEye(flat, size, seat, idx) {
  if (flat[idx] >= 0) return false;
  const opp = 1 - seat;
  const r = (idx / size) | 0;
  const c = idx - r * size;

  let orthDeg = 0;
  if (r > 0) { orthDeg++; if (flat[idx - size] !== seat) return false; }
  if (r + 1 < size) { orthDeg++; if (flat[idx + size] !== seat) return false; }
  if (c > 0) { orthDeg++; if (flat[idx - 1] !== seat) return false; }
  if (c + 1 < size) { orthDeg++; if (flat[idx + 1] !== seat) return false; }

  let oppDiag = 0;
  let nonFriendlyDiag = 0;
  const checkDiag = (dr, dc) => {
    const nr = r + dr;
    const nc = c + dc;
    if (nr < 0 || nr >= size || nc < 0 || nc >= size) return;
    const v = flat[nr * size + nc];
    if (v === opp) {
      oppDiag++;
      nonFriendlyDiag++;
    } else if (v !== seat) {
      nonFriendlyDiag++;
    }
  };
  checkDiag(-1, -1);
  checkDiag(-1, 1);
  checkDiag(1, -1);
  checkDiag(1, 1);

  if (orthDeg < 4) {
    // Corner or edge eye: no enemy stone on diagonal
    return oppDiag === 0 && nonFriendlyDiag === 0;
  }
  // Center eye: at most 1 non-friendly diagonal and at most 1 enemy diagonal
  return oppDiag <= 1 && nonFriendlyDiag <= 1;
}

/**
 * Full tactical & territorial board analysis (O(N^2), < 0.3ms on 19x19):
 * - Connected groups & liberties
 * - Empty regions & ownership (0, 1, or -1 neutral) + bordering groups
 * - Damped diffusion influence potential in [-1, +1] (+1 = seat 0, -1 = seat 1)
 * - True eyes per seat and per group
 */
export function analyzeTacticalBoard(flat, size) {
  const total = size * size;
  const groupData = analyzeGroups(flat, size);
  const { groupId, groups } = groupData;

  // 1. Empty regions
  const cellRegion = new Int32Array(total).fill(-1);
  const regions = [];
  const stack = new Int32Array(total);
  const borderStamp = new Int32Array(groups.length).fill(-1);

  for (let i = 0; i < total; i++) {
    if (flat[i] >= 0 || cellRegion[i] !== -1) continue;
    const rid = regions.length;
    let sp = 0;
    stack[sp++] = i;
    cellRegion[i] = rid;
    const cells = [];
    const borderGroups = [];
    let touches0 = false;
    let touches1 = false;
    let minBorderLibs = 999;

    while (sp > 0) {
      const cur = stack[--sp];
      cells.push(cur);
      const r = (cur / size) | 0;
      const c = cur - r * size;

      const visitNb = (nb) => {
        const nv = flat[nb];
        if (nv < 0) {
          if (cellRegion[nb] === -1) {
            cellRegion[nb] = rid;
            stack[sp++] = nb;
          }
        } else {
          if (nv === 0) touches0 = true;
          else touches1 = true;
          const gid = groupId[nb];
          if (borderStamp[gid] !== rid) {
            borderStamp[gid] = rid;
            borderGroups.push(gid);
            if (groups[gid].libCount < minBorderLibs) {
              minBorderLibs = groups[gid].libCount;
            }
          }
        }
      };

      if (r > 0) visitNb(cur - size);
      if (r + 1 < size) visitNb(cur + size);
      if (c > 0) visitNb(cur - 1);
      if (c + 1 < size) visitNb(cur + 1);
    }

    const owner = (touches0 && !touches1) ? 0 : (touches1 && !touches0) ? 1 : -1;
    regions.push({
      id: rid,
      cells,
      size: cells.length,
      owner,
      touches0,
      touches1,
      borderGroups,
      minBorderLibs: borderGroups.length > 0 ? minBorderLibs : 0,
    });
  }

  // 2. True eyes per intersection and per group
  const trueEyeOwner = new Int8Array(total).fill(-1);
  const groupTrueEyes = new Int32Array(groups.length);
  const eyeSeenGroup = new Int32Array(groups.length).fill(-1);

  for (let i = 0; i < total; i++) {
    if (flat[i] >= 0) continue;
    let eyeSeat = -1;
    if (isTrueEye(flat, size, 0, i)) eyeSeat = 0;
    else if (isTrueEye(flat, size, 1, i)) eyeSeat = 1;
    if (eyeSeat >= 0) {
      trueEyeOwner[i] = eyeSeat;
      const r = (i / size) | 0;
      const c = i - r * size;
      const addEye = (nb) => {
        const gid = groupId[nb];
        if (gid >= 0 && eyeSeenGroup[gid] !== i) {
          eyeSeenGroup[gid] = i;
          groupTrueEyes[gid]++;
        }
      };
      if (r > 0) addEye(i - size);
      if (r + 1 < size) addEye(i + size);
      if (c > 0) addEye(i - 1);
      if (c + 1 < size) addEye(i + 1);
    }
  }

  // 3. Damped diffusion influence potential (+1 = seat 0, -1 = seat 1)
  let pot = new Float32Array(total);
  let nextPot = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const v = flat[i];
    if (v >= 0) {
      const libs = groups[groupId[i]].libCount;
      const strength = libs === 1 ? 0.3 : (libs === 2 ? 0.78 : 1.0);
      pot[i] = v === 0 ? strength : -strength;
    }
  }

  const iters = size >= 13 ? 6 : 4;
  for (let iter = 0; iter < iters; iter++) {
    for (let i = 0; i < total; i++) {
      if (flat[i] >= 0) {
        nextPot[i] = pot[i];
        continue;
      }
      const r = (i / size) | 0;
      const c = i - r * size;
      let sum = 0;
      let deg = 0;
      if (r > 0) { sum += pot[i - size]; deg++; }
      if (r + 1 < size) { sum += pot[i + size]; deg++; }
      if (c > 0) { sum += pot[i - 1]; deg++; }
      if (c + 1 < size) { sum += pot[i + 1]; deg++; }
      nextPot[i] = sum / (deg + 0.35);
    }
    const tmp = pot;
    pot = nextPot;
    nextPot = tmp;
  }

  return {
    groupData,
    regions,
    cellRegion,
    trueEyeOwner,
    groupTrueEyes,
    potential: pot,
  };
}

/**
 * Symmetric, conservative dead-group detector for the dead-stone marking phase.
 * Returns a Set of group IDs (indices into `analysis.groupData.groups`) assessed as dead.
 */
export function assessDeadGroups(flat, size, analysis = null) {
  const info = analysis || analyzeTacticalBoard(flat, size);
  const { groupId, groups } = info.groupData;
  const { regions, cellRegion, groupTrueEyes } = info;
  const deadGroupIds = new Set();

  if (groups.length === 0) return deadGroupIds;

  // Map each group to its adjacent regions
  const groupOwnRegions = new Array(groups.length);
  const groupOwnArea = new Int32Array(groups.length);
  const groupNeutralArea = new Int32Array(groups.length);
  for (let g = 0; g < groups.length; g++) groupOwnRegions[g] = new Set();

  for (let r = 0; r < regions.length; r++) {
    const reg = regions[r];
    for (let j = 0; j < reg.borderGroups.length; j++) {
      const gid = reg.borderGroups[j];
      if (reg.owner === groups[gid].seat) {
        groupOwnRegions[gid].add(r);
        groupOwnArea[gid] += reg.size;
      } else if (reg.owner === -1) {
        groupNeutralArea[gid] += reg.size;
      }
    }
  }

  const total = size * size;
  const visited = new Uint8Array(total);
  const stack = new Int32Array(total);

  for (let gid = 0; gid < groups.length; gid++) {
    const g = groups[gid];
    const seat = g.seat;
    const opp = 1 - seat;

    // Clearly alive conditions
    if (groupTrueEyes[gid] >= 2) continue;
    if (groupOwnRegions[gid].size >= 2) continue;
    if (groupOwnArea[gid] >= 4) continue;
    if (g.stones.length >= 10 && g.libCount >= 4) continue;
    if (groupNeutralArea[gid] >= 6 && g.libCount >= 4) continue;

    // Check if removing `g` leaves an empty cavity completely enclosed by opponent stones
    visited.fill(0);
    let sp = 0;
    for (let s = 0; s < g.stones.length; s++) {
      const idx = g.stones[s];
      visited[idx] = 1;
      stack[sp++] = idx;
    }

    let touchesOtherFriendly = false;
    let touchesOpp = false;
    let cavitySize = 0;
    const enclosingOppGroups = new Set();

    while (sp > 0) {
      const cur = stack[--sp];
      cavitySize++;
      const r = (cur / size) | 0;
      const c = cur - r * size;

      const visit = (nb) => {
        if (visited[nb]) return;
        const nv = flat[nb];
        if (nv < 0) {
          visited[nb] = 1;
          stack[sp++] = nb;
        } else if (nv === seat) {
          if (groupId[nb] !== gid) touchesOtherFriendly = true;
        } else if (nv === opp) {
          touchesOpp = true;
          enclosingOppGroups.add(groupId[nb]);
        }
      };

      if (r > 0) visit(cur - size);
      if (r + 1 < size) visit(cur + size);
      if (c > 0) visit(cur - 1);
      if (c + 1 < size) visit(cur + 1);
    }

    // Condition 1: Single-liberty group in atari that cannot capture an opponent group
    if (g.libCount === 1 && g.stones.length <= 8 && groupTrueEyes[gid] === 0 && touchesOpp) {
      const soleLib = g.libs[0];
      const lr = (soleLib / size) | 0;
      const lc = soleLib - lr * size;
      let canCounterCapture = false;
      const checkCounter = (nb) => {
        if (flat[nb] === opp && groups[groupId[nb]].libCount === 1) {
          canCounterCapture = true;
        }
      };
      if (lr > 0) checkCounter(soleLib - size);
      if (lr + 1 < size) checkCounter(soleLib + size);
      if (lc > 0) checkCounter(soleLib - 1);
      if (lc + 1 < size) checkCounter(soleLib + 1);

      if (!canCounterCapture && !touchesOtherFriendly) {
        deadGroupIds.add(gid);
        continue;
      }
    }

    // Condition 2: Completely enclosed small group inside opponent's secure territory
    if (
      !touchesOtherFriendly &&
      touchesOpp &&
      g.stones.length <= 6 &&
      g.libCount <= 4 &&
      groupOwnArea[gid] <= 2 &&
      cavitySize <= 18
    ) {
      // Seki protection: ensure enclosing opponent groups are actually stronger/alive
      let oppAllHealthy = true;
      let oppClearlyStronger = false;
      for (const ogid of enclosingOppGroups) {
        const og = groups[ogid];
        if (og.libCount <= 1) {
          oppAllHealthy = false;
          break;
        }
        if (
          groupTrueEyes[ogid] >= 2 ||
          groupOwnArea[ogid] >= 4 ||
          og.libCount >= 3 ||
          og.stones.length > g.stones.length
        ) {
          oppClearlyStronger = true;
        }
      }
      if (oppAllHealthy && oppClearlyStronger) {
        deadGroupIds.add(gid);
      }
    }
  }

  return deadGroupIds;
}

/**
 * Helper to check whether a candidate intersection is inside a settled
 * single-color enclosed region (used by bot & evaluator).
 */
export function isSettledOwnRegion(analysis, seat, idx) {
  const rid = analysis.cellRegion[idx];
  if (rid < 0) return false;
  const reg = analysis.regions[rid];
  return reg.owner === seat && reg.minBorderLibs >= 2;
}
