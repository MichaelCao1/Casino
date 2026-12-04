# `mahjong-core` — Four-Seat Authoritative Mahjong Engine Toolkit

> **Important Scope Notice:** `src/games/mahjong-core/` is a shared authoritative engine toolkit and plugin factory. It is **not** a standalone playable Mahjong variant, and no generic configuration here counts as any variant. Each of the six requested Mahjong plugins (`mj-riichi`, `mj-sichuan`, `mj-guangdong`, `mj-tuidaohu`, `mj-hunan`, `mj-changsha`) must live in its own `src/games/<id>/` directory with its own ruleset module, rulebook card, scoring table, and golden fixtures.

## Quick Start: Factory API

```js
import {
  createMahjongPlugin,
  createSwapThreePhase,
  createDingQuePhase,
} from '../mahjong-core/index.mjs';

export default createMahjongPlugin({
  id: 'mj-<variant>',
  title: '具名麻将变体',
  version: '1.0.0',
  tileSet: '136', // '108' | '112_red_dragon' | '136' | '136_aka3' | '136_aka4' | '144' | Function
  ruleSummary: { /* shown to players pre-match */ },

  // Explicit rule flags & parameters...
  deadWallSize: 0,
  allowChow: true,
  allowRon: true,
  allowRobKong: true,
  continueAfterWin: false,
  multiWinMode: 'all', // 'all' | 'head_bump' | 'abort_triple'

  // Optional pre-play setup phases (simultaneous or sequential)
  setupPhases: [],

  // Explicit variant hooks
  hooks: {
    initVariantState(ctx) { return {}; },
    customWinShapes(ctx) { return []; },
    validateWin(ctx) { return { ok: true, details: {} }; },
    canClaim(ctx) { return true; },
    canDeclareRiichi(ctx) { return true; },
    filterDiscardTiles(ctx) { return ctx.candidates; },
    extraTurnActions(ctx) { return []; },
    applyExtraAction(ctx) {},
    onKong(ctx) {},
    onAfterDraw(ctx) {},
    onAfterDiscard(ctx) {},
    onAfterMeld(ctx) {},
    checkAbortiveDraw(ctx) { return null; },
    scoreWin(ctx) { /* returns { scoreDeltas, reason, breakdown, winners?, riichiSticksAwarded? } */ },
    shouldContinueAfterWin(ctx) { return false; },
    nextTurnAfterWin(ctx) { /* returns seat 0..3 */ },
    settleExhaustiveDraw(ctx) { /* returns { scoreDeltas, reason, winners?, breakdown? } */ },
    formatOutcome(ctx) { return ctx.defaultOutcome; },
    augmentObservation(baseView, state, seat) { return null; },
    botScoreAction(view, action, baseScore, ctx) { return baseScore; },
  },
});
```

## Exported Plugin Interface (`CONTRACT.md` v1)

`createMahjongPlugin(ruleset)` returns a complete authoritative plugin object:

- `id`, `title`, `version`, `evaluatorVersion`, `minSeats: 4`, `maxSeats: 4`, `ruleSummary`
- `create({ seats = 4, rng, options })` — builds a unique-ID deck (`0..N-1`), shuffles with unbiased `rng` (or validated `options.wallSpec` for golden fixtures), carves optional dead wall, deals 13 tiles per seat + 14th tile into `dealer.drawnTile`, auto-replaces flowers if configured, and enters any `setupPhases`.
- `observe(state, seat)` — `seat ∈ {0,1,2,3}` or `null` (spectator). Strictly strips `liveWall`, `rinshanTiles`, unrevealed dora/ura-dora, `deadWallOverflow`, hidden claim states, and other players' concealed hands/draws/swap picks.
- `actors(state)` — array of seats currently able to act (`[]` iff `phase === 'ended'`). Supports simultaneous multi-seat submission for setup phases and claim windows.
- `legal(state, seat)` — `[{ id, type, label, ...metadata }]`.
- `apply(state, seat, actionId)` — pure immutable transition returning next JSON-serializable state; throws on illegal seat, phase, or action. Never reads wall-clock time or `Math.random()`.
- `outcome(state)` — `null` while live; `{ winners, scores, deltas, reason, settlement }` when ended.
- `bot(stateView, legalActions, level)` — deterministic, zero-leak bot (`'easy' | 'normal' | 'hard' | profile`).
- `signals(stateView, legalActions)` — flat scalar dictionary for declarative Bot rules.
- `evaluate(stateView, legalActions, budget)` — `{ metric: 'expected_utility', calibrated: false, evaluatorVersion, samples, values, bestAction }`.

## Canonical Action IDs

