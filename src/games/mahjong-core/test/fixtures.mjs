/**
 * Deterministic fixtures and minimal core-hook test harnesses for `mahjong-core`.
 *
 * NOTE: The test harnesses in this file are minimal fixtures solely for exercising
 * `mahjong-core`'s factory and hook contracts. They are NOT playable Mahjong variants;
 * each of the six variants (`mj-riichi`, `mj-sichuan`, `mj-guangdong`, `mj-tuidaohu`,
 * `mj-hunan`, `mj-changsha`) must live in its own `src/games/<id>/` directory.
 */

import {
  buildTileDeck,
  createMahjongPlugin,
  createSwapThreePhase,
  createDingQuePhase,
  is258Tile,
  isTerminalOrHonor,
} from '../index.mjs';

/**
 * Builds an exact deck-conserving `wallSpec` array for deterministic golden tests,
 * aligning with `engine.mjs`'s canonical 4-seat dealing order (3x4 + 1 per seat,
 * then 14th tile for dealer, followed by `nextDraws`, remaining deck, `tailDraws`,
 * and `deadWall`).
 */
export function buildRiggedWallSpec({
  tileSet,
  dealer = 0,
  deadWallSize = 0,
  hands,
  dealerDraw,
  nextDraws = [],
  tailDraws = [],
  deadWall = [],
}) {
  if (!Array.isArray(hands) || hands.length !== 4) {
    throw new Error('hands must be an array of 4 seats');
  }
  for (let s = 0; s < 4; s += 1) {
    if (hands[s].length !== 13) {
      throw new Error(`Seat ${s} hand must contain exactly 13 tiles, got ${hands[s].length}`);
    }
  }
  if (deadWall.length > deadWallSize) {
    throw new Error(`deadWall length (${deadWall.length}) exceeds deadWallSize (${deadWallSize})`);
  }

  const deck = buildTileDeck(tileSet);
  const pool = deck.map((t) => ({ code: t.code, red: t.red }));

  function take(spec) {
    const code = typeof spec === 'string' ? spec : spec.code;
    const explicitRed =
      typeof spec === 'object' && spec !== null && 'red' in spec
        ? Boolean(spec.red)
        : null;

    let idx = -1;
    if (explicitRed !== null) {
      idx = pool.findIndex((t) => t.code === code && t.red === explicitRed);
    } else {
      idx = pool.findIndex((t) => t.code === code && !t.red);
      if (idx < 0) idx = pool.findIndex((t) => t.code === code);
    }
    if (idx < 0) {
      throw new Error(`buildRiggedWallSpec: tile "${code}" exhausted from "${String(tileSet)}" deck`);
    }
    return pool.splice(idx, 1)[0];
  }

  const takenHands = hands.map((h) => h.map(take));
  const takenDealerDraw = take(dealerDraw);
  const takenNextDraws = nextDraws.map(take);
  const takenTailDraws = tailDraws.map(take);
  const takenDeadWall = deadWall.map(take);

  const deadPadNeeded = deadWallSize - takenDeadWall.length;
  const deadSlice = [...takenDeadWall, ...pool.splice(0, deadPadNeeded)];

  const dealPrefix = [];
  for (let round = 0; round < 3; round += 1) {
    for (let step = 0; step < 4; step += 1) {
      const s = (dealer + step) % 4;
      for (let k = 0; k < 4; k += 1) {
        dealPrefix.push(takenHands[s][round * 4 + k]);
      }
    }
  }
  for (let step = 0; step < 4; step += 1) {
    const s = (dealer + step) % 4;
    dealPrefix.push(takenHands[s][12]);
  }
  dealPrefix.push(takenDealerDraw);

  const wallSpec = [
    ...dealPrefix,
    ...takenNextDraws,
    ...pool,
    ...takenTailDraws,
    ...deadSlice,
  ];

  if (wallSpec.length !== deck.length) {
    throw new Error(
      `buildRiggedWallSpec internal size mismatch: got ${wallSpec.length}, expected ${deck.length}`,
    );
  }
  return wallSpec;
}

/**
 * Scenario A: Seat 0 discards `5m`.
 * - Seat 1 (next seat) can Chow `4m,6m`
 * - Seat 2 can Pong `5m,5m`
 * - Seat 3 can Ron `5m` (`123m 456m 789m 777z 11z`)
 */
