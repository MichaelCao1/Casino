/**
 * 十三水（十三点）游戏插件主入口。
 *
 * 严格遵循 CONTRACT.md 插件接口规范：
 * - 2–4 席位，单副 52 张标准扑克牌，每人 13 张唯一手牌。
 * - 支持真人通过 resolveAction 显式自由编排 3/5/5 摆墩（含倒水校验与允许提交至亮牌清算），
 *   同时提供排序后的现实预设合法动作。
 * - 摆牌阶段严格隔离信息，不向任何席位或旁观者暴露他家手牌、摆墩或报道状态；
 *   所有状态均纯 JSON 可往返序列化，引擎运行不依赖真实时间或外部随机源。
 */

import {
  createStandardDeck,
  isValidCardId,
  parseCardId,
  sortCardIds,
  cardToViewObject,
  shuffleWithRng,
} from './cards.mjs';
import {
  evaluateArrangement,
  detectNatural,
  checkNaturalCode,
  laneToView,
} from './evaluator.mjs';
import { settleTable } from './scoring.mjs';
import { generatePresets } from './presets.mjs';
import { botContract, signals, evaluate, bot } from './bot.mjs';

export const RULES_VERSION = 'chinese-poker.arena-house.v1';

export const publicOptions = Object.freeze([
  'allowNaturals',
  'royalties',
  'scoopBonus',
]);

export const DEFAULT_OPTIONS = Object.freeze({
  allowNaturals: true,
  royalties: true,
  scoopBonus: true,
});

export const ruleSummary = Object.freeze({
  rulesVersion: RULES_VERSION,
  edition: '竞技场十三水具名规则版（Arena House Edition v1）',
  ruleOrigin: 'authored-project-local',
  seats: '2–4 人（默认 4 人）',
  cards: '单副标准 52 张无王扑克牌，每人 13 张，分为头墩 3 张、中墩 5 张、尾墩 5 张；本项目本地约定满足尾墩 ≥ 中墩 ≥ 头墩即不倒水（允许中/尾同值）',
  laneRankings:
    '中/尾墩采用标准 5 张扑克牌型（A-2-3-4-5 为最小顺子）；头墩 3 张仅计三条（冲三）、一对、高牌（不计三张顺子与同花）；花色不破同分',
  scoring: Object.freeze({
    base: '两两逐墩比较，每赢一墩基础 +1 水，全桌严格零和',
    royalties:
      '开启 royalties 时仅胜墩方获额外加分：头墩冲三 +2（共3水）；中墩葫芦 +1（共2水）、铁支 +7（共8水）、同花顺/皇家同花顺 +9（共10水）；尾墩铁支 +3（共4水）、同花顺/皇家同花顺 +4（共5水）；其余赢墩 +0',
    scoopAndHomerun:
      '开启 scoopBonus 时，单对三墩全胜触发打枪 ×2（任一和墩不打枪）；仅 4 人局一家同时打枪其余全部 3 家触发全垒打再 ×2（总计 ×4；2/3 人局无全垒打）',
    ties:
      '同墩同点型为和墩（0 水，且阻断该对打枪）；双方同阶特殊牌型报道为 0 水；终局并列最高分席位共同列入胜者',
    fouls:
      '仅头墩 > 中墩或中墩 > 尾墩为倒水（本项目本地约定允许中/尾同值合法，区别于 WSGC 官方 PDF 第 1 页第 5 条严格递增要求；允许真人提交倒水并于亮牌清算）；双双倒水互免 0 水；正常方对倒水方按三墩全胜计基础 3 水+正常方加分，开启 scoopBonus 时触发打枪 ×2 并计入 4 人局全垒打',
    naturals:
      '开启 allowNaturals 时可报道免摆（优先于常规比墩与倒水，不计打枪/全垒打；高阶压低阶收胜方水数，同阶 0 水）：至尊青龙 +26、一条龙 +13、十二皇族 +12、三同花顺 +10、三分天下 +10、全大 +8、全小 +8、四套三条 +6、三顺子 +4、三同花 +3、六对半 +3（严格 6 对 + 1 单）',
  }),
  defaultOptions: DEFAULT_OPTIONS,
  primarySource: Object.freeze({
    title: 'Washington State Gambling Commission — Chinese Poker (Game Rule #31)',
    url: 'https://wsgc.wa.gov/sites/default/files/2023-11/31_chinese-poker.pdf',
    supportedScope:
      '仅作为 52 张无王牌、2–4 人各发 13 张、3/5/5 分墩、标准 5 张扑克牌型与 3 张头墩（无顺/无花）、后墩须高于前墩之倒水原则（WSGC 官方 PDF 第 1 页第 5 条原文要求中墩与尾墩严格高于前一墩，即尾 > 中 > 头；本项目允许中/尾等值合法即尾 ≥ 中 ≥ 头属于竞技场本地约定，不属于 WSGC 原文）及隐藏摆牌后两两逐墩比较的原始规则依据',
  }),
  projectRulesNote:
    '允许中/尾墩同值不倒水的本地等值约定（区别于 WSGC 第 1 页第 5 条严格递增要求）、常规墩位加分表、单对打枪 ×2、4 人局全垒打 ×4、倒水触发打枪与双倒水互免、以及含十二皇族在内的 11 项特殊牌型报道表，均为本项目具名约定的本地规则，非 WSGC 原文规定，亦非单一国际标准。',
  summary:
    '竞技场十三水具名规则版（2–4 人，52 张各 13 张，3/5/5 分墩）：核心分墩、标准牌型与倒水基本框架源自 WSGC 十三水规则；允许中/尾同值不倒水（区别于 WSGC 严格递增）、常规加分表、打枪 ×2、4 人全垒打 ×4、和墩/倒水细则及含十二皇族的 11 项特殊报道表为本项目约定的具名房规，可通过 allowNaturals / royalties / scoopBonus 配置。',
});

