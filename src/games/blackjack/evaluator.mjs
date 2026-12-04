/**
 * Blackjack Public-View Signals, Approximate With-Replacement DP EV Evaluator, and Multi-Level Bot.
 *
 * Strictly consumes ONLY sanitized public observations (`view`) and `legalActions`.
 * NEVER accesses private state (`shoe`, `shoeRng`, unrevealed dealer hole card).
 *
 * Modeling transparency:
 * - The single-hand DP samples subsequent draws with replacement from the current
 *   publicly visible remaining card proportions (`view.shoe.unseenValueCounts`).
 * - Because finite-shoe card removal across sequential within-hand draws is ignored,
 *   the estimator is explicitly marked `exact: false`, `approximate: true`, `calibrated: false`.
 * - Single-hand payoff dispersion (`payoutStdChips`) is reported separately from calibrated
 *   uncertainty (`uncertainty: null`), and split variance is NOT approximated by a heuristic factor.
 */

import {
  MAX_HANDS_PER_SEAT,
  canSplitCards,
  cardPointValue,
  cardValueBucket,
  round2,
  round4,
} from './rules.mjs';

export const ESTIMATOR_VERSION = 'blackjack-approx-with-replacement-dp-v2';
export const EVALUATOR_VERSION = ESTIMATOR_VERSION;

const EVALUATION_UNITS = Object.freeze({
  values: 'chips',
  actionEvUnits: 'bet_units',
  payoutStdChips: 'chips',
  samples: 'dp_transitions',
});

/**
 * Extracts active seat and hand context purely from a public view.
 */
function extractContext(view) {
  const seat = view && view.viewerSeat !== null && view.viewerSeat !== undefined
    ? view.viewerSeat
    : (view ? view.turnSeat : null);
  const seats = view?.table?.seats ?? [];
  const seatInfo = Number.isInteger(seat) && seat >= 0 && seat < seats.length
    ? seats[seat]
    : null;
  const activeHandIndex = seatInfo && seatInfo.activeHandIndex !== null && seatInfo.activeHandIndex !== undefined
    ? seatInfo.activeHandIndex
    : (view?.turnHandIndex ?? 0);
  const activeHand = seatInfo && Array.isArray(seatInfo.hands) && activeHandIndex >= 0 && activeHandIndex < seatInfo.hands.length
    ? seatInfo.hands[activeHandIndex]
    : null;
  const dealerUpcard = view?.table?.dealer?.upcard ?? null;

  return {
    seat,
    seats,
    seatInfo,
    activeHandIndex,
    activeHand,
    dealerUpcard,
  };
}

/**
 * Extracts the public remaining card distribution from `view.shoe.unseenValueCounts`.
 * Returns 1-indexed arrays `counts[1..10]` and `probs[1..10]` (1 = Ace, 2..9, 10 = T/J/Q/K).
 */
function getPublicShoeDistribution(view) {
  const unseen = view?.shoe?.unseenValueCounts;
  const counts = new Array(11).fill(0);
  let total = 0;

  if (unseen && typeof unseen === 'object') {
    for (let v = 1; v <= 10; v += 1) {
      const c = Number(unseen[v] ?? 0);
      counts[v] = Number.isFinite(c) && c > 0 ? c : 0;
      total += counts[v];
    }
  }

  if (total <= 0) {
    // Fallback to standard 1-deck proportions if view has no shoe counts
    for (let v = 1; v <= 9; v += 1) counts[v] = 4;
    counts[10] = 16;
    total = 52;
  }

  const probs = new Array(11).fill(0);
  for (let v = 1; v <= 10; v += 1) {
    probs[v] = counts[v] / total;
  }

  return { counts, probs, total };
}

/**
 * Single-hit bust probability under current public unseen card proportions.
 */
function computeBustRisk(activeHand, probs) {
  if (!activeHand || activeHand.isBust || activeHand.isSoft || activeHand.total <= 11) {
    return 0;
  }
  if (activeHand.total >= 21) return 1;
  let risk = 0;
  const minBustCard = 22 - activeHand.total;
  for (let v = minBustCard; v <= 10; v += 1) {
    risk += probs[v];
  }
  return Math.min(1, Math.max(0, risk));
}

/**
 * Produces the declarative Bot scalar signal dictionary matching `botContract.signals`.
 */