| Phase | Action ID | Meaning |
|---|---|---|
| `setup` (`swap_three`) | `swap_pick:<tileId>` | Select 1 of 3 same-suit tiles to swap |
| `setup` (`ding_que`) | `void:m` / `void:p` / `void:s` | Choose void suit |
| `play_turn` | `tsumo` | Declare self-draw win |
| `play_turn` | `discard:<tileId>` | Discard specific physical tile entity (distinguishes red fives & tsumogiri/tedashi) |
| `play_turn` | `riichi:<tileId>` | Declare Riichi and discard `<tileId>` |
| `play_turn` | `ankan:<code>` | Concealed kong using 4 copies of `<code>` |
| `play_turn` | `kakan:<meldIndex>:<tileId>` | Upgrade existing Pong at `<meldIndex>` to Added Kong |
| `claim_window` | `ron` | Claim winning discard |
| `claim_window` | `kong` | Claim Open Kong (明杠) |
| `claim_window` | `pong:<id1>,<id2>` | Claim Pong using exact hand tile IDs |
| `claim_window` | `chow:<id1>,<id2>` | Claim Chow (counterclockwise next active seat only) |
| `claim_window` / `rob_kong_window` | `pass` | Decline claim (sets temporary/riichi furiten & `passedWinTiles` if Ron was available) |
| `rob_kong_window` | `ron` | Rob Added Kong (抢杠胡) or Concealed Kong (if enabled) |

Claim resolution strictly enforces priority **`WIN (3) > KONG (2) = PONG (2) > CHOW (1) > PASS (0)`** regardless of simultaneous submission order.

## Explicit Hook Coverage for the Six Independent Variants

| Variant Plugin | Deck & Wall | Setup Phases | Core Flags | Key Hooks Used |
|---|---|---|---|---|
| `mj-riichi` | `136_aka3` / `136_aka4` / `136`, `deadWallSize: 14`, `initialDoraCount: 1`, `kanDoraTiming` | None | `allowRiichi: true`, `allowChow: true`, `strictSevenPairs: true`, `allowThirteenOrphans: true`, `forbidKuikae: true`, `allowRobConcealedKong: true`, `multiWinMode` | `validateWin` (yaku >= 1 + built-in `ctx.isFuriten`), `extraTurnActions` (`kyuushu_kyuuhai`), `checkAbortiveDraw` (四风连打/四家立直/四杠散了/三家和), `scoreWin` (符/番/宝牌/里宝牌/本场/立直棒), `settleExhaustiveDraw` (听牌罚符/流局满贯) |
| `mj-sichuan` | `108`, `deadWallSize: 0` | `[createSwapThreePhase(), createDingQuePhase()]` | `allowChow: false`, `continueAfterWin: true`, `strictSevenPairs: false`, `multiWinMode: 'all'` | `validateWin` (no `voidSuit` tiles, 番/根), `canClaim` (forbid `voidSuit` meld), `filterDiscardTiles` (optional void-first), `onKong` (刮风下雨 instant transfers & ledger), `scoreWin` (杠上炮/呼叫转移/血战立即清算), `settleExhaustiveDraw` (查花猪/查叫/退税) |
| `mj-guangdong` | `136` or `144`, `deadWallSize: 0` | None | `allowChow` (configurable), `strictSevenPairs: false`, `allowRobKong: true` | `validateWin` (起胡番数门槛 + `ctx.passedWinTiles` 过水不胡), `scoreWin` (番表封顶 + `meld.fromSeat` 包牌 + `ctx.remainingWall` 买马) |
| `mj-tuidaohu` | `108` or `136`, `deadWallSize: 0` | None | `allowChow: false`, `allowRon` (false for zimo-only / true for dianpao), `allowRobKong: true` | `validateWin`, `onKong`, `scoreWin` (named regional house rules) |
| `mj-hunan` | `112_red_dragon` or `108`, `deadWallSize: 0` | None | `wildTileCodes: ['7z']` (for Red Dragon variant), `allowChow: false`, `allowRobKong: true` | `customWinShapes` (e.g. 4 Red Dragons), `validateWin`, `scoreWin` (`ctx.remainingWall` 抓鸟) |
| `mj-changsha` | `108`, `deadWallSize: 0` | Custom `opening_hu` phase (起手胡) | `allowChow: true`, `strictSevenPairs: false`, `multiWinMode: 'all'` | `customWinShapes` (将将胡 all-258), `validateWin` (258 pair restriction for 平胡 + 大胡免将), `extraTurnActions` (开杠/海底), `scoreWin` (扎鸟 + 一炮多响多方记分) |

## Toolkit Utilities Re-Exported from `index.mjs`

- **Tiles & Wall:** `buildTileDeck`, `buildWall`, `createSeededRng`, `normalizeRng`, `sortTiles`, `formatTileLabel`, `nextDoraCode`, `is258Tile`, `isTerminalOrHonor`, `isSimpleTile`, `auditTileConservation`, `collectAllTileIds`
- **Hand & Ready Engine:** `countTiles34`, `decomposeStandardHand`, `detectSevenPairs`, `detectThirteenOrphans`, `classifyWait`, `checkWin`, `findWaits`, `findTenpaiDiscards`, `estimateShanten`, `countVisibleTiles`, `calculateUkeire`
- **Setup Phases:** `createSwapThreePhase`, `createDingQuePhase`, `getActiveSetupPhase`, `advanceSetupPhases`
- **Security & Observation:** `observeState`, `assertNoInformationLeak`
- **Bot & Evaluation:** `MAHJONG_EVALUATOR_VERSION`, `resolveMahjongEvaluatorVersion`, `chooseMahjongBotAction`, `extractMahjongSignals`, `evaluateMahjongActions`
