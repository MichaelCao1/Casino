export const GOLDEN_FIXTURES = {
  checkmate: {
    foolsMate: {
      name: '愚人杀（2 回合黑方将死）',
      moves: ['f2f3', 'e7e5', 'g2g4', 'd8h4'],
      expectedOutcome: {
        winners: [1],
        scores: [0, 1],
        code: 'checkmate',
        winnerColor: 'b',
      },
    },
    scholarsMate: {
      name: '学者杀（4 回合白方将死）',
      moves: ['e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5', 'g8f6', 'h5f7'],
      expectedOutcome: {
        winners: [0],
        scores: [1, 0],
        code: 'checkmate',
        winnerColor: 'w',
      },
    },
    backRankMate: {
      name: '底线将死',
      fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1',
      winningMove: 'd1d8',
      expectedOutcome: {
        winners: [0],
        scores: [1, 0],
        code: 'checkmate',
        winnerColor: 'w',
      },
    },
  },

  castling: {
    legalKingsideAndQueenside: {
      name: '白方王翼易位与黑方后翼易位',
      moves: [
        'e2e4', 'd7d5',
        'g1f3', 'c8f5',
        'f1e2', 'b8c6',
        'e1g1', 'd8d7',
        'd2d3', 'e8c8',
      ],
      expectedWhiteKingSquare: 'g1',
      expectedWhiteRookSquare: 'f1',
      expectedBlackKingSquare: 'c8',
      expectedBlackRookSquare: 'd8',
    },
    forbiddenThroughAttackedSquare: {
      name: '王翼易位穿越受攻格 f1 应被禁止，后翼易位合法',
      fen: 'r3k2r/8/b7/8/8/8/8/R3K2R w KQkq - 0 1',
      forbiddenMove: 'e1g1',
      allowedMove: 'e1c1',
    },
    forbiddenOutOfCheck: {
      name: '被将军时禁止任何王车易位',
      fen: '4k3/8/8/8/8/8/4r3/R3K2R w KQ - 0 1',
      forbiddenMoves: ['e1g1', 'e1c1'],
    },
    forbiddenIntoCheck: {
      name: '易位目标格 g1 受黑车攻击时禁止王翼易位',
      fen: '4k1r1/8/8/8/8/8/8/R3K2R w KQ - 0 1',
      forbiddenMove: 'e1g1',
      allowedMove: 'e1c1',
    },
    forbiddenAfterKingMoved: {
      name: '王移动后即使回位也永久丧失易位权',
      fen: '4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1',
      moves: ['e1d1', 'e8d8', 'd1e1', 'd8e8'],
      forbiddenMoves: ['e1g1', 'e1c1'],
    },
  },

  promotion: {
    fourChoicesAndCapture: {
      name: '兵升变提供后/车/象/马四选及吃子升变',
      fen: '4k2r/6P1/8/8/8/8/8/4K3 w - - 0 1',
      expectedPushPromotions: ['g7g8q', 'g7g8r', 'g7g8b', 'g7g8n'],
      expectedCapturePromotions: ['g7h8q', 'g7h8r', 'g7h8b', 'g7h8n'],
      invalidUnpromotedMoves: ['g7g8', 'g7h8'],
      underpromotionMove: 'g7g8n',
    },
  },

  enPassant: {
    standardAndExpiry: {
      name: '标准吃过路兵与次回合过期失效',
      setupMoves: ['e2e4', 'a7a6', 'e4e5', 'd7d5'],
      enPassantMove: 'e5d6',
      capturedPawnSquare: 'd5',
      nonCaptureMoves: ['a2a3', 'a6a5'],
    },
    forbiddenHorizontalPin: {
      name: '横向牵制下的吃过路兵会暴露己方王，必须禁止',
      fen: '4k3/4p3/8/K2P3r/8/8/8/8 b - - 0 1',
      triggerMove: 'e7e5',
      forbiddenEnPassantMove: 'd5e6',
      allowedPawnPush: 'd5d6',
    },
  },

  automaticDraws: {
    stalemate: {
      name: '逼和（无子可动且未被将军）',
      fen: '7k/5K2/8/6Q1/8/8/8/8 w - - 0 1',
      stalemateMove: 'g5g6',
      expectedOutcome: {
        winners: [],
        scores: [0.5, 0.5],
        code: 'stalemate',
      },
    },
    insufficientMaterial: {
      name: '单象对单王子力不足自动和棋',
      fen: '7k/8/8/8/8/8/4r3/4KB2 w - - 0 1',
      triggerMove: 'e1e2',
      expectedOutcome: {
        winners: [],
        scores: [0.5, 0.5],
        code: 'insufficient_material',
      },
    },
  },

  repetitionAndDrawClaims: {
    knightDanceCycle: ['g1f3', 'g8f6', 'f3g1', 'f6g8'],
    fiftyMoveThreshold: {
      name: '五十步规则边界：第 98/99/100 半步与声明下一着、兵进重置时钟',
      fen98: '4k3/8/8/8/8/8/P7/4K2R w - - 98 60',
      fen: '4k3/8/8/8/8/8/P7/4K2R w - - 99 60',
      quietMoveTo100: 'h1g1',
      blackQuietMove: 'e8d8',
      whitePawnResetMove: 'a2a3',
    },
    fiftyMoveIntendedCaptureReset: {
      name: '第 99/100 半步吃子重置五十步时钟，吃子不可声明和棋，安静解将可声明和棋',
      fen99: '4k3/8/8/8/8/8/4r3/4K2R w - - 99 60',
      fen100: '4k3/8/8/8/8/8/4r3/4K2R w - - 100 60',
      captureResetMove: 'e1e2',
      quietClaimMoves: ['e1d1', 'e1f1'],
    },
    fiftyMoveIntendedCastling: {
      name: '第 99 半步王车易位不重置五十步时钟，可声明易位申诉五十步和棋（FIDE 9.3.1）',
      fen: '4k3/8/8/8/8/8/8/4K2R w K - 99 60',
      castlingMove: 'e1g1',
    },
    checkmateOverridesIntendedFiftyMove: {
      name: '第 99 半步将死着法优先于声明五十步和棋（FIDE 5.1.1 / 9.3.1）',
      fen99: '6k1/5ppp/8/8/8/8/8/3R2K1 w - - 99 60',
      fen100: '6k1/5ppp/8/8/8/8/8/3R2K1 w - - 100 60',
      winningMove: 'd1d8',
      quietDrawClaimMove: 'd1d7',
    },
    simultaneousThreefoldAndFiftyMove: {
      name: '声明着法同时满足 FIDE 9.2.1.1 三次重复与 9.3.1 五十步规则',
      fen: '4k3/8/8/8/8/8/8/4K2R w - - 92 60',
      setupMovesToPly7: ['h1g1', 'e8d8', 'g1h1', 'd8e8', 'h1g1', 'e8d8', 'g1h1'],
      bothClaimMove: 'd8e8',
      fiftyOnlyClaimMove: 'd8c8',
    },
    enPassantRepetitionNuance: {
      name: 'FIDE 9.2.2.1：首次可合法吃过路兵的局面与后续不可吃过路兵局面不计为重复',
      setupMoves: ['e2e4', 'a7a6', 'e4e5', 'd7d5'],
      cycle: ['g1f3', 'g8f6', 'f3g1', 'f6g8'],
    },
    castlingRightsRepetitionNuance: {
      name: 'FIDE 9.2.2.2：丧失易位权前后即使子位相同也不计为重复局面',
      fen: '4k3/8/8/8/8/8/8/4K2R w K - 0 1',
      cycle: ['h1g1', 'e8d8', 'g1h1', 'd8e8'],
    },
    seventyFiveMoveAutoDraw: {
      name: '七十五回合无吃子无兵进自动和棋（FIDE 9.6.2）',
      fen: '4k3/8/8/8/8/8/8/4K2R w - - 149 90',
      triggerMove: 'h1g1',
      expectedOutcome: {
        winners: [],
        scores: [0.5, 0.5],
        code: 'seventy_five_move',
      },
    },
    checkmateOverridesSeventyFiveMove: {
      name: '第 150 半步将死优先于七十五回合和棋（FIDE 9.6.2）',
      fen: '6k1/5ppp/8/8/8/8/8/3R2K1 w - - 149 90',
      winningMove: 'd1d8',
      expectedOutcome: {
        winners: [0],
        scores: [1, 0],
        code: 'checkmate',
      },
    },
  },

  tacticalBotPuzzles: {
    mateInOne: {
      name: '一步杀（底线车杀）',
      fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1',
      expectedMove: 'd1d8',
    },
    mateInTwo: {
      name: '两步杀（双将闷杀体系 1. Nh6+!）',
      fen: '6k1/5Npp/n7/8/8/1Q6/6PP/6K1 w - - 0 1',
      expectedMove: 'f7h6',
    },
    hangingQueen: {
      name: '吃掉无保护黑后',
      fen: '4k3/ppp2ppp/8/3q4/8/2N5/PPP2PPP/4K3 w - - 0 1',
      expectedMove: 'c3d5',
    },
    knightRoyalFork: {
      name: '马抽将捉后（1. Nc7+!）',
      fen: 'q3k3/5ppp/8/1N6/8/8/5PPP/4K3 w - - 0 1',
      expectedMove: 'b5c7',
    },
    saveAttackedQueen: {
      name: '避让受攻白后（且评估器对漏后误着给出显著决策损失）',
      fen: 'r2r2k1/5ppp/8/8/3Q4/8/5PPP/5RK1 w - - 0 1',
      blunderMove: 'g1h1',
      unsafeDestinations: ['d8', 'd7', 'd6', 'd5', 'd3', 'd2', 'd1', 'a4', 'a7', 'g7'],
    },
    losingSideClaimsDraw: {
      name: '少后劣势方遇到五十步规则应主动申诉和棋',
      fen: '4k3/8/8/1q6/8/8/8/4K3 w - - 100 60',
      expectedMove: 'claim_draw',
    },
    losingSideIntendedFiftyMove: {
      name: '少后劣势方在第 99 半步应主动声明下一着申诉五十步和棋（FIDE 9.3.1）',
      fen: '4k3/8/8/1q6/8/8/8/4K3 w - - 99 60',
      expectedActionPrefix: 'claim_draw:',
    },
    winningSideDeclinesDraw: {
      name: '多后优势方遇到五十步规则应拒绝申诉和棋并推兵重置五十步时钟争胜',
      fen: '4k3/8/8/8/1Q6/8/P7/4K3 w - - 100 60',
      forbiddenMove: 'claim_draw',
      expectedResetMoves: ['a2a3', 'a2a4'],
    },
    winningSideDeclinesIntendedFiftyMove: {
      name: '多后优势方在第 99 半步应拒绝声明五十步和棋并推兵重置时钟争胜',
      fen: '4k3/8/8/8/1Q6/8/P7/4K3 w - - 99 60',
      expectedResetMoves: ['a2a3', 'a2a4'],
    },
    endgameMopUpKQvsK: {
      name: '单后杀单王残局自博弈应逼边将死',
      fen: '8/8/8/4k3/8/8/3Q4/4K3 w - - 0 1',
      maxPlies: 80,
    },
  },
};

export default GOLDEN_FIXTURES;