export function computeSignals(view, legalActions = []) {
  const { seat, seats, seatInfo, activeHand, dealerUpcard } = extractContext(view);
  const { probs } = getPublicShoeDistribution(view);
  const legalSet = new Set((legalActions ?? []).map((a) => (typeof a === 'string' ? a : a.id)));

  const isBetting = view?.phase === 'betting' ? 1 : 0;
  const isPlaying = view?.phase === 'playing' ? 1 : 0;
  const isPair = isPlaying && activeHand && canSplitCards(activeHand.cards) ? 1 : 0;

  let chipLead = 0;
  if (seatInfo) {
    const myEquity = seatInfo.chips + (seatInfo.currentBet ?? 0);
    if (seats.length > 1) {
      let bestOther = -Infinity;
      for (const other of seats) {
        if (other.seat === seat) continue;
        const eq = other.chips + (other.currentBet ?? 0);
        if (eq > bestOther) bestOther = eq;
      }
      chipLead = Number.isFinite(bestOther) ? round2(myEquity - bestOther) : 0;
    } else {
      chipLead = round2(myEquity - (seatInfo.startingChips ?? 0));
    }
  }

  return {
    isBetting,
    isPlaying,
    handValue: isPlaying && activeHand ? activeHand.total : 0,
    isSoft: isPlaying && activeHand && activeHand.isSoft ? 1 : 0,
    handCards: isPlaying && activeHand ? activeHand.cards.length : 0,
    isPair,
    pairValue: isPair ? cardPointValue(activeHand.cards[0].rank) : 0,
    dealerUpValue: isPlaying && dealerUpcard ? cardPointValue(dealerUpcard.rank) : 0,
    canDouble: legalSet.has('double') ? 1 : 0,
    canSplit: legalSet.has('split') ? 1 : 0,
    fromSplit: isPlaying && activeHand && activeHand.fromSplit ? 1 : 0,
    chips: seatInfo ? round2(seatInfo.chips) : 0,
    currentBet: isPlaying && activeHand ? round2(activeHand.bet) : 0,
    minBet: view?.rules?.minBet ?? 10,
    maxBet: view?.rules?.maxBet ?? 200,
    handsRemaining: view?.handsRemaining ?? 0,
    trueCount: view?.shoe?.trueCount ?? 0,
    runningCount: view?.shoe?.runningCount ?? 0,
    shoePenetration: view?.shoe?.penetration ?? 0,
    chipLead,
    bustRisk: isPlaying ? round4(computeBustRisk(activeHand, probs)) : 0,
  };
}

/**
 * Approximate S17 dealer finish table over (hardSum: 2..21, hasAce: 0..1)
 * using i.i.d. with-replacement draws from the current public remaining card proportions.
 */
function buildDealerFinishTable(probs) {
  const table = Array.from({ length: 22 }, () => [null, null]);
  let transitions = 0;

  for (let h = 21; h >= 2; h -= 1) {
    for (let a = 0; a <= 1; a += 1) {
      const total = (a === 1 && h + 10 <= 21) ? h + 10 : h;
      const dist = { t17: 0, t18: 0, t19: 0, t20: 0, t21: 0, bust: 0 };

      if (total >= 17) {
        // S17: dealer stands on both Soft 17 and Hard 17
        dist[`t${total}`] = 1;
        transitions += 1;
      } else {
        for (let v = 1; v <= 10; v += 1) {
          const pv = probs[v];
          if (pv <= 0) continue;
          transitions += 1;
          const nh = h + v;
          const na = (a === 1 || v === 1) ? 1 : 0;
          if (nh > 21) {
            dist.bust += pv;
          } else {
            const sub = table[nh][na];
            dist.t17 += pv * sub.t17;
            dist.t18 += pv * sub.t18;
            dist.t19 += pv * sub.t19;
            dist.t20 += pv * sub.t20;
            dist.t21 += pv * sub.t21;
            dist.bust += pv * sub.bust;
          }
        }
      }
      table[h][a] = dist;
    }
  }

  return { table, transitions };
}

/**
 * Computes approximate S17 dealer final distribution from a given upcard bucket (1..10)
 * under the with-replacement DP model.
 * When `conditionNoBJ` is true, applies American peek Bayesian conditioning
 * (publicly known that dealer has no natural blackjack).
 */
