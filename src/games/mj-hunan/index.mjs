/**
 * 湖南麻将（岳阳红中转转）独立游戏插件入口 (`mj-hunan`).
 *
 * 通过 `../mahjong-core/index.mjs` 的 `createMahjongPlugin` 构造基础权威状态机，
 * 并在本插件独占目录内扩展湖南岳阳红中转转的：
 * - 安全桌规白名单 `publicOptions`（严禁开放 wallSpec/seed/deal 等内部字段）
 * - 声明式策略契约 `botContract`（与 `signals()` 及 `legal()` 动作元数据严格对应）
 * - 变体专属 action metadata、标量 `signals` 与数值 `intelligence` Bot 映射
 */

import {
  ACTION_TYPE,
  MELD_TYPE,
  createMahjongPlugin,
} from '../mahjong-core/index.mjs';

import {
  PUBLIC_OPTIONS,
  RULE_SUMMARY,
  RED_DRAGON_CODE,
  KONG_PAYOUTS,
  SCORE_TABLE,
  createHunanRuleset,
  resolveHunanConfig,
  countDistinctWildEntities,
  isPureSuitHand,
  evaluateHunanHand,
  evaluateBirds,
} from './rules.mjs';

import {
  BOT_CONTRACT,
  HUNAN_EVALUATOR_VERSION,
  INTELLIGENCE_MIN,
  INTELLIGENCE_MAX,
  DEFAULT_INTELLIGENCE,
  normalizeIntelligence,
  extractHunanSignals,
  chooseHunanBotAction,
  evaluateHunanActions,
} from './bot.mjs';

const ruleset = createHunanRuleset();
const basePlugin = createMahjongPlugin(ruleset);

function isBirdRankTile(code) {
  if (!code) return false;
  if (code === RED_DRAGON_CODE) return true;
  const r = Number(code[0]);
  return r === 1 || r === 5 || r === 9;
}

/**
 * 为 `legal(state, seat)` 附加湖南岳阳红中转转专属动作元数据。
 * 严格仅使用公开配置、公开余牌数量与当前行动席自身合法结果，零隐藏信息泄露。
 */
