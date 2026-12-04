/**
 * World Riichi Championship (WRC) 2025 single-hand ruleset specification & hooks for `mj-riichi`.
 *
 * Reference: Official WRC Rules 2025 PDF (Pages 5–6)
 * https://static1.squarespace.com/static/634a7884c297a25f06589b79/t/6834d67360e19c1da6c0d12c/1748293243651/WRC%2BRules%2B2025.pdf
 *
 * Default single-hand configuration aligns with WRC 2025 core table rules:
 * - 136 tiles, NO red fives (`akaDora: 'none'`)
 * - 30,000 starting points per seat, 14-tile dead wall (4 rinshan + 5 dora + 5 ura-dora)
 * - NO abortive draws (`abortiveDraws: false`); NO Nagashi Mangan
 * - Head Bump / Atamahane (`multiWinMode: 'head_bump'`): closest winner in turn order is the sole winner
 * - Riichi allowed with < 1,000 points (no tobi / negative score allowed) and with 1–3 tiles remaining
 *   in the live wall (`riichiMinWall: 1`, disallowed at 0 tiles remaining)
 * - Kuitan allowed (`kuitan: true`), Kiriage Mangan enabled (`kiriageMangan: true`: 4h30f & 3h60f)
 * - Double Wind triplet = 2 han; Double Wind pair = 2 fu (all yakuhai pairs = 2 fu)
 * - Limit tiers: 5 han Mangan, 6–7 han Haneman, 8–10 han Baiman, 11–12 han Sanbaiman,
 *   13+ non-yakuman han Yonbaiman / 四倍满 (8,000 base / 32,000 child / 48,000 dealer)
 * - Natural single-value Yakuman with stacking for distinct Yakuman;
 *   WRC Pao for Daisangen, Daisuushii, and Suukantsu (applied strictly to the fed yakuman only)
 * - Renhou is a non-stacking Mangan (or higher normal hand without Renhou)
 * - Robbing Added Kong (Kakan) allowed; robbing Concealed Kong (Ankan) FORBIDDEN even for Kokushi Musou
 * - Strict Furiten (discard / temporary / Riichi), Kuikae forbidden, Ankan immediate kan-dora,
 *   Open/Added Kan kan-dora revealed after post-kan discard (or upon a subsequent kan).
 *
 * Known single-hand scope differences (NOT a complete multi-hand Hanchan tournament engine):
 * - Single `create()` runs one independent hand; multi-hand Hanchan/Tonpuusen progression, dealer
 *   renchan/rotation, end-of-match leftover riichi sticks, Uma (+15/+5/-5/-15), time limits, and
 *   tabletop penalty flows (Chombo -30,000 / Dead Hand / Noten Riichi penalty) are outside this
 *   single-hand plugin and prevented/delegated at the authoritative server or tournament layer.
 *
 * Optional project house-rule switches (explicitly marked as non-WRC when modified):
 * - `akaDora`: `'none' | 'aka3' | 'aka4'` (selecting `'aka3'`/`'aka4'` is explicitly non-WRC!)
 * - `abortiveDraws`: `boolean` (enables 九种九牌, 四风连打, 四家立直, 四杠散了, 三家和了)
 * - `kuitan`: `boolean`
 * - `kiriageMangan`: `boolean`
 */

import {
  TILE_CODES_34,
  MELD_TYPE,
  isDragonTile,
  isWindTile,
  isTerminalOrHonor,
  checkWin,
  isPlayerFuriten,
  nextDoraCode,
  seatDistance,
} from '../mahjong-core/index.mjs';

import {
  evaluateRiichiHand,
  isRiichiAnkanStructurePreserved,
  getActivePaoObligations,
  YAKU_CATALOG,
} from './scoring.mjs';

/**
 * Strictly safe public table-rule options allowed for UI / HTTP server guards.
 * NEVER exposes `wallSpec`, `seed`, `deal`, `dice`, `dealer`, `initialScores`, or `tileSet`.
 */
export const PUBLIC_OPTIONS = Object.freeze([
  'akaDora',
  'abortiveDraws',
  'kuitan',
  'kiriageMangan',
]);

const ALLOWED_AKA_DORA = Object.freeze(['none', 'aka3', 'aka4']);
const ALLOWED_WINDS = Object.freeze(['E', 'S', 'W', 'N']);
const ALLOWED_MULTI_WIN_MODES = Object.freeze(['head_bump', 'all', 'abort_triple']);

/**
 * Finite JSON-serializable lower score bound used to allow Riichi declarations
 * with < 1,000 points or negative scores under WRC 2025 (no tobi / busting).
 */
export const RIICHI_NO_MIN_SCORE = -1000000000;

const RIICHI_STRUCT_OPTS = Object.freeze({
  allowSevenPairs: true,
  strictSevenPairs: true,
  allowThirteenOrphans: true,
  require258Pair: false,
  wildCodes: [],
  allowedCodes: TILE_CODES_34,
});