export const SCENARIO_CLAIM_PRIORITY = Object.freeze({
  tileSet: '136',
  dealer: 0,
  hands: [
    ['1p', '2p', '3p', '7p', '8p', '9p', '1s', '2s', '3s', '7s', '8s', '9s', '1z'],
    ['4m', '6m', '1m', '9m', '4p', '5p', '6p', '4s', '5s', '6s', '2z', '3z', '4z'],
    ['5m', '5m', '1m', '2m', '8m', '9m', '2p', '3p', '6p', '8s', '9s', '5z', '6z'],
    ['1m', '2m', '3m', '4m', '6m', '7m', '8m', '9m', '7z', '7z', '7z', '1z', '1z'],
  ],
  dealerDraw: '5m',
});

/**
 * Scenario B: Seat 0 discards `5m`, and Seats 1, 2, AND 3 all wait on `5m`.
 */
export const SCENARIO_TRIPLE_RON = Object.freeze({
  tileSet: '136',
  dealer: 0,
  hands: [
    ['1p', '2p', '3p', '7p', '8p', '9p', '1s', '2s', '3s', '7s', '8s', '9s', '1z'],
    ['1m', '2m', '3m', '4m', '6m', '7m', '8m', '9m', '1z', '1z', '1z', '2z', '2z'],
    ['4m', '6m', '1p', '2p', '3p', '4p', '5p', '6p', '3z', '3z', '3z', '4z', '4z'],
    ['4m', '6m', '4s', '5s', '6s', '7s', '8s', '9s', '5z', '5z', '5z', '6z', '6z'],
  ],
  dealerDraw: '5m',
});

/**
 * Scenario C: Seat 0 discards `8s`, Seat 1 Pongs `8s` and discards `4z`,
 * Seat 2 draws `7s` (becoming tenpai on `8s`) and discards `3z`,
 * Seat 3 draws/discards `2z`, Seat 0 draws/discards `4z`,
 * Seat 1 draws 4th `8s` and declares Kakan -> Seat 2 robs the Kong!
 */
export const SCENARIO_ROB_KONG = Object.freeze({
  tileSet: '136',
  dealer: 0,
  hands: [
    ['1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m', '2p', '3p', '4p', '5z'],
    ['8s', '8s', '4z', '2p', '3p', '4p', '5p', '6p', '7p', '1s', '2s', '3s', '6z'],
    ['9s', '3z', '1m', '2m', '3m', '4s', '5s', '6s', '7p', '8p', '9p', '7z', '7z'],
    ['1m', '1m', '4m', '4m', '7m', '7m', '9p', '9p', '1s', '1s', '5z', '5z', '2z'],
  ],
  dealerDraw: '8s',
  nextDraws: ['7s', '2z', '4z', '8s'],
});

/**
 * Scenario D: 108-tile Bloody Battle (血战到底) with 3 consecutive wins in one hand.
 * - Seat 0 discards `5m` -> Seat 1 Ron
 * - Seat 2 draws `5p` -> Seat 2 Tsumo
 * - Seat 3 draws `5s` -> Seat 3 Tsumo -> Hand ends with 3 winners [1, 2, 3]
 */
export const SCENARIO_BLOODY_BATTLE_THREE_WINS = Object.freeze({
  tileSet: '108',
  dealer: 0,
  hands: [
    ['1m', '1m', '2m', '2m', '8m', '8m', '9m', '9m', '1p', '1p', '9p', '9p', '1s'],
    ['1m', '2m', '3m', '4m', '6m', '7m', '8m', '9m', '2p', '3p', '4p', '7p', '7p'],
    ['4p', '6p', '1p', '2p', '3p', '7p', '8p', '9p', '1s', '2s', '3s', '8s', '8s'],
    ['4s', '6s', '1s', '2s', '3s', '7s', '8s', '9s', '2m', '3m', '4m', '6p', '6p'],
  ],
  dealerDraw: '5m',
  nextDraws: ['5p', '5s'],
});

/**
 * Creates a minimal core-engine test harness with configurable overrides.
 */
export function createCoreTestHarness(overrides = {}) {
  return createMahjongPlugin({
    id: overrides.id || 'test-mahjong-harness',
    title: overrides.title || '核心测试夹具',
    version: '0.0.0-test',
    tileSet: overrides.tileSet || '136',
    ...overrides,
  });
}

