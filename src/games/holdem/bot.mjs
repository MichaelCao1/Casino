import {
  CARD_TO_INDEX,
  analyzeHandAndBoard,
  fastEvalIndices,
} from './evaluator.mjs';

export const EVALUATOR_VERSION = 'holdem-mc-ev-v1';

const BOT_CONTRACT_LIMITS = Object.freeze({
  maxRules: 32,
  maxConditionsPerRule: 4,
  maxFileBytes: 16384,
});

const NATIVE_MAX_CONDITIONS_PER_RULE = 8;

const ACTION_DESCRIPTORS = Object.freeze([
  Object.freeze({ id: 'fold', canonical: 'fold', type: 'fold', label: '弃牌', description: '放弃当前手牌（仅面对下注时合法）' }),
  Object.freeze({ id: 'check', canonical: 'check', type: 'check', label: '过牌', description: '不追加筹码过牌（仅无需跟注时合法）' }),
  Object.freeze({ id: 'call', canonical: 'call', type: 'call', label: '跟注', description: '补齐当前需跟注额（筹码不足时全下跟注）' }),
  Object.freeze({ id: 'raise:min', canonicalPattern: 'raise:<toAmount>', type: 'raise', preset: 'min', label: '最小加注/下注', description: '按最小合法加注额下注或再加注' }),
  Object.freeze({ id: 'raise:half-pot', canonicalPattern: 'raise:<toAmount>', type: 'raise', preset: 'half-pot', label: '半池 / 3BB 加注', description: '翻牌前首加采用 3BB，翻牌后采用约半池下注/加注' }),
  Object.freeze({ id: 'raise:pot', canonicalPattern: 'raise:<toAmount>', type: 'raise', preset: 'pot', label: '满池加注', description: '按当前底池尺度下注或加注' }),
  Object.freeze({ id: 'raise:all-in', canonicalPattern: 'raise:<toAmount>', type: 'raise', preset: 'all-in', label: '全下', description: '推入全部剩余筹码（加注受限时匹配全下跟注）' }),
]);

