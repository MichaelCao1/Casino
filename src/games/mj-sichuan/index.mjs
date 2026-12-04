/**
 * Sichuan Chengdu Bloody Battle Mahjong Plugin (`mj-sichuan`)
 *
 * Authoritative 4-seat plugin built on `../mahjong-core/index.mjs` (`createMahjongPlugin`).
 * Rules: 108 suited tiles (no honors/flowers), simultaneous secret Swap Three (optional)
 * & Ding Que (mandatory), no Chow, Pong/Kong/Rob-Kong, instant Kong payouts (刮风下雨)
 * & 呼叫转移, Bloody Battle continuation after Hu until 3 winners or wall exhaustion,
 * and end-of-wall 查花猪 / 查大叫 / 退税 zero-sum settlement.
 */

import {
  createMahjongPlugin,
  createSwapThreePhase,
  createDingQuePhase,
  MELD_TYPE,
  nextActiveSeat,
} from '../mahjong-core/index.mjs';

import {
  SICHUAN_RULE_VERSION,
  PUBLIC_OPTIONS,
  DEFAULT_SICHUAN_OPTIONS,
  SICHUAN_RULE_SUMMARY,
  resolveSichuanConfig,
  normalizeSichuanEvalConfig,
  hasVoidSuitTiles,
  countRoots,
  isTianHuContext,
  isDiHuContext,
  evaluateSichuanHand,
  findSichuanWaits,
  settleSichuanKong,
  settleSichuanWin,
  settleSichuanExhaustiveDraw,
  enrichSichuanLegalActions,
} from './rules.mjs';

import {
  BOT_CONTRACT,
  SICHUAN_EVALUATOR_VERSION,
  normalizeIntelligence,
  extractSichuanSignals,
  analyzeSichuanBotDecision,
  chooseSichuanBotAction,
  evaluateSichuanActions,
} from './bot.mjs';

function buildSeatResults(state, defaultOutcome, variantState) {
  const isDraw = state.settlement?.kind === 'exhaustive_draw';
  const breakdown = state.settlement?.breakdown || {};
  const huaZhuSet = new Set(breakdown.huaZhuSeats || []);
  const tenpaiSet = new Set(breakdown.tenpaiSeats || []);
  const tenpaiDetailMap = new Map(
    (breakdown.tenpaiDetails || []).map((d) => [d.seat, d]),
  );

  return state.players.map((p) => {
    const winIdx = state.handWinners.indexOf(p.seat);
    let status;
    let statusLabel;
    if (p.won) {
      status = 'won';
      statusLabel = `第${winIdx + 1}家胡牌`;
    } else if (isDraw) {
      if (huaZhuSet.has(p.seat)) {
        status = 'hua_zhu';
        statusLabel = '花猪';
      } else if (tenpaiSet.has(p.seat)) {
        status = 'tenpai';
        statusLabel = '有叫（查大叫）';
      } else {
        status = 'noten';
        statusLabel = '无叫';
      }
    } else {
      status = 'remaining';
      statusLabel = '未胡留场';
    }

    const tpDetail = tenpaiDetailMap.get(p.seat) || null;
    const kongNet = variantState.kongNetBySeat[p.seat] || 0;
    const winNet = variantState.winNetBySeat[p.seat] || 0;
    const drawNet = variantState.drawNetBySeat[p.seat] || 0;

    return {
      seat: p.seat,
      score: defaultOutcome.scores[p.seat],
      delta: p.score - (variantState.initialScores?.[p.seat] ?? state.config.initialScore),
      won: p.won,
      winOrder: winIdx >= 0 ? winIdx + 1 : null,
      voidSuit: p.voidSuit,
      kongNet,
      winNet,
      drawNet,
      status,
      statusLabel,
      winRecord: p.winRecord ? structuredClone(p.winRecord) : null,
      tenpaiCheck: tpDetail
        ? {
            waits: [...tpDetail.waits],
            bestFan: tpDetail.bestFan,
            cappedBestFan: tpDetail.cappedBestFan,
            bestWaitCode: tpDetail.bestWaitCode,
            callScore: tpDetail.callScore,
          }
        : null,
    };
  });
}