function computeDealerDist(upBucket, counts, probs, dealerFinish, conditionNoBJ) {
  const dist = { t17: 0, t18: 0, t19: 0, t20: 0, t21: 0, bust: 0 };
  const forbidden = conditionNoBJ
    ? (upBucket === 1 ? 10 : (upBucket === 10 ? 1 : -1))
    : -1;

  let denom = 0;
  for (let hole = 1; hole <= 10; hole += 1) {
    if (hole === forbidden) continue;
    denom += counts[hole];
  }

  const useProbsFallback = denom <= 0;
  if (useProbsFallback) {
    denom = 0;
    for (let hole = 1; hole <= 10; hole += 1) {
      if (hole === forbidden) continue;
      denom += probs[hole];
    }
  }

  const ignoreForbidden = denom <= 0;
  if (ignoreForbidden) denom = 1;

  for (let hole = 1; hole <= 10; hole += 1) {
    if (!ignoreForbidden && hole === forbidden) continue;
    const rawW = ignoreForbidden
      ? probs[hole]
      : (useProbsFallback ? probs[hole] : counts[hole]);
    if (rawW <= 0) continue;
    const w = rawW / denom;
    const nh = upBucket + hole;
    const na = (upBucket === 1 || hole === 1) ? 1 : 0;
    const sub = dealerFinish[nh][na];
    dist.t17 += w * sub.t17;
    dist.t18 += w * sub.t18;
    dist.t19 += w * sub.t19;
    dist.t20 += w * sub.t20;
    dist.t21 += w * sub.t21;
    dist.bust += w * sub.bust;
  }

  return dist;
}

/**
 * Builds approximate player Stand/Hit/Double/Split EV tables (and non-split second-moment
 * payoff dispersion) against a dealer distribution under with-replacement sampling.
 */
function buildPlayerSolver(dealerDist, probs) {
  const standEv = new Array(23).fill(-1);
  const standE2 = new Array(23).fill(1);
  let transitions = 0;

  for (let total = 2; total <= 21; total += 1) {
    let win = dealerDist.bust;
    let lose = 0;
    for (const dt of [17, 18, 19, 20, 21]) {
      const pdt = dealerDist[`t${dt}`];
      if (total > dt) win += pdt;
      else if (total < dt) lose += pdt;
    }
    standEv[total] = win - lose;
    standE2[total] = win + lose;
    transitions += 1;
  }

  const hitEv = Array.from({ length: 22 }, () => [0, 0]);
  const hitE2 = Array.from({ length: 22 }, () => [1, 1]);
  const bestHsEv = Array.from({ length: 22 }, () => [0, 0]);
  const bestHsE2 = Array.from({ length: 22 }, () => [1, 1]);

  for (let h = 21; h >= 2; h -= 1) {
    for (let a = 0; a <= 1; a += 1) {
      const total = (a === 1 && h + 10 <= 21) ? h + 10 : h;
      const sEv = standEv[total];
      const sE2 = standE2[total];

      if (total >= 21) {
        hitEv[h][a] = -1;
        hitE2[h][a] = 1;
        bestHsEv[h][a] = sEv;
        bestHsE2[h][a] = sE2;
      } else {
        let hEv = 0;
        let hE2 = 0;
        for (let v = 1; v <= 10; v += 1) {
          const pv = probs[v];
          if (pv <= 0) continue;
          transitions += 1;
          const nh = h + v;
          const na = (a === 1 || v === 1) ? 1 : 0;
          if (nh > 21) {
            hEv += pv * (-1);
            hE2 += pv * 1;
          } else {
            hEv += pv * bestHsEv[nh][na];
            hE2 += pv * bestHsE2[nh][na];
          }
        }
        hitEv[h][a] = hEv;
        hitE2[h][a] = hE2;
        if (hEv > sEv) {
          bestHsEv[h][a] = hEv;
          bestHsE2[h][a] = hE2;
        } else {
          bestHsEv[h][a] = sEv;
          bestHsE2[h][a] = sE2;
        }
      }
    }
  }

  function doubleOutcome(h, a) {
    let ev1 = 0;
    let e21 = 0;
    for (let v = 1; v <= 10; v += 1) {
      const pv = probs[v];
      if (pv <= 0) continue;
      transitions += 1;
      const nh = h + v;
      const na = (a === 1 || v === 1) ? 1 : 0;
      const nextTotal = nh > 21 ? 22 : ((na === 1 && nh + 10 <= 21) ? nh + 10 : nh);
      ev1 += pv * standEv[nextTotal];
      e21 += pv * standE2[nextTotal];
    }
    const ev = 2 * ev1;
    const e2 = 4 * e21;
    return { ev, e2, std: Math.sqrt(Math.max(0, e2 - ev * ev)) };
  }

  function splitOutcome(pairBucket, maxResplits, canDas) {
    if (pairBucket === 1) {
      // Split Aces: 1 card per Ace, auto-stand, no resplit, 21 pays 1:1
      let oneEv = 0;
      for (let v = 1; v <= 10; v += 1) {
        const pv = probs[v];
        if (pv <= 0) continue;
        transitions += 1;
        const tot = v === 1 ? 12 : 11 + v;
        oneEv += pv * standEv[tot];
      }
      // Shared-dealer covariance across split Aces is not computed analytically;
      // do not fabricate an uncalibrated heuristic standard deviation.
      return { ev: 2 * oneEv, std: null };
    }

    const memo = new Map();
    function solveOneHand(resplitsLeft) {
      if (memo.has(resplitsLeft)) return memo.get(resplitsLeft);
      let ev = 0;
      for (let v = 1; v <= 10; v += 1) {
        const pv = probs[v];
        if (pv <= 0) continue;
        transitions += 1;
        const nh = pairBucket + v;
        const na = v === 1 ? 1 : 0;
        const tot = (na === 1 && nh + 10 <= 21) ? nh + 10 : nh;

        let bEv = bestHsEv[nh][na];

        if (canDas && tot < 21) {
          const d = doubleOutcome(nh, na);
          if (d.ev > bEv) {
            bEv = d.ev;
          }
        }

        if (v === pairBucket && resplitsLeft > 0) {
          const rEv = solveOneHand(resplitsLeft - 1);
          if (2 * rEv > bEv) {
            bEv = 2 * rEv;
          }
        }

        ev += pv * bEv;
      }
      memo.set(resplitsLeft, ev);
      return ev;
    }

    const oneEv = solveOneHand(Math.max(0, maxResplits));
    // Shared-dealer covariance across split/resplit hands is not computed analytically;
    // do not fabricate an uncalibrated heuristic standard deviation.
    return { ev: 2 * oneEv, std: null };
  }

  return {
    standEv,
    standE2,
    hitEv,
    hitE2,
    bestHsEv,
    bestHsE2,
    doubleOutcome,
    splitOutcome,
    getTransitions: () => transitions,
  };
}