const SIGNAL_DESCRIPTORS = Object.freeze([
  Object.freeze({ id: 'streetIndex', type: 'integer', min: 0, max: 4, label: '下注街序号', description: '0=翻牌前 1=翻牌圈 2=转牌圈 3=河牌圈 4=已结束' }),
  Object.freeze({ id: 'pot', type: 'number', min: 0, label: '底池筹码', description: '当前桌面总底池筹码数' }),
  Object.freeze({ id: 'potBB', type: 'number', min: 0, label: '底池大盲倍数', description: '底池除以大盲注' }),
  Object.freeze({ id: 'toCall', type: 'number', min: 0, label: '需跟注筹码', description: '当前行动位补齐下注所需筹码' }),
  Object.freeze({ id: 'toCallBB', type: 'number', min: 0, label: '需跟注大盲倍数', description: '需跟注筹码除以大盲注' }),
  Object.freeze({ id: 'potOdds', type: 'number', min: 0, max: 1, label: '底池赔率', description: 'toCall / (pot + toCall)' }),
  Object.freeze({ id: 'stack', type: 'number', min: 0, label: '剩余筹码', description: '己方当前可用筹码' }),
  Object.freeze({ id: 'stackBB', type: 'number', min: 0, label: '剩余大盲数', description: '己方剩余筹码除以大盲注' }),
  Object.freeze({ id: 'effectiveStackBB', type: 'number', min: 0, label: '有效筹码大盲数', description: '己方与最高活跃对手筹码中的较小值（大盲倍数）' }),
  Object.freeze({ id: 'spr', type: 'number', min: 0, label: '筹码底池比 (SPR)', description: '剩余筹码除以当前底池（不低于 1BB）' }),
  Object.freeze({ id: 'commitmentRatio', type: 'number', min: 0, max: 1, label: '已投入占比', description: '本手累计投入占开手起始筹码的比例' }),
  Object.freeze({ id: 'activeOpponents', type: 'integer', min: 0, max: 6, label: '未弃牌对手数', description: '当前手牌中仍未弃牌的对手数量' }),
  Object.freeze({ id: 'opponentsWithChips', type: 'integer', min: 0, max: 6, label: '仍有筹码对手数', description: '未弃牌且未全下的对手数量' }),
  Object.freeze({ id: 'isHeadsUp', type: 'boolean_num', min: 0, max: 1, label: '是否单挑', description: '1 表示单挑局或仅剩一名对手' }),
  Object.freeze({ id: 'isButton', type: 'boolean_num', min: 0, max: 1, label: '是否庄家位', description: '1 表示处于庄家按钮位' }),
  Object.freeze({ id: 'isSmallBlind', type: 'boolean_num', min: 0, max: 1, label: '是否小盲位', description: '1 表示处于小盲位' }),
  Object.freeze({ id: 'isBigBlind', type: 'boolean_num', min: 0, max: 1, label: '是否大盲位', description: '1 表示处于大盲位' }),
  Object.freeze({ id: 'inPosition', type: 'boolean_num', min: 0, max: 1, label: '是否后位', description: '1 表示翻牌后处于后手位置优势' }),
  Object.freeze({ id: 'positionScore', type: 'number', min: 0, max: 1, label: '位置评分', description: '顺时针相对庄家位归一化位置分（越靠后越接近 1）' }),
  Object.freeze({ id: 'preflopStrength', type: 'number', min: 0, max: 1, label: '起手牌力', description: '基于 Chen 评分归一化的翻牌前起手牌强度' }),
  Object.freeze({ id: 'isPocketPair', type: 'boolean_num', min: 0, max: 1, label: '是否口袋对', description: '1 表示两张底牌点数相同' }),
  Object.freeze({ id: 'isSuited', type: 'boolean_num', min: 0, max: 1, label: '是否同花底牌', description: '1 表示两张底牌同花色' }),
  Object.freeze({ id: 'isConnected', type: 'boolean_num', min: 0, max: 1, label: '是否连张底牌', description: '1 表示两张底牌间距 <= 2 或 A2/A3' }),
  Object.freeze({ id: 'highCardRank', type: 'integer', min: 0, max: 14, label: '手牌高张点数', description: '底牌较大点数（2–14，A=14）' }),
  Object.freeze({ id: 'lowCardRank', type: 'integer', min: 0, max: 14, label: '手牌低张点数', description: '底牌较小点数（2–14，A=14）' }),
  Object.freeze({ id: 'madeHandCategory', type: 'integer', min: 0, max: 8, label: '成牌牌型等级', description: '0=高牌 1=一对 2=两对 3=三条 4=顺子 5=同花 6=葫芦 7=四条 8=同花顺' }),
  Object.freeze({ id: 'handEquity', type: 'number', min: 0, max: 1, label: '估算胜率', description: '仅基于可见信息计算的摊牌胜率估计' }),
  Object.freeze({ id: 'equityEdge', type: 'number', min: -1, max: 1, label: '胜率赔率差', description: 'handEquity - potOdds' }),
  Object.freeze({ id: 'hasFlushDraw', type: 'boolean_num', min: 0, max: 1, label: '是否同花听牌', description: '1 表示结合己方底牌已有 4 张同花且未成同花' }),
  Object.freeze({ id: 'hasStraightDraw', type: 'boolean_num', min: 0, max: 1, label: '是否顺子听牌', description: '1 表示补 1 张可成优于公共牌的顺子' }),
  Object.freeze({ id: 'boardPaired', type: 'boolean_num', min: 0, max: 1, label: '公共牌是否成对', description: '1 表示公共牌存在重复点数' }),
  Object.freeze({ id: 'boardFlushThreat', type: 'integer', min: 0, max: 5, label: '公共牌最大同花数', description: '公共牌同一花色的最多张数' }),
  Object.freeze({ id: 'boardWetness', type: 'number', min: 0, max: 1, label: '牌面湿润度', description: '综合同花、顺子连接与对子结构的牌面湿润程度' }),
  Object.freeze({ id: 'facingBet', type: 'boolean_num', min: 0, max: 1, label: '是否面对下注', description: '1 表示当前需跟注额大于 0' }),
  Object.freeze({ id: 'canCheck', type: 'boolean_num', min: 0, max: 1, label: '是否可过牌', description: '1 表示合法动作包含过牌' }),
  Object.freeze({ id: 'canCall', type: 'boolean_num', min: 0, max: 1, label: '是否可跟注', description: '1 表示合法动作包含跟注' }),
  Object.freeze({ id: 'canFold', type: 'boolean_num', min: 0, max: 1, label: '是否可弃牌', description: '1 表示合法动作包含弃牌' }),
  Object.freeze({ id: 'canRaise', type: 'boolean_num', min: 0, max: 1, label: '是否可加注', description: '1 表示合法动作包含下注/加注' }),
  Object.freeze({ id: 'canAllIn', type: 'boolean_num', min: 0, max: 1, label: '是否可全下', description: '1 表示合法动作包含全下选项' }),
  Object.freeze({ id: 'minRaiseTo', type: 'number', min: 0, label: '最小加注目标额', description: '当前可加注时的最小目标注额，否则为 0' }),
  Object.freeze({ id: 'legalCount', type: 'integer', min: 0, label: '合法动作数量', description: '当前可选合法动作总数' }),
]);

export const SAMPLE_BOT_PROFILE = Object.freeze({
  version: 1,
  name: '德州紧凶基础策略',
  game: 'holdem',
  intelligence: 7,
  rules: Object.freeze([
    Object.freeze({
      when: Object.freeze({
        all: Object.freeze([
          Object.freeze({ signal: 'streetIndex', op: 'eq', value: 0 }),
          Object.freeze({ signal: 'preflopStrength', op: 'gte', value: 0.72 }),
          Object.freeze({ signal: 'canRaise', op: 'eq', value: 1 }),
        ]),
      }),
      action: 'raise:half-pot',
    }),
    Object.freeze({
      when: Object.freeze({
        all: Object.freeze([
          Object.freeze({ signal: 'streetIndex', op: 'gte', value: 1 }),
          Object.freeze({ signal: 'madeHandCategory', op: 'gte', value: 3 }),
          Object.freeze({ signal: 'handEquity', op: 'gte', value: 0.72 }),
          Object.freeze({ signal: 'canRaise', op: 'eq', value: 1 }),
        ]),
      }),
      action: 'raise:pot',
    }),
    Object.freeze({
      when: Object.freeze({
        all: Object.freeze([
          Object.freeze({ signal: 'streetIndex', op: 'gte', value: 1 }),
          Object.freeze({ signal: 'handEquity', op: 'gte', value: 0.62 }),
          Object.freeze({ signal: 'canRaise', op: 'eq', value: 1 }),
        ]),
      }),
      action: 'raise:half-pot',
    }),
    Object.freeze({
      when: Object.freeze({
        all: Object.freeze([
          Object.freeze({ signal: 'canFold', op: 'eq', value: 1 }),
          Object.freeze({ signal: 'equityEdge', op: 'lt', value: -0.08 }),
          Object.freeze({ signal: 'hasFlushDraw', op: 'eq', value: 0 }),
          Object.freeze({ signal: 'hasStraightDraw', op: 'eq', value: 0 }),
        ]),
      }),
      action: 'fold',
    }),
    Object.freeze({
      when: Object.freeze({
        all: Object.freeze([
          Object.freeze({ signal: 'facingBet', op: 'eq', value: 1 }),
          Object.freeze({ signal: 'equityEdge', op: 'gte', value: 0.02 }),
          Object.freeze({ signal: 'canCall', op: 'eq', value: 1 }),
        ]),
      }),
      action: 'call',
    }),
    Object.freeze({
      when: Object.freeze({ signal: 'canCheck', op: 'eq', value: 1 }),
      action: 'check',
    }),
  ]),
  fallback: 'check',
});