export const SICHUAN_RULESET = {
  id: 'mj-sichuan',
  title: '四川麻将 · 血战到底',
  version: SICHUAN_RULE_VERSION,
  evaluatorVersion: SICHUAN_EVALUATOR_VERSION,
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
  allowRobConcealedKong: false,
  allowRiichi: false,
  allowSevenPairs: true,
  strictSevenPairs: false,
  allowThirteenOrphans: false,
  multiWinMode: 'all',
  continueAfterWin: true,
  minWallForKong: 1,
  maxTableKongs: 27,
  ruleSummary: SICHUAN_RULE_SUMMARY,

  resolveConfig(options, base) {
    return resolveSichuanConfig(options, base);
  },

  setupPhases: [
    createSwapThreePhase({
      enabled: (state) => state.config.swapThree !== false,
    }),
    createDingQuePhase({
      enabled: () => true,
    }),
  ],

  hooks: {
    initVariantState({ state }) {
      return {
        initialScores: state.players.map((p) => p.score),
        kongLedger: [],
        pendingKong: null,
        kongNetBySeat: [0, 0, 0, 0],
        winNetBySeat: [0, 0, 0, 0],
        drawNetBySeat: [0, 0, 0, 0],
      };
    },

    validateWin(ctx) {
      if (hasVoidSuitTiles(ctx.handTiles, ctx.melds, ctx.player.voidSuit)) {
        return { ok: false, reason: '未打缺不可胡牌' };
      }

      if (ctx.winType === 'ron' && ctx.player.tempFuriten) {
        return { ok: false, reason: '同巡过手胡未解除，不可点炮胡牌' };
      }

      const pendingKong = ctx.variantState?.pendingKong;
      const isDianGangHua = Boolean(
        ctx.winType === 'tsumo' &&
          ctx.isAfterKongDraw &&
          pendingKong &&
          pendingKong.seat === ctx.seat &&
          pendingKong.kongType === MELD_TYPE.OPEN_KONG,
      );

      const evalRes = evaluateSichuanHand({
        handTiles: ctx.handTiles,
        melds: ctx.melds,
        structural: ctx.structural,
        winType: ctx.winType,
        config: ctx.config,
        isAfterKongDraw: ctx.isAfterKongDraw,
        isAfterKongDiscard: ctx.isAfterKongDiscard,
        isRobKong: ctx.isRobKong,
        isLastDraw: ctx.isLastDraw,
        isLastDiscard: ctx.isLastDiscard,
        isTianHu: isTianHuContext(ctx),
        isDiHu: isDiHuContext(ctx),
        isDianGangHua,
      });

      if (!evalRes) {
        return { ok: false, reason: '未构成合法四川麻将胡牌牌型' };
      }

      return { ok: true, details: evalRes };
    },

    canClaim(ctx) {
      if (ctx.claimType === 'chow') return false;
      const voidSuit = ctx.state.players[ctx.seat]?.voidSuit;
      if (voidSuit) {
        if (ctx.tile && ctx.tile.suit === voidSuit) return false;
        if (ctx.code && ctx.code[1] === voidSuit) return false;
      }
      return true;
    },

    filterDiscardTiles({ state, player, candidates }) {
      if (state.config.forceDiscardVoidFirst && player.voidSuit) {
        const voidTiles = candidates.filter((t) => t.suit === player.voidSuit);
        if (voidTiles.length > 0) return voidTiles;
      }
      return candidates;
    },

    onKong(ctx) {
      return settleSichuanKong(ctx);
    },

    onAfterDraw({ variantState }) {
      variantState.pendingKong = null;
    },

    onAfterDiscard({ variantState }) {
      variantState.pendingKong = null;
    },

    onAfterMeld({ variantState }) {
      variantState.pendingKong = null;
    },

    scoreWin(scoreCtx) {
      return settleSichuanWin(scoreCtx);
    },

    shouldContinueAfterWin({ activeCount }) {
      return activeCount >= 2;
    },

    nextTurnAfterWin({ state, winners, winType }) {
      const anchorSeat =
        winType === 'tsumo' ? winners[0].seat : winners[winners.length - 1].seat;
      return nextActiveSeat(state, anchorSeat);
    },

    settleExhaustiveDraw(ctx) {
      return settleSichuanExhaustiveDraw(ctx);
    },

    formatOutcome({ state, defaultOutcome, variantState }) {
      const deltas = state.players.map(
        (p, idx) => p.score - (variantState.initialScores?.[idx] ?? state.config.initialScore),
      );
      const seatResults = buildSeatResults(state, { ...defaultOutcome, deltas }, variantState);
      return {
        ...defaultOutcome,
        deltas,
        seatResults,
      };
    },

    augmentObservation(baseView, state) {
      const swapState = state.phaseState?.swap_three || null;
      const dqState = state.phaseState?.ding_que || null;
      return {
        sichuan: {
          options: {
            swapThree: state.config.swapThree,
            swapDirection: state.config.swapDirection,
            basePoints: state.config.basePoints,
            maxFan: state.config.maxFan,
            zimoBonusMode: state.config.zimoBonusMode,
            dianGangHuaMode: state.config.dianGangHuaMode,
            forceDiscardVoidFirst: state.config.forceDiscardVoidFirst,
            menQingZhongZhang: state.config.menQingZhongZhang,
            yaoJiuJiangDui: state.config.yaoJiuJiangDui,
            tianDiHu: state.config.tianDiHu,
          },
          swapPhase: swapState
            ? {
                direction: swapState.direction,
                directionLabel: swapState.directionLabel,
                completed: Boolean(swapState.completed),
                submittedCounts: state.players.map((p) => p.pendingSwapTiles.length),
              }
            : null,
          dingQuePhase: dqState
            ? {
                completed: Boolean(dqState.completed),
                revealed: Boolean(dqState.revealed),
                submittedSeats: state.players
                  .filter((p) => p.voidSuit !== null)
                  .map((p) => p.seat),
              }
            : null,
          activeSeatsCount: state.players.filter((p) => p.active).length,
          wonSeats: [...state.handWinners],
          kongNetBySeat: [...state.variantState.kongNetBySeat],
          kongLedger: state.variantState.kongLedger.map((entry) => ({
            id: entry.id,
            turnNumber: entry.turnNumber,
            seat: entry.seat,
            kongType: entry.kongType,
            fromSeat: entry.fromSeat,
            code: entry.code,
            netGain: entry.netGain,
            payers: entry.payers.map((x) => ({ ...x })),
            transferredTo: entry.transferredTo,
          })),
          winHistorySummary: state.winHistory.map((w) => ({
            turn: w.turn,
            winType: w.winType,
            fromSeat: w.fromSeat,
            winTileCode: w.winTile?.code || null,
            winners: [...w.winners],
            scoreDeltas: [...w.scoreDeltas],
            reason: w.reason,
          })),
        },
      };
    },
  },
};