/**
 * Minimal Riichi-hook verification harness (tests deadWall, dora, riichi,
 * furiten, yaku gate, kuikae, kyuushu_kyuuhai, abortive draws, noten payments).
 */
export function createRiichiHookHarness(overrides = {}) {
  return createMahjongPlugin({
    id: 'test-riichi-hooks',
    title: '立直钩子测试夹具',
    version: '0.0.0-test',
    tileSet: '136_aka3',
    deadWallSize: 14,
    initialDoraCount: 1,
    kanDoraTiming: 'after_discard',
    initialScore: 25000,
    allowChow: true,
    allowPong: true,
    allowOpenKong: true,
    allowConcealedKong: true,
    allowAddedKong: true,
    allowRon: true,
    allowTsumo: true,
    allowRobKong: true,
    allowRobConcealedKong: true,
    allowRiichi: true,
    strictSevenPairs: true,
    allowThirteenOrphans: true,
    forbidKuikae: true,
    multiWinMode: overrides.multiWinMode || 'all',
    hooks: {
      validateWin(ctx) {
        if (ctx.winType === 'ron' && ctx.isFuriten) {
          return { ok: false, reason: '振听不可荣和' };
        }
        if (ctx.isRobConcealedKong && !ctx.structural.thirteenOrphans) {
          return { ok: false, reason: '仅国士无双可抢暗杠' };
        }
        // Minimal yaku check for core hook test: Riichi, Menzen Tsumo, Dragon triplet, or Tanyao
        const hasYaku =
          ctx.player.riichi ||
          (ctx.winType === 'tsumo' && ctx.isMenzen) ||
          ctx.isRobKong ||
          ctx.isAfterKongDraw ||
          ctx.structural.thirteenOrphans !== null ||
          ctx.melds.some((m) => ['5z', '6z', '7z'].includes(m.code)) ||
          ctx.structural.standardDecomps.some((d) =>
            d.melds.some((m) => m.type === 'pong' && ['5z', '6z', '7z'].includes(m.codes[0])),
          ) ||
          ctx.handTiles.every((t) => !isTerminalOrHonor(t.code)) &&
            ctx.melds.every((m) => m.tiles.every((t) => !isTerminalOrHonor(t.code)));

        if (!hasYaku) {
          return { ok: false, reason: '无役不可胡' };
        }
        return { ok: true, details: { hasYaku: true } };
      },
      extraTurnActions({ state, seat, player }) {
        if (!state.anyMeldCalled && player.discardLog.length === 0 && player.drawnTile) {
          const all = [...player.hand, player.drawnTile];
          const uniqueOrphans = new Set(
            all.filter((t) => isTerminalOrHonor(t.code)).map((t) => t.code),
          );
          if (uniqueOrphans.size >= 9) {
            return [{ id: 'kyuushu_kyuuhai', label: '九种九牌流局' }];
          }
        }
        return [];
      },
      applyExtraAction({ state, action, helpers }) {
        if (action.id === 'kyuushu_kyuuhai') {
          state.phase = 'ended';
          state.settlement = {
            kind: 'abortive_draw',
            code: 'kyuushu_kyuuhai',
            reason: '九种九牌流局',
            winners: [],
            scoreDeltas: [0, 0, 0, 0],
            revealedHands: helpers.buildRevealedHandsSummary(),
          };
          return state;
        }
        return state;
      },
      checkAbortiveDraw({ state, trigger }) {
        if (trigger === 'after_discard') {
          if (state.players.every((p) => p.riichi)) {
            return { code: 'suucha_riichi', reason: '四家立直流局' };
          }
        }
        return null;
      },
      settleExhaustiveDraw({ tenpaiBySeat }) {
        const tenpai = tenpaiBySeat.filter((t) => t.isTenpai).map((t) => t.seat);
        const noten = tenpaiBySeat.filter((t) => !t.isTenpai).map((t) => t.seat);
        const deltas = [0, 0, 0, 0];
        if (tenpai.length > 0 && tenpai.length < 4) {
          const gain = 3000 / tenpai.length;
          const loss = 3000 / noten.length;
          for (const s of tenpai) deltas[s] = gain;
          for (const s of noten) deltas[s] = -loss;
        }
        return {
          scoreDeltas: deltas,
          reason: '荒牌流局（听牌罚符结算）',
          winners: [],
          breakdown: { tenpai, noten },
        };
      },
    },
    ...overrides,
  });
}

