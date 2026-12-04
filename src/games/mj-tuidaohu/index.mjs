/**
 * 山西太原推倒胡（`mj-tuidaohu`）独立四人麻将游戏插件入口。
 *
 * 基于 `../mahjong-core/index.mjs` 的 `createMahjongPlugin` 构建权威状态机，
 * 并在本独立变体目录内提供：
 * - 山西太原推倒胡（大唐经典 136 张带风 / 可选 108 张无风）完整规则钩子与逐席零和结算
 * - 面向 UI 与参数守卫的 `publicOptions` 安全桌规白名单（严禁暴露 wallSpec/seed/deal）
 * - 与真实 `signals()` 100% 键对齐的 `botContract`、动作 metadata、整数 `1..10` 单调档位 Bot 与带独立版本标识的未校准估值器
 */

import { createMahjongPlugin } from '../mahjong-core/index.mjs';

import {
  GAME_ID,
  GAME_TITLE,
  GAME_VERSION,
  REGION_NAME,
  PUBLIC_OPTIONS,
  DEFAULT_TUIDAOHU_OPTIONS,
  PATTERN_MULTIPLIERS,
  KONG_PAYOUTS,
  resolveTuidaohuConfig,
  buildRuleSummary,
  evaluateTuidaohuHand,
  validateTuidaohuWin,
  computeKongDeltas,
  computeKongTotals,
  scoreTuidaohuWin,
  settleTuidaohuDraw,
  buildTuidaohuOutcome,
} from './rules.mjs';

import {
  BOT_CONTRACT,
  MIN_BOT_LEVEL,
  MAX_BOT_LEVEL,
  DEFAULT_BOT_LEVEL,
  DEFAULT_EVALUATE_LEVEL,
  EVALUATOR_VERSION,
  BOT_PRESET_LEVELS,
  normalizeTuidaohuBotProfile,
  extractTuidaohuSignals,
  annotateTuidaohuLegalActions,
  chooseTuidaohuBotAction,
  evaluateTuidaohuActions,
} from './bot.mjs';

export const TUIDAOHU_RULESET = {
  id: GAME_ID,
  title: GAME_TITLE,
  version: GAME_VERSION,
  tileSet: '136',
  deadWallSize: 0,
  initialDoraCount: 0,
  kanDoraTiming: 'none',
  autoReplaceFlowers: false,
  hideConcealedKongTiles: false,
  initialScore: 0,

  allowChow: false,
  allowPong: true,
  allowOpenKong: true,
  allowConcealedKong: true,
  allowAddedKong: true,
  allowTsumo: true,
  allowRon: true,
  allowRobKong: true,
  allowRobConcealedKong: false,
  allowRiichi: false,
  forbidKuikae: false,
  continueAfterWin: false,
  multiWinMode: 'all',
  minWallForKong: 1,
  maxTableKongs: 16,

  allowSevenPairs: true,
  strictSevenPairs: false,
  allowThirteenOrphans: true,
  require258Pair: false,
  wildTileCodes: [],

  publicOptions: [...PUBLIC_OPTIONS],
  botContract: BOT_CONTRACT,
  ruleSummary: buildRuleSummary(DEFAULT_TUIDAOHU_OPTIONS),

  resolveConfig(options, base) {
    return resolveTuidaohuConfig(options, base);
  },

  resolveTileSet(_options, config) {
    return config.withWindTiles ? '136' : '108';
  },

  hooks: {
    initVariantState() {
      return {
        kongLedger: [],
        kongRefundDeltas: [0, 0, 0, 0],
        winDeltas: [0, 0, 0, 0],
        winnerBreakdowns: [],
      };
    },

    validateWin(ctx) {
      return validateTuidaohuWin(ctx);
    },

    onKong(ctx) {
      const { state, seat, kongType, code, fromSeat, variantState } = ctx;
      const basePoint = state.config.basePoint || 1;
      const res = computeKongDeltas(kongType, seat, fromSeat, basePoint);
      variantState.kongLedger.push({
        turn: state.turnNumber,
        seat,
        fromSeat,
        kongType,
        code,
        deltas: [...res.deltas],
        refunded: false,
      });
      return { scoreDeltas: res.deltas };
    },

    scoreWin(ctx) {
      return scoreTuidaohuWin(ctx);
    },

    settleExhaustiveDraw(ctx) {
      return settleTuidaohuDraw(ctx);
    },

    formatOutcome(ctx) {
      return buildTuidaohuOutcome(ctx);
    },

    augmentObservation(_baseView, state, seat) {
      const kongLedger = Array.isArray(state.variantState?.kongLedger)
        ? state.variantState.kongLedger
        : [];
      const kongTotals = computeKongTotals(kongLedger);
      const refundDeltas = Array.isArray(state.variantState?.kongRefundDeltas)
        ? state.variantState.kongRefundDeltas
        : [0, 0, 0, 0];
      const effectiveKongTotals = [0, 1, 2, 3].map(
        (s) => kongTotals[s] + (refundDeltas[s] || 0),
      );

      return {
        ruleSummary: buildRuleSummary(state.config),
        tuidaohu: {
          region: REGION_NAME,
          winSource: state.config.winSource,
          dianpaoPayMode: state.config.dianpaoPayMode,
          withWindTiles: Boolean(state.config.withWindTiles),
          allowRobKong: Boolean(state.config.allowRobKong),
          multiWinMode: state.config.multiWinMode,
          dealerDouble: Boolean(state.config.dealerDouble),
          kongRefundOnDraw: Boolean(state.config.kongRefundOnDraw),
          basePoint: state.config.basePoint,
          kongCount: kongLedger.length,
          kongTotals: effectiveKongTotals,
          kongLedgerSummary: kongLedger.map((entry) => ({
            turn: entry.turn,
            seat: entry.seat,
            fromSeat: entry.fromSeat,
            kongType: entry.kongType,
            code: entry.code,
            deltas: [...entry.deltas],
            refunded: Boolean(entry.refunded),
          })),
          viewerPassLocked: Number.isInteger(seat)
            ? Boolean(state.players[seat]?.tempFuriten)
            : false,
        },
      };
    },
  },
};