function normalizeOptions(rawOptions) {
  if (rawOptions == null) {
    return { ...DEFAULT_OPTIONS };
  }
  if (typeof rawOptions !== 'object' || Array.isArray(rawOptions)) {
    throw new Error('options 必须为对象');
  }
  const normalized = { ...DEFAULT_OPTIONS };
  for (const key of publicOptions) {
    if (rawOptions[key] !== undefined) {
      if (typeof rawOptions[key] !== 'boolean') {
        throw new Error(`选项 ${key} 必须为布尔值，收到：${typeof rawOptions[key]}`);
      }
      normalized[key] = rawOptions[key];
    }
  }
  return normalized;
}

function assertValidState(state) {
  if (!state || typeof state !== 'object' || state.game !== 'chinese-poker') {
    throw new Error('无效的十三水对局状态');
  }
  if (!Number.isInteger(state.seats) || state.seats < 2 || state.seats > 4) {
    throw new Error(`非法席位数：${state.seats}`);
  }
  if (!Array.isArray(state.hands) || state.hands.length !== state.seats) {
    throw new Error('状态中的手牌数据损坏');
  }
  if (!Array.isArray(state.submissions) || state.submissions.length !== state.seats) {
    throw new Error('状态中的提交记录损坏');
  }
}

function assertValidSeat(state, seat, allowNull = false) {
  if (allowNull && seat === null) return;
  if (!Number.isInteger(seat) || seat < 0 || seat >= state.seats) {
    throw new Error(`非法席位编号：${seat}（有效范围 0..${state.seats - 1}）`);
  }
}

/** 验证 3/5/5 牌组恰好是该席 13 张手牌的无重复全排列。 */
function assertExactHandPartition(handIds, frontIds, middleIds, backIds) {
  if (frontIds.length !== 3 || middleIds.length !== 5 || backIds.length !== 5) {
    throw new Error(
      `摆墩张数必须为 3/5/5，收到：${frontIds.length}/${middleIds.length}/${backIds.length}`
    );
  }
  const allSubmitted = [...frontIds, ...middleIds, ...backIds];
  const seen = new Set();
  for (const cid of allSubmitted) {
    if (seen.has(cid)) {
      throw new Error(`摆墩包含重复牌：${cid}`);
    }
    seen.add(cid);
  }
  const handSet = new Set(handIds);
  for (const cid of allSubmitted) {
    if (!handSet.has(cid)) {
      throw new Error(`摆墩包含非本人手牌：${cid}`);
    }
  }
  if (seen.size !== 13 || handSet.size !== 13) {
    throw new Error('摆墩未完整使用全部 13 张手牌');
  }
}