export const RULE_SUMMARY = Object.freeze({
  ruleStandard: 'World Riichi Championship (WRC) 2025（单局桌规适配版，非完整半庄赛事全套）',
  sourceUrl:
    'https://static1.squarespace.com/static/634a7884c297a25f06589b79/t/6834d67360e19c1da6c0d12c/1748293243651/WRC%2BRules%2B2025.pdf',
  sourceReference: 'WRC Rules 2025 PDF (Pages 5–6) & https://www.worldriichi.org/wrc-rules',
  seats: 4,
  deckSize: 136,
  deadWallSize: 14,
  initialScore: 30000,
  defaults: {
    akaDora: 'none',
    abortiveDraws: false,
    kuitan: true,
    kiriageMangan: true,
    multiWinMode: 'head_bump',
    allowRobConcealedKong: false,
    doubleWindPairFu: 2,
    riichiMinWall: 1,
    allowNegativeScoreRiichi: true,
    nagashiMangan: false,
  },
  optionNotes: {
    akaDora:
      "默认 'none'（无赤牌）。开局选择 'aka3' 或 'aka4' 明确非 WRC 2025 规则（系统自动标记为 riichi_house_rules、isVanillaWrc=false）。",
    abortiveDraws:
      '默认 false（无中途流局）。设为 true 时开启项目途中流局桌规（九种九牌/四风连打/四家立直/四杠散了/三家和流局），明确非 WRC 2025 规则。',
    kuitan: '默认 true（允许食断）。设为 false 时仅门清断幺，非 WRC 2025 规则。',
    kiriageMangan:
      '默认 true（4 番 30 符、3 番 60 符切上满贯）。设为 false 时按 7700/11600 结算，非 WRC 2025 规则。',
  },
  highlights: [
    '默认对齐 WRC 2025（PDF 第 5–6 页）单局核心桌规：136 张无赤牌、30,000 起点、14 张王牌、无中途流局、无流局满贯。',
    '多家荣和默认头跳唯一和家（multiWinMode: "head_bump"）：仅距离放铳者逆时针最近的和家胜出并获全部供托与本场。',
    '立直允许自身不足 1,000 点（可扣至负分、无击飞）及活牌墙余 1–3 张时宣告（余 0 张海底巡不可宣立）。',
    '禁止抢暗杠（含国士无双亦不得抢暗杠）；加杠可抢杠（振听状态下不可抢杠）。',
    '双风雀头计 2 符（非 4 符），双风刻仍计 2 番（场风 1 番 + 自风 1 番）。',
    '4 番 30 符与 3 番 60 符切上满贯；11–12 番计三倍满（6,000 基本点），13+ 番计四倍满（8,000 基本点，非役满）；单种役满 1 倍，不同役满可叠加。',
    '包牌（责任拂）覆盖大三元、大四喜、四杠子，且仅用于喂得的那项役满（不波及其他叠加役满）。',
    '人和为非叠加满贯（不与常规役种或宝牌叠加；若常规牌型点数更高则取高者）。',
    '必须至少满足 1 番合法役种方可和牌（宝牌、杠宝牌、里宝牌及可选赤宝牌均不可作役）；严格执行舍牌/同巡/立直振听与禁食替。',
    '开局配置选择赤牌（aka3/aka4）、中途流局或关闭食断/切上满贯时，明确标注为非 WRC 2025 项目桌规（isVanillaWrc: false）。',
  ],
  singleHandScope:
    '单局权威引擎覆盖完整一局（开局发牌→摸切/鸣牌/立直/杠牌→和牌或荒牌流局清算）；半庄（东 1–南 4）/东风战跨局推进、庄家听牌连庄与轮庄、半庄终局剩余立直棒留桌登记（无人领取）、马点（Uma +15/+5/-5/-15）与返点、赛事时钟（由赛事规程规定）及线下罚则不在本单局引擎内自动推进。',
  penaltiesAndKnownDifferences: [
    '半庄/东风战跨局范围：单次 create() 仅运行独立一局（默认东一局，支持内部参数 roundWind/dealer/honba/riichiSticks）；半庄跨局、连庄、终局供托归属与 Uma 马点由外层赛事服务承接。',
    '罚则与违规处理（Chombo / Dead Hand / 不听立直）：WRC 2025 规定错和（Chombo，半庄总分扣 30,000 点并重打本局）、少牌/多牌死手、空鸣/误报及不听立直流局判罚；本权威引擎以合法动作门禁从源头阻止错和、无役宣和、不听立直与错鸣，不模拟线下违规罚分流程。',
    '听牌与振听：形式听牌排除自持全部 4 张的第 5 张虚听（与 WRC 一致），保留他家弃牌消耗后的空听；并发反应窗口按确定性优先级 荣和 > 杠/碰 > 吃 与逆时针头跳裁决，无口头延时抢报罚则。',
  ],
  yakuCount: YAKU_CATALOG.length,
});

function resolveAkaTileSet(akaDora) {
  if (akaDora === 'aka3') return '136_aka3';
  if (akaDora === 'aka4') return '136_aka4';
  return '136';
}

