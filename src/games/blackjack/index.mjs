/**
 * Classic 6-Deck S17 Blackjack Game Engine Plugin (`src/games/blackjack/index.mjs`).
 *
 * Rules:
 * - 1–7 player seats plus independent dealer (not counted in minSeats/maxSeats)
 * - 6 decks (312 uniquely identified cards), 75% cut-card penetration, between-hand reshuffle
 * - Dealer stands on all 17s (S17), American peek on A/10 for natural blackjack
 * - Natural blackjack pays 3:2; regular wins pay 1:1; push returns wager
 * - Split equal-value pairs up to 4 hands, Double After Split (DAS) allowed
 * - Split Aces receive 1 card each and auto-stand (no resplit, 21 counts as 1:1)
 * - No insurance, no surrender
 * - Finite session (default 10 hands) with `hands: 1` tournament single-hand mode,
 *   trusted `startingStacks`/`stacks`, small-stack all-in clamping, and unambiguous
 *   `scoreMode: 'stacks'` / `startingStacks` / `finalStacks` / `netChips` / `seatResults` outcome accounting
 */

import {
  BOT_CONTRACT,
  GAME_CATEGORY,
  GAME_ID,
  GAME_TITLE,
  GAME_VERSION,
  MAX_HANDS_PER_SEAT,
  MAX_SEATS,
  MIN_SEATS,
  PUBLIC_OPTIONS,
  RESULT_LABELS,
  canSplitCards,
  classifySeatNetResult,
  computeLegalBetActions,
  computePublicShoeStats,
  createFreshShoe,
  createPrngFromRng,
  evaluateHand,
  publicCard,
  resolveDealRng,
  round2,
  round4,
  shuffleWithPrng,
  validateAndNormalizeOptions,
} from './rules.mjs';

import {
  ESTIMATOR_VERSION,
  EVALUATOR_VERSION,
  chooseBotAction,
  computeSignals,
  evaluatePosition,
} from './evaluator.mjs';

function cloneState(state) {
  return JSON.parse(JSON.stringify(state));
}

function assertValidState(state) {
  if (!state || typeof state !== 'object' || !Array.isArray(state.players) || !Array.isArray(state.shoe)) {
    throw new Error('Invalid blackjack game state');
  }
}

function findNextBettingSeat(players, startIndex) {
  for (let i = startIndex; i < players.length; i += 1) {
    if (!players[i].eliminated && !players[i].betPlaced) {
      return players[i].seat;
    }
  }
  return null;
}

function findNextPlayingCursor(players, startSeat, startHandIndex) {
  for (let s = startSeat; s < players.length; s += 1) {
    const p = players[s];
    const hStart = s === startSeat ? startHandIndex : 0;
    for (let h = hStart; h < p.hands.length; h += 1) {
      if (p.hands[h].status === 'playing') {
        return { seat: s, handIndex: h };
      }
    }
  }
  return null;
}

function drawCard(s) {
  if (s.shoe.length === 0) {
    // Emergency mid-hand reshuffle of discarded cards only (active table cards stay untouched)
    if (s.discard.length === 0) {
      throw new Error('Shoe and discard pile are both empty; cannot draw card');
    }
    const shuffled = shuffleWithPrng(s.discard, s.shoeRng);
    s.shoe = shuffled.items;
    s.shoeRng = shuffled.prng;
    s.discard = [];
    s.shoeNumber += 1;
    s.reshuffleCount += 1;
    s.cutCardReached = true;
    s.cutCardReachedDuringHand = true;
    s.history.push({
      type: 'emergency_reshuffle',
      handNumber: s.handNumber,
      shoeNumber: s.shoeNumber,
      cardsReturned: s.shoe.length,
      message: `第 ${s.handNumber} 手牌靴耗尽，已将弃牌堆 ${s.shoe.length} 张重洗补靴（第 ${s.shoeNumber} 靴）`,
    });
  }

  const card = s.shoe.shift();
  if (s.shoe.length <= s.cutCardRemaining && !s.cutCardReached) {
    s.cutCardReached = true;
    s.cutCardReachedDuringHand = true;
    s.history.push({
      type: 'cut_card',
      handNumber: s.handNumber,
      shoeNumber: s.shoeNumber,
      remainingCount: s.shoe.length,
      message: `第 ${s.handNumber} 手触及切牌点（余 ${s.shoe.length} 张），本手结束后将重洗整靴`,
    });
  }
  return card;
}