/**
 * Minimal Sichuan-hook verification harness (tests 108 tiles, swap_three, ding_que,
 * no chow, continueAfterWin bloody battle, onKong instant payout, 查叫/查花猪).
 */
export function createSichuanHookHarness(overrides = {}) {
  return createMahjongPlugin({
    id: 'test-sichuan-hooks',
    title: '川麻钩子测试夹具',
    version: '0.0.0-test',
    tileSet: '108',
    deadWallSize: 0,
    initialScore: 0,
    allowChow: false,
    allowPong: true,
    allowOpenKong: true,
    allowConcealedKong: true,
    allowAddedKong: true,
    allowRon: true,
    allowTsumo: true,
    allowRobKong: true,
    strictSevenPairs: false,
    multiWinMode: 'all',
    continueAfterWin: true,
    resolveConfig(options, base) {
      return {
        ...base,
        swapThree: options.swapThree !== false,
        dingQue: options.dingQue !== false,
        swapDirection: options.swapDirection || 'dice',
      };
    },
    setupPhases: [
      createSwapThreePhase({ enabled: (s) => s.config.swapThree !== false }),
      createDingQuePhase({ enabled: (s) => s.config.dingQue !== false }),
    ],
    hooks: {
      initVariantState() {
        return { kongTransfers: [] };
      },
      validateWin(ctx) {
        const v = ctx.player.voidSuit;
        if (v) {
          const hasVoid =
            ctx.handTiles.some((t) => t.suit === v) ||
            ctx.melds.some((m) => m.tiles.some((t) => t.suit === v));
          if (hasVoid) return { ok: false, reason: '未打缺不可胡牌' };
        }
        return { ok: true };
      },
      canClaim(ctx) {
        const v = ctx.state.players[ctx.seat].voidSuit;
        if (v && ctx.tile && ctx.tile.suit === v) return false;
        if (v && ctx.code && ctx.code[1] === v) return false;
        return true;
      },
      onKong(ctx) {
        const deltas = [0, 0, 0, 0];
        const unit = ctx.kongType === 'concealed_kong' ? 2 : 1;
        if (ctx.kongType === 'open_kong') {
          deltas[ctx.fromSeat] -= unit;
          deltas[ctx.seat] += unit;
        } else {
          for (const p of ctx.state.players) {
            if (p.active && p.seat !== ctx.seat) {
              deltas[p.seat] -= unit;
              deltas[ctx.seat] += unit;
            }
          }
        }
        ctx.variantState.kongTransfers.push({ seat: ctx.seat, kongType: ctx.kongType, deltas });
        return { scoreDeltas: deltas };
      },
      settleExhaustiveDraw({ state, tenpaiBySeat }) {
        const deltas = [0, 0, 0, 0];
        const activeSeats = tenpaiBySeat.filter((t) => t.active);
        const huaZhu = [];
        const tenpai = [];
        const noten = [];

        for (const entry of activeSeats) {
          const p = state.players[entry.seat];
          const hasVoid = p.voidSuit && p.hand.some((t) => t.suit === p.voidSuit);
          if (hasVoid) {
            huaZhu.push(entry.seat);
          } else if (entry.isTenpai) {
            tenpai.push(entry.seat);
          } else {
            noten.push(entry.seat);
          }
        }

        for (const hz of huaZhu) {
          for (const other of activeSeats) {
            if (!huaZhu.includes(other.seat)) {
              deltas[hz] -= 16;
              deltas[other.seat] += 16;
            }
          }
        }
        for (const nt of noten) {
          for (const tp of tenpai) {
            deltas[nt] -= 2;
            deltas[tp] += 2;
          }
        }

        return {
          scoreDeltas: deltas,
          reason: '流局查叫与查花猪结算',
          winners: [...state.handWinners],
          breakdown: { huaZhu, tenpai, noten },
        };
      },
    },
    ...overrides,
  });
}

/**
 * Minimal Changsha-hook verification harness (tests custom `opening_hu` phase,
 * 258 pair restriction + 大胡 exemption, 将将胡 custom win shape, and bird tiles).
 */