function enrichLegalActions(state, seat, actions) {
  if (!Array.isArray(actions) || actions.length === 0) return [];

  const config = state.config || {};
  const player = state.players?.[seat] || null;
  const isMenzen = player
    ? player.melds.every((m) => m.type === MELD_TYPE.CONCEALED_KONG)
    : false;
  const birdDrawsPlanned = Math.min(
    config.birdCount ?? 4,
    state.wall?.liveWall?.length ?? 0,
  );
  const hasWinOption = actions.some(
    (a) => a.type === ACTION_TYPE.RON || a.type === ACTION_TYPE.TSUMO,
  );

  return actions.map((action) => {
    if (action.type === ACTION_TYPE.DISCARD) {
      const code = action.tile?.code || null;
      return {
        ...action,
        actionCategory: 'discard',
        isWildTile: Boolean(config.enableRedDragonWild && code === RED_DRAGON_CODE),
        isBirdRank: isBirdRankTile(code),
      };
    }

    if (action.type === ACTION_TYPE.TSUMO) {
      const details = action.winDetails || null;
      const isFourRed = Boolean(details?.isFourRedDragons);
      const label = isFourRed
        ? `${action.label}（四红中特例胡）`
        : details?.isHardWin
          ? `${action.label}（无红中硬胡）`
          : action.label;
      return {
        ...action,
        label,
        actionCategory: 'win',
        winType: 'tsumo',
        isFourRedDragons: isFourRed,
        isHardWin: Boolean(details?.isHardWin),
        wildCountUsed: details?.wildCount ?? 0,
        handUnitScore: details?.handUnitScore ?? SCORE_TABLE.basePingHu,
        handTags: details?.handTags ? [...details.handTags] : ['平胡（乱将）'],
        birdDrawsPlanned,
      };
    }

    if (action.type === ACTION_TYPE.RON) {
      const details = action.winDetails || null;
      const isRobKong = Boolean(action.isRobKong);
      const label = isRobKong
        ? `${action.label}（包三家）`
        : details?.isHardWin
          ? `${action.label}（无红中硬胡）`
          : action.label;
      return {
        ...action,
        label,
        actionCategory: 'win',
        winType: isRobKong ? 'rob_kong' : 'ron',
        isRobKong,
        robKongCoverAll: isRobKong,
        isFourRedDragons: false,
        isHardWin: Boolean(details?.isHardWin),
        wildCountUsed: details?.wildCount ?? 0,
        handUnitScore: details?.handUnitScore ?? SCORE_TABLE.basePingHu,
        handTags: details?.handTags ? [...details.handTags] : ['平胡（乱将）'],
        birdDrawsPlanned,
      };
    }

    if (action.type === ACTION_TYPE.KONG) {
      return {
        ...action,
        actionCategory: 'kong',
        kongPayoutTotal: KONG_PAYOUTS[MELD_TYPE.OPEN_KONG],
        kongPayerMode: 'single_discarder',
      };
    }

    if (action.type === ACTION_TYPE.KAKAN) {
      return {
        ...action,
        actionCategory: 'kong',
        kongPayoutTotal: KONG_PAYOUTS[MELD_TYPE.ADDED_KONG] * 3,
        kongPayerMode: 'all_others',
        robKongRisk: true,
      };
    }

    if (action.type === ACTION_TYPE.ANKAN) {
      return {
        ...action,
        actionCategory: 'kong',
        kongPayoutTotal: KONG_PAYOUTS[MELD_TYPE.CONCEALED_KONG] * 3,
        kongPayerMode: 'all_others',
        robKongRisk: false,
      };
    }

    if (action.type === ACTION_TYPE.PONG) {
      return {
        ...action,
        actionCategory: 'meld',
        breaksMenzen: isMenzen,
        isNoChowVariant: true,
      };
    }

    if (action.type === ACTION_TYPE.PASS) {
      return {
        ...action,
        actionCategory: 'pass',
        forfeitsWin: hasWinOption,
        triggersSameTurnLock: hasWinOption,
      };
    }

    return { ...action };
  });
}

const hunanPlugin = {
  id: basePlugin.id,
  title: basePlugin.title,
  version: basePlugin.version,
  minSeats: basePlugin.minSeats,
  maxSeats: basePlugin.maxSeats,
  ruleSummary: structuredClone(RULE_SUMMARY),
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
    const raw = basePlugin.legal(state, seat);
    return enrichLegalActions(state, seat, raw);
  },

  apply(state, seat, actionId) {
    return basePlugin.apply(state, seat, actionId);
  },

  outcome(state) {
    return basePlugin.outcome(state);
  },

  bot(stateView, legalActions, level = DEFAULT_INTELLIGENCE) {
    return chooseHunanBotAction(stateView, legalActions, level);
  },

  signals(stateView, legalActions = []) {
    return extractHunanSignals(stateView, legalActions);
  },

  evaluate(stateView, legalActions = [], budget = {}) {
    return evaluateHunanActions(stateView, legalActions, budget);
  },
};

export default hunanPlugin;

export {
  PUBLIC_OPTIONS,
  RULE_SUMMARY,
  BOT_CONTRACT,
  HUNAN_EVALUATOR_VERSION,
  INTELLIGENCE_MIN,
  INTELLIGENCE_MAX,
  DEFAULT_INTELLIGENCE,
  RED_DRAGON_CODE,
  KONG_PAYOUTS,
  SCORE_TABLE,
  resolveHunanConfig,
  countDistinctWildEntities,
  isPureSuitHand,
  evaluateHunanHand,
  evaluateBirds,
  normalizeIntelligence,
  extractHunanSignals,
  chooseHunanBotAction,
  evaluateHunanActions,
};