function revealPendingKanDoraInState(state) {
  if (!state.pendingKanDora || state.pendingKanDora <= 0) return;
  const maxDora = state.wall.doraIndicatorsPool.length;
  for (let i = 0; i < state.pendingKanDora; i += 1) {
    if (state.wall.revealedDoraCount < maxDora) {
      state.wall.revealedDoraCount += 1;
      const ind = state.wall.doraIndicatorsPool[state.wall.revealedDoraCount - 1];
      state.events.push({
        type: 'kan_dora_revealed',
        turn: state.turnNumber,
        indicator: { ...ind },
      });
    }
  }
  state.pendingKanDora = 0;
}

function markMissedWaitTempFuriten(state, excludeSeats, code) {
  const skip = new Set(excludeSeats);
  for (let s = 0; s < state.seats; s += 1) {
    if (skip.has(s)) continue;
    const p = state.players[s];
    if (!p.active) continue;
    // Check if `code` would structurally complete `p`'s hand (even without yaku)
    const candidateHand = [...p.hand, { code }];
    const res = checkWin(candidateHand, p.melds, {
      ...RIICHI_STRUCT_OPTS,
      winCode: code,
    });
    if (res.isWin) {
      state.variantState.extraTempFuriten[s] = true;
      if (p.riichi) {
        p.riichiFuriten = true;
      }
    }
  }
}

function formatWinScoreTag(evalRes, isDealer, winType) {
  const pts =
    winType === 'tsumo'
      ? isDealer
        ? `${evalRes.payment.tsumoAll} ALL`
        : `${evalRes.payment.tsumoNonDealer}/${evalRes.payment.tsumoDealer}`
      : `${evalRes.payment.ron}点`;

  if (evalRes.isYakuman) {
    return `${evalRes.limitName} ${pts}`;
  }
  if (evalRes.limitName) {
    return `${evalRes.totalHan}番${evalRes.fu ? `${evalRes.fu}符` : ''} ${evalRes.limitName} ${pts}`;
  }
  return `${evalRes.totalHan}番${evalRes.fu}符 ${pts}`;
}