export function createChangshaHookHarness(overrides = {}) {
  const openingHuPhase = {
    id: 'opening_hu',
    title: '起手胡',
    isEnabled(state) {
      return state.config.enableOpeningHu !== false;
    },
    init(state) {
      state.phaseState.opening_hu = { decided: {}, claims: [] };
    },
    actors(state) {
      const decided = state.phaseState.opening_hu?.decided || {};
      const eligible = [];
      for (let s = 0; s < 4; s += 1) {
        if (decided[s]) continue;
        const p = state.players[s];
        const all = p.drawnTile ? [...p.hand, p.drawnTile] : p.hand;
        // Check 板板胡 (no 2, 5, 8 in opening hand) as example opening hu condition
        const isBanBanHu = all.every((t) => !is258Tile(t.code));
        if (isBanBanHu) eligible.push(s);
      }
      return eligible;
    },
    legal(state, seat) {
      return [
        { id: 'claim_opening_hu:banbanhu', type: 'opening_hu', label: '起手胡·板板胡' },
        { id: 'pass_opening_hu', type: 'pass', label: '跳过起手胡' },
      ];
    },
    apply(state, seat, actionId) {
      state.phaseState.opening_hu.decided[seat] = actionId;
      if (actionId.startsWith('claim_opening_hu:')) {
        state.phaseState.opening_hu.claims.push({ seat, kind: 'banbanhu' });
        for (let o = 0; o < 4; o += 1) {
          if (o === seat) state.players[o].score += 6;
          else state.players[o].score -= 2;
        }
        state.events.push({ type: 'opening_hu', seat, kind: 'banbanhu' });
      }
      const remaining = openingHuPhase.actors(state);
      return { done: remaining.length === 0 };
    },
  };

  return createMahjongPlugin({
    id: 'test-changsha-hooks',
    title: '长沙钩子测试夹具',
    version: '0.0.0-test',
    tileSet: '108',
    deadWallSize: 0,
    allowChow: true,
    allowPong: true,
    allowRon: true,
    allowRobKong: true,
    strictSevenPairs: false,
    multiWinMode: 'all',
    resolveConfig(options, base) {
      return {
        ...base,
        enableOpeningHu: options.enableOpeningHu !== false,
        birdCount: options.birdCount ?? 2,
      };
    },
    setupPhases: [openingHuPhase],
    hooks: {
      customWinShapes({ handTiles, melds }) {
        const allTiles = [...handTiles, ...melds.flatMap((m) => m.tiles)];
        if (allTiles.length >= 14 && allTiles.every((t) => is258Tile(t.code))) {
          return [{ shape: 'jiangjianghu', label: '将将胡' }];
        }
        return [];
      },
      validateWin(ctx) {
        // 大胡 exemptions: 将将胡, 七小对, 碰碰胡, 清一色
        const isJiangJiangHu = ctx.structural.customShapes.some(
          (s) => s.shape === 'jiangjianghu',
        );
        const isSevenPairs = ctx.structural.sevenPairs !== null;
        const isAllPongs =
          ctx.melds.every((m) => m.type !== 'chow') &&
          ctx.structural.standardDecomps.some((d) =>
            d.melds.every((m) => m.type === 'pong'),
          );

        if (isJiangJiangHu || isSevenPairs || isAllPongs) {
          return { ok: true, details: { isBigWin: true } };
        }
        // Pinghu requires a 2-5-8 pair
        const has258Pair = ctx.structural.standardDecomps.some((d) => d.has258Pair);
        if (!has258Pair) {
          return { ok: false, reason: '长沙平胡需二五八作将' };
        }
        return { ok: true, details: { isBigWin: false } };
      },
      scoreWin(ctx) {
        const birdCount = Math.min(ctx.config.birdCount ?? 2, ctx.remainingWall.length);
        const birds = ctx.remainingWall.slice(0, birdCount).map((t) => ({ ...t }));
        const deltas = [0, 0, 0, 0];
        for (const w of ctx.winners) {
          const base = w.validationDetails?.isBigWin ? 6 : 2;
          const hitBirds = birds.filter((b) => (b.rank - 1) % 4 === 0).length;
          const total = base + hitBirds * 2;
          if (ctx.winType === 'tsumo') {
            for (let s = 0; s < 4; s += 1) {
              if (s !== w.seat) {
                deltas[s] -= total;
                deltas[w.seat] += total;
              }
            }
          } else {
            deltas[ctx.fromSeat] -= total;
            deltas[w.seat] += total;
          }
        }
        return {
          scoreDeltas: deltas,
          reason: `扎鸟结算（翻鸟 ${birds.length} 张）`,
          breakdown: { birds },
        };
      },
    },
    ...overrides,
  });
}
