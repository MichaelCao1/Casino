/**
 * Changsha Mahjong (`mj-changsha`) standalone four-seat Mahjong plugin.
 *
 * Built via `createMahjongPlugin` from `../mahjong-core/index.mjs` with
 * Changsha-specific setup phase (起手小胡), 258-pair / Big-Win exemptions,
 * Jiangjianghu custom shape, multi-Ron (一炮多响), bird-tile (扎鸟) scoring,
 * safe `publicOptions`, `botContract`, scalar signals, and intelligence-mapped Bot.
 */

import { createMahjongPlugin } from '../mahjong-core/index.mjs';

import {
  PUBLIC_OPTIONS,
  DEFAULT_CHANGSHA_OPTIONS,
  RULE_SUMMARY,
  OPENING_HU_LABELS,
  WIN_PATTERN_LABELS,
  resolveChangshaConfig,
  detectOpeningHuPatterns,
  computeOpeningHuSettlement,
  detectChangshaCustomShapes,
  evaluateChangshaWin,
  computeWinAndBirdSettlement,
} from './rules.mjs';

import { createOpeningHuPhase } from './phases.mjs';

import {
  CHANGSHA_EVALUATOR_VERSION,
  CHANGSHA_LEVEL_MIN,
  CHANGSHA_LEVEL_MAX,
  BOT_CONTRACT,
  SIGNAL_LABELS,
  ACTION_LABELS,
  resolveChangshaLevel,
  normalizeIntelligence,
  parseChangshaBotProfile,
  enrichChangshaLegalActions,
  extractChangshaSignals,
  chooseChangshaBotAction,
  evaluateChangshaActions,
} from './bot.mjs';

export const CHANGSHA_RULESET = {
  id: 'mj-changsha',
  title: '长沙麻将',
  version: '1.0.0',
  tileSet: '108',
  resolveTileSet() {
    // Strictly lock Changsha Mahjong to 108 suited tiles (no honors / no Red Dragon)
    return '108';
  },
  deadWallSize: 0,
  initialDoraCount: 0,
  kanDoraTiming: 'none',
  autoReplaceFlowers: false,
  initialScore: 0,

  allowChow: true,
  allowPong: true,
  allowOpenKong: true,
  allowConcealedKong: true,
  allowAddedKong: true,
  allowRon: true,
  allowTsumo: true,
  allowRobKong: true,
  allowRobConcealedKong: false,
  allowRiichi: false,
  multiWinMode: 'all',
  continueAfterWin: false,
  minWallForKong: 1,
  maxTableKongs: 16,
  forbidKuikae: false,

  allowSevenPairs: false, // Evaluated in hooks.customWinShapes via detectSevenPairs
  strictSevenPairs: false,
  allowThirteenOrphans: false,
  require258Pair: false, // Conditionally enforced in hooks.validateWin (Pinghu only)
  wildTileCodes: [],

  ruleSummary: RULE_SUMMARY,
  publicOptions: [...PUBLIC_OPTIONS],
  botContract: BOT_CONTRACT,
  resolveConfig: resolveChangshaConfig,
  setupPhases: [createOpeningHuPhase()],

  hooks: {
    initVariantState() {
      return {
        openingHuClaims: [],
        openingHuDeltas: [0, 0, 0, 0],
        finalWinBaseDeltas: [0, 0, 0, 0],
        finalBirdDeltas: [0, 0, 0, 0],
        birds: [],
        birdAnchorSeat: null,
        birdSource: null,
      };
    },

    customWinShapes(ctx) {
      return detectChangshaCustomShapes(ctx);
    },

    validateWin(ctx) {
      return evaluateChangshaWin(ctx);
    },

    scoreWin(ctx) {
      const res = computeWinAndBirdSettlement(ctx);
      ctx.variantState.finalWinBaseDeltas = [...res.breakdown.baseDeltas];
      ctx.variantState.finalBirdDeltas = [...res.breakdown.birdDeltas];
      ctx.variantState.birds = structuredClone(res.breakdown.birds);
      ctx.variantState.birdAnchorSeat = res.breakdown.birdAnchorSeat;
      ctx.variantState.birdSource = res.breakdown.birdSource;
      return res;
    },

    settleExhaustiveDraw({ state, tenpaiBySeat, variantState }) {
      const tenpaiSeats = tenpaiBySeat.filter((t) => t.isTenpai).map((t) => t.seat);
      const hasOpeningClaims = variantState.openingHuClaims.length > 0;
      return {
        scoreDeltas: [0, 0, 0, 0],
        reason: hasOpeningClaims
          ? '荒牌流局（保留起手小胡结算分数）'
          : '荒牌流局',
        winners: [],
        breakdown: {
          tenpaiSeats,
          openingHuClaims: structuredClone(variantState.openingHuClaims),
          openingHuDeltas: [...variantState.openingHuDeltas],
          dealer: state.dealer,
        },
      };
    },

    formatOutcome({ state, defaultOutcome, variantState }) {
      const winnerBreakdownBySeat = new Map();
      const winList = state.settlement?.breakdown?.winners || [];
      for (const w of winList) {
        winnerBreakdownBySeat.set(w.seat, w);
      }

      const seatResults = state.players.map((p) => {
        const seat = p.seat;
        const winInfo = winnerBreakdownBySeat.get(seat) || null;
        const openingClaimsForSeat = variantState.openingHuClaims.filter(
          (c) => c.seat === seat,
        );
        return {
          seat,
          isDealer: seat === state.dealer,
          isWinner: defaultOutcome.winners.includes(seat),
          score: p.score,
          delta: p.score - state.config.initialScore,
          openingHuDelta: variantState.openingHuDeltas[seat] || 0,
          winBaseDelta: variantState.finalWinBaseDeltas[seat] || 0,
          birdDelta: variantState.finalBirdDeltas[seat] || 0,
          openingHuPatterns: openingClaimsForSeat.flatMap((c) => c.patterns),
          openingHuLabels: openingClaimsForSeat.flatMap((c) => c.patternLabels),
          isBigWin: Boolean(winInfo?.isBigWin),
          bigWinUnits: winInfo?.bigWinUnits || 0,
          winPatterns: winInfo ? [...winInfo.patterns] : [],
          winPatternLabels: winInfo ? [...winInfo.patternLabels] : [],
        };
      });

      return {
        ...defaultOutcome,
        seatResults,
        changsha: {
          dealer: state.dealer,
          openingHuClaims: structuredClone(variantState.openingHuClaims),
          openingHuDeltas: [...variantState.openingHuDeltas],
          birds: structuredClone(variantState.birds),
          birdAnchorSeat: variantState.birdAnchorSeat,
          birdSource: variantState.birdSource,
          birdRule: state.config.birdRule,
          birdMode: state.config.birdMode,
          birdCount: state.config.birdCount,
          multiWinMode: state.config.multiWinMode,
        },
      };
    },

    augmentObservation(baseView, state, seat) {
      const isEnded = state.phase === 'ended';
      const isOpeningPhase =
        state.phase === 'setup' && state.setupPhaseId === 'opening_hu';
      const selfEligible =
        seat !== null && isOpeningPhase && state.phaseState.opening_hu?.eligibleBySeat?.[seat]
          ? structuredClone(state.phaseState.opening_hu.eligibleBySeat[seat])
          : null;

      const changsha = {
        config: {
          enableOpeningHu: Boolean(state.config.enableOpeningHu),
          birdCount: state.config.birdCount,
          birdMode: state.config.birdMode,
          birdRule: state.config.birdRule,
          multiWinMode: state.config.multiWinMode,
          basePoint: state.config.basePoint,
          enableHaiDi: Boolean(state.config.enableHaiDi),
          enablePassWinLock: Boolean(state.config.enablePassWinLock),
        },
        openingHuClaims: state.variantState.openingHuClaims.map((c) => ({
          seat: c.seat,
          patterns: [...c.patterns],
          patternLabels: [...c.patternLabels],
          units: c.units,
          scoreDeltas: [...c.scoreDeltas],
          continuesPlay: true,
        })),
        openingHuDeltas: [...state.variantState.openingHuDeltas],
        selfOpeningHuEligible: selfEligible,
        isHaiDiZone: state.wall.liveWall.length <= 4,
        birds: isEnded ? structuredClone(state.variantState.birds) : [],
        birdAnchorSeat: isEnded ? state.variantState.birdAnchorSeat : null,
        birdSource: isEnded ? state.variantState.birdSource : null,
      };

      const message = isOpeningPhase
        ? selfEligible
          ? `起手小胡阶段：您可申报 ${selfEligible.patternLabels.join('、')}（得分后继续行牌）`
          : '起手小胡阶段：等待符合起手胡条件的玩家表态后继续行牌'
        : baseView.message;

      return {
        changsha,
        message,
      };
    },
  },
};