function buildOutcomeSummary(state) {
  const startingStacks = state.players.map((p) => round2(p.startingChips));
  const finalStacks = state.players.map((p) => round2(p.chips));
  const scores = finalStacks.slice();
  const netChips = state.players.map((p, idx) => round2(finalStacks[idx] - startingStacks[idx]));
  const netProfits = netChips.slice();
  const seatResults = netChips.map((net) => classifySeatNetResult(net));
  const handsPlayed = state.handResults.length;
  const endedEarly = handsPlayed < state.options.hands;

  let winners = [];
  let reason = '';

  if (state.seats === 1) {
    const net = netChips[0];
    if (handsPlayed === 0) {
      winners = [];
      reason = '玩家初始筹码为 0，牌局直接结束';
    } else if (net > 0) {
      winners = [0];
      reason = `已完成 ${handsPlayed} 手，玩家盈利 ${net} 筹码胜出`;
    } else if (net === 0) {
      winners = [];
      reason = `已完成 ${handsPlayed} 手，玩家与庄家打平`;
    } else {
      winners = [];
      reason = endedEarly
        ? `第 ${handsPlayed} 手后筹码归零，庄家胜出`
        : `已完成 ${handsPlayed} 手，庄家胜出`;
    }
  } else {
    const prefix = handsPlayed === 0
      ? '所有玩家初始筹码为 0'
      : (endedEarly
        ? `第 ${handsPlayed} 手后所有玩家筹码归零`
        : `已完成全部 ${handsPlayed} 手`);
    const maxChips = Math.max(...finalStacks);
    if (maxChips > 0) {
      winners = state.players
        .filter((p, idx) => finalStacks[idx] === maxChips)
        .map((p) => p.seat);
      if (winners.length === 1) {
        reason = `${prefix}，${winners[0]} 号位以 ${maxChips} 筹码胜出`;
      } else {
        reason = `${prefix}，${winners.join('、')} 号位以 ${maxChips} 筹码并列第一`;
      }
    } else {
      winners = [];
      reason = `${prefix}，所有玩家筹码归零，庄家全胜`;
    }
  }

  return {
    winners,
    scores,
    scoreMode: 'stacks',
    startingStacks,
    finalStacks,
    netChips,
    netProfits,
    seatResults,
    handsPlayed,
    handResults: state.handResults,
    houseNet: round2(state.houseNet),
    reason,
  };
}