export const botContract = Object.freeze({
  schemaVersion: '1.0.0',
  id: 'holdem-bot-contract-v1',
  game: 'holdem',
  version: 1,
  title: '德州扑克策略契约',
  evaluatorVersion: EVALUATOR_VERSION,
  operators: Object.freeze(['eq', 'gte', 'gt', 'lt', 'lte']),
  limits: BOT_CONTRACT_LIMITS,
  intelligenceRange: Object.freeze({ min: 1, max: 10, default: 7 }),
  levels: Object.freeze([
    Object.freeze({ id: 'easy', tier: 1, intelligence: 2, label: '入门', samples: 16, candidateScope: 'passive-and-min-raise' }),
    Object.freeze({ id: 'medium', tier: 2, intelligence: 5, label: '标准', samples: 64, candidateScope: 'all-presets' }),
    Object.freeze({ id: 'hard', tier: 3, intelligence: 7, label: '进阶', samples: 200, candidateScope: 'all-presets' }),
    Object.freeze({ id: 'expert', tier: 4, intelligence: 10, label: '专家', samples: 400, riverHeadsUpSamples: 990, candidateScope: 'all-presets' }),
  ]),
  actions: Object.freeze(ACTION_DESCRIPTORS.map((a) => a.id)),
  actionLabels: Object.freeze(
    Object.fromEntries(ACTION_DESCRIPTORS.map((a) => [a.id, a.label])),
  ),
  actionDescriptors: ACTION_DESCRIPTORS,
  signals: Object.freeze(SIGNAL_DESCRIPTORS.map((s) => s.id)),
  signalLabels: Object.freeze(
    Object.fromEntries(SIGNAL_DESCRIPTORS.map((s) => [s.id, s.label])),
  ),
  signalDescriptors: SIGNAL_DESCRIPTORS,
  styles: Object.freeze([
    Object.freeze({ id: 'balanced', label: '均衡 EV' }),
    Object.freeze({ id: 'tight-aggressive', label: '紧凶 (TAG)' }),
    Object.freeze({ id: 'loose-aggressive', label: '松凶 (LAG)' }),
    Object.freeze({ id: 'conservative', label: '保守稳健' }),
  ]),
  fallback: 'check',
  sampleProfile: SAMPLE_BOT_PROFILE,
});

const STREET_INDEX = Object.freeze({
  preflop: 0,
  flop: 1,
  turn: 2,
  river: 3,
  complete: 4,
});

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function round4(v) {
  return Math.round(v * 10000) / 10000;
}

function fnv1a32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function makeSeededPrng(seedU32) {
  let state = (seedU32 >>> 0) || 0x9e3779b9;
  return function nextInt(n) {
    state = (state + 0x9e3779b9) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 16), 0x85ebca6b) >>> 0;
    t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35) >>> 0;
    const u = (t ^ (t >>> 16)) >>> 0;
    return u % n;
  };
}

function extractContext(view, actionList = []) {
  const table = view?.table ?? {};
  const players = Array.isArray(table.players) ? table.players : [];
  const seat = Number.isInteger(view?.seat) ? view.seat : null;
  const self = seat !== null ? players.find((p) => p.seat === seat) ?? null : null;
  const hand = Array.isArray(view?.hand) ? view.hand : [];
  const board = Array.isArray(view?.board) ? view.board : [];
  const street = view?.street ?? table.street ?? 'preflop';
  const bigBlind = Math.max(1, Number(table.bigBlind) || 20);
  const pot = Math.max(0, Number(table.pot) || 0);
  const currentBet = Math.max(0, Number(table.currentBet) || 0);
  const stack = self ? Math.max(0, Number(self.stack) || 0) : 0;
  const startingStack = self ? Math.max(1, Number(self.startingStack) || 1) : 1;
  const streetBet = self ? Math.max(0, Number(self.streetBet) || 0) : 0;
  const totalCommitted = self ? Math.max(0, Number(self.totalCommitted) || 0) : 0;

  let toCall = Number(table.toCall);
  if (!Number.isFinite(toCall)) {
    const callAction = actionList.find((a) => a.type === 'call' || a.id === 'call');
    toCall = callAction ? Number(callAction.amount) || 0 : Math.max(0, currentBet - streetBet);
  }

  const activeOpponentsList = players.filter(
    (p) => p.seat !== seat && p.inHand && !p.folded,
  );
  const activeOpponents = activeOpponentsList.length;
  const opponentsWithChips = activeOpponentsList.filter((p) => !p.allIn && p.stack > 0).length;
  const maxOppStack = activeOpponentsList.reduce(
    (mx, p) => Math.max(mx, Number(p.stack) || 0),
    0,
  );
  const effectiveStack = activeOpponents > 0 ? Math.min(stack, maxOppStack) : stack;

  // Position score in [0, 1] clockwise from button among active players
  const seatCount = Math.max(2, Number(table.seats) || players.length || 2);
  const dealer = Number.isInteger(table.dealer) ? table.dealer : 0;
  const activeInHand = players.filter((p) => p.inHand && !p.folded);
  let positionScore = 0.5;
  let inPosition = 0;
  if (seat !== null && activeInHand.length >= 2) {
    const dist = (s) => (((s - dealer - 1) % seatCount) + seatCount) % seatCount;
    const ordered = activeInHand.map((p) => p.seat).sort((a, b) => dist(a) - dist(b));
    const idx = ordered.indexOf(seat);
    if (idx !== -1) {
      positionScore = ordered.length > 1 ? idx / (ordered.length - 1) : 1;
      inPosition = idx >= Math.floor(ordered.length / 2) ? 1 : 0;
    }
  }

  return {
    table,
    players,
    seat,
    self,
    hand,
    board,
    street,
    streetIndex: STREET_INDEX[street] ?? 0,
    bigBlind,
    pot,
    currentBet,
    stack,
    startingStack,
    streetBet,
    totalCommitted,
    toCall: Math.max(0, toCall),
    activeOpponents,
    opponentsWithChips,
    maxOppStack,
    effectiveStack,
    isHeadsUp: table.isHeadsUp ? 1 : activeOpponents <= 1 ? 1 : 0,
    isButton: self?.isDealer ? 1 : 0,
    isSmallBlind: self?.isSmallBlind ? 1 : 0,
    isBigBlind: self?.isBigBlind ? 1 : 0,
    handNumber: view?.handNumber ?? table.handNumber ?? 1,
    positionScore: round4(positionScore),
    inPosition,
  };
}

