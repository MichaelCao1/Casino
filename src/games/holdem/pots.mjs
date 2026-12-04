/**
 * Sort seat indices clockwise starting immediately left of the dealer button.
 * The seat immediately clockwise from the button receives the first dealt card
 * and, per Poker TDA Rule 20 (2024), receives the first odd chip in split pots.
 */
export function clockwiseOrderFromButton(seatsList, dealerSeat, seatCount) {
  const dist = (seat) => (((seat - dealerSeat - 1) % seatCount) + seatCount) % seatCount;
  return seatsList.slice().sort((a, b) => dist(a) - dist(b));
}

function sameSeatSet(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Construct main pot and side pots from players' totalCommitted chips.
 * Folded players' dead chips are included in pot amounts while excluded from eligibility.
 * Adjacent slices with identical eligible sets are merged per standard Poker TDA rules.
 */
export function buildPots(players) {
  const levelSet = new Set();
  for (const p of players) {
    if (p.totalCommitted > 0) {
      levelSet.add(p.totalCommitted);
    }
  }
  const levels = Array.from(levelSet).sort((a, b) => a - b);
  if (levels.length === 0) {
    return [];
  }

  const merged = [];
  let prev = 0;

  for (const level of levels) {
    const sliceHeight = level - prev;
    if (sliceHeight <= 0) continue;

    const contributors = [];
    const eligible = [];
    for (const p of players) {
      if (p.totalCommitted >= level) {
        contributors.push(p.seat);
        if (p.inHand && !p.folded) {
          eligible.push(p.seat);
        }
      }
    }
    eligible.sort((a, b) => a - b);
    contributors.sort((a, b) => a - b);

    const amount = sliceHeight * contributors.length;
    if (amount <= 0) {
      prev = level;
      continue;
    }

    if (eligible.length === 0 && merged.length > 0) {
      // Defensive: fold any dead-money top slice down into the last eligible pot.
      merged[merged.length - 1].amount += amount;
      merged[merged.length - 1].cap = level;
    } else if (merged.length > 0 && sameSeatSet(merged[merged.length - 1].eligible, eligible)) {
      merged[merged.length - 1].amount += amount;
      merged[merged.length - 1].cap = level;
    } else {
      merged.push({
        amount,
        cap: level,
        eligible,
        contributors,
      });
    }
    prev = level;
  }

  return merged.map((pot, index) => ({
    index,
    name: index === 0 ? 'main' : `side-${index}`,
    label: index === 0 ? '主池' : `边池${index}`,
    amount: pot.amount,
    cap: pot.cap,
    eligible: pot.eligible,
    contributors: pot.contributors,
  }));
}

/**
 * Resolve each pot at showdown using pre-evaluated handResults (keyed by seat).
 * Splits ties evenly and distributes odd chips clockwise starting left of the button
 * per Poker TDA Rule 20.
 */
export function resolveShowdownPots({ pots, handResults, dealerSeat, seatCount }) {
  const payouts = Array.from({ length: seatCount }, () => 0);
  const resolvedPots = [];

  for (const pot of pots) {
    if (pot.amount <= 0 || pot.eligible.length === 0) {
      continue;
    }

    if (pot.eligible.length === 1) {
      const winner = pot.eligible[0];
      payouts[winner] += pot.amount;
      resolvedPots.push({
        index: pot.index,
        name: pot.name,
        label: pot.label,
        amount: pot.amount,
        eligible: pot.eligible.slice(),
        winners: [winner],
        share: pot.amount,
        remainder: 0,
        oddChipWinners: [],
        payouts: { [winner]: pot.amount },
      });
      continue;
    }

    let bestScore = -1;
    for (const seat of pot.eligible) {
      const res = handResults[seat];
      if (!res || typeof res.score !== 'number') {
        throw new Error(`Missing evaluated showdown hand for eligible seat ${seat}`);
      }
      if (res.score > bestScore) {
        bestScore = res.score;
      }
    }

    const tiedWinners = pot.eligible
      .filter((seat) => handResults[seat].score === bestScore)
      .sort((a, b) => a - b);

    const clockwiseWinners = clockwiseOrderFromButton(tiedWinners, dealerSeat, seatCount);
    const share = Math.floor(pot.amount / clockwiseWinners.length);
    const remainder = pot.amount % clockwiseWinners.length;
    const oddChipWinners = clockwiseWinners.slice(0, remainder);
    const potPayouts = {};

    for (let i = 0; i < clockwiseWinners.length; i += 1) {
      const seat = clockwiseWinners[i];
      const award = share + (i < remainder ? 1 : 0);
      payouts[seat] += award;
      potPayouts[seat] = award;
    }

    resolvedPots.push({
      index: pot.index,
      name: pot.name,
      label: pot.label,
      amount: pot.amount,
      eligible: pot.eligible.slice(),
      winners: tiedWinners,
      share,
      remainder,
      oddChipWinners,
      payouts: potPayouts,
    });
  }

  const winners = [];
  for (let s = 0; s < seatCount; s += 1) {
    if (payouts[s] > 0) {
      winners.push(s);
    }
  }

  return { resolvedPots, payouts, winners };
}