const basePlugin = createMahjongPlugin(SICHUAN_RULESET);

const mjSichuanPlugin = {
  ...basePlugin,
  rulesVersion: SICHUAN_RULE_VERSION,
  evaluatorVersion: SICHUAN_EVALUATOR_VERSION,
  publicOptions: PUBLIC_OPTIONS,
  botContract: BOT_CONTRACT,

  legal(state, seat) {
    const baseActions = basePlugin.legal(state, seat);
    return enrichSichuanLegalActions(state, seat, baseActions);
  },

  bot(stateView, legalActions, level = 5) {
    return chooseSichuanBotAction(stateView, legalActions, level);
  },

  signals(stateView, legalActions = []) {
    return extractSichuanSignals(stateView, legalActions);
  },

  evaluate(stateView, legalActions = [], budget = {}) {
    return evaluateSichuanActions(stateView, legalActions, budget);
  },
};

export {
  SICHUAN_RULE_VERSION,
  SICHUAN_EVALUATOR_VERSION,
  PUBLIC_OPTIONS,
  DEFAULT_SICHUAN_OPTIONS,
  SICHUAN_RULE_SUMMARY,
  BOT_CONTRACT,
  normalizeSichuanEvalConfig,
  normalizeIntelligence,
  extractSichuanSignals,
  analyzeSichuanBotDecision,
  evaluateSichuanHand,
  findSichuanWaits,
  hasVoidSuitTiles,
  countRoots,
};

export default mjSichuanPlugin;