function buildEquitySeedKey(ctx) {
  return [
    ctx.seat ?? 's',
    ctx.hand.join(''),
    ctx.board.join(''),
    ctx.street,
    ctx.activeOpponents,
    ctx.pot,
    ctx.currentBet,
    ctx.handNumber,
  ].join('|');
}

/**
 * Deterministic visible-information showdown equity estimator.
 * - Uses exact 990-combo enumeration on heads-up river when budget >= 990.
 * - Uses deterministic seeded partial-Fisher-Yates Monte Carlo rollouts otherwise.
 * - Never inspects hidden opponent cards or unrevealed board cards.
 */
function estimateVisibleEquity(ctx, requestedSamples) {
  const { hand, board, activeOpponents } = ctx;
  if (hand.length !== 2 || activeOpponents <= 0) {
    return {
      equity: activeOpponents <= 0 ? 1 : 0.5,
      samples: 0,
      exact: false,
      calibrated: false,
      lowConfidence: true,
      uncertainty: activeOpponents <= 0 ? 0 : 0.25,
      interval: activeOpponents <= 0 ? [1, 1] : [0.25, 0.75],
      note: '无可见手牌或无剩余对手，使用默认占位估计',
    };
  }

  const samplesBudget = Math.max(0, Math.min(2000, Math.floor(requestedSamples)));
  if (samplesBudget === 0) {
    const feat = analyzeHandAndBoard(hand, board);
    let heur;
    if (board.length === 0) {
      const base = feat.preflopStrength;
      heur = clamp(Math.pow(base, 0.7 + 0.35 * activeOpponents), 0.05, 0.92);
    } else {
      const catBase = [0.24, 0.48, 0.68, 0.78, 0.84, 0.88, 0.94, 0.98, 0.995][feat.madeCategory] ?? 0.35;
      const drawBonus = (feat.hasFlushDraw ? 0.12 : 0) + (feat.hasStraightDraw ? 0.08 : 0);
      heur = clamp((catBase + drawBonus) / (1 + 0.22 * (activeOpponents - 1)), 0.05, 0.98);
    }
    const u = 0.22;
    return {
      equity: round4(heur),
      samples: 0,
      exact: false,
      calibrated: false,
      lowConfidence: true,
      uncertainty: u,
      interval: [round4(clamp(heur - u, 0, 1)), round4(clamp(heur + u, 0, 1))],
      note: '仅基于启发式（抽样数为 0，未校准）',
    };
  }

  const knownSet = new Set();
  const heroIdx0 = CARD_TO_INDEX[hand[0]];
  const heroIdx1 = CARD_TO_INDEX[hand[1]];
  knownSet.add(heroIdx0);
  knownSet.add(heroIdx1);
  const boardIndices = [];
  for (const c of board) {
    const idx = CARD_TO_INDEX[c];
    knownSet.add(idx);
    boardIndices.push(idx);
  }

  const unknown = [];
  for (let i = 0; i < 52; i += 1) {
    if (!knownSet.has(i)) {
      unknown.push(i);
    }
  }

  // Exact enumeration on Heads-Up River: C(45, 2) = 990 combinations
  if (boardIndices.length === 5 && activeOpponents === 1 && samplesBudget >= 990) {
    const hero7 = [
      heroIdx0,
      heroIdx1,
      boardIndices[0],
      boardIndices[1],
      boardIndices[2],
      boardIndices[3],
      boardIndices[4],
    ];
    const heroScore = fastEvalIndices(hero7);
    const opp7 = [
      0,
      0,
      boardIndices[0],
      boardIndices[1],
      boardIndices[2],
      boardIndices[3],
      boardIndices[4],
    ];
    let equitySum = 0;
    let total = 0;
    const m = unknown.length;
    for (let i = 0; i < m - 1; i += 1) {
      opp7[0] = unknown[i];
      for (let j = i + 1; j < m; j += 1) {
        opp7[1] = unknown[j];
        const oppScore = fastEvalIndices(opp7);
        if (heroScore > oppScore) equitySum += 1;
        else if (heroScore === oppScore) equitySum += 0.5;
        total += 1;
      }
    }
    const eq = equitySum / total;
    return {
      equity: round4(eq),
      samples: total,
      exact: true,
      calibrated: true,
      lowConfidence: false,
      uncertainty: 0,
      interval: [round4(eq), round4(eq)],
      note: `河牌单挑均匀范围精确枚举（${total} 种对手组合）`,
    };
  }

  // Deterministic Monte Carlo rollouts
  const nextInt = makeSeededPrng(fnv1a32(buildEquitySeedKey(ctx)));
  const boardNeed = 5 - boardIndices.length;
  const totalDraw = boardNeed + activeOpponents * 2;
  const deck = unknown.slice();
  const deckLen = deck.length;
  const hero7 = [heroIdx0, heroIdx1, 0, 0, 0, 0, 0];
  const opp7 = [0, 0, 0, 0, 0, 0, 0];

  for (let b = 0; b < boardIndices.length; b += 1) {
    hero7[2 + b] = boardIndices[b];
    opp7[2 + b] = boardIndices[b];
  }

  let sum = 0;
  let sumSq = 0;

  for (let s = 0; s < samplesBudget; s += 1) {
    // Partial Fisher-Yates for the first totalDraw positions
    for (let k = 0; k < totalDraw; k += 1) {
      const swapIdx = k + nextInt(deckLen - k);
      const tmp = deck[k];
      deck[k] = deck[swapIdx];
      deck[swapIdx] = tmp;
    }

    for (let b = 0; b < boardNeed; b += 1) {
      const cardIdx = deck[b];
      hero7[2 + boardIndices.length + b] = cardIdx;
      opp7[2 + boardIndices.length + b] = cardIdx;
    }

    const heroScore = fastEvalIndices(hero7);
    let beaten = false;
    let ties = 0;
    for (let o = 0; o < activeOpponents; o += 1) {
      const base = boardNeed + o * 2;
      opp7[0] = deck[base];
      opp7[1] = deck[base + 1];
      const oppScore = fastEvalIndices(opp7);
      if (oppScore > heroScore) {
        beaten = true;
        break;
      }
      if (oppScore === heroScore) {
        ties += 1;
      }
    }

    const share = beaten ? 0 : 1 / (1 + ties);
    sum += share;
    sumSq += share * share;
  }

  const eq = sum / samplesBudget;
  const variance = Math.max(0, sumSq / samplesBudget - eq * eq);
  const conservativeVar = Math.max(variance, eq * (1 - eq) * 0.5, 1 / (4 * samplesBudget));
  const se = Math.sqrt(conservativeVar / samplesBudget);
  const halfWidth = clamp(1.96 * se, 0, 0.5);
  const lowConfidence = samplesBudget < 30 || halfWidth > 0.15;

  return {
    equity: round4(eq),
    samples: samplesBudget,
    exact: false,
    calibrated: false,
    lowConfidence,
    uncertainty: round4(halfWidth),
    interval: [round4(clamp(eq - halfWidth, 0, 1)), round4(clamp(eq + halfWidth, 0, 1))],
    note: lowConfidence
      ? `确定性蒙特卡洛估计（${samplesBudget} 次抽样，样本偏少/未按对手范围校准）`
      : `确定性蒙特卡洛均匀范围估计（${samplesBudget} 次抽样，未按对手下注范围校准）`,
  };
}