function settleHandAndAdvance(s, dealerHasNatural) {
  const dealerEval = evaluateHand(s.dealer.cards, false);
  const seatSummaries = [];

  for (const player of s.players) {
    if (!player.betPlaced) {
      seatSummaries.push({
        seat: player.seat,
        participated: false,
        startingChips: round2(player.chips),
        endingChips: round2(player.chips),
        totalBet: 0,
        totalReturn: 0,
        net: 0,
        seatResult: 'draw',
        hands: [],
      });
      continue;
    }

    let totalBet = 0;
    let totalReturn = 0;
    let seatNet = 0;
    const handSummaries = [];

    for (let idx = 0; idx < player.hands.length; idx += 1) {
      const hand = player.hands[idx];
      const ev = evaluateHand(hand.cards, hand.fromSplit);

      let result;
      let returnAmount;

      if (hand.status === 'bust') {
        result = 'bust';
        returnAmount = 0;
      } else if (dealerHasNatural) {
        if (hand.status === 'blackjack') {
          result = 'push';
          returnAmount = hand.bet;
        } else {
          result = 'lose';
          returnAmount = 0;
        }
      } else if (hand.status === 'blackjack') {
        result = 'blackjack';
        returnAmount = round2(hand.bet * 2.5); // Original bet + 3:2 natural profit
      } else if (dealerEval.isBust || ev.total > dealerEval.total) {
        result = 'win';
        returnAmount = round2(hand.bet * 2);
      } else if (ev.total === dealerEval.total) {
        result = 'push';
        returnAmount = hand.bet;
      } else {
        result = 'lose';
        returnAmount = 0;
      }

      const net = round2(returnAmount - hand.bet);
      hand.result = result;
      hand.resultLabel = RESULT_LABELS[result];
      hand.payout = returnAmount;
      hand.net = net;

      player.chips = round2(player.chips + returnAmount);
      player.stats.handsPlayed += 1;
      player.stats.netProfit = round2(player.stats.netProfit + net);
      if (result === 'blackjack') {
        player.stats.blackjacks += 1;
      } else if (result === 'win') {
        player.stats.wins += 1;
      } else if (result === 'push') {
        player.stats.pushes += 1;
      } else if (result === 'bust') {
        player.stats.busts += 1;
        player.stats.losses += 1;
      } else {
        player.stats.losses += 1;
      }

      s.houseNet = round2(s.houseNet - net);
      totalBet = round2(totalBet + hand.bet);
      totalReturn = round2(totalReturn + returnAmount);
      seatNet = round2(seatNet + net);

      handSummaries.push({
        handIndex: idx,
        cards: hand.cards.map(publicCard),
        total: ev.total,
        isSoft: ev.isSoft,
        isBust: ev.isBust,
        isBlackjack: ev.isBlackjack,
        fromSplit: hand.fromSplit,
        doubled: hand.doubled,
        bet: hand.bet,
        returnAmount,
        net,
        result,
        resultLabel: hand.resultLabel,
      });
    }

    seatSummaries.push({
      seat: player.seat,
      participated: true,
      startingChips: round2(player.roundStartingChips),
      endingChips: round2(player.chips),
      totalBet,
      totalReturn,
      net: seatNet,
      seatResult: classifySeatNetResult(seatNet),
      hands: handSummaries,
    });
  }

  const handResult = {
    handNumber: s.handNumber,
    shoeNumber: s.shoeNumber,
    reshuffledBeforeHand: s.reshuffledBeforeHand,
    cutCardReachedDuringHand: s.cutCardReachedDuringHand,
    dealer: {
      cards: s.dealer.cards.map(publicCard),
      total: dealerEval.total,
      isSoft: dealerEval.isSoft,
      isBust: dealerEval.isBust,
      isBlackjack: dealerEval.isBlackjack,
    },
    seats: seatSummaries,
  };

  s.handResults.push(handResult);
  s.lastHandResult = handResult;

  s.history.push({
    type: 'hand_settled',
    handNumber: s.handNumber,
    dealerTotal: dealerEval.total,
    dealerBust: dealerEval.isBust,
    dealerBlackjack: dealerEval.isBlackjack,
    seatNets: seatSummaries.map((sr) => sr.net),
    message: `第 ${s.handNumber} 手结算完成（庄家 ${dealerEval.isBust ? '爆牌' : dealerEval.total + '点'}）`,
  });

  // Update elimination status for next hand (positive stacks < minBet remain active via clamped all-in)
  for (const player of s.players) {
    player.eliminated = round2(player.chips) <= 0;
  }

  const eligibleSeats = s.players.filter((p) => !p.eliminated);
  if (s.handNumber >= s.options.hands || eligibleSeats.length === 0) {
    s.phase = 'finished';
    s.turnSeat = null;
    s.turnHandIndex = null;
    const summary = buildOutcomeSummary(s);
    s.finishReason = summary.reason;
    s.message = summary.reason;
    return;
  }

  // Sweep table cards into discard pile before starting next hand
  for (const player of s.players) {
    for (const hand of player.hands) {
      for (const card of hand.cards) {
        s.discard.push(card);
      }
    }
    player.hands = [];
    player.betPlaced = false;
    player.roundStartingChips = player.chips;
  }
  for (const card of s.dealer.cards) {
    s.discard.push(card);
  }
  s.dealer = { cards: [], revealed: false };

  s.handNumber += 1;
  s.reshuffledBeforeHand = false;
  s.cutCardReachedDuringHand = false;

  // Reshuffle full shoe between hands if cut card was reached or too few cards remain to deal
  const minCardsForNextDeal = (eligibleSeats.length + 1) * 2;
  if (s.cutCardReached || s.shoe.length <= s.cutCardRemaining || s.shoe.length < minCardsForNextDeal) {
    const allCards = [...s.shoe, ...s.discard];
    const shuffled = shuffleWithPrng(allCards, s.shoeRng);
    s.shoe = shuffled.items;
    s.shoeRng = shuffled.prng;
    s.discard = [];
    s.shoeNumber += 1;
    s.reshuffleCount += 1;
    s.cutCardReached = false;
    s.reshuffledBeforeHand = true;
    s.history.push({
      type: 'reshuffle',
      handNumber: s.handNumber,
      shoeNumber: s.shoeNumber,
      totalCards: s.shoe.length,
      message: `第 ${s.handNumber} 手开牌前重洗整靴 ${s.shoe.length} 张（第 ${s.shoeNumber} 靴）`,
    });
  }

  s.phase = 'betting';
  s.turnSeat = eligibleSeats[0].seat;
  s.turnHandIndex = null;
  s.message = `第 ${s.handNumber}/${s.options.hands} 手：等待 ${s.turnSeat} 号位下注`;
}

