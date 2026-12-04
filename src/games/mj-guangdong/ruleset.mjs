/**
 * 广东麻将 · 广州鸡平胡（mj-guangdong）完整规则包定义。
 *
 * 通过 `mahjong-core` 的显式钩子实现独立的地方规则，绝不修改核心库。
 */

import {
  DEFAULT_GUANGDONG_OPTIONS,
  FAN_TABLE,
  PUBLIC_OPTIONS,
  resolveGuangdongConfig,
  validateGuangdongWin,
  calculateKongScoreDeltas,
  calculateGuangdongSettlement,
} from './scoring.mjs';
import { GUANGDONG_EVALUATOR_VERSION } from './bot.mjs';

export const GUANGDONG_RULE_SUMMARY = Object.freeze({
  variantId: 'mj-guangdong',
  variantName: '广州鸡平胡（竞技桌规）',
  regionNotice: '基于广州/珠三角鸡平胡体系的具名比赛桌规，不代表广东全省统一民间规则',
  seats: 4,
  deckSize: 136,
  flowerTiles: false,
  redFives: false,
  wildTiles: false,
  allowChow: true,
  allowPong: true,
  allowKong: true,
  allowRon: true,
  allowTsumo: true,
  allowRobKong: true,
  allowRobConcealedKong: false,
  allowSevenPairsDefault: DEFAULT_GUANGDONG_OPTIONS.allowSevenPairs,
  allowThirteenOrphans: true,
  defaultMinFan: DEFAULT_GUANGDONG_OPTIONS.minFan,
  defaultMaxFan: DEFAULT_GUANGDONG_OPTIONS.maxFan,
  defaultBaseUnit: DEFAULT_GUANGDONG_OPTIONS.baseUnit,
  defaultMultiWinMode: DEFAULT_GUANGDONG_OPTIONS.multiWinMode,
  passedWinRule: '同巡过水不胡（仅锁点炮与抢杠，摸牌或鸣牌后解除；无日麻舍牌振听）',
  kongPayoutRule: '明杠点杠者付3×底分、补杠三家各付1×底分、暗杠三家各付2×底分；黄庄不黄杠',
  winPayoutRule: '单家基数=底分×2^封顶番；点炮出铳由放铳者独付2×基数，自摸三家各付1×基数；抢杠胡与明杠杠上开花由责任者包付3×基数',
  exhaustiveDrawRule: '荒牌流局不查叫、不查花猪，保留已结算杠分（黄庄不黄杠）',
  publicOptions: [...PUBLIC_OPTIONS],
  fanTable: FAN_TABLE.map((entry) => ({ ...entry })),
});