/**
 * Visible scalar dictionary for declarative bots and decision analysis.
 */
export function signals(view, actionList = []) {
  const ctx = extractContext(view, actionList);
  const feat = analyzeHandAndBoard(ctx.hand, ctx.board);
  const eqRes = estimateVisibleEquity(ctx, ctx.board.length === 5 && ctx.activeOpponents === 1 ? 990 : 64);

  const potOdds = ctx.toCall > 0 ? ctx.toCall / (ctx.pot + ctx.toCall) : 0;
  const spr = ctx.stack / Math.max(ctx.pot, ctx.bigBlind);
  const canCheck = actionList.some((a) => a.type === 'check' || a.id === 'check') ? 1 : 0;
  const canCall = actionList.some((a) => a.type === 'call' || a.id === 'call') ? 1 : 0;
  const canFold = actionList.some((a) => a.type === 'fold' || a.id === 'fold') ? 1 : 0;
  const raiseActions = actionList.filter(
    (a) => a.type === 'raise' || (typeof a.id === 'string' && a.id.startsWith('raise:')),
  );
  const canRaise = raiseActions.length > 0 ? 1 : 0;
  const canAllIn = actionList.some((a) => Boolean(a.allIn)) ? 1 : 0;
  const minRaiseTo =
    raiseActions.length > 0
      ? Math.min(
          ...raiseActions.map(
            (a) => Number(a.minTo ?? a.toAmount ?? Number(String(a.id).split(':')[1])) || 0,
          ),
        )
      : Number(ctx.table.minRaiseTo) || 0;

  return {
    streetIndex: ctx.streetIndex,
    pot: ctx.pot,
    potBB: round4(ctx.pot / ctx.bigBlind),
    toCall: ctx.toCall,
    toCallBB: round4(ctx.toCall / ctx.bigBlind),
    potOdds: round4(potOdds),
    stack: ctx.stack,
    stackBB: round4(ctx.stack / ctx.bigBlind),
    effectiveStackBB: round4(ctx.effectiveStack / ctx.bigBlind),
    spr: round4(spr),
    commitmentRatio: round4(ctx.totalCommitted / ctx.startingStack),
    activeOpponents: ctx.activeOpponents,
    opponentsWithChips: ctx.opponentsWithChips,
    isHeadsUp: ctx.isHeadsUp,
    isButton: ctx.isButton,
    isSmallBlind: ctx.isSmallBlind,
    isBigBlind: ctx.isBigBlind,
    inPosition: ctx.inPosition,
    positionScore: ctx.positionScore,
    preflopStrength: feat.preflopStrength,
    isPocketPair: feat.isPocketPair,
    isSuited: feat.isSuited,
    isConnected: feat.isConnected,
    highCardRank: feat.highCardRank,
    lowCardRank: feat.lowCardRank,
    madeHandCategory: feat.madeCategory,
    handEquity: eqRes.equity,
    equityEdge: round4(eqRes.equity - potOdds),
    hasFlushDraw: feat.hasFlushDraw,
    hasStraightDraw: feat.hasStraightDraw,
    boardPaired: feat.boardPaired,
    boardFlushThreat: feat.boardFlushThreat,
    boardWetness: feat.boardWetness,
    facingBet: ctx.toCall > 0 ? 1 : 0,
    canCheck,
    canCall,
    canFold,
    canRaise,
    canAllIn,
    minRaiseTo,
    legalCount: actionList.length,
  };
}