function resolveDealerAndSettle(s) {
  s.dealer.revealed = true;
  const hasLiveStoodHand = s.players.some((p) => p.hands.some((h) => h.status === 'stood'));

  s.history.push({
    type: 'dealer_reveal',
    handNumber: s.handNumber,
    cards: s.dealer.cards.map(publicCard),
    total: evaluateHand(s.dealer.cards, false).total,
    message: `庄家亮出暗牌 ${publicCard(s.dealer.cards[1]).label}`,
  });

  if (hasLiveStoodHand) {
    // Classic S17: dealer draws while total < 17, stands on ALL 17s (including Soft 17)
    while (evaluateHand(s.dealer.cards, false).total < 17) {
      const drawn = drawCard(s);
      s.dealer.cards.push(drawn);
      const dEv = evaluateHand(s.dealer.cards, false);
      s.history.push({
        type: 'dealer_hit',
        handNumber: s.handNumber,
        card: publicCard(drawn),
        total: dEv.total,
        isSoft: dEv.isSoft,
        isBust: dEv.isBust,
        message: `庄家补牌 ${publicCard(drawn).label}（${dEv.isBust ? '爆牌 ' : ''}${dEv.total} 点）`,
      });
    }
  }

  settleHandAndAdvance(s, false);
}

function advancePlayingCursor(s, startSeat, startHandIndex) {
  const next = findNextPlayingCursor(s.players, startSeat, startHandIndex);
  if (next) {
    s.phase = 'playing';
    s.turnSeat = next.seat;
    s.turnHandIndex = next.handIndex;
    const h = s.players[next.seat].hands[next.handIndex];
    const ev = evaluateHand(h.cards, h.fromSplit);
    const handTag = s.players[next.seat].hands.length > 1 ? `第 ${next.handIndex + 1} 手` : '';
    s.message = `第 ${s.handNumber}/${s.options.hands} 手：轮到 ${next.seat} 号位${handTag}行动（${ev.isSoft ? '软' : ''}${ev.total} 点）`;
  } else {
    resolveDealerAndSettle(s);
  }
}

function dealInitialCardsAndAdvance(s) {
  const activePlayers = s.players.filter((p) => p.betPlaced);

  // First card to each active player, then dealer upcard
  for (const player of activePlayers) {
    player.hands[0].cards.push(drawCard(s));
  }
  s.dealer.cards.push(drawCard(s));

  // Second card to each active player, then dealer hole card (hidden)
  for (const player of activePlayers) {
    player.hands[0].cards.push(drawCard(s));
  }
  s.dealer.cards.push(drawCard(s));
  s.dealer.revealed = false;

  s.history.push({
    type: 'deal',
    handNumber: s.handNumber,
    dealerUpcard: publicCard(s.dealer.cards[0]),
    seats: activePlayers.map((p) => ({
      seat: p.seat,
      cards: p.hands[0].cards.map(publicCard),
      total: evaluateHand(p.hands[0].cards, false).total,
    })),
    message: `第 ${s.handNumber} 手发牌完成，庄家明牌 ${publicCard(s.dealer.cards[0]).label}`,
  });

  // American peek: dealer checks natural blackjack on Ace or 10-value upcard
  const dealerEval = evaluateHand(s.dealer.cards, false);
  if (dealerEval.isBlackjack) {
    s.dealer.revealed = true;
    for (const player of activePlayers) {
      const ev = evaluateHand(player.hands[0].cards, false);
      player.hands[0].status = ev.isBlackjack ? 'blackjack' : 'stood';
    }
    s.history.push({
      type: 'dealer_blackjack',
      handNumber: s.handNumber,
      cards: s.dealer.cards.map(publicCard),
      message: `庄家翻出暗牌 ${publicCard(s.dealer.cards[1]).label}，组成天然 21 点，本手直接结算`,
    });
    settleHandAndAdvance(s, true);
    return;
  }

  // Mark any player natural blackjacks (auto-stand, paid 3:2 at settlement)
  for (const player of activePlayers) {
    const ev = evaluateHand(player.hands[0].cards, false);
    if (ev.isBlackjack) {
      player.hands[0].status = 'blackjack';
      s.history.push({
        type: 'natural_blackjack',
        handNumber: s.handNumber,
        seat: player.seat,
        cards: player.hands[0].cards.map(publicCard),
        message: `${player.seat} 号位起手天然 21 点`,
      });
    }
  }

  advancePlayingCursor(s, 0, 0);
}

/**
 * Creates the initial authoritative Blackjack state.
 */