const basePlugin = createMahjongPlugin(TUIDAOHU_RULESET);

const mjTuidaohuPlugin = {
  id: basePlugin.id,
  title: basePlugin.title,
  version: basePlugin.version,
  evaluatorVersion: EVALUATOR_VERSION,
  minSeats: basePlugin.minSeats,
  maxSeats: basePlugin.maxSeats,
  ruleSummary: basePlugin.ruleSummary,
  publicOptions: [...PUBLIC_OPTIONS],
  botContract: {
    signals: [...BOT_CONTRACT.signals],
    actions: [...BOT_CONTRACT.actions],
    signalLabels: { ...BOT_CONTRACT.signalLabels },
    actionLabels: { ...BOT_CONTRACT.actionLabels },
  },

  create(params) {
    return basePlugin.create(params);
  },

  observe(state, seat) {
    return basePlugin.observe(state, seat);
  },

  actors(state) {
    return basePlugin.actors(state);
  },

  legal(state, seat) {
    const rawActions = basePlugin.legal(state, seat);
    return annotateTuidaohuLegalActions(state, seat, rawActions, basePlugin.observe);
  },

  apply(state, seat, actionId) {
    return basePlugin.apply(state, seat, actionId);
  },

  outcome(state) {
    return basePlugin.outcome(state);
  },

  bot(stateView, legalActions, level = DEFAULT_BOT_LEVEL) {
    return chooseTuidaohuBotAction(stateView, legalActions, level);
  },

  signals(stateView, legalActions = []) {
    return extractTuidaohuSignals(stateView, legalActions);
  },

  evaluate(stateView, legalActions = [], budget = {}) {
    return evaluateTuidaohuActions(stateView, legalActions, budget);
  },
};

export {
  GAME_ID,
  GAME_TITLE,
  GAME_VERSION,
  PUBLIC_OPTIONS,
  DEFAULT_TUIDAOHU_OPTIONS,
  PATTERN_MULTIPLIERS,
  KONG_PAYOUTS,
  BOT_CONTRACT,
  MIN_BOT_LEVEL,
  MAX_BOT_LEVEL,
  DEFAULT_BOT_LEVEL,
  DEFAULT_EVALUATE_LEVEL,
  EVALUATOR_VERSION,
  BOT_PRESET_LEVELS,
  buildRuleSummary,
  evaluateTuidaohuHand,
  normalizeTuidaohuBotProfile,
};

export default mjTuidaohuPlugin;