function handToState(cards) {
  let hardSum = 0;
  let hasAce = 0;
  for (const card of cards) {
    const b = cardValueBucket(card.rank);
    hardSum += b;
    if (b === 1) hasAce = 1;
  }
  return { hardSum, hasAce };
}

/**
 * Approximate expected net return per unit bet for a fresh hand under the
 * with-replacement DP model over the current public shoe proportions,
 * incorporating 3:2 natural blackjack, American dealer peek, S17, DAS, and chip affordability.
 */
function computeBettingEvPerUnit(counts, probs, availableChips, betAmount) {
  const { table: dealerFinish, transitions: dealerTransitions } = buildDealerFinishTable(probs);
  const canAffordExtra = availableChips >= betAmount * 2;
  const spareUnitsAfterBet = Math.floor((availableChips - betAmount) / betAmount);
  const canDasAfterSplit = spareUnitsAfterBet >= 2;
  const maxResplits = Math.min(MAX_HANDS_PER_SEAT - 2, Math.max(0, spareUnitsAfterBet - 1));

  let totalEv = 0;
  let totalTransitions = dealerTransitions;

  for (let u = 1; u <= 10; u += 1) {
    const pu = probs[u];
    if (pu <= 0) continue;

    const dealerBJProb = u === 1 ? probs[10] : (u === 10 ? probs[1] : 0);
    const nonBJProb = Math.max(0, 1 - dealerBJProb);
    const distNoBJ = computeDealerDist(u, counts, probs, dealerFinish, true);
    const solver = buildPlayerSolver(distNoBJ, probs);

    let upEv = 0;

    for (let c1 = 1; c1 <= 10; c1 += 1) {
      const p1 = probs[c1];
      if (p1 <= 0) continue;
      for (let c2 = c1; c2 <= 10; c2 += 1) {
        const p2 = probs[c2];
        if (p2 <= 0) continue;
        const pairWeight = c1 === c2 ? p1 * p2 : 2 * p1 * p2;
        totalTransitions += 1;

        const isNatural = (c1 === 1 && c2 === 10) || (c1 === 10 && c2 === 1);
        if (isNatural) {
          // Push on dealer natural (0), win 3:2 otherwise (+1.5)
          upEv += pairWeight * (nonBJProb * 1.5);
        } else {
          const h = c1 + c2;
          const a = (c1 === 1 || c2 === 1) ? 1 : 0;
          let bestNoBJ = solver.bestHsEv[h][a];

          if (canAffordExtra) {
            const d = solver.doubleOutcome(h, a);
            if (d.ev > bestNoBJ) {
              bestNoBJ = d.ev;
            }
            if (c1 === c2) {
              const s = solver.splitOutcome(c1, maxResplits, canDasAfterSplit);
              if (s.ev > bestNoBJ) {
                bestNoBJ = s.ev;
              }
            }
          }

          upEv += pairWeight * (dealerBJProb * (-1) + nonBJProb * bestNoBJ);
        }
      }
    }

    totalTransitions += solver.getTransitions();
    totalEv += pu * upEv;
  }

  return {
    evPerUnit: totalEv,
    stdPerUnit: null,
    transitions: totalTransitions,
  };
}