export function create({ seats, rng, options } = {}) {
  const dealRng = resolveDealRng(rng);

  const norm = validateAndNormalizeOptions(seats, options);
  const freshShoe = createFreshShoe(norm.decks);
  const shuffled = dealRng.shuffle(freshShoe);
  if (!Array.isArray(shuffled) || shuffled.length !== freshShoe.length) {
    throw new Error('Invalid deal rng.shuffle: must return a new array of equal length');
  }

  const shoe = shuffled.map((c) => ({
    id: c.id,
    deck: c.deck,
    suit: c.suit,
    rank: c.rank,
  }));
  const shoeRng = createPrngFromRng(dealRng);

  const totalCards = norm.decks * 52;
  const cutCardRemaining = Math.max(1, Math.floor(totalCards * (1 - norm.penetration)));

  const players = norm.startingStacks.map((stack, seat) => ({
    seat,
    startingChips: stack,
    chips: stack,
    eliminated: stack <= 0,
    betPlaced: false,
    roundStartingChips: stack,
    hands: [],
    stats: {
      handsPlayed: 0,
      roundsParticipated: 0,
      wins: 0,
      blackjacks: 0,
      pushes: 0,
      losses: 0,
      busts: 0,
      doubles: 0,
      splits: 0,
      totalWagered: 0,
      netProfit: 0,
    },
  }));

  const firstSeat = findNextBettingSeat(players, 0);
  const state = {
    version: GAME_VERSION,
    seats,
    options: norm,
    totalCards,
    cutCardRemaining,
    shoe,
    discard: [],
    shoeRng,
    shoeNumber: 1,
    reshuffleCount: 0,
    reshuffledBeforeHand: false,
    cutCardReached: false,
    cutCardReachedDuringHand: false,
    phase: firstSeat === null ? 'finished' : 'betting',
    handNumber: 1,
    turnSeat: firstSeat,
    turnHandIndex: null,
    houseNet: 0,
    finishReason: null,
    message: firstSeat === null
      ? '所有玩家初始筹码为 0，牌局直接结束'
      : `第 1/${norm.hands} 手：等待 ${firstSeat} 号位下注`,
    dealer: {
      cards: [],
      revealed: false,
    },
    players,
    lastHandResult: null,
    handResults: [],
    history: [
      {
        type: 'match_start',
        seats,
        decks: norm.decks,
        hands: norm.hands,
        minBet: norm.minBet,
        maxBet: norm.maxBet,
        startingStacks: norm.startingStacks.slice(),
        message: `二十一点开局：${seats} 位玩家，${norm.decks} 副牌（S17、天然21赔3:2），共 ${norm.hands} 手`,
      },
    ],
  };

  if (firstSeat === null) {
    const summary = buildOutcomeSummary(state);
    state.finishReason = summary.reason;
    state.message = summary.reason;
  }

  return state;
}

/**
 * Returns the array of seats permitted to act right now. Empty iff finished.
 */
export function actors(state) {
  assertValidState(state);
  if (state.phase === 'finished' || state.turnSeat === null) {
    return [];
  }
  return [state.turnSeat];
}

/**
 * Returns the list of verified legal actions for `seat`.
 */
export function legal(state, seat) {
  assertValidState(state);
  if (state.phase === 'finished' || !Number.isInteger(seat) || seat !== state.turnSeat) {
    return [];
  }

  const player = state.players[seat];
  if (!player) return [];

  if (state.phase === 'betting') {
    return computeLegalBetActions(player.chips, state.options.minBet, state.options.maxBet);
  }

  if (state.phase === 'playing') {
    const hand = player.hands[state.turnHandIndex];
    if (!hand || hand.status !== 'playing') return [];

    const actions = [
      {
        id: 'hit',
        label: '要牌',
        kind: 'play',
        description: '再补一张牌',
      },
      {
        id: 'stand',
        label: '停牌',
        kind: 'play',
        description: '保留当前点数并结束本手操作',
      },
    ];

    if (hand.cards.length === 2 && !hand.isSplitAces && player.chips >= hand.bet) {
      actions.push({
        id: 'double',
        label: `加倍 (+${hand.bet})`,
        kind: 'play',
        amount: hand.bet,
        description: `追加 ${hand.bet} 筹码，仅补一张牌后自动停牌`,
      });
    }

    if (
      hand.cards.length === 2
      && !hand.isSplitAces
      && canSplitCards(hand.cards)
      && player.hands.length < MAX_HANDS_PER_SEAT
      && player.chips >= hand.bet
    ) {
      actions.push({
        id: 'split',
        label: `分牌 (+${hand.bet})`,
        kind: 'play',
        amount: hand.bet,
        description: `追加 ${hand.bet} 筹码，拆分为两手各自补牌`,
      });
    }

    return actions;
  }

  return [];
}

/**
 * Applies a verified legal action for `seat` and returns a brand-new immutable next state.
 * Throws on any illegal seat, illegal action, or post-termination input.
 */
