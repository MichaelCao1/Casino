export const GOLDEN_FIXTURES = Object.freeze({
  INITIAL_OPENING: Object.freeze({
    name: '标准开局与经典中炮开局',
    fen: 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1',
    expectedRedLegalCount: 44,
    sampleOpeningSequence: [
      { seat: 0, id: 'h2e2', label: '炮二平五' },
      { seat: 1, id: 'h9g7', label: '马8进7' },
      { seat: 0, id: 'h0g2', label: '马二进三' },
      { seat: 1, id: 'i9h9', label: '车9平8' },
      { seat: 0, id: 'i0h0', label: '车一平二' },
      { seat: 1, id: 'b9c7', label: '马2进3' },
    ],
  }),

  HORSE_BLOCKING: Object.freeze({
    name: '蹩马腿（己方子与敌方子均可蹩腿）',
    fen: '3k5/9/9/9/9/9/4P4/4Np3/9/4K4 w - - 0 1',
    horseCoord: 'e2',
    expectedLegalHorseMoves: ['e2c3', 'e2c1', 'e2d0', 'e2f0'],
    expectedBlockedHorseMoves: ['e2d4', 'e2f4', 'e2g3', 'e2g1'],
  }),

  HORSE_CHECK_BLOCKED_BY_LEG: Object.freeze({
    name: '马腿被蹩时不构成将军，让开马腿即构成将军',
    blockedFen: '4k4/3n5/3N5/9/9/9/9/9/9/3K5 b - - 0 1',
    unblockedFen: '4k4/4n4/3N5/9/9/9/9/9/9/3K5 b - - 0 1',
  }),

  ELEPHANT_EYE_AND_RIVER: Object.freeze({
    name: '塞象眼与相/象不可过河',
    fen: '3k5/9/9/9/9/2B6/3p5/9/9/4K4 w - - 0 1',
    elephantCoord: 'c4',
    expectedLegalElephantMoves: ['c4a2'],
    expectedIllegalElephantMoves: ['c4e2', 'c4a6', 'c4e6'],
  }),

  CANNON_SCREEN: Object.freeze({
    name: '炮架规则（无架不吃、隔一子吃、隔二子不吃、不可隔子落空位）',
    fen: '3kr4/4p4/9/4P4/9/4C1p1n/9/9/9/5K3 w - - 0 1',
    cannonCoord: 'e4',
    expectedLegalCannonMoves: ['e4e5', 'e4e8', 'e4f4', 'e4i4', 'e4d4', 'e4c4', 'e4b4', 'e4a4', 'e4e3', 'e4e2', 'e4e1', 'e4e0'],
    expectedIllegalCannonMoves: ['e4e6', 'e4e7', 'e4e9', 'e4g4', 'e4h4'],
  }),

  FLYING_GENERALS_PIN: Object.freeze({
    name: '飞将牵制（阻隔将帅的唯一棋子不可离开纵线）',
    fen: '4k4/9/9/9/9/4R4/9/9/9/4K4 w - - 0 1',
    legalVerticalMoves: ['e4e5', 'e4e8', 'e4e3', 'e4e1'],
    illegalOffFileMoves: ['e4d4', 'e4f4', 'e4a4', 'e4i4'],
  }),

  FLYING_GENERALS_KING_STEP: Object.freeze({
    name: '飞将禁手（帅不可直接走至与将照面的纵线）',
    fen: '4k4/9/9/9/9/P8/9/9/9/3K5 w - - 0 1',
    illegalKingMove: 'd0e0',
    legalKingMove: 'd0d1',
  }),

  SELF_CHECK_CANNON_SCREEN: Object.freeze({
    name: '被炮将军时吃掉炮架仍处被将（须垫第二子或避将）',
    fen: '3k5/9/4c4/9/9/R3p4/9/9/9/3AK4 w - - 0 1',
    illegalMoves: ['a4e4', 'e0e1', 'a4a7'],
    legalMoves: ['d0e1', 'e0f0'],
  }),

  SOLDIER_RIVER: Object.freeze({
    name: '兵/卒过河前仅直进、过河后可横走且均不可后退',
    fen: '3k5/9/9/9/4p4/4P4/9/9/9/5K3 w - - 0 1',
    crossMove: 'e4e5',
    illegalBeforeCross: ['e4d4', 'e4f4', 'e4e3'],
    blackFillerMove: 'd9d8',
    legalAfterCross: ['e5e6', 'e5d5', 'e5f5'],
    illegalAfterCross: ['e5e4'],
  }),

  PALACE_BOUNDS: Object.freeze({
    name: '帅/将与仕/士不得走出九宫',
    fen: '3k5/9/3a5/9/9/P8/9/3A5/9/4K4 w - - 0 1',
    legalAdvisorMoves: ['d2e1'],
    illegalAdvisorMoves: ['d2c3', 'd2e3', 'd2c1'],
    kingToRightCorner: 'e0f0',
    illegalKingOutOfPalace: 'f0g0',
  }),

  CHECKMATE_IN_ONE: Object.freeze({
    name: '双车错一步将死',
    fen: '4k4/R8/1R7/9/9/9/9/9/9/5K3 w - - 0 1',
    winningMove: 'b7b9',
    expectedWinnerSeat: 0,
    expectedTerminationKind: 'checkmate',
  }),

  STALEMATE_LOSS_IN_ONE: Object.freeze({
    name: '困毙判负（黑方未被将军但无任何合法着法，红方胜）',
    fen: '4k4/9/R8/9/9/3R5/9/9/9/5K3 w - - 0 1',
    winningMove: 'a7a8',
    expectedWinnerSeat: 0,
    expectedTerminationKind: 'stalemate',
  }),

  LONG_CHECK_PERPETUAL: Object.freeze({
    name: '单方长将违例判负（及第 8 步警告后变着脱险）',
    fen: '4k4/R8/9/9/9/9/9/9/9/3K5 w - - 0 1',
    movesBeforeDecision: ['a8a9', 'e9e8', 'a9a8', 'e8e9', 'a8a9', 'e9e8', 'a9a8', 'e8e9'],
    forbidRepeatingMove: 'a8a9',
    safeVariationMove: 'a8a7',
    expectedWinnerSeatOnViolation: 1,
    expectedTerminationKind: 'long_check_loss',
  }),

  MUTUAL_LONG_CHECK_DRAW: Object.freeze({
    name: '双方长将循环不变作和',
    fen: '4rk3/9/9/4c4/4P4/9/9/9/9/4KC3 w - - 0 1',
    cycleMoves: ['e5f5', 'e6f6', 'f5e5', 'f6e6', 'e5f5', 'e6f6', 'f5e5', 'f6e6'],
    expectedTerminationKind: 'mutual_long_check_draw',
  }),

  REPETITION_DRAW: Object.freeze({
    name: '普通三次重复局面（不变作和）',
    fen: '3k5/r8/9/9/9/9/9/9/R8/5K3 w - - 0 1',
    cycleMoves: ['a1b1', 'a8b8', 'b1a1', 'b8a8', 'a1b1', 'a8b8', 'b1a1', 'b8a8'],
    expectedTerminationKind: 'repetition_draw',
  }),

  NATURAL_LIMIT_DRAW: Object.freeze({
    name: '自然限着无吃子和棋（测试 10 半回合边界）',
    fen: '3k5/8r/9/9/9/9/9/9/R8/5K3 w - - 0 1',
    noCaptureLimit: 10,
    moves: ['a1a2', 'i8i7', 'a2a3', 'i7i6', 'a3a4', 'i6i5', 'a4a5', 'i5i4', 'a5a6', 'i4i3'],
    expectedTerminationKind: 'natural_limit_draw',
  }),

  INSUFFICIENT_MATERIAL_DRAW: Object.freeze({
    name: '双方均无进攻子力判和',
    fen: '3k5/9/9/9/9/9/9/4B4/9/2p1K4 w - - 0 1',
    captureLastAttackerMove: 'e2c0',
    expectedTerminationKind: 'insufficient_material_draw',
  }),

  TACTICAL_FREE_CHARIOT: Object.freeze({
    name: '战术识别（吃无根车为唯一最优，优于兑车与送车）',
    // Simple zero-countercheck position: both kings are fully shielded by standard advisors and
    // mutually defended elephants, so neither side has checking forks or back-rank traps.
    // - e5c5 captures the completely undefended c5 chariot (strictly unique best at all levels 1..10),
    // - e5e7 captures the e7 chariot defended by both c9/g9 elephants (rook trade, ~-870 cp vs e5c5),
    // - e5f5 hangs the e5 chariot to c5f5 for free (~-1800 cp vs e5c5).
    fen: '2bak1b2/4a4/4r4/9/2r1R4/9/9/4B4/4A4/3AK1B2 w - - 0 1',
    bestMove: 'e5c5',
    tradeMove: 'e5e7',
    blunderMove: 'e5f5',
  }),

  TACTICAL_POISONED_CHARIOT: Object.freeze({
    name: '双车反击陷阱（浅层估值与含回吃延伸的 2–3 级搜索偏好 e5c5，深层 4 步可识破底线杀着反击）',
    // Preserved interesting position from commit 2b75275 for evaluator regression & quiescence testing:
    // - At 2-ply static search (qDepth=0), e5c5 uniquely beats e5e7 and e5f5.
    // - Bounded quiescence recapture continuation resolves 1. e5c5 e7f7+ 2. i1f1 f7f1+ 3. f0f1,
    //   preventing the qDepth=0 horizon illusion so Level 2 and Level 3 both prefer e5c5.
    // - At 4-ply search (Level 5), vacating the e-file exposes Black's genuine forced counterattack:
    //   1. e5c5 a7a0+! (2. f0f1 e7f7+ 3. c5f5 f7f5# checkmate via the open e-file flying-general pin).
    fen: '3aka3/9/r3r4/9/2r1R4/6B2/9/8B/8R/5K3 w - - 0 1',
    bestMove: 'e5c5',
    tradeMove: 'e5e7',
    blunderMove: 'e5f5',
    mateRefutationMoves: ['e5c5', 'a7a0', 'f0f1', 'e7f7', 'c5f5', 'f7f5'],
    expectedRefutationTermination: 'checkmate',
  }),

  TACTICAL_ZWISCHENZUG: Object.freeze({
    name: '顿挫将军战术（先手 i1i9 将军优于直接吃车 e5c5）',
    // Original open-back-rank position: 1. i1i9+ is a genuine zwischenzug check.
    // - If Black interposes 1... e7e9, Red forces checkmate in 3 (2. i9e9+ d9d8 3. e5e8+ d8d7 4. e9d9#).
    // - If Black evades 1... d9d8, Red still captures the hanging c5 chariot (2. e5c5) with a free tempo.
    fen: '3k5/9/r3r4/9/2r1R4/9/9/9/8R/5K3 w - - 0 1',
    zwischenzugMove: 'i1i9',
    immediateCaptureMove: 'e5c5',
    evasionReply: 'd9d8',
    interposeRefutationMoves: ['i1i9', 'e7e9', 'i9e9', 'd9d8', 'e5e8', 'd8d7', 'e9d9'],
    expectedRefutationTermination: 'checkmate',
  }),
});