/**
 * Evaluates all legal actions strictly from the public `view`.
 * Returns approximate single-hand `expectedScore` (expected chips after current hand settles)
 * using an i.i.d. with-replacement DP over the current public remaining card proportions.
 * Explicitly reports `exact: false`, `approximate: true`, `calibrated: false`, accurate
 * `estimatorVersion` and `units`, and `uncertainty: null` (no calibrated uncertainty intervals
 * and no split variance heuristic).
 */
export function evaluatePosition(view, legalActions = [], _budget = null) {
  const actions = Array.isArray(legalActions) ? legalActions : [];
  if (!view || actions.length === 0) {
    return {
      metric: 'expectedScore',
      calibrated: false,
      exact: false,
      approximate: true,
      model: 'with-replacement-dp',
      sampling: 'with-replacement',
      samples: 0,
      estimatorVersion: ESTIMATOR_VERSION,
      evaluatorVersion: EVALUATOR_VERSION,
      version: EVALUATOR_VERSION,
      unit: 'chips',
      units: { ...EVALUATION_UNITS },
      horizon: 'single-hand',
      values: {},
      actionEvUnits: {},
      uncertainty: null,
      uncertaintyCalibrated: false,
      intervals: null,
      simultaneousIntervals: false,
      payoutStdChips: {},
      note: '当前无可评估的合法动作（采用放回抽样近似 DP 模型，非有限牌靴无放回精确值，未校准且不提供校准不确定区间）。',
    };
  }

  const { seatInfo, activeHandIndex, activeHand, dealerUpcard } = extractContext(view);
  const { counts, probs } = getPublicShoeDistribution(view);

  if (view.phase === 'betting') {
    const chips = seatInfo ? seatInfo.chips : 0;
    const values = {};
    const actionEvUnits = {};
    const payoutStdChips = {};
    let totalSamples = 0;

    // Group distinct affordability tiers so betting evaluation stays super fast
    const tierCache = new Map();
    for (const action of actions) {
      const amount = action.amount ?? 0;
      const spareUnits = amount > 0 ? Math.min(4, Math.floor((chips - amount) / amount)) : 0;
      const cacheKey = `${amount > 0 ? Math.min(2, spareUnits) : 0}-${spareUnits}`;
      let res = tierCache.get(cacheKey);
      if (!res) {
        res = computeBettingEvPerUnit(counts, probs, chips, amount > 0 ? amount : 1);
        tierCache.set(cacheKey, res);
        totalSamples += res.transitions;
      }
      values[action.id] = round4(chips + amount * res.evPerUnit);
      actionEvUnits[action.id] = round4(res.evPerUnit);
      payoutStdChips[action.id] = null;
    }

    return {
      metric: 'expectedScore',
      calibrated: false,
      exact: false,
      approximate: true,
      model: 'with-replacement-dp',
      sampling: 'with-replacement',
      samples: Math.max(1, totalSamples),
      estimatorVersion: ESTIMATOR_VERSION,
      evaluatorVersion: EVALUATOR_VERSION,
      version: EVALUATOR_VERSION,
      unit: 'chips',
      units: { ...EVALUATION_UNITS },
      horizon: 'single-hand',
      values,
      actionEvUnits,
      uncertainty: null,
      uncertaintyCalibrated: false,
      intervals: null,
      simultaneousIntervals: false,
      payoutStdChips,
      note: '基于当前公开可见牌面与余牌占比，采用独立放回抽样（with-replacement）近似 DP 估算 S17/DAS 下注单手期望筹码（忽略手内有限牌靴无放回牌张消耗与跨手锦标赛校准，不读取暗牌或未发牌靴，不提供校准不确定区间）。',
    };
  }

  if (view.phase === 'playing' && seatInfo && activeHand && dealerUpcard) {
    const upBucket = cardValueBucket(dealerUpcard.rank);
    const { table: dealerFinish, transitions: dealerTransitions } = buildDealerFinishTable(probs);
    // Dealer already peeked for natural blackjack during initial deal
    const dealerDist = computeDealerDist(upBucket, counts, probs, dealerFinish, true);
    const solver = buildPlayerSolver(dealerDist, probs);

    // Expected return from any OTHER hands owned by this seat in a split round
    let otherHandsExpectedReturn = 0;
    for (let i = 0; i < seatInfo.hands.length; i += 1) {
      if (i === activeHandIndex) continue;
      const h = seatInfo.hands[i];
      if (h.status === 'bust') {
        otherHandsExpectedReturn += 0;
      } else if (h.status === 'blackjack') {
        otherHandsExpectedReturn += h.bet * 2.5;
      } else if (h.status === 'stood') {
        otherHandsExpectedReturn += h.bet * (1 + solver.standEv[Math.min(22, h.total)]);
      } else {
        const hs = handToState(h.cards);
        const evOther = hs.hardSum > 21 ? -1 : solver.bestHsEv[hs.hardSum][hs.hasAce];
        otherHandsExpectedReturn += h.bet * (1 + evOther);
      }
    }

    const baseChips = seatInfo.chips + otherHandsExpectedReturn;
    const bet = activeHand.bet;
    const { hardSum, hasAce } = handToState(activeHand.cards);

    const values = {};
    const actionEvUnits = {};
    const payoutStdChips = {};

    for (const action of actions) {
      const id = action.id;
      let evUnit = 0;
      let stdUnit = null;

      if (id === 'stand') {
        const tot = Math.min(22, activeHand.total);
        evUnit = solver.standEv[tot];
        stdUnit = Math.sqrt(Math.max(0, solver.standE2[tot] - evUnit * evUnit));
      } else if (id === 'hit') {
        if (hardSum > 21) {
          evUnit = -1;
          stdUnit = 0;
        } else {
          evUnit = solver.hitEv[hardSum][hasAce];
          stdUnit = Math.sqrt(Math.max(0, solver.hitE2[hardSum][hasAce] - evUnit * evUnit));
        }
      } else if (id === 'double') {
        const d = solver.doubleOutcome(hardSum, hasAce);
        evUnit = d.ev;
        stdUnit = d.std;
      } else if (id === 'split') {
        const pairBucket = cardValueBucket(activeHand.cards[0].rank);
        const spareAfterSplit = Math.floor((seatInfo.chips - bet) / bet);
        const canDas = spareAfterSplit >= 1;
        const maxResplits = pairBucket === 1
          ? 0
          : Math.min(MAX_HANDS_PER_SEAT - seatInfo.hands.length - 1, Math.max(0, spareAfterSplit));
        const s = solver.splitOutcome(pairBucket, maxResplits, canDas);
        evUnit = s.ev;
        stdUnit = s.std;
      }

      values[id] = round4(baseChips + bet * (1 + evUnit));
      actionEvUnits[id] = round4(evUnit);
      payoutStdChips[id] = stdUnit === null ? null : round4(bet * stdUnit);
    }

    return {
      metric: 'expectedScore',
      calibrated: false,
      exact: false,
      approximate: true,
      model: 'with-replacement-dp',
      sampling: 'with-replacement',
      samples: Math.max(1, dealerTransitions + solver.getTransitions()),
      estimatorVersion: ESTIMATOR_VERSION,
      evaluatorVersion: EVALUATOR_VERSION,
      version: EVALUATOR_VERSION,
      unit: 'chips',
      units: { ...EVALUATION_UNITS },
      horizon: 'single-hand',
      values,
      actionEvUnits,
      uncertainty: null,
      uncertaintyCalibrated: false,
      intervals: null,
      simultaneousIntervals: false,
      payoutStdChips,
      note: '基于当前公开可见牌面、庄家已偷看无天然21之公开条件与余牌占比，采用独立放回抽样（with-replacement）近似 DP 估算 S17/DAS 单手期望筹码（忽略手内有限牌靴无放回牌张消耗与跨手锦标赛校准，不提供校准不确定区间；payoutStdChips 仅为放回模型单手赔付波动参考，分牌不采用启发式系数）。',
    };
  }

  // Fallback for non-standard views
  const fallbackValues = {};
  const fallbackPayoutStd = {};
  for (const action of actions) {
    fallbackValues[action.id] = seatInfo ? seatInfo.chips : 0;
    fallbackPayoutStd[action.id] = null;
  }
  return {
    metric: 'expectedScore',
    calibrated: false,
    exact: false,
    approximate: true,
    model: 'neutral-baseline',
    sampling: 'none',
    samples: 0,
    estimatorVersion: ESTIMATOR_VERSION,
    evaluatorVersion: EVALUATOR_VERSION,
    version: EVALUATOR_VERSION,
    unit: 'chips',
    units: { ...EVALUATION_UNITS },
    horizon: 'single-hand',
    values: fallbackValues,
    actionEvUnits: {},
    uncertainty: null,
    uncertaintyCalibrated: false,
    intervals: null,
    simultaneousIntervals: false,
    payoutStdChips: fallbackPayoutStd,
    note: '当前视图缺少完整牌面上下文，返回未校准的中性筹码基线近似估值（不提供校准不确定区间）。',
  };
}