/** 从字符串或对象输入中解析出原始摆墩或特殊报道请求。 */
function parseActionInput(input) {
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) {
      throw new Error('动作输入不能为空');
    }
    if (trimmed.toLowerCase() === 'natural') {
      return { kind: 'natural', code: null };
    }
    if (trimmed.toLowerCase().startsWith('natural:')) {
      const code = trimmed.slice('natural:'.length).trim().toUpperCase();
      if (!code) {
        throw new Error('特殊牌型报道缺少牌型代码');
      }
      return { kind: 'natural', code };
    }
    if (trimmed.toLowerCase().startsWith('set:')) {
      const body = trimmed.slice('set:'.length);
      const laneParts = body.split('|');
      if (laneParts.length !== 3) {
        throw new Error('摆墩动作格式必须为 set:头墩3张|中墩5张|尾墩5张');
      }
      const splitLane = (part) =>
        part
          .split(/[,\s]+/)
          .map((s) => s.trim())
          .filter(Boolean)
          .map(parseCardId);
      return {
        kind: 'set',
        front: splitLane(laneParts[0]),
        middle: splitLane(laneParts[1]),
        back: splitLane(laneParts[2]),
      };
    }
    throw new Error(`无法识别的动作格式：${trimmed}`);
  }

  if (input && typeof input === 'object' && !Array.isArray(input)) {
    if (typeof input.id === 'string') {
      return parseActionInput(input.id);
    }
    if (typeof input.actionId === 'string') {
      return parseActionInput(input.actionId);
    }
    if (input.type === 'natural' || input.kind === 'natural' || input.natural === true) {
      const code =
        typeof input.code === 'string'
          ? input.code.trim().toUpperCase()
          : typeof input.natural === 'string'
            ? input.natural.trim().toUpperCase()
            : null;
      return { kind: 'natural', code };
    }
    if (typeof input.natural === 'string') {
      return { kind: 'natural', code: input.natural.trim().toUpperCase() };
    }

    let frontRaw = input.front;
    let middleRaw = input.middle;
    let backRaw = input.back;

    if (input.lanes && typeof input.lanes === 'object') {
      if (Array.isArray(input.lanes) && input.lanes.length === 3) {
        [frontRaw, middleRaw, backRaw] = input.lanes;
      } else {
        frontRaw = input.lanes.front;
        middleRaw = input.lanes.middle;
        backRaw = input.lanes.back;
      }
    }

    if (Array.isArray(frontRaw) && Array.isArray(middleRaw) && Array.isArray(backRaw)) {
      return {
        kind: 'set',
        front: frontRaw.map(parseCardId),
        middle: middleRaw.map(parseCardId),
        back: backRaw.map(parseCardId),
      };
    }
  }

  throw new Error('无效的动作输入：请提供规范动作 ID 或 { front, middle, back } 摆墩参数');
}

/** 创建十三水初始对局状态。 */
export function create({ seats = 4, rng, options = {} } = {}) {
  if (!Number.isInteger(seats) || seats < 2 || seats > 4) {
    throw new Error(`十三水仅支持 2–4 人对局，收到席位数：${seats}`);
  }
  if (!rng || (typeof rng.shuffle !== 'function' && typeof rng.int !== 'function')) {
    throw new Error('create 需要提供包含 shuffle 或 int 方法的随机源 rng');
  }

  const normalizedOptions = normalizeOptions(options);
  const baseDeck = createStandardDeck();
  const shuffled = shuffleWithRng(baseDeck, rng);

  if (!Array.isArray(shuffled) || shuffled.length !== 52) {
    throw new Error(`洗牌后牌堆张数异常：期望 52，实际 ${shuffled?.length}`);
  }
  const uniqueCheck = new Set(shuffled);
  if (uniqueCheck.size !== 52) {
    throw new Error('洗牌后牌堆存在重复牌');
  }
  for (const cid of shuffled) {
    if (!isValidCardId(cid)) {
      throw new Error(`洗牌后牌堆存在无效牌：${cid}`);
    }
  }

  const hands = [];
  for (let s = 0; s < seats; s += 1) {
    const dealt = shuffled.slice(s * 13, (s + 1) * 13);
    hands.push(sortCardIds(dealt));
  }

  return {
    game: 'chinese-poker',
    rulesVersion: RULES_VERSION,
    seats,
    options: normalizedOptions,
    phase: 'arrange',
    hands,
    submissions: new Array(seats).fill(null),
    settlement: null,
  };
}

