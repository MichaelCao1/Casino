/**
 * 广东麻将 · 广州鸡平胡（`mj-guangdong`）权威游戏插件入口。
 *
 * 引用 `../mahjong-core/index.mjs` 的 `createMahjongPlugin` 构造独立四人可玩适配器，
 * 并附带安全桌规白名单 `publicOptions`、正式 `botContract`、广式动作元数据、
 * 可见标量信号与数值 `intelligence` Bot。
 */

import { createMahjongPlugin } from '../mahjong-core/index.mjs';
import {
  PUBLIC_OPTIONS,
  DEFAULT_GUANGDONG_OPTIONS,
  FAN_TABLE,
  evaluateGuangdongHand,
  validateGuangdongWin,
  resolveGuangdongConfig,
} from './scoring.mjs';
import {
  BOT_CONTRACT,
  MIN_INTELLIGENCE,
  MAX_INTELLIGENCE,
  DEFAULT_BOT_INTELLIGENCE,
  DEFAULT_EVALUATE_INTELLIGENCE,
  GUANGDONG_EVALUATOR_VERSION,
  normalizeIntelligence,
  extractGuangdongSignals,
  chooseGuangdongBotAction,
  evaluateGuangdongActions,
  enrichLegalActions,
} from './bot.mjs';
import { GUANGDONG_RULE_SUMMARY, guangdongRuleset } from './ruleset.mjs';

const basePlugin = createMahjongPlugin(guangdongRuleset);

const mjGuangdongPlugin = {
  id: basePlugin.id,
  title: basePlugin.title,
  version: basePlugin.version,
  evaluatorVersion: basePlugin.evaluatorVersion,
  minSeats: basePlugin.minSeats,
  maxSeats: basePlugin.maxSeats,
  ruleSummary: structuredClone(GUANGDONG_RULE_SUMMARY),
  publicOptions: [...PUBLIC_OPTIONS],
  botContract: {
    signals: [...BOT_CONTRACT.signals],
    actions: [...BOT_CONTRACT.actions],
    signalLabels: { ...BOT_CONTRACT.signalLabels },
    actionLabels: { ...BOT_CONTRACT.actionLabels },
  },

  create({ seats = 4, rng, options = {} } = {}) {
    return basePlugin.create({ seats, rng, options });
  },

  observe(state, seat) {
    return basePlugin.observe(state, seat);
  },

  actors(state) {
    return basePlugin.actors(state);
  },

  legal(state, seat) {
    const rawActions = basePlugin.legal(state, seat);
    return enrichLegalActions(state, seat, rawActions);
  },

  apply(state, seat, actionId) {
    return basePlugin.apply(state, seat, actionId);
  },

  outcome(state) {
    return basePlugin.outcome(state);
  },

  bot(stateView, legalActions, level = DEFAULT_BOT_INTELLIGENCE) {
    return chooseGuangdongBotAction(stateView, legalActions, level);
  },

  signals(stateView, legalActions = []) {
    return extractGuangdongSignals(stateView, legalActions);
  },

  evaluate(stateView, legalActions = [], budget = {}) {
    return evaluateGuangdongActions(stateView, legalActions, budget);
  },
};

export {
  PUBLIC_OPTIONS,
  DEFAULT_GUANGDONG_OPTIONS,
  FAN_TABLE,
  BOT_CONTRACT,
  MIN_INTELLIGENCE,
  MAX_INTELLIGENCE,
  DEFAULT_BOT_INTELLIGENCE,
  DEFAULT_EVALUATE_INTELLIGENCE,
  GUANGDONG_EVALUATOR_VERSION,
  GUANGDONG_RULE_SUMMARY,
  guangdongRuleset,
  normalizeIntelligence,
  resolveGuangdongConfig,
  evaluateGuangdongHand,
  validateGuangdongWin,
};

export default mjGuangdongPlugin;