function parseBudget(budget) {
  if (typeof budget === 'number' && Number.isFinite(budget)) {
    return Math.max(0, Math.floor(budget));
  }
  if (budget && typeof budget === 'object') {
    const raw = budget.samples ?? budget.iterations ?? budget.maxSamples ?? budget.budget;
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      return Math.max(0, Math.floor(raw));
    }
  }
  return 200;
}

/**
 * Evaluate candidate legal actions from visible information only.
 * Returns normalized Q(I, a) in [0, 1] alongside chip EV, sample count,
 * calibration status, and uncertainty intervals.
 */
export function evaluate(view, actionList = [], budget = 200) {
  const ctx = extractContext(view, actionList);
  const requestedSamples = parseBudget(budget);
  const eqRes = estimateVisibleEquity(ctx, requestedSamples);
  const equity = eqRes.equity;
  const pot = ctx.pot;
  const toCall = ctx.toCall;
  const potOdds = toCall > 0 ? toCall / (pot + toCall) : 0;

  const streetFoldBase = [0.42, 0.36, 0.28, 0.20][ctx.streetIndex] ?? 0.25;
  const oppDecay = 1 / (1 + 0.55 * Math.max(0, ctx.activeOpponents - 1));
  const checkRealization = ctx.inPosition ? 1.0 : 0.94;

  const evChips = {};
  const evBB = {};
  let maxRiskScale = Math.max(pot + toCall, ctx.bigBlind * 4);

  const hasRaiseAction = actionList.some(
    (a) => a.type === 'raise' || (typeof a.id === 'string' && a.id.startsWith('raise:')),
  );

  for (const action of actionList) {
    const id = action.id;
    let ev = 0;

    if (action.type === 'fold' || id === 'fold') {
      ev = 0;
    } else if (action.type === 'check' || id === 'check') {
      ev = equity * pot * checkRealization;
    } else if (action.type === 'call' || id === 'call') {
      const cost = Math.max(0, Number(action.amount) || Math.min(ctx.stack, toCall));
      ev = equity * (pot + cost) - cost;
      maxRiskScale = Math.max(maxRiskScale, pot + cost);
    } else if (action.type === 'raise' || (typeof id === 'string' && id.startsWith('raise:'))) {
      const toAmount = Number(action.toAmount) || Number(String(id).split(':')[1]) || ctx.currentBet;
      const put = Math.max(0, Number(action.amount) || (toAmount - ctx.streetBet));
      const extraOverCurrent = Math.max(0, toAmount - ctx.currentBet);
      const effectiveOppCall = Math.min(ctx.maxOppStack, extraOverCurrent);
      const effectiveRisk = Math.min(put, toCall + effectiveOppCall);

      const sizeRatio = effectiveOppCall / Math.max(pot + toCall, ctx.bigBlind);
      const betMultipleBB = ctx.currentBet / Math.max(1, ctx.bigBlind);
      const raiseEscalation = ctx.streetIndex === 0
        ? Math.max(0, Math.floor(Math.log2(Math.max(1, betMultipleBB / 2))))
        : Math.max(0, Math.floor(toCall / Math.max(1, pot * 0.4)));
      const escalationDecay = Math.pow(0.52, raiseEscalation);
      const foldEq =
        effectiveOppCall <= 0
          ? 0
          : clamp(
              streetFoldBase * Math.min(1.35, 0.45 + 0.55 * Math.sqrt(Math.max(0, sizeRatio))) * oppDecay * escalationDecay,
              0.01,
              0.55,
            );

      // Larger raises and re-raises face progressively tighter opponent calling ranges.
      const tighten = clamp(0.10 + 0.16 * Math.min(sizeRatio, 2.5) + 0.18 * raiseEscalation, 0.08, 0.85);
      const calledEq = Math.pow(clamp(equity, 0.001, 0.999), 1 + tighten);
      const contestedPot = pot + effectiveRisk + effectiveOppCall;
      const evWhenCalled = calledEq * contestedPot - effectiveRisk;
      ev = foldEq * pot + (1 - foldEq) * evWhenCalled;
      // Discourage tiny min-re-raise loops when already deep in a multi-raise war without nut equity.
      if (raiseEscalation >= 2 && sizeRatio < 0.35 && equity < 0.78) {
        ev -= ctx.bigBlind * (0.6 * raiseEscalation);
      }
      maxRiskScale = Math.max(maxRiskScale, pot + effectiveRisk);
    }

    evChips[id] = round4(ev);
    evBB[id] = round4(ev / ctx.bigBlind);
  }

  const values = {};
  for (const action of actionList) {
    const id = action.id;
    const normalized = clamp(0.5 + evChips[id] / (2 * maxRiskScale), 0.001, 0.999);
    values[id] = round4(normalized);
  }

  const sorted = actionList
    .map((a) => ({
      id: a.id,
      value: values[a.id],
      evChips: evChips[a.id],
      evBB: evBB[a.id],
    }))
    .sort((a, b) => b.value - a.value || b.evChips - a.evChips || compareActionTieBreak(a.id, b.id));

  const bestValue = sorted.length > 0 ? sorted[0].value : 0;
  const ranking = sorted.map((item) => ({
    ...item,
    loss: round4(Math.max(0, bestValue - item.value)),
  }));

  // Action EV is strictly calibrated only when equity is exact AND no heuristic fold-equity model is needed.
  const calibrated = eqRes.exact && !hasRaiseAction;
  const calibrationNote = calibrated
    ? `${eqRes.note}；仅含过牌/跟注/弃牌，EV 相对均匀范围精确计算`
    : `${eqRes.note}${hasRaiseAction ? '；加注分支含启发式弃牌率模型（未校准）' : ''}`;

  return {
    metric: 'expected_hand_ev_normalized',
    target: 'win_share_and_chip_ev',
    evaluatorVersion: EVALUATOR_VERSION,
    calibrated,
    equityCalibrated: eqRes.calibrated,
    calibrationNote,
    exact: eqRes.exact,
    lowConfidence: eqRes.lowConfidence,
    samples: eqRes.samples,
    handEquity: eqRes.equity,
    equityInterval: eqRes.interval,
    uncertainty: eqRes.uncertainty,
    potOdds: round4(potOdds),
    values,
    evChips,
    evBB,
    bestAction: ranking.length > 0 ? ranking[0].id : null,
    ranking,
  };
}