export const RIICHI_RULESET_SPEC = {
  id: 'mj-riichi',
  title: '立直麻将（WRC 2025）',
  version: '1.0.0',
  tileSet: '136',
  deadWallSize: 14,
  initialDoraCount: 1,
  kanDoraTiming: 'after_discard',
  autoReplaceFlowers: false,
  hideConcealedKongTiles: false,
  initialScore: 30000,
  defaultDealer: 0,
  roundWind: 'E',
  honba: 0,
  riichiSticks: 0,

  allowChow: true,
  allowPong: true,
  allowOpenKong: true,
  allowConcealedKong: true,
  allowAddedKong: true,
  allowRon: true,
  allowTsumo: true,
  allowRobKong: true,
  allowRobConcealedKong: false,
  allowRiichi: true,
  riichiMinScore: RIICHI_NO_MIN_SCORE,
  riichiMinWall: 1,
  multiWinMode: 'head_bump',
  continueAfterWin: false,
  minWallForKong: 1,
  maxTableKongs: 4,
  forbidKuikae: true,

  allowSevenPairs: true,
  strictSevenPairs: true,
  allowThirteenOrphans: true,
  require258Pair: false,
  wildTileCodes: [],

  ruleSummary: RULE_SUMMARY,

  resolveConfig(options = {}, base = {}) {
    const akaDora = options.akaDora !== undefined ? options.akaDora : 'none';
    if (!ALLOWED_AKA_DORA.includes(akaDora)) {
      throw new Error(
        `Invalid akaDora option "${String(akaDora)}". Expected one of: ${ALLOWED_AKA_DORA.join(', ')}`,
      );
    }

    const abortiveDraws =
      options.abortiveDraws !== undefined ? options.abortiveDraws : false;
    if (typeof abortiveDraws !== 'boolean') {
      throw new Error(`Invalid abortiveDraws option: expected boolean`);
    }

    const kuitan = options.kuitan !== undefined ? options.kuitan : true;
    if (typeof kuitan !== 'boolean') {
      throw new Error(`Invalid kuitan option: expected boolean`);
    }

    const kiriageMangan =
      options.kiriageMangan !== undefined ? options.kiriageMangan : true;
    if (typeof kiriageMangan !== 'boolean') {
      throw new Error(`Invalid kiriageMangan option: expected boolean`);
    }

    const roundWind = options.roundWind !== undefined ? options.roundWind : (base.roundWind || 'E');
    if (!ALLOWED_WINDS.includes(roundWind)) {
      throw new Error(
        `Invalid roundWind "${String(roundWind)}". Expected one of: ${ALLOWED_WINDS.join(', ')}`,
      );
    }

    const multiWinMode =
      options.multiWinMode !== undefined
        ? options.multiWinMode
        : abortiveDraws
          ? 'abort_triple'
          : 'head_bump';
    if (!ALLOWED_MULTI_WIN_MODES.includes(multiWinMode)) {
      throw new Error(
        `Invalid multiWinMode "${String(multiWinMode)}". Expected one of: ${ALLOWED_MULTI_WIN_MODES.join(', ')}`,
      );
    }

    const nonWrcReasons = [];
    if (akaDora !== 'none') {
      nonWrcReasons.push(`开局启用赤宝牌（${akaDora}），明确非原版 WRC 2025 规则`);
    }
    if (abortiveDraws) {
      nonWrcReasons.push('开启项目途中流局桌规（含三家和流局），明确非原版 WRC 2025 规则');
    }
    if (!kuitan) {
      nonWrcReasons.push('关闭食断（门清断幺），非原版 WRC 2025 规则');
    }
    if (!kiriageMangan) {
      nonWrcReasons.push('关闭切上满贯，非原版 WRC 2025 规则');
    }
    if (multiWinMode !== 'head_bump' && !abortiveDraws) {
      nonWrcReasons.push(`多家荣和模式设为 "${multiWinMode}"（非 WRC 2025 头跳唯一和家）`);
    }

    const isVanillaWrc = nonWrcReasons.length === 0;
    const rulesProfile = isVanillaWrc ? 'wrc_2025' : 'riichi_house_rules';
    const rulesProfileLabel = isVanillaWrc
      ? 'WRC 2025 单局基准（非完整半庄赛事全套）'
      : '项目自定桌规（明确非 WRC 2025）';

    return {
      ...base,
      tileSet: resolveAkaTileSet(akaDora),
      akaDora,
      abortiveDraws,
      kuitan,
      kiriageMangan,
      roundWind,
      multiWinMode,
      allowRobConcealedKong: false,
      riichiMinScore: RIICHI_NO_MIN_SCORE,
      riichiMinWall: 1,
      rulesProfile,
      rulesProfileLabel,
      isVanillaWrc,
      nonWrcReasons,
    };
  },

  resolveTileSet(_options, config) {
    return resolveAkaTileSet(config.akaDora);
  },

  hooks: {
    initVariantState({ state, config }) {
      return {
        rulesProfile: config.rulesProfile,
        rulesProfileLabel: config.rulesProfileLabel,
        isVanillaWrc: config.isVanillaWrc,
        nonWrcReasons: [...(config.nonWrcReasons || [])],
        initialScores: state.players.map((p) => p.score),
        firstGoAroundUninterrupted: true,
        openingDiscards: [],
        doubleRiichiSeats: {},
        extraTempFuriten: [false, false, false, false],
        kongOwners: [],
        pao: {
          daisangen: [null, null, null, null],
          daisuushii: [null, null, null, null],
          suukantsu: [null, null, null, null],
        },
        lastWinSummary: null,
      };
    },

    validateWin(ctx) {
      // 1. WRC 2025 forbids robbing Concealed Kong (Ankan) outright, EVEN for Kokushi Musou
      if (ctx.isRobConcealedKong) {
        return { ok: false, reason: 'WRC 2025 禁止抢暗杠（含国士无双）' };
      }

      // 2. Furiten forbids BOTH regular Ron and Robbing an Added Kong (Tsumo remains allowed)
      if (ctx.winType !== 'tsumo') {
        const extraTemp = Boolean(ctx.variantState?.extraTempFuriten?.[ctx.seat]);
        if (ctx.isFuriten || extraTemp) {
          return { ok: false, reason: '振听状态下不可荣和或抢杠' };
        }
      }

      // 3. Evaluate WRC yaku & points WITHOUT peeking at hidden ura-dora!
      const evaluation = evaluateRiichiHand(ctx, { includeUraDora: false });
      if (!evaluation) {
        return { ok: false, reason: '无役不可和牌（宝牌不计作役种）' };
      }

      return { ok: true, details: evaluation };
    },

    canClaim(ctx) {
      // Strict WRC Riichi Ankan check: forbid okuri-kan / wait-structure mutation
      if (ctx.claimType === 'ankan') {
        const player = ctx.state.players[ctx.seat];
        if (player?.riichi) {
          return isRiichiAnkanStructurePreserved(player, ctx.code, RIICHI_STRUCT_OPTS);
        }
      }
      return true;
    },

    canDeclareRiichi() {
      // Core engine enforces: menzen, !riichi, score >= riichiMinScore (WRC allows < 1000 / negative),
      // liveWall >= riichiMinWall (1: WRC allows 1–3 remaining live tiles, disallows 0), structural tenpai.
      return true;
    },

    extraTurnActions({ state, player, variantState }) {
      // Kyuushu Kyuuhai (九种九牌) is ONLY available when house-rule `abortiveDraws` is enabled
      if (!state.config.abortiveDraws) return [];
      if (!variantState.firstGoAroundUninterrupted) return [];
      if (player.discardLog.length !== 0 || !player.drawnTile) return [];

      const all = [...player.hand, player.drawnTile];
      const uniqueOrphans = new Set(
        all.filter((t) => isTerminalOrHonor(t.code)).map((t) => t.code),
      );
      if (uniqueOrphans.size >= 9) {
        return [
          {
            id: 'kyuushu_kyuuhai',
            label: '九种九牌流局（项目途中流局桌规）',
            orphanCount: uniqueOrphans.size,
          },
        ];
      }
      return [];
    },

    applyExtraAction({ state, seat, action, helpers }) {
      if (action.id === 'kyuushu_kyuuhai' && state.config.abortiveDraws) {
        state.phase = 'ended';
        state.pendingClaims = null;
        state.pendingDiscard = null;
        state.pendingKong = null;
        state.settlement = {
          kind: 'abortive_draw',
          code: 'kyuushu_kyuuhai',
          reason: `${seat}号位宣告九种九牌中途流局（项目桌规）`,
          winners: [],
          scoreDeltas: [0, 0, 0, 0],
          details: { declaredBy: seat, orphanCount: action.orphanCount ?? 9 },
          revealedHands: helpers.buildRevealedHandsSummary(),
        };
        state.events.push({
          type: 'abortive_draw',
          turn: state.turnNumber,
          seat,
          code: 'kyuushu_kyuuhai',
          reason: state.settlement.reason,
        });
        return state;
      }
      return state;
    },

    onAfterDraw({ seat, variantState }) {
      variantState.extraTempFuriten[seat] = false;
    },

    onAfterDiscard({ state, seat, tile, isRiichiDeclare, variantState }) {
      // Accurately track Double Riichi for ANY seat on first uninterrupted go-around
      // (also clears core engine's doubleRiichi flag if an earlier Ankan broke first go-around)
      if (isRiichiDeclare && state.players[seat].riichi) {
        const isTrueDoubleRiichi =
          state.players[seat].discardLog.length === 1 &&
          variantState.firstGoAroundUninterrupted;
        state.players[seat].doubleRiichi = isTrueDoubleRiichi;
        if (isTrueDoubleRiichi) {
          variantState.doubleRiichiSeats[seat] = true;
        }
      }

      // Track first 4 uninterrupted discards (for optional Suufon Renda)
      if (variantState.firstGoAroundUninterrupted && variantState.openingDiscards.length < 4) {
        variantState.openingDiscards.push(tile.code);
      }

      // Mark temporary furiten for any other seat structurally waiting on `tile.code` (even yakuless)
      markMissedWaitTempFuriten(state, [seat], tile.code);
    },

    onAfterMeld({ state, seat, fromSeat, meld, variantState }) {
      // If discarder's first discard was a Riichi declaration that survived Ron and got called,
      // preserve Double Riichi credit iff the first go-around was still uninterrupted before this meld.
      if (
        state.players[fromSeat].riichi &&
        state.players[fromSeat].discardLog.length === 1
      ) {
        const isTrueDoubleRiichi = Boolean(variantState.firstGoAroundUninterrupted);
        state.players[fromSeat].doubleRiichi = isTrueDoubleRiichi;
        if (isTrueDoubleRiichi) {
          variantState.doubleRiichiSeats[fromSeat] = true;
        }
      }

      // Reveal pending Open/Added Kan dora once the post-kan discard survives Ron
      revealPendingKanDoraInState(state);

      // Clear temporary furiten for the claimer; mark missed-wait temp furiten for other seats
      variantState.extraTempFuriten[seat] = false;
      const calledTile = meld.tiles.find((t) => t.id === meld.calledTileId);
      if (calledTile) {
        markMissedWaitTempFuriten(state, [seat, fromSeat], calledTile.code);
      }

      // Any meld ends the uninterrupted first go-around
      variantState.firstGoAroundUninterrupted = false;

      // Track WRC 2025 Pao (责任拂) for Daisangen, Daisuushii, and Suukantsu (fed melds only)
      const player = state.players[seat];
      if (meld.type === MELD_TYPE.PONG || meld.type === MELD_TYPE.OPEN_KONG) {
        const dragonMelds = player.melds.filter(
          (m) => m.type !== MELD_TYPE.CHOW && isDragonTile(m.code),
        );
        if (
          isDragonTile(meld.code) &&
          dragonMelds.length === 3 &&
          variantState.pao.daisangen[seat] === null
        ) {
          variantState.pao.daisangen[seat] = fromSeat;
        }

        const windMelds = player.melds.filter(
          (m) => m.type !== MELD_TYPE.CHOW && isWindTile(m.code),
        );
        if (
          isWindTile(meld.code) &&
          windMelds.length === 4 &&
          variantState.pao.daisuushii[seat] === null
        ) {
          variantState.pao.daisuushii[seat] = fromSeat;
        }
      }

      if (meld.type === MELD_TYPE.OPEN_KONG) {
        const kongMelds = player.melds.filter(
          (m) =>
            m.type === MELD_TYPE.OPEN_KONG ||
            m.type === MELD_TYPE.CONCEALED_KONG ||
            m.type === MELD_TYPE.ADDED_KONG,
        );
        if (kongMelds.length === 4 && variantState.pao.suukantsu[seat] === null) {
          variantState.pao.suukantsu[seat] = fromSeat;
        }
      }
    },

    onKong({ state, seat, variantState }) {
      // If a previous Open/Added Kan still had a pending kan dora indicator,
      // reveal it upon declaring a subsequent Kan (before core increments pendingKanDora).
      revealPendingKanDoraInState(state);
      variantState.firstGoAroundUninterrupted = false;
      variantState.extraTempFuriten[seat] = false;
      variantState.kongOwners.push(seat);
    },

    checkAbortiveDraw({ state, config, trigger, variantState }) {
      // WRC 2025 default has NO abortive draws!
      if (!config.abortiveDraws) return null;

      if (trigger === 'after_discard') {
        // Suucha Riichi (四家立直)
        if (state.players.every((p) => p.riichi)) {
          return {
            code: 'suucha_riichi',
            reason: '四家立直中途流局（项目桌规）',
            scoreDeltas: [0, 0, 0, 0],
            details: { riichiSticksRemaining: state.riichiSticks },
          };
        }

        // Suufon Renda (四风连打)
        if (
          variantState.firstGoAroundUninterrupted &&
          variantState.openingDiscards.length === 4
        ) {
          const first = variantState.openingDiscards[0];
          if (
            isWindTile(first) &&
            variantState.openingDiscards.every((c) => c === first)
          ) {
            return {
              code: 'suufon_renda',
              reason: '四风连打中途流局（项目桌规）',
              scoreDeltas: [0, 0, 0, 0],
              details: { windCode: first },
            };
          }
        }
      }

      if (trigger === 'after_kong') {
        // Suukaikan (四杠散了): 4 kongs called by 2 or more distinct players
        if (
          variantState.kongOwners.length >= 4 &&
          new Set(variantState.kongOwners).size >= 2
        ) {
          return {
            code: 'suukaikan',
            reason: '四杠散了中途流局（项目桌规）',
            scoreDeltas: [0, 0, 0, 0],
            details: { kongOwners: [...variantState.kongOwners] },
          };
        }
      }

      return null;
    },

    scoreWin(ctx) {
      const { state, winners, winType, fromSeat, riichiSticks, honba, variantState } = ctx;
      const deltas = [0, 0, 0, 0];
      const winnerBreakdowns = [];

      for (let idx = 0; idx < winners.length; idx += 1) {
        const w = winners[idx];
        const isDealer = w.seat === state.dealer;
        const isRiichiWinner = Boolean(w.player.riichi);

        // Now that the win is committed, reveal & score ura-dora ONLY for Riichi winners
        const evalRes = evaluateRiichiHand(w, { includeUraDora: isRiichiWinner });
        if (!evalRes) {
          throw new Error(`Internal scoring error: seat ${w.seat} validated win but has no yaku`);
        }

        // Under WRC 2025 default (`head_bump`), only the closest winner resolves (`winners.length === 1`).
        // If house-rule multi-Ron is enabled (`all` / 2-way under `abort_triple`), only the closest winner
        // (`idx === 0`) receives table Riichi sticks and Honba bonus.
        const honbaBonus = winType === 'tsumo' || idx === 0 ? 300 * honba : 0;
        const riichiBonus = idx === 0 ? riichiSticks * 1000 : 0;

        const paoObligations = getActivePaoObligations(w.seat, evalRes, variantState);
        const transfers = [];

        const recordTransfer = (payer, amount, note) => {
          if (amount <= 0 || payer === w.seat) return;
          deltas[payer] -= amount;
          deltas[w.seat] += amount;
          transfers.push({ fromSeat: payer, toSeat: w.seat, amount, note });
        };

        if (paoObligations.length > 0 && evalRes.isYakuman) {
          const singleYakumanTotal = isDealer ? 48000 : 32000;
          const paoCount = Math.min(paoObligations.length, evalRes.yakumanMultiplier);
          const nonPaoCount = evalRes.yakumanMultiplier - paoCount;

          if (winType === 'tsumo') {
            for (let k = 0; k < paoCount; k += 1) {
              const ob = paoObligations[k];
              recordTransfer(ob.feederSeat, singleYakumanTotal, `包牌（${ob.yakuName}全责）`);
            }
            if (honbaBonus > 0) {
              recordTransfer(paoObligations[0].feederSeat, honbaBonus, '本场（包牌责任支付）');
            }
            if (nonPaoCount > 0) {
              const remBase = 8000 * nonPaoCount;
              const remPay = isDealer
                ? { dealer: 0, nonDealer: remBase * 2 }
                : { dealer: remBase * 2, nonDealer: remBase };
              for (let s = 0; s < state.seats; s += 1) {
                if (s === w.seat) continue;
                const amt = s === state.dealer ? remPay.dealer : remPay.nonDealer;
                recordTransfer(s, amt, '非包牌叠加役满自摸分担');
              }
            }
          } else {
            // Ron / Rob Kong with Pao
            for (let k = 0; k < paoCount; k += 1) {
              const ob = paoObligations[k];
              if (ob.feederSeat === fromSeat) {
                recordTransfer(fromSeat, singleYakumanTotal, `放铳兼包牌（${ob.yakuName}）`);
              } else {
                const half = singleYakumanTotal / 2;
                recordTransfer(ob.feederSeat, half, `包牌分担50%（${ob.yakuName}）`);
                recordTransfer(fromSeat, half, `放铳分担50%（${ob.yakuName}）`);
              }
            }
            if (nonPaoCount > 0) {
              recordTransfer(fromSeat, singleYakumanTotal * nonPaoCount, '非包牌叠加役满放铳');
            }
            if (honbaBonus > 0) {
              recordTransfer(fromSeat, honbaBonus, '本场');
            }
          }
        } else if (winType === 'tsumo') {
          for (let s = 0; s < state.seats; s += 1) {
            if (s === w.seat) continue;
            const basePay = isDealer
              ? evalRes.payment.tsumoAll
              : s === state.dealer
                ? evalRes.payment.tsumoDealer
                : evalRes.payment.tsumoNonDealer;
            recordTransfer(s, basePay + 100 * honba, honba > 0 ? '自摸+本场' : '自摸');
          }
        } else {
          // Regular Ron / Rob Kong
          recordTransfer(
            fromSeat,
            evalRes.payment.ron + honbaBonus,
            honbaBonus > 0 ? '荣和+本场' : '荣和',
          );
        }

        if (riichiBonus > 0) {
          deltas[w.seat] += riichiBonus;
        }

        winnerBreakdowns.push({
          seat: w.seat,
          seatWind: w.player.seatWind,
          isDealer,
          winType,
          fromSeat,
          winTile: { ...w.winTile },
          shape: evalRes.shape,
          waitType: evalRes.waitType,
          isYakuman: evalRes.isYakuman,
          yakumanMultiplier: evalRes.yakumanMultiplier,
          yaku: evalRes.yaku,
          yakuNames: evalRes.yakuNames,
          yakuHan: evalRes.yakuHan,
          dora: evalRes.dora,
          totalHan: evalRes.totalHan,
          fu: evalRes.fu,
          fuBreakdown: evalRes.fuBreakdown,
          basePoints: evalRes.basePoints,
          limitName: evalRes.limitName,
          isKiriage: evalRes.isKiriage,
          payment: evalRes.payment,
          honbaBonus,
          riichiBonus,
          pao: paoObligations,
          uraDoraRevealed: isRiichiWinner,
          transfers,
          netGain: deltas[w.seat],
        });
      }

      variantState.lastWinSummary = winnerBreakdowns;

      let reason;
      if (winners.length === 1) {
        const wb = winnerBreakdowns[0];
        const verb =
          winType === 'tsumo' ? '自摸' : winType === 'rob_kong' ? '抢杠荣和' : '荣和';
        const role = wb.isDealer ? '庄家' : '子家';
        const tag = formatWinScoreTag(wb, wb.isDealer, winType);
        const doraTag = wb.dora.total > 0 ? `、宝牌${wb.dora.total}` : '';
        reason = `${wb.seat}号位${role}${verb}（${tag}：${wb.yakuNames.join('、')}${doraTag}）`;
      } else {
        const prefix = winners.length === 3 ? '三响' : '双响';
        const parts = winnerBreakdowns.map(
          (wb) => `${wb.seat}号位(${formatWinScoreTag(wb, wb.isDealer, winType)})`,
        );
        reason = `${prefix}：${parts.join('、')}`;
      }

      return {
        scoreDeltas: deltas,
        riichiSticksAwarded: riichiSticks,
        winners: winners.map((w) => w.seat),
        reason,
        breakdown: {
          rulesProfile: state.config.rulesProfile,
          isVanillaWrc: Boolean(state.config.isVanillaWrc),
          nonWrcReasons: [...(state.config.nonWrcReasons || [])],
          winType,
          fromSeat,
          honba,
          riichiSticksAwarded: riichiSticks,
          doraIndicators: ctx.doraIndicators.map((t) => ({ ...t })),
          uraDoraIndicators: winners.some((w) => w.player.riichi)
            ? ctx.uraDoraIndicators.map((t) => ({ ...t }))
            : [],
          winners: winnerBreakdowns,
        },
      };
    },

    settleExhaustiveDraw({ state, tenpaiBySeat }) {
      const tenpaiSeats = tenpaiBySeat.filter((t) => t.isTenpai).map((t) => t.seat);
      const notenSeats = tenpaiBySeat.filter((t) => !t.isTenpai).map((t) => t.seat);
      const deltas = [0, 0, 0, 0];

      if (tenpaiSeats.length > 0 && tenpaiSeats.length < 4) {
        const gain = 3000 / tenpaiSeats.length;
        const loss = 3000 / notenSeats.length;
        for (const s of tenpaiSeats) deltas[s] = gain;
        for (const s of notenSeats) deltas[s] = -loss;
      }

      const dealerTenpai = tenpaiSeats.includes(state.dealer);
      const waitsBySeat = Object.fromEntries(
        tenpaiBySeat.map((t) => [t.seat, [...t.waits]]),
      );

      let reason;
      if (tenpaiSeats.length === 0) {
        reason = '荒牌流局（全员不听，无罚符）';
      } else if (tenpaiSeats.length === 4) {
        reason = '荒牌流局（全员听牌，无罚符）';
      } else {
        reason = `荒牌流局（听牌：${tenpaiSeats.map((s) => `${s}号位`).join('、')}；不听罚符结算）`;
      }

      return {
        scoreDeltas: deltas,
        reason,
        winners: [],
        breakdown: {
          rulesProfile: state.config.rulesProfile,
          isVanillaWrc: Boolean(state.config.isVanillaWrc),
          nonWrcReasons: [...(state.config.nonWrcReasons || [])],
          nagashiMangan: false,
          tenpaiSeats,
          notenSeats,
          dealerTenpai,
          waitsBySeat,
          riichiSticksRemaining: state.riichiSticks,
        },
      };
    },

    formatOutcome({ state, defaultOutcome, variantState }) {
      const winSummaryBySeat = new Map();
      if (Array.isArray(variantState?.lastWinSummary)) {
        for (const wb of variantState.lastWinSummary) {
          winSummaryBySeat.set(wb.seat, wb);
        }
      }

      const tenpaiSet = new Set(state.settlement?.tenpaiSeats || []);
      for (const wb of winSummaryBySeat.values()) {
        tenpaiSet.add(wb.seat);
      }

      // Compute WRC rankings (higher score first; ties broken by seat order from dealer)
      const order = [0, 1, 2, 3].sort((a, b) => {
        const diff = state.players[b].score - state.players[a].score;
        if (diff !== 0) return diff;
        return seatDistance(state.dealer, a, 4) - seatDistance(state.dealer, b, 4);
      });
      const rankBySeat = new Array(4);
      for (let r = 0; r < 4; r += 1) {
        rankBySeat[order[r]] = r + 1;
      }

      const initialScores = Array.isArray(variantState?.initialScores)
        ? variantState.initialScores
        : [
            state.config.initialScore,
            state.config.initialScore,
            state.config.initialScore,
            state.config.initialScore,
          ];
      const deltas = state.players.map((p, s) => p.score - initialScores[s]);

      const seatResults = state.players.map((p, s) => {
        const wb = winSummaryBySeat.get(s) || null;
        return {
          seat: s,
          seatWind: p.seatWind,
          isDealer: s === state.dealer,
          score: p.score,
          delta: deltas[s],
          rank: rankBySeat[s],
          won: p.won,
          riichi: p.riichi,
          tenpai: tenpaiSet.has(s),
          yaku: wb ? wb.yaku : [],
          yakuNames: wb ? wb.yakuNames : [],
          han: wb ? wb.totalHan : 0,
          fu: wb ? wb.fu : null,
          doraCount: wb ? wb.dora.total : 0,
          limitName: wb ? wb.limitName : null,
        };
      });

      return {
        ...defaultOutcome,
        deltas,
        rulesProfile: state.config.rulesProfile,
        rulesProfileLabel: state.config.rulesProfileLabel,
        isVanillaWrc: Boolean(state.config.isVanillaWrc),
        nonWrcReasons: [...(state.config.nonWrcReasons || [])],
        riichiSticksRemaining: state.riichiSticks,
        seatResults,
      };
    },

    augmentObservation(baseView, state, seat) {
      let selfFuriten = null;
      if (seat !== null && state.phase !== 'ended') {
        const coreFuriten = isPlayerFuriten(state, seat, RIICHI_RULESET_SPEC);
        const extraTemp = Boolean(state.variantState?.extraTempFuriten?.[seat]);
        selfFuriten = {
          isFuriten: coreFuriten.isFuriten || extraTemp,
          discardFuriten: coreFuriten.discardFuriten,
          tempFuriten: coreFuriten.tempFuriten || extraTemp,
          riichiFuriten: coreFuriten.riichiFuriten,
          waitCodes: coreFuriten.waitCodes,
        };
      }

      const uraDoraCodes = Array.isArray(baseView.uraDoraIndicators)
        ? baseView.uraDoraIndicators.map((t) => nextDoraCode(t.code))
        : [];

      return {
        rulesProfile: state.config.rulesProfile,
        rulesProfileLabel: state.config.rulesProfileLabel,
        isVanillaWrc: Boolean(state.config.isVanillaWrc),
        nonWrcReasons: [...(state.config.nonWrcReasons || [])],
        riichiConfig: {
          akaDora: state.config.akaDora,
          abortiveDraws: state.config.abortiveDraws,
          kuitan: state.config.kuitan,
          kiriageMangan: state.config.kiriageMangan,
          allowNegativeScoreRiichi: true,
          riichiMinWall: state.config.riichiMinWall,
          allowRobConcealedKong: state.config.allowRobConcealedKong,
          doubleWindPairFu: 2,
          han13Limit: 'yonbaiman',
          multiWinMode: state.config.multiWinMode,
          paoYakuman: ['daisangen', 'daisuushii', 'suukantsu'],
          nagashiMangan: false,
        },
        selfFuriten,
        uraDoraCodes,
        riichiPlayers: state.players.filter((p) => p.riichi).map((p) => p.seat),
      };
    },
  },
};