export function apply(state, seat, actionId) {
  assertValidState(state);
  if (state.phase === 'finished') {
    throw new Error('Cannot apply action: blackjack session is already finished');
  }
  if (!Number.isInteger(seat) || seat !== state.turnSeat) {
    throw new Error(`Invalid acting seat: expected ${state.turnSeat}, got ${seat}`);
  }
  if (typeof actionId !== 'string') {
    throw new Error(`Invalid actionId: expected string, got ${typeof actionId}`);
  }

  const legalActions = legal(state, seat);
  const chosen = legalActions.find((a) => a.id === actionId);
  if (!chosen) {
    throw new Error(`Illegal action "${actionId}" for seat ${seat} in phase "${state.phase}"`);
  }

  const s = cloneState(state);
  const player = s.players[seat];

  if (s.phase === 'betting') {
    const amount = chosen.amount;
    player.roundStartingChips = round2(player.chips);
    player.chips = round2(player.chips - amount);
    player.betPlaced = true;
    player.hands = [
      {
        cards: [],
        bet: amount,
        doubled: false,
        fromSplit: false,
        isSplitAces: false,
        status: 'playing',
        result: null,
        resultLabel: null,
        payout: 0,
        net: 0,
      },
    ];
    player.stats.roundsParticipated += 1;
    player.stats.totalWagered = round2(player.stats.totalWagered + amount);

    s.history.push({
      type: 'bet',
      handNumber: s.handNumber,
      seat,
      actionId,
      amount,
      allIn: Boolean(chosen.allIn),
      clamped: Boolean(chosen.clamped),
      message: chosen.allIn
        ? `${seat} 号位全下 ${amount} 筹码`
        : `${seat} 号位下注 ${amount} 筹码`,
    });

    const nextSeat = findNextBettingSeat(s.players, seat + 1);
    if (nextSeat !== null) {
      s.turnSeat = nextSeat;
      s.message = `第 ${s.handNumber}/${s.options.hands} 手：等待 ${nextSeat} 号位下注`;
      return s;
    }

    dealInitialCardsAndAdvance(s);
    return s;
  }

  // Playing phase
  const handIndex = s.turnHandIndex;
  const hand = player.hands[handIndex];

  if (actionId === 'hit') {
    const card = drawCard(s);
    hand.cards.push(card);
    const ev = evaluateHand(hand.cards, hand.fromSplit);

    s.history.push({
      type: 'hit',
      handNumber: s.handNumber,
      seat,
      handIndex,
      card: publicCard(card),
      total: ev.total,
      isSoft: ev.isSoft,
      isBust: ev.isBust,
      message: `${seat} 号位要牌 ${publicCard(card).label}（${ev.isBust ? '爆牌 ' : (ev.isSoft ? '软' : '')}${ev.total} 点）`,
    });

    if (ev.isBust) {
      hand.status = 'bust';
      advancePlayingCursor(s, seat, handIndex + 1);
    } else if (ev.total === 21) {
      hand.status = 'stood';
      advancePlayingCursor(s, seat, handIndex + 1);
    } else {
      const handTag = player.hands.length > 1 ? `第 ${handIndex + 1} 手` : '';
      s.message = `第 ${s.handNumber}/${s.options.hands} 手：轮到 ${seat} 号位${handTag}行动（${ev.isSoft ? '软' : ''}${ev.total} 点）`;
    }
    return s;
  }

  if (actionId === 'stand') {
    hand.status = 'stood';
    const ev = evaluateHand(hand.cards, hand.fromSplit);
    s.history.push({
      type: 'stand',
      handNumber: s.handNumber,
      seat,
      handIndex,
      total: ev.total,
      message: `${seat} 号位停牌（${ev.total} 点）`,
    });
    advancePlayingCursor(s, seat, handIndex + 1);
    return s;
  }

  if (actionId === 'double') {
    const extraBet = hand.bet;
    player.chips = round2(player.chips - extraBet);
    player.stats.totalWagered = round2(player.stats.totalWagered + extraBet);
    player.stats.doubles += 1;
    hand.bet = round2(hand.bet * 2);
    hand.doubled = true;

    const card = drawCard(s);
    hand.cards.push(card);
    const ev = evaluateHand(hand.cards, hand.fromSplit);
    hand.status = ev.isBust ? 'bust' : 'stood';

    s.history.push({
      type: 'double',
      handNumber: s.handNumber,
      seat,
      handIndex,
      bet: hand.bet,
      card: publicCard(card),
      total: ev.total,
      isBust: ev.isBust,
      message: `${seat} 号位加倍至 ${hand.bet}，补牌 ${publicCard(card).label}（${ev.isBust ? '爆牌 ' : ''}${ev.total} 点）`,
    });

    advancePlayingCursor(s, seat, handIndex + 1);
    return s;
  }

  if (actionId === 'split') {
    const extraBet = hand.bet;
    player.chips = round2(player.chips - extraBet);
    player.stats.totalWagered = round2(player.stats.totalWagered + extraBet);
    player.stats.splits += 1;

    const [c0, c1] = hand.cards;
    const isAces = c0.rank === 'A' && c1.rank === 'A';
    const draw1 = drawCard(s);
    const draw2 = drawCard(s);

    const cardsA = [c0, draw1];
    const cardsB = [c1, draw2];
    const evA = evaluateHand(cardsA, true);
    const evB = evaluateHand(cardsB, true);

    const handA = {
      cards: cardsA,
      bet: extraBet,
      doubled: false,
      fromSplit: true,
      isSplitAces: isAces,
      status: (isAces || evA.total === 21) ? 'stood' : 'playing',
      result: null,
      resultLabel: null,
      payout: 0,
      net: 0,
    };
    const handB = {
      cards: cardsB,
      bet: extraBet,
      doubled: false,
      fromSplit: true,
      isSplitAces: isAces,
      status: (isAces || evB.total === 21) ? 'stood' : 'playing',
      result: null,
      resultLabel: null,
      payout: 0,
      net: 0,
    };

    player.hands.splice(handIndex, 1, handA, handB);

    s.history.push({
      type: 'split',
      handNumber: s.handNumber,
      seat,
      handIndex,
      isSplitAces: isAces,
      hands: [
        { cards: cardsA.map(publicCard), total: evA.total },
        { cards: cardsB.map(publicCard), total: evB.total },
      ],
      message: `${seat} 号位分牌${isAces ? '（分A各补1张自动停牌）' : ''}：${evA.total} 点 / ${evB.total} 点`,
    });

    advancePlayingCursor(s, seat, handIndex);
    return s;
  }

  throw new Error(`Unhandled action: ${actionId}`);
}