const basePlugin = createMahjongPlugin(CHANGSHA_RULESET);

const changshaPlugin = {
  ...basePlugin,
  publicOptions: [...PUBLIC_OPTIONS],
  botContract: {
    signals: [...BOT_CONTRACT.signals],
    actions: [...BOT_CONTRACT.actions],
    signalLabels: { ...BOT_CONTRACT.signalLabels },
    actionLabels: { ...BOT_CONTRACT.actionLabels },
  },

  legal(state, seat) {
    const baseActions = basePlugin.legal(state, seat);
    return enrichChangshaLegalActions(state, seat, baseActions);
  },

  signals(stateView, legalActions = []) {
    return extractChangshaSignals(stateView, legalActions);
  },

  bot(stateView, legalActions, level = 5) {
    return chooseChangshaBotAction(stateView, legalActions, level);
  },

  evaluate(stateView, legalActions = [], budget = {}) {
    return evaluateChangshaActions(stateView, legalActions, budget);
  },
};

export {
  PUBLIC_OPTIONS,
  DEFAULT_CHANGSHA_OPTIONS,
  RULE_SUMMARY,
  OPENING_HU_LABELS,
  WIN_PATTERN_LABELS,
  CHANGSHA_EVALUATOR_VERSION,
  CHANGSHA_LEVEL_MIN,
  CHANGSHA_LEVEL_MAX,
  BOT_CONTRACT,
  SIGNAL_LABELS,
  ACTION_LABELS,
  resolveChangshaConfig,
  detectOpeningHuPatterns,
  computeOpeningHuSettlement,
  detectChangshaCustomShapes,
  evaluateChangshaWin,
  computeWinAndBirdSettlement,
  resolveChangshaLevel,
  normalizeIntelligence,
  parseChangshaBotProfile,
  extractChangshaSignals,
  chooseChangshaBotAction,
  evaluateChangshaActions,
};

export default changshaPlugin;