function actionTiePriority(actionId) {
  if (actionId === 'check') return 0;
  if (actionId === 'call') return 1;
  if (typeof actionId === 'string' && actionId.startsWith('raise:')) {
    const amt = Number(actionId.slice(6)) || 0;
    return 2 + amt * 1e-9;
  }
  if (actionId === 'fold') return 10;
  return 20;
}

function compareActionTieBreak(idA, idB) {
  const diff = actionTiePriority(idA) - actionTiePriority(idB);
  if (diff !== 0) return diff;
  return String(idA).localeCompare(String(idB));
}

function mapIntelligenceToTier(intelligence) {
  const clamped = clamp(Math.round(intelligence), 1, 10);
  if (clamped <= 2) return 1;
  if (clamped <= 5) return 2;
  if (clamped <= 8) return 3;
  return 4;
}

function normalizeLevel(level) {
  if (level && typeof level === 'object') {
    if (typeof level.intelligence === 'number' && Number.isFinite(level.intelligence)) {
      return mapIntelligenceToTier(level.intelligence);
    }
    const raw = level.level ?? level.difficulty ?? 2;
    return normalizeLevel(raw);
  }
  if (typeof level === 'number' && Number.isFinite(level)) {
    return clamp(Math.round(level), 1, 4);
  }
  const key = String(level ?? 'medium').toLowerCase();
  if (key === 'easy' || key === 'beginner' || key === 'low' || key === '1') return 1;
  if (key === 'medium' || key === 'normal' || key === 'standard' || key === '2') return 2;
  if (key === 'hard' || key === 'strong' || key === 'pro' || key === '3') return 3;
  if (key === 'expert' || key === 'master' || key === 'max' || key === '4') return 4;
  return 2;
}

function extractRuleConditions(when) {
  if (Array.isArray(when)) {
    if (when.length > NATIVE_MAX_CONDITIONS_PER_RULE) {
      return null;
    }
    return when;
  }
  if (!when || typeof when !== 'object') {
    return null;
  }
  const hasAll = Object.prototype.hasOwnProperty.call(when, 'all');
  const hasSignal = Object.prototype.hasOwnProperty.call(when, 'signal');
  if (hasAll && hasSignal) {
    return null;
  }
  if (hasAll) {
    if (
      !Array.isArray(when.all) ||
      when.all.length === 0 ||
      when.all.length > BOT_CONTRACT_LIMITS.maxConditionsPerRule
    ) {
      return null;
    }
    return when.all;
  }
  if (hasSignal && typeof when.signal === 'string') {
    return [when];
  }
  return null;
}

function compareSignalValue(actual, op, expected) {
  if (typeof actual !== 'number' || !Number.isFinite(actual)) return false;
  if (typeof expected !== 'number' || !Number.isFinite(expected)) return false;
  switch (op) {
    case 'eq':
    case '==':
    case '===':
      return Math.abs(actual - expected) <= 1e-9;
    case 'neq':
    case '!=':
    case '!==':
      return Math.abs(actual - expected) > 1e-9;
    case 'gt':
    case '>':
      return actual > expected;
    case 'gte':
    case '>=':
      return actual >= expected;
    case 'lt':
    case '<':
      return actual < expected;
    case 'lte':
    case '<=':
      return actual <= expected;
    default:
      return false;
  }
}