/**
 * Returns the sanitized public observation for `seat` (or `null` for spectator).
 * Strictly excludes `shoe`, `shoeRng`, raw `discard`, and unrevealed dealer hole card.
 */
export function observe(state, seat = null) {
  assertValidState(state);
  const viewerSeat = seat === undefined ? null : seat;
  if (viewerSeat !== null) {
    if (!Number.isInteger(viewerSeat) || viewerSeat < 0 || viewerSeat >= state.seats) {
      throw new Error(`Invalid observer seat: expected null or integer in [0, ${state.seats - 1}], got ${seat}`);
    }
  }

  const shoeStats = computePublicShoeStats(
    state.options.decks,
    state.shoe.length,
    state.discard,
    state.players,
    state.dealer,
  );

  const visibleDealerCards = state.dealer.revealed
    ? state.dealer.cards
    : state.dealer.cards.slice(0, 1);
  const visibleDealerEval = evaluateHand(visibleDealerCards, false);
  const fullDealerEval = state.dealer.revealed ? evaluateHand(state.dealer.cards, false) : null;

  const projectedSeats = state.players.map((p) => {
    const hands = p.hands.map((h, idx) => {
      const ev = evaluateHand(h.cards, h.fromSplit);
      return {
        handIndex: idx,
        cards: h.cards.map(publicCard),
        total: ev.total,
        isSoft: ev.isSoft,
        isBust: ev.isBust,
        isBlackjack: ev.isBlackjack,
        bet: h.bet,
        doubled: h.doubled,
        fromSplit: h.fromSplit,
        isSplitAces: h.isSplitAces,
        status: h.status,
        result: h.result,
        resultLabel: h.resultLabel,
        payout: h.payout,
        net: h.net,
      };
    });

    return {
      seat: p.seat,
      chips: round2(p.chips),
      startingChips: round2(p.startingChips),
      netProfit: round2(p.chips - p.startingChips),
      eliminated: p.eliminated,
      betPlaced: p.betPlaced,
      currentBet: round2(p.hands.reduce((acc, h) => acc + h.bet, 0)),
      activeHandIndex: state.phase === 'playing' && state.turnSeat === p.seat ? state.turnHandIndex : null,
      hands,
      stats: {
        handsPlayed: p.stats.handsPlayed,
        roundsParticipated: p.stats.roundsParticipated,
        wins: p.stats.wins,
        blackjacks: p.stats.blackjacks,
        pushes: p.stats.pushes,
        losses: p.stats.losses,
        busts: p.stats.busts,
        doubles: p.stats.doubles,
        splits: p.stats.splits,
        totalWagered: round2(p.stats.totalWagered),
        netProfit: round2(p.stats.netProfit),
        winRate: p.stats.handsPlayed > 0
          ? round4((p.stats.wins + p.stats.blackjacks) / p.stats.handsPlayed)
          : 0,
      },
    };
  });

  const viewerInfo = viewerSeat !== null ? projectedSeats[viewerSeat] : null;

  return {
    kind: GAME_ID,
    version: state.version,
    phase: state.phase,
    viewerSeat,
    turnSeat: state.turnSeat,
    turnHandIndex: state.turnHandIndex,
    handNumber: state.handNumber,
    maxHands: state.options.hands,
    handsCompleted: state.handResults.length,
    handsRemaining: state.phase === 'finished' ? 0 : (state.options.hands - state.handNumber + 1),
    message: state.message,
    rules: {
      decks: state.options.decks,
      dealerRule: 'S17',
      blackjackPayout: '3:2',
      doubleAfterSplit: true,
      maxSplits: MAX_HANDS_PER_SEAT - 1,
      maxHandsPerSeat: MAX_HANDS_PER_SEAT,
      resplitAces: false,
      splitAcesOneCard: true,
      insurance: false,
      surrender: false,
      dealerPeeks: true,
      minBet: state.options.minBet,
      maxBet: state.options.maxBet,
      maxHands: state.options.hands,
      penetration: state.options.penetration,
      cutCardRemaining: state.cutCardRemaining,
    },
    shoe: {
      shoeNumber: state.shoeNumber,
      decks: state.options.decks,
      totalCards: state.totalCards,
      remainingCount: state.shoe.length,
      discardCount: state.discard.length,
      dealtCount: state.totalCards - state.shoe.length,
      cutCardRemaining: state.cutCardRemaining,
      cutCardReached: state.cutCardReached,
      reshuffledBeforeHand: state.reshuffledBeforeHand,
      reshuffleCount: state.reshuffleCount,
      penetration: shoeStats.penetration,
      seenCount: shoeStats.seenCount,
      unseenCount: shoeStats.unseenCount,
      runningCount: shoeStats.runningCount,
      trueCount: shoeStats.trueCount,
      seenValueCounts: shoeStats.seenValueCounts,
      unseenValueCounts: shoeStats.unseenValueCounts,
    },
    table: {
      dealer: {
        revealed: state.dealer.revealed,
        holeCardHidden: !state.dealer.revealed && state.dealer.cards.length >= 2,
        cardCount: state.dealer.cards.length,
        upcard: state.dealer.cards.length > 0 ? publicCard(state.dealer.cards[0]) : null,
        cards: state.dealer.revealed
          ? state.dealer.cards.map(publicCard)
          : state.dealer.cards.map((c, idx) => (idx === 0 ? publicCard(c) : { hidden: true, label: '暗牌' })),
        visibleTotal: visibleDealerEval.total,
        visibleIsSoft: visibleDealerEval.isSoft,
        total: fullDealerEval ? fullDealerEval.total : null,
        isSoft: fullDealerEval ? fullDealerEval.isSoft : null,
        isBust: fullDealerEval ? fullDealerEval.isBust : false,
        isBlackjack: fullDealerEval ? fullDealerEval.isBlackjack : false,
      },
      seats: projectedSeats,
      houseNet: round2(state.houseNet),
    },
    hand: viewerInfo ? {
      seat: viewerInfo.seat,
      chips: viewerInfo.chips,
      startingChips: viewerInfo.startingChips,
      eliminated: viewerInfo.eliminated,
      activeHandIndex: viewerInfo.activeHandIndex,
      hands: viewerInfo.hands,
    } : null,
    lastHandResult: state.lastHandResult ? JSON.parse(JSON.stringify(state.lastHandResult)) : null,
    handResults: JSON.parse(JSON.stringify(state.handResults)),
    history: JSON.parse(JSON.stringify(state.history)),
  };
}

/**
 * Returns null while ongoing, or the final settlement/ranking object when finished.
 */
export function outcome(state) {
  assertValidState(state);
  if (state.phase !== 'finished') {
    return null;
  }
  return JSON.parse(JSON.stringify(buildOutcomeSummary(state)));
}

export function signals(view, legalActions = []) {
  return computeSignals(view, legalActions);
}

export function evaluate(view, legalActions = [], budget = null) {
  return evaluatePosition(view, legalActions, budget);
}

export function bot(stateView, legalActions, level = 'normal') {
  return chooseBotAction(stateView, legalActions, level);
}

const blackjack = {
  id: GAME_ID,
  title: GAME_TITLE,
  category: GAME_CATEGORY,
  version: GAME_VERSION,
  evaluatorVersion: EVALUATOR_VERSION,
  estimatorVersion: ESTIMATOR_VERSION,
  minSeats: MIN_SEATS,
  maxSeats: MAX_SEATS,
  publicOptions: [...PUBLIC_OPTIONS],
  botContract: BOT_CONTRACT,
  create,
  observe,
  actors,
  legal,
  apply,
  outcome,
  signals,
  evaluate,
  bot,
};

export default blackjack;
