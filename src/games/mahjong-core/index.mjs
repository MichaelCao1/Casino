/**
 * Common four-seat Mahjong authoritative engine toolkit (`mahjong-core`).
 *
 * This module is a shared rule-engine toolkit and factory — NOT a standalone
 * playable Mahjong variant. Each of the six requested rulesets (`mj-riichi`,
 * `mj-sichuan`, `mj-guangdong`, `mj-tuidaohu`, `mj-hunan`, `mj-changsha`) must
 * construct its own independent plugin via `createMahjongPlugin(ruleset)` with
 * its own tile set, phases, validation, scoring, settlement, rulebook, and
 * golden fixtures.
 */

import {
  createMahjongEngine,
  validateRuleset,
  resolveMatchConfig,
  DEFAULT_RULESET_CONFIG,
  PHASE,
  ACTION_TYPE,
  MELD_TYPE,
  CLAIM_PRIORITY,
  getPlayerConcealedTiles,
  isPlayerFuriten,
  nextActiveSeat,
  seatDistance,
} from './engine.mjs';

import {
  MAHJONG_EVALUATOR_VERSION,
  resolveMahjongEvaluatorVersion,
  chooseMahjongBotAction,
  extractMahjongSignals,
  evaluateMahjongActions,
} from './bot.mjs';

export {
  SUITS,
  PLAYABLE_SUITS,
  TILE_CODES_34,
  TILE_CODE_TO_INDEX,
  FLOWER_CODES,
  ORPHAN_CODES,
  ORPHAN_INDICES,
  TILE_SET_PRESETS,
  WIND_CODES,
  WIND_NAMES,
  parseTileCode,
  tileCodeToIndex,
  indexToTileCode,
  formatTileLabel,
  isSuitTile,
  isHonorTile,
  isWindTile,
  isDragonTile,
  isFlowerTile,
  isTerminalTile,
  isTerminalOrHonor,
  isSimpleTile,
  is258Tile,
  nextDoraCode,
  compareTiles,
  sortTiles,
  buildTileDeck,
  createSeededRng,
  normalizeRng,
  buildWall,
  collectAllTileIds,
  auditTileConservation,
} from './tiles.mjs';

export {
  countTiles34,
  decomposeStandardHand,
  detectSevenPairs,
  detectThirteenOrphans,
  classifyWait,
  checkWin,
  findWaits,
  findTenpaiDiscards,
  estimateShanten,
  countVisibleTiles,
  calculateUkeire,
} from './hand.mjs';

export {
  createSwapThreePhase,
  createDingQuePhase,
  getActiveSetupPhase,
  advanceSetupPhases,
} from './phases.mjs';

export {
  observeState,
  assertNoInformationLeak,
} from './observation.mjs';

export {
  PHASE,
  ACTION_TYPE,
  MELD_TYPE,
  CLAIM_PRIORITY,
  DEFAULT_RULESET_CONFIG,
  validateRuleset,
  resolveMatchConfig,
  getPlayerConcealedTiles,
  isPlayerFuriten,
  nextActiveSeat,
  seatDistance,
  createMahjongEngine,
  MAHJONG_EVALUATOR_VERSION,
  resolveMahjongEvaluatorVersion,
  chooseMahjongBotAction,
  extractMahjongSignals,
  evaluateMahjongActions,
};

export const CORE_TOOLKIT_VERSION = '1.0.0';

/**
 * The six independent Mahjong plugin IDs this factory is designed to serve.
 */
export const SUPPORTED_VARIANTS = Object.freeze([
  'mj-riichi',
  'mj-sichuan',
  'mj-guangdong',
  'mj-tuidaohu',
  'mj-hunan',
  'mj-changsha',
]);

/**
 * Creates a full CONTRACT.md-compliant four-seat Mahjong game plugin from an
 * explicit variant ruleset descriptor.
 *
 * @param {object} ruleset - Independent variant specification (see README.md).
 * @returns {object} Game plugin ready to be exported as `export default`.
 */
export function createMahjongPlugin(ruleset) {
  validateRuleset(ruleset);
  const engine = createMahjongEngine(ruleset);
  const evaluatorVersion = resolveMahjongEvaluatorVersion(ruleset);

  return {
    id: ruleset.id,
    title: ruleset.title,
    version: ruleset.version || '1.0.0',
    evaluatorVersion,
    minSeats: 4,
    maxSeats: 4,
    ruleSummary: ruleset.ruleSummary ? structuredClone(ruleset.ruleSummary) : {},

    create({ seats = 4, rng, options = {} } = {}) {
      return engine.create({ seats, rng, options });
    },

    observe(state, seat) {
      return engine.observe(state, seat);
    },

    actors(state) {
      return engine.actors(state);
    },

    legal(state, seat) {
      return engine.legal(state, seat);
    },

    apply(state, seat, actionId) {
      return engine.apply(state, seat, actionId);
    },

    outcome(state) {
      return engine.outcome(state);
    },

    bot(stateView, legalActions, level = 'normal') {
      return chooseMahjongBotAction(stateView, legalActions, level, ruleset);
    },

    signals(stateView, legalActions) {
      return extractMahjongSignals(stateView, legalActions, ruleset);
    },

    evaluate(stateView, legalActions, budget = {}) {
      return evaluateMahjongActions(stateView, legalActions, budget, ruleset);
    },
  };
}