export function resolveTacticAction(selector, legalActions) {
  if (typeof selector !== 'string' || !Array.isArray(legalActions) || legalActions.length === 0) {
    return null;
  }
  const direct = legalActions.find(
    (a) =>
      a.id === selector ||
      a.action === selector ||
      a.tag === selector ||
      (Array.isArray(a.tags) && a.tags.includes(selector)) ||
      a.tacticId === selector,
  );
  if (direct) {
    return direct;
  }
  const byType = legalActions.find((a) => a.type === selector);
  if (byType) {
    return byType;
  }
  const raises = legalActions
    .filter((a) => a.type === 'raise' || (typeof a.id === 'string' && a.id.startsWith('raise:')))
    .sort((a, b) => (Number(a.toAmount) || 0) - (Number(b.toAmount) || 0));

  if (selector === 'raise:min' || selector === 'min-raise' || selector === 'bet:min') {
    return raises.find((a) => a.preset === 'min') ?? raises[0] ?? null;
  }
  if (selector === 'raise:half-pot' || selector === 'raise:three-bb' || selector === 'half-pot') {
    return (
      raises.find((a) => a.preset === 'half-pot' || a.preset === 'three-bb') ??
      raises[Math.floor((raises.length - 1) / 2)] ??
      raises[0] ??
      null
    );
  }
  if (selector === 'raise:pot' || selector === 'pot') {
    const nonAllIn = raises.filter((a) => !a.allIn);
    return (
      raises.find((a) => a.preset === 'pot') ??
      (nonAllIn.length > 0 ? nonAllIn[nonAllIn.length - 1] : null) ??
      (raises.length > 0 ? raises[raises.length - 1] : null)
    );
  }
  if (selector === 'raise:all-in' || selector === 'all-in' || selector === 'allin') {
    return (
      raises.find((a) => a.allIn || a.preset === 'all-in') ??
      legalActions.find((a) => a.allIn) ??
      (raises.length > 0 ? raises[raises.length - 1] : null)
    );
  }
  if (selector === 'raise' || selector === 'bet') {
    return raises[0] ?? null;
  }
  return null;
}

/**
 * Declared deterministic baseline bot (also executes declarative strategy profiles).
 * Consumes ONLY stateView and legalActions; never uses hidden state or non-deterministic RNG.
 * Level maps directly to simulation sample budget and candidate breadth.
 */
export function bot(stateView, legalActions, level = 'medium') {
  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    throw new Error('holdem bot requires a non-empty legalActions array');
  }
  if (legalActions.length === 1) {
    return legalActions[0].id;
  }

  const legalIdSet = new Set(legalActions.map((a) => a.id));

  // File-driven declarative tactic rules evaluation (bounded & strictly visible-info only)
  if (level && typeof level === 'object' && Array.isArray(level.rules)) {
    const sig = signals(stateView, legalActions);
    const rules = level.rules.slice(0, BOT_CONTRACT_LIMITS.maxRules);
    for (const rule of rules) {
      if (!rule || typeof rule !== 'object' || typeof rule.action !== 'string') {
        continue;
      }
      const when = extractRuleConditions(rule.when);
      if (when === null) {
        continue;
      }
      let matched = true;
      for (const cond of when) {
        if (!cond || typeof cond !== 'object' || typeof cond.signal !== 'string') {
          matched = false;
          break;
        }
        if (!Object.prototype.hasOwnProperty.call(sig, cond.signal)) {
          matched = false;
          break;
        }
        if (!compareSignalValue(sig[cond.signal], cond.op, cond.value)) {
          matched = false;
          break;
        }
      }
      if (!matched) {
        continue;
      }
      const chosen = resolveTacticAction(rule.action, legalActions);
      if (chosen && legalIdSet.has(chosen.id)) {
        return chosen.id;
      }
    }
    if (typeof level.fallback === 'string' && level.fallback !== 'ev') {
      const fallbackAction = resolveTacticAction(level.fallback, legalActions);
      if (fallbackAction && legalIdSet.has(fallbackAction.id)) {
        return fallbackAction.id;
      }
    }
  }

  const tier = normalizeLevel(level);
  const ctx = extractContext(stateView, legalActions);

  // Map tier to sampling budget and candidate list
  let candidates = legalActions;
  let sampleBudget;
  if (tier === 1) {
    sampleBudget = 16;
    // Beginner bot considers passive lines + smallest raise only
    const firstRaise = legalActions.find((a) => a.type === 'raise' || a.id.startsWith('raise:'));
    candidates = legalActions.filter(
      (a) => a.id === 'fold' || a.id === 'check' || a.id === 'call' || a === firstRaise,
    );
    if (candidates.length === 0) candidates = legalActions;
  } else if (tier === 2) {
    sampleBudget = 64;
  } else if (tier === 3) {
    sampleBudget = 200;
  } else {
    sampleBudget = ctx.board.length === 5 && ctx.activeOpponents === 1 ? 990 : 400;
  }

  const evaluation = evaluate(stateView, candidates, sampleBudget);

  // Level-specific tactical adjustments (still 100% deterministic)
  let bestId = candidates[0].id;
  let bestScore = -Infinity;

  for (const action of candidates) {
    let score = evaluation.evChips[action.id] ?? 0;

    if (tier === 1) {
      // Beginner bot is slightly looser calling small bets and more hesitant to raise big
      if (action.id === 'call') {
        score += ctx.bigBlind * 0.35;
      } else if (action.type === 'raise') {
        score -= ctx.bigBlind * 0.25;
      }
    } else if (tier >= 3) {
      // Stronger bots value position slightly on thin raises and avoid marginal over-shoves with deep stacks
      if (action.type === 'raise') {
        const toAmount = Number(action.toAmount) || 0;
        const overbetRatio = (toAmount - ctx.currentBet) / Math.max(ctx.pot + ctx.toCall, ctx.bigBlind);
        if (ctx.inPosition) {
          score += ctx.bigBlind * 0.1;
        }
        if (overbetRatio > 2.5 && evaluation.handEquity < 0.78) {
          score -= ctx.bigBlind * (overbetRatio - 2.0) * 0.4;
        }
      }
    }

    if (
      score > bestScore + 1e-9 ||
      (Math.abs(score - bestScore) <= 1e-9 && compareActionTieBreak(action.id, bestId) < 0)
    ) {
      bestScore = score;
      bestId = action.id;
    }
  }

  return legalIdSet.has(bestId) ? bestId : legalActions[0].id;
}