/**
 * Normalizes bot difficulty level to 1 (easy), 2 (normal), or 3 (hard/expert).
 */
function normalizeLevel(level) {
  if (typeof level === 'number' && Number.isFinite(level)) {
    if (level <= 1) return 1;
    if (level === 2) return 2;
    return 3;
  }
  if (typeof level === 'string') {
    const s = level.trim().toLowerCase();
    if (s === 'easy' || s === 'novice' || s === 'beginner' || s === '1') return 1;
    if (s === 'hard' || s === 'expert' || s === 'master' || s === 'pro' || s === '3' || s === '4' || s === '5') return 3;
    return 2;
  }
  return 2;
}

/**
 * Canonical 6-Deck S17 DAS Basic Strategy chart (level 2).
 */
function pickBasicStrategyPlay(sig, legalSet) {
  const d = sig.dealerUpValue; // 2..10 or 11 (Ace)
  const total = sig.handValue;

  // 1. Pair splitting (6-deck S17 DAS)
  if (sig.canSplit && sig.isPair) {
    const p = sig.pairValue;
    if (p === 11 || p === 8) return 'split';
    if (p === 9 && ((d >= 2 && d <= 6) || d === 8 || d === 9)) return 'split';
    if (p === 7 && d >= 2 && d <= 7) return 'split';
    if (p === 6 && d >= 2 && d <= 6) return 'split';
    if (p === 4 && (d === 5 || d === 6)) return 'split';
    if ((p === 2 || p === 3) && d >= 2 && d <= 7) return 'split';
  }

  // 2. Soft totals
  if (sig.isSoft) {
    if (total >= 19) return 'stand';
    if (total === 18) {
      if (d >= 3 && d <= 6 && sig.canDouble) return 'double';
      if (d === 2 || d === 7 || d === 8) return 'stand';
      if (d >= 3 && d <= 6) return 'stand';
      return 'hit';
    }
    if (total === 17) {
      if (d >= 3 && d <= 6 && sig.canDouble) return 'double';
      return 'hit';
    }
    if (total === 15 || total === 16) {
      if (d >= 4 && d <= 6 && sig.canDouble) return 'double';
      return 'hit';
    }
    if (total === 13 || total === 14) {
      if ((d === 5 || d === 6) && sig.canDouble) return 'double';
      return 'hit';
    }
    return 'hit';
  }

  // 3. Hard totals
  if (total >= 17) return 'stand';
  if (total >= 13 && total <= 16) {
    return (d >= 2 && d <= 6) ? 'stand' : 'hit';
  }
  if (total === 12) {
    return (d >= 4 && d <= 6) ? 'stand' : 'hit';
  }
  if (total === 11) {
    if (d >= 2 && d <= 10 && sig.canDouble) return 'double';
    return 'hit';
  }
  if (total === 10) {
    if (d >= 2 && d <= 9 && sig.canDouble) return 'double';
    return 'hit';
  }
  if (total === 9) {
    if (d >= 3 && d <= 6 && sig.canDouble) return 'double';
    return 'hit';
  }

  return legalSet.has('hit') ? 'hit' : 'stand';
}