/** 返回当前可提交摆牌动作的席位数组；终局时返回空数组。 */
export function actors(state) {
  assertValidState(state);
  if (state.phase === 'settled') return [];
  const pending = [];
  for (let s = 0; s < state.seats; s += 1) {
    if (state.submissions[s] === null) {
      pending.push(s);
    }
  }
  return pending;
}

/** 返回指定席位的现实排序预设合法动作列表（已提交或终局返回空数组）。 */
export function legal(state, seat) {
  assertValidState(state);
  assertValidSeat(state, seat, false);
  if (state.phase !== 'arrange' || state.submissions[seat] !== null) {
    return [];
  }
  return generatePresets(state.hands[seat], state.options);
}

/**
 * 解析并校验人类自定义 3/5/5 摆墩或特殊报道输入，返回规范动作描述对象（含规范 id）。
 * 注意：符合 3/5/5 唯一手牌划分但发生倒水的摆墩属于合法提交，会在返回中显式标注 foul: true。
 */
export function resolveAction(state, seat, input) {
  assertValidState(state);
  assertValidSeat(state, seat, false);
  if (state.phase !== 'arrange') {
    throw new Error('对局已结束，无法提交摆牌动作');
  }
  if (state.submissions[seat] !== null) {
    throw new Error(`${seat}号位已完成摆牌，不可重复提交`);
  }

  const parsed = parseActionInput(input);
  const handIds = state.hands[seat];

  if (parsed.kind === 'natural') {
    if (!state.options.allowNaturals) {
      throw new Error('当前桌规未开启特殊牌型报道');
    }
    const nat = parsed.code
      ? checkNaturalCode(handIds, parsed.code)
      : detectNatural(handIds);
    if (!nat) {
      throw new Error(
        parsed.code
          ? `当前手牌不满足特殊牌型 ${parsed.code}`
          : '当前手牌不满足任何特殊牌型报道条件'
      );
    }
    return {
      id: `natural:${nat.code}`,
      kind: 'natural',
      code: nat.code,
      label: `报道 · ${nat.label}（每家+${nat.points}水）`,
      natural: {
        code: nat.code,
        label: nat.label,
        rank: nat.rank,
        points: nat.points,
        description: nat.description,
        partition: nat.partition
          ? {
              front: [...nat.partition.front],
              middle: [...nat.partition.middle],
              back: [...nat.partition.back],
            }
          : null,
      },
      foul: false,
      foulReason: null,
      totalRoyalty: nat.points,
    };
  }

  assertExactHandPartition(handIds, parsed.front, parsed.middle, parsed.back);
  const arr = evaluateArrangement(parsed.front, parsed.middle, parsed.back, state.options);

  return {
    id: arr.id,
    kind: 'set',
    label: arr.label,
    front: laneToView(arr.front),
    middle: laneToView(arr.middle),
    back: laneToView(arr.back),
    foul: arr.foul,
    foulReason: arr.foulReason,
    totalRoyalty: arr.totalRoyalty,
  };
}

/** 将内部已提交动作转换为 settleTable 所需的结算条目。 */
function submissionToSettlementEntry(submission, seat, options) {
  if (submission.kind === 'natural') {
    return {
      seat,
      kind: 'natural',
      natural: submission.natural,
      foul: false,
    };
  }
  const arr = evaluateArrangement(
    submission.frontIds,
    submission.middleIds,
    submission.backIds,
    options
  );
  return {
    seat,
    kind: 'set',
    front: arr.front,
    middle: arr.middle,
    back: arr.back,
    foul: arr.foul,
    foulReason: arr.foulReason,
    totalRoyalty: arr.totalRoyalty,
  };
}

