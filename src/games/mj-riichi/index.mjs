/**
 * Standalone four-seat Riichi Mahjong plugin (`mj-riichi`) aligned with
 * World Riichi Championship (WRC) 2025 single-hand core table rules
 * (WRC Rules 2025 PDF Pages 5–6; see README.md for single-hand scope & known differences).
 *
 * Built atop `createMahjongPlugin` from `../mahjong-core/index.mjs` with all
 * variant-specific scoring, hooks, metadata, signals, botContract, integer 1..10
 * monotonic Bot, and versioned action evaluator encapsulated inside `src/games/mj-riichi/`.
 */

import { createMahjongPlugin } from '../mahjong-core/index.mjs';
import {
  RIICHI_RULESET_SPEC,
  PUBLIC_OPTIONS,
  RULE_SUMMARY,
  RIICHI_NO_MIN_SCORE,
} from './ruleset.mjs';
import {
  RIICHI_EVALUATOR_VERSION,
  RIICHI_BOT_MIN_LEVEL,
  RIICHI_BOT_MAX_LEVEL,
  RIICHI_BOT_LEVEL_TABLE,
  RIICHI_BOT_CONTRACT,
  RIICHI_SIGNAL_LABELS,
  RIICHI_ACTION_LABELS,
  normalizeRiichiBotProfile,
  enrichRiichiLegalActions,
  extractRiichiSignals,
  chooseRiichiBotAction,
  evaluateRiichiActions,
} from './bot.mjs';
import {
  YAKU_CATALOG,
  evaluateRiichiHand,
  calculateBasePoints,
  calculatePayments,
  countHandDora,
  isRiichiAnkanStructurePreserved,
  getActivePaoObligations,
} from './scoring.mjs';

const basePlugin = createMahjongPlugin(RIICHI_RULESET_SPEC);

const mjRiichiPlugin = {
  id: basePlugin.id,
  title: basePlugin.title,
  version: basePlugin.version,
  evaluatorVersion: RIICHI_EVALUATOR_VERSION,
  minSeats: basePlugin.minSeats,
  maxSeats: basePlugin.maxSeats,
  publicOptions: [...PUBLIC_OPTIONS],
  botContract: {
    signals: [...RIICHI_BOT_CONTRACT.signals],
    actions: [...RIICHI_BOT_CONTRACT.actions],
    signalLabels: { ...RIICHI_BOT_CONTRACT.signalLabels },
    actionLabels: { ...RIICHI_BOT_CONTRACT.actionLabels },
    levelRange: { ...RIICHI_BOT_CONTRACT.levelRange },
    evaluatorVersion: RIICHI_BOT_CONTRACT.evaluatorVersion,
  },
  ruleSummary: structuredClone(RULE_SUMMARY),

  create(params = {}) {
    return basePlugin.create(params);
  },

  observe(state, seat) {
    return basePlugin.observe(state, seat);
  },

  actors(state) {
    return basePlugin.actors(state);
  },

  legal(state, seat) {
    const baseActions = basePlugin.legal(state, seat);
    return enrichRiichiLegalActions(state, seat, baseActions);
  },

  apply(state, seat, actionId) {
    return basePlugin.apply(state, seat, actionId);
  },

  outcome(state) {
    return basePlugin.outcome(state);
  },

  bot(stateView, legalActions, level = 5) {
    return chooseRiichiBotAction(stateView, legalActions, level);
  },

  signals(stateView, legalActions = []) {
    return extractRiichiSignals(stateView, legalActions);
  },

  evaluate(stateView, legalActions = [], budget = {}) {
    return evaluateRiichiActions(stateView, legalActions, budget);
  },
};

export {
  PUBLIC_OPTIONS,
  RULE_SUMMARY,
  RIICHI_NO_MIN_SCORE,
  RIICHI_EVALUATOR_VERSION,
  RIICHI_BOT_MIN_LEVEL,
  RIICHI_BOT_MAX_LEVEL,
  RIICHI_BOT_LEVEL_TABLE,
  RIICHI_BOT_CONTRACT,
  RIICHI_SIGNAL_LABELS,
  RIICHI_ACTION_LABELS,
  YAKU_CATALOG,
  normalizeRiichiBotProfile,
  extractRiichiSignals,
  chooseRiichiBotAction,
  evaluateRiichiActions,
  evaluateRiichiHand,
  calculateBasePoints,
  calculatePayments,
  countHandDora,
  isRiichiAnkanStructurePreserved,
  getActivePaoObligations,
};

export default mjRiichiPlugin;