function pickPreferredBet(legalActions, preferredOrder) {
  const byId = new Map(legalActions.map((a) => [a.id, a]));
  for (const id of preferredOrder) {
    if (byId.has(id)) return id;
  }
  return legalActions[0].id;
}

/**
 * Deterministic multi-level Blackjack Bot operating strictly on `(view, legalActions, level)`.
 * - Level 1 ('easy'): Mimic-the-dealer play + minimum bets.
 * - Level 2 ('normal'): Canonical 6-deck S17 DAS Basic Strategy + mild count bet bump.
 * - Level 3 ('hard'): Composition-dependent approximate public-shoe DP EV + Hi-Lo / tournament endgame sizing.
 */
export function chooseBotAction(view, legalActions, level = 'normal') {
  if (!Array.isArray(legalActions) || legalActions.length === 0) return null;
  if (legalActions.length === 1) return legalActions[0].id;

  const tier = normalizeLevel(level);
  const sig = computeSignals(view, legalActions);
  const legalSet = new Set(legalActions.map((a) => a.id));

  if (view?.phase === 'betting') {
    if (tier === 1) {
      return pickPreferredBet(legalActions, ['bet_min', 'bet_2x', 'bet_5x', 'bet_10x', 'bet_max']);
    }

    if (tier === 2) {
      if (sig.handsRemaining === 1 && sig.chipLead < 0 && view?.table?.seats?.length > 1) {
        return pickPreferredBet(legalActions, ['bet_5x', 'bet_2x', 'bet_max', 'bet_min']);
      }
      if (sig.trueCount >= 2) {
        return pickPreferredBet(legalActions, ['bet_2x', 'bet_5x', 'bet_min']);
      }
      return pickPreferredBet(legalActions, ['bet_min', 'bet_2x', 'bet_max']);
    }

    // Tier 3: Approximate public-shoe DP EV + tournament endgame catch-up
    const evalRes = evaluatePosition(view, legalActions);
    const minBetEv = evalRes.actionEvUnits.bet_min ?? 0;

    // Multi-seat tournament endgame catch-up: if trailing on final 1-2 hands, size up to close the gap
    const isMultiSeat = (view?.table?.seats?.length ?? 1) > 1;
    if (isMultiSeat && sig.handsRemaining <= 2 && sig.chipLead < 0) {
      const deficit = -sig.chipLead;
      // Pick smallest bet >= deficit (or max bet if deficit exceeds max)
      const sorted = legalActions.slice().sort((a, b) => (a.amount ?? 0) - (b.amount ?? 0));
      const catchUp = sorted.find((a) => (a.amount ?? 0) >= deficit);
      if (catchUp) return catchUp.id;
      return sorted[sorted.length - 1].id;
    }

    // Positive player edge from public remaining shoe: spread proportionally to EV
    if (minBetEv > 0.012 || sig.trueCount >= 4) {
      return pickPreferredBet(legalActions, ['bet_max', 'bet_10x', 'bet_5x', 'bet_2x', 'bet_min']);
    }
    if (minBetEv > 0.006 || sig.trueCount >= 3) {
      return pickPreferredBet(legalActions, ['bet_10x', 'bet_5x', 'bet_max', 'bet_2x', 'bet_min']);
    }
    if (minBetEv > 0.002 || sig.trueCount >= 2) {
      return pickPreferredBet(legalActions, ['bet_5x', 'bet_2x', 'bet_max', 'bet_min']);
    }
    if (minBetEv > 0 || sig.trueCount >= 1) {
      return pickPreferredBet(legalActions, ['bet_2x', 'bet_min', 'bet_max']);
    }
    return pickPreferredBet(legalActions, ['bet_min', 'bet_2x', 'bet_max']);
  }

  // Playing phase
  if (tier === 1) {
    // Mimic-the-dealer: hit < 17, stand >= 17, never split or double
    if (sig.handValue < 17 && legalSet.has('hit')) return 'hit';
    if (legalSet.has('stand')) return 'stand';
    return legalActions[0].id;
  }

  if (tier === 2) {
    const choice = pickBasicStrategyPlay(sig, legalSet);
    if (legalSet.has(choice)) return choice;
    if (legalSet.has('hit')) return 'hit';
    if (legalSet.has('stand')) return 'stand';
    return legalActions[0].id;
  }

  // Tier 3: Approximate composition-dependent DP EV argmax
  const evalRes = evaluatePosition(view, legalActions);
  let bestId = legalActions[0].id;
  let bestVal = -Infinity;
  for (const action of legalActions) {
    const v = evalRes.values[action.id];
    if (typeof v === 'number' && Number.isFinite(v) && v > bestVal) {
      bestVal = v;
      bestId = action.id;
    }
  }
  return bestId;
}