/** 应用规范动作 ID，返回全新的不可变下一状态；非法输入抛错。 */
export function apply(state, seat, actionId) {
  assertValidState(state);
  assertValidSeat(state, seat, false);
  if (typeof actionId !== 'string') {
    throw new Error(`apply 需要字符串动作 ID，收到：${typeof actionId}`);
  }

  const resolved = resolveAction(state, seat, actionId);

  const storedSubmission =
    resolved.kind === 'natural'
      ? {
          id: resolved.id,
          kind: 'natural',
          label: resolved.label,
          natural: resolved.natural,
          foul: false,
          foulReason: null,
          totalRoyalty: resolved.totalRoyalty,
        }
      : {
          id: resolved.id,
          kind: 'set',
          label: resolved.label,
          frontIds: [...resolved.front.ids],
          middleIds: [...resolved.middle.ids],
          backIds: [...resolved.back.ids],
          foul: resolved.foul,
          foulReason: resolved.foulReason,
          totalRoyalty: resolved.totalRoyalty,
        };

  const nextSubmissions = state.submissions.map((item, idx) =>
    idx === seat ? storedSubmission : item
  );

  const allSubmitted = nextSubmissions.every((item) => item !== null);
  let nextPhase = 'arrange';
  let settlement = null;

  if (allSubmitted) {
    nextPhase = 'settled';
    const entries = nextSubmissions.map((sub, idx) =>
      submissionToSettlementEntry(sub, idx, state.options)
    );
    settlement = settleTable(entries, state.options);
  }

  return {
    game: state.game,
    rulesVersion: state.rulesVersion,
    seats: state.seats,
    options: { ...state.options },
    phase: nextPhase,
    hands: state.hands.map((h) => [...h]),
    submissions: nextSubmissions,
    settlement,
  };
}

/** 将某席已提交的摆墩或特殊报道格式化为渲染器可直接展示的公开对象。 */
function formatSubmissionForView(submission, options) {
  if (!submission) return null;
  if (submission.kind === 'natural') {
    const part = submission.natural.partition;
    return {
      id: submission.id,
      kind: 'natural',
      label: submission.label,
      foul: false,
      foulReason: null,
      totalRoyalty: submission.natural.points,
      front: part ? { ids: [...part.front], cards: part.front.map(cardToViewObject) } : null,
      middle: part ? { ids: [...part.middle], cards: part.middle.map(cardToViewObject) } : null,
      back: part ? { ids: [...part.back], cards: part.back.map(cardToViewObject) } : null,
      natural: {
        code: submission.natural.code,
        label: submission.natural.label,
        rank: submission.natural.rank,
        points: submission.natural.points,
        description: submission.natural.description,
      },
    };
  }
  const arr = evaluateArrangement(
    submission.frontIds,
    submission.middleIds,
    submission.backIds,
    options
  );
  return {
    id: arr.id,
    kind: 'set',
    label: arr.label,
    foul: arr.foul,
    foulReason: arr.foulReason,
    totalRoyalty: arr.totalRoyalty,
    front: laneToView(arr.front),
    middle: laneToView(arr.middle),
    back: laneToView(arr.back),
    natural: null,
  };
}

/**
 * 返回对指定席位（或 seat === null 旁观者）严格脱敏后的观察视图。
 * 摆牌阶段绝不暴露其他席位的任何手牌、摆墩、倒水或特殊牌型信息。
 */