export const guangdongRuleset = {
  id: 'mj-guangdong',
  title: '广东麻将 · 广州鸡平胡',
  version: '1.0.0',
  evaluatorVersion: GUANGDONG_EVALUATOR_VERSION,
  tileSet: '136',
  deadWallSize: 0,
  initialDoraCount: 0,
  kanDoraTiming: 'none',
  autoReplaceFlowers: false,
  hideConcealedKongTiles: false,
  initialScore: 0,
  defaultDealer: 0,
  roundWind: DEFAULT_GUANGDONG_OPTIONS.roundWind,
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
  multiWinMode: DEFAULT_GUANGDONG_OPTIONS.multiWinMode,
  continueAfterWin: false,
  minWallForKong: 1,
  maxTableKongs: 16,
  forbidKuikae: false,
  allowSevenPairs: DEFAULT_GUANGDONG_OPTIONS.allowSevenPairs,
  strictSevenPairs: false,
  allowThirteenOrphans: true,
  require258Pair: false,
  wildTileCodes: [],
  ruleSummary: GUANGDONG_RULE_SUMMARY,

  resolveConfig(options, base) {
    return resolveGuangdongConfig(options, base);
  },

  resolveTileSet() {
    // 广州鸡平胡严格固定为 136 张无花牌集，禁止通过 options.tileSet 越权替换
    return '136';
  },

  hooks: {
    initVariantState({ state }) {
      return {
        initialScores: state.players.map((p) => p.score),
        kongRecords: [],
        kongTotals: [0, 0, 0, 0],
        lastKong: null,
      };
    },

    validateWin(ctx) {
      return validateGuangdongWin(ctx);
    },

    onKong({ state, seat, kongType, code, fromSeat, variantState }) {
      const scoreDeltas = calculateKongScoreDeltas({
        seat,
        kongType,
        fromSeat,
        config: state.config,
      });

      for (let s = 0; s < 4; s += 1) {
        variantState.kongTotals[s] += scoreDeltas[s];
      }

      variantState.kongRecords.push({
        turn: state.turnNumber,
        seat,
        fromSeat,
        kongType,
        code,
        scoreDeltas: [...scoreDeltas],
      });

      variantState.lastKong = {
        turn: state.turnNumber,
        seat,
        fromSeat,
        kongType,
        code,
      };

      return { scoreDeltas };
    },

    onAfterDraw({ variantState }) {
      variantState.lastKong = null;
    },

    onAfterDiscard({ variantState }) {
      variantState.lastKong = null;
    },

    onAfterMeld({ variantState }) {
      variantState.lastKong = null;
    },

    scoreWin(scoreCtx) {
      return calculateGuangdongSettlement(scoreCtx);
    },

    settleExhaustiveDraw({ state, tenpaiBySeat, variantState }) {
      const tenpaiSeats = tenpaiBySeat.filter((t) => t.isTenpai).map((t) => t.seat);
      const hasKongs = variantState.kongRecords.length > 0;
      return {
        scoreDeltas: [0, 0, 0, 0],
        winners: [],
        reason: hasKongs
          ? '荒牌流局（黄庄不黄杠，已结算杠分保留）'
          : '荒牌流局（黄庄）',
        breakdown: {
          variant: 'mj-guangdong',
          ruleTitle: '广州鸡平胡',
          tenpaiSeats,
          kongTotals: [...variantState.kongTotals],
          kongRecords: variantState.kongRecords.map((r) => ({
            ...r,
            scoreDeltas: [...r.scoreDeltas],
          })),
        },
      };
    },

    formatOutcome({ state, defaultOutcome, variantState }) {
      const initialScores = Array.isArray(variantState?.initialScores)
        ? variantState.initialScores
        : [
            state.config.initialScore,
            state.config.initialScore,
            state.config.initialScore,
            state.config.initialScore,
          ];
      const kongTotals = Array.isArray(variantState?.kongTotals)
        ? variantState.kongTotals
        : [0, 0, 0, 0];

      const isWin = state.settlement?.kind === 'win';
      const winDeltas = isWin
        ? state.settlement.scoreDeltas || [0, 0, 0, 0]
        : [0, 0, 0, 0];
      const winBreakdowns = isWin
        ? state.settlement.breakdown?.winners || []
        : [];

      const deltas = state.players.map((p, idx) => p.score - initialScores[idx]);
      const seatResults = state.players.map((p, idx) => {
        const wb = winBreakdowns.find((b) => b.seat === p.seat) || null;
        const isBaoPayer = winBreakdowns.some((b) => b.isBaoPai && b.baoSeat === p.seat);
        const isDiscarder =
          isWin && state.settlement.winType === 'ron' && state.settlement.fromSeat === p.seat;

        let role = 'neutral';
        if (!isWin) {
          role = 'draw';
        } else if (wb) {
          role = 'winner';
        } else if (isBaoPayer) {
          role = 'bao_payer';
        } else if (isDiscarder) {
          role = 'discarder';
        } else if (winDeltas[idx] < 0) {
          role = 'payer';
        }

        return {
          seat: p.seat,
          seatWind: p.seatWind,
          won: p.won,
          score: p.score,
          delta: deltas[idx],
          winDelta: winDeltas[idx],
          kongDelta: kongTotals[idx],
          rawFan: wb ? wb.rawFan : null,
          cappedFan: wb ? wb.cappedFan : null,
          capped: wb ? wb.capped : false,
          fans: wb ? wb.fans.map((f) => ({ ...f })) : [],
          payoutMode: wb ? wb.payoutMode : null,
          role,
        };
      });

      return {
        ...defaultOutcome,
        deltas,
        seatResults,
      };
    },

    augmentObservation(baseView, state, seat) {
      const vs = state.variantState || {
        kongRecords: [],
        kongTotals: [0, 0, 0, 0],
        lastKong: null,
      };
      const viewerPassedWinLocked =
        seat !== null && state.players[seat]
          ? Boolean(
              state.players[seat].tempFuriten ||
                state.players[seat].passedWinTiles.length > 0,
            )
          : false;

      return {
        guangdong: {
          variantName: '广州鸡平胡',
          minFan: state.config.minFan,
          maxFan: state.config.maxFan,
          baseUnit: state.config.baseUnit,
          kongScoreEnabled: state.config.kongScoreEnabled,
          allowSevenPairs: state.config.allowSevenPairs,
          multiWinMode: state.config.multiWinMode,
          flowerTiles: false,
          kongTotals: [...vs.kongTotals],
          kongRecords: vs.kongRecords.map((r) => ({
            turn: r.turn,
            seat: r.seat,
            fromSeat: r.fromSeat,
            kongType: r.kongType,
            code: r.code,
            scoreDeltas: [...r.scoreDeltas],
          })),
          lastKongPublic: vs.lastKong
            ? {
                seat: vs.lastKong.seat,
                fromSeat: vs.lastKong.fromSeat,
                kongType: vs.lastKong.kongType,
              }
            : null,
          viewerPassedWinLocked,
        },
      };
    },
  },
};