export function observe(state, seat) {
  assertValidState(state);
  assertValidSeat(state, seat, true);

  const isSettled = state.phase === 'settled';
  const pendingSeats = [];
  const submittedSeats = [];
  for (let s = 0; s < state.seats; s += 1) {
    if (state.submissions[s] === null) pendingSeats.push(s);
    else submittedSeats.push(s);
  }

  const selfHandIds = seat !== null ? [...state.hands[seat]] : [];
  const selfHand = seat !== null ? selfHandIds.map(cardToViewObject) : null;
  const selfNaturalRaw =
    !isSettled && seat !== null && state.options.allowNaturals
      ? detectNatural(state.hands[seat])
      : null;
  const selfNaturalOption = selfNaturalRaw
    ? {
        id: `natural:${selfNaturalRaw.code}`,
        code: selfNaturalRaw.code,
        label: selfNaturalRaw.label,
        rank: selfNaturalRaw.rank,
        points: selfNaturalRaw.points,
        description: selfNaturalRaw.description,
      }
    : null;

  const players = [];
  for (let s = 0; s < state.seats; s += 1) {
    const isSelf = s === seat;
    const submitted = state.submissions[s] !== null;

    if (isSettled) {
      const subView = formatSubmissionForView(state.submissions[s], state.options);
      players.push({
        seat: s,
        isSelf,
        status: 'revealed',
        submitted: true,
        hidden: false,
        cardCount: 13,
        cardBacks: 0,
        cards: state.hands[s].map(cardToViewObject),
        arrangement: subView,
        declaredNatural: subView?.natural || null,
        score: state.settlement.scores[s],
        scoreBreakdown: { ...state.settlement.breakdowns[s] },
      });
    } else if (isSelf) {
      const ownSubView = submitted
        ? formatSubmissionForView(state.submissions[s], state.options)
        : null;
      players.push({
        seat: s,
        isSelf: true,
        status: submitted ? 'submitted' : 'waiting',
        submitted,
        hidden: false,
        cardCount: 13,
        cardBacks: 0,
        cards: selfHand,
        arrangement: ownSubView,
        declaredNatural: ownSubView?.natural || null,
        score: 0,
        scoreBreakdown: null,
      });
    } else {
      // 其他席位（以及旁观视角下的所有席位）在摆牌阶段完全隐藏
      players.push({
        seat: s,
        isSelf: false,
        status: submitted ? 'submitted' : 'waiting',
        submitted,
        hidden: true,
        cardCount: 13,
        cardBacks: 13,
        cards: null,
        arrangement: null,
        declaredNatural: null,
        score: 0,
        scoreBreakdown: null,
      });
    }
  }

  let message;
  if (isSettled) {
    message = `亮牌结算完成：${state.settlement.reason}`;
  } else if (seat === null) {
    message = `摆牌阶段（已锁墩 ${submittedSeats.length}/${state.seats}），开牌前隐藏所有手牌`;
  } else if (state.submissions[seat] === null) {
    message = `请将 13 张手牌摆成头墩（3张）、中墩（5张）、尾墩（5张），尾墩 ≥ 中墩 ≥ 头墩`;
  } else {
    message = `${seat}号位已锁墩，等待其余 ${pendingSeats.length} 家完成摆牌`;
  }

  const scores = isSettled ? [...state.settlement.scores] : new Array(state.seats).fill(0);

  return {
    kind: 'chinese-poker',
    rulesVersion: state.rulesVersion,
    phase: state.phase,
    seat,
    seats: state.seats,
    options: { ...state.options },
    hand: selfHand,
    handIds: selfHandIds,
    canEditArrangement: !isSettled && seat !== null && state.submissions[seat] === null,
    naturalOption: selfNaturalOption,
    actionFormat: {
      canonical: 'set:F1,F2,F3|M1,M2,M3,M4,M5|B1,B2,B3,B4,B5',
      natural: 'natural:<CODE>',
      laneSizes: { front: 3, middle: 5, back: 5 },
      editableViaResolveAction: true,
    },
    board: {
      phase: state.phase,
      lanes: ['front', 'middle', 'back'],
      laneSizes: { front: 3, middle: 5, back: 5 },
      submittedSeats,
      pendingSeats,
      scores,
    },
    table: {
      phase: state.phase,
      submittedCount: submittedSeats.length,
      submittedSeats,
      pendingSeats,
      players,
      comparisons: isSettled
        ? state.settlement.comparisons.map((c) => ({
            ...c,
            lanes: c.lanes
              ? {
                  front: { ...c.lanes.front },
                  middle: { ...c.lanes.middle },
                  back: { ...c.lanes.back },
                }
              : null,
            scoop: { ...c.scoop },
          }))
        : null,
      homerun: isSettled && state.settlement.homerun
        ? {
            ...state.settlement.homerun,
            perOpponent: { ...state.settlement.homerun.perOpponent },
          }
        : null,
      scores,
      winners: isSettled ? [...state.settlement.winners] : null,
    },
    message,
  };
}

/** 返回终局结果；未结束返回 null。 */
export function outcome(state) {
  assertValidState(state);
  if (state.phase !== 'settled' || !state.settlement) {
    return null;
  }
  return {
    winners: [...state.settlement.winners],
    scores: [...state.settlement.scores],
    reason: state.settlement.reason,
    homerun: state.settlement.homerun ? { ...state.settlement.homerun } : null,
    breakdowns: state.settlement.breakdowns.map((b) => ({ ...b })),
  };
}

export { botContract, signals, evaluate, bot };

const chinesePokerPlugin = {
  id: 'chinese-poker',
  title: '十三水（十三点）',
  category: 'cards',
  minSeats: 2,
  maxSeats: 4,
  rulesVersion: RULES_VERSION,
  publicOptions: [...publicOptions],
  ruleSummary,
  botContract,
  create,
  observe,
  actors,
  legal,
  resolveAction,
  apply,
  outcome,
  signals,
  evaluate,
  bot,
};

export default chinesePokerPlugin;
