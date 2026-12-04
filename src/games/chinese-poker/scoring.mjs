/**
 * 十三水（十三点）逐墩比较、倒水、打枪、全垒打与多方零和清算引擎。
 * 规则版本：chinese-poker.arena-house.v1（竞技场十三水具名规则版）
 */

import { compareHands } from './evaluator.mjs';

const LANES = Object.freeze(['front', 'middle', 'back']);

function compareSingleLane(lane, entryA, entryB, royaltiesEnabled) {
  const handA = entryA[lane];
  const handB = entryB[lane];
  const cmp = compareHands(handA, handB);

  if (cmp > 0) {
    const royalty = royaltiesEnabled ? handA.royalty : 0;
    return {
      lane,
      winner: entryA.seat,
      outcome: 'A',
      baseA: 1,
      royaltyA: royalty,
      netA: 1 + royalty,
      labelA: handA.label,
      labelB: handB.label,
    };
  }
  if (cmp < 0) {
    const royalty = royaltiesEnabled ? handB.royalty : 0;
    return {
      lane,
      winner: entryB.seat,
      outcome: 'B',
      baseA: -1,
      royaltyA: -royalty,
      netA: -(1 + royalty),
      labelA: handA.label,
      labelB: handB.label,
    };
  }
  return {
    lane,
    winner: null,
    outcome: 'tie',
    baseA: 0,
    royaltyA: 0,
    netA: 0,
    labelA: handA.label,
    labelB: handB.label,
  };
}

function buildFoulWinLanes(winnerEntry, loserEntry, winnerIsA, royaltiesEnabled) {
  const lanes = {};
  let subtotalWinner = 0;
  for (const lane of LANES) {
    const royalty = royaltiesEnabled ? winnerEntry[lane].royalty : 0;
    const pts = 1 + royalty;
    subtotalWinner += pts;
    const sign = winnerIsA ? 1 : -1;
    lanes[lane] = {
      lane,
      winner: winnerEntry.seat,
      outcome: winnerIsA ? 'A' : 'B',
      baseA: sign,
      royaltyA: sign * royalty,
      netA: sign * pts,
      labelA: (winnerIsA ? winnerEntry : loserEntry)[lane].label,
      labelB: (winnerIsA ? loserEntry : winnerEntry)[lane].label,
    };
  }
  return { lanes, subtotalWinner };
}

/**
 * 比较两位玩家（entryA, entryB）的单对清算结果（严格零和：totalNetA + totalNetB === 0）。
 */
export function comparePlayers(entryA, entryB, options = {}) {
  const royaltiesEnabled = options.royalties !== false;
  const scoopBonusEnabled = options.scoopBonus !== false;

  // 1. 至少一方报道特殊牌型
  if (entryA.kind === 'natural' || entryB.kind === 'natural') {
    let naturalNetA = 0;
    let summary = '';
    if (entryA.kind === 'natural' && entryB.kind === 'natural') {
      if (entryA.natural.rank > entryB.natural.rank) {
        naturalNetA = entryA.natural.points;
        summary = `${entryA.seat}号位${entryA.natural.label}压制${entryB.seat}号位${entryB.natural.label}（+${naturalNetA}水）`;
      } else if (entryB.natural.rank > entryA.natural.rank) {
        naturalNetA = -entryB.natural.points;
        summary = `${entryB.seat}号位${entryB.natural.label}压制${entryA.seat}号位${entryA.natural.label}（+${entryB.natural.points}水）`;
      } else {
        naturalNetA = 0;
        summary = `双方同为${entryA.natural.label}，打平（0水）`;
      }
    } else if (entryA.kind === 'natural') {
      naturalNetA = entryA.natural.points;
      summary = `${entryA.seat}号位报道${entryA.natural.label}胜${entryB.seat}号位（+${naturalNetA}水）`;
    } else {
      naturalNetA = -entryB.natural.points;
      summary = `${entryB.seat}号位报道${entryB.natural.label}胜${entryA.seat}号位（+${entryB.natural.points}水）`;
    }

    return {
      seatA: entryA.seat,
      seatB: entryB.seat,
      mode: 'natural',
      lanes: null,
      laneBaseA: 0,
      royaltyNetA: 0,
      subtotalA: 0,
      scoop: { winner: null, multiplier: 1, bonusA: 0 },
      naturalNetA,
      totalNetA: naturalNetA,
      totalNetB: -naturalNetA,
      summary,
    };
  }

  // 2. 双方均倒水（双相公互免）
  if (entryA.foul && entryB.foul) {
    const emptyLanes = {};
    for (const lane of LANES) {
      emptyLanes[lane] = {
        lane,
        winner: null,
        outcome: 'tie',
        baseA: 0,
        royaltyA: 0,
        netA: 0,
        labelA: entryA[lane].label,
        labelB: entryB[lane].label,
      };
    }
    return {
      seatA: entryA.seat,
      seatB: entryB.seat,
      mode: 'foul',
      lanes: emptyLanes,
      laneBaseA: 0,
      royaltyNetA: 0,
      subtotalA: 0,
      scoop: { winner: null, multiplier: 1, bonusA: 0 },
      naturalNetA: 0,
      totalNetA: 0,
      totalNetB: 0,
      summary: `${entryA.seat}号位与${entryB.seat}号位双双倒水，互免（0水）`,
    };
  }

  // 3. 一方倒水，另一方正常摆牌
  if (entryA.foul !== entryB.foul) {
    const aWins = !entryA.foul;
    const winnerEntry = aWins ? entryA : entryB;
    const loserEntry = aWins ? entryB : entryA;
    const { lanes, subtotalWinner } = buildFoulWinLanes(
      winnerEntry,
      loserEntry,
      aWins,
      royaltiesEnabled
    );
    const sign = aWins ? 1 : -1;
    const laneBaseA = sign * 3;
    const royaltyNetA = sign * (subtotalWinner - 3);
    const subtotalA = sign * subtotalWinner;
    const multiplier = scoopBonusEnabled ? 2 : 1;
    const bonusA = scoopBonusEnabled ? subtotalA : 0;
    const totalNetA = subtotalA + bonusA;

    const absTotal = Math.abs(totalNetA);
    const scoopText = scoopBonusEnabled ? '并触发打枪×2' : '';
    const summary = `${loserEntry.seat}号位倒水，${winnerEntry.seat}号位通吃三墩${scoopText}（+${absTotal}水）`;

    return {
      seatA: entryA.seat,
      seatB: entryB.seat,
      mode: 'foul',
      lanes,
      laneBaseA,
      royaltyNetA,
      subtotalA,
      scoop: {
        winner: winnerEntry.seat,
        multiplier,
        bonusA,
      },
      naturalNetA: 0,
      totalNetA,
      totalNetB: -totalNetA,
      summary,
    };
  }

  // 4. 双方均正常有效摆牌：逐墩比牌
  const lanes = {};
  let laneBaseA = 0;
  let royaltyNetA = 0;
  let winsA = 0;
  let winsB = 0;

  for (const lane of LANES) {
    const res = compareSingleLane(lane, entryA, entryB, royaltiesEnabled);
    lanes[lane] = res;
    laneBaseA += res.baseA;
    royaltyNetA += res.royaltyA;
    if (res.outcome === 'A') winsA += 1;
    if (res.outcome === 'B') winsB += 1;
  }

  const subtotalA = laneBaseA + royaltyNetA;
  let scoopWinner = null;
  let multiplier = 1;
  let bonusA = 0;

  if (winsA === 3) {
    scoopWinner = entryA.seat;
    if (scoopBonusEnabled) {
      multiplier = 2;
      bonusA = subtotalA;
    }
  } else if (winsB === 3) {
    scoopWinner = entryB.seat;
    if (scoopBonusEnabled) {
      multiplier = 2;
      bonusA = subtotalA; // subtotalA < 0，翻倍扣分
    }
  }

  const totalNetA = subtotalA + bonusA;
  let summary;
  if (scoopWinner !== null) {
    const loserSeat = scoopWinner === entryA.seat ? entryB.seat : entryA.seat;
    const pts = Math.abs(totalNetA);
    summary = scoopBonusEnabled
      ? `${scoopWinner}号位打枪${loserSeat}号位（三墩全胜×2，+${pts}水）`
      : `${scoopWinner}号位三墩全胜${loserSeat}号位（+${pts}水）`;
  } else if (totalNetA > 0) {
    summary = `${entryA.seat}号位胜${entryB.seat}号位（+${totalNetA}水）`;
  } else if (totalNetA < 0) {
    summary = `${entryB.seat}号位胜${entryA.seat}号位（+${-totalNetA}水）`;
  } else {
    summary = `${entryA.seat}号位与${entryB.seat}号位战平（0水）`;
  }

  return {
    seatA: entryA.seat,
    seatB: entryB.seat,
    mode: 'normal',
    lanes,
    laneBaseA,
    royaltyNetA,
    subtotalA,
    scoop: {
      winner: scoopWinner,
      multiplier,
      bonusA,
    },
    naturalNetA: 0,
    totalNetA,
    totalNetB: -totalNetA,
    summary,
  };
}

/**
 * 执行全桌多方零和清算（支持 2–4 席，4 席启用全垒打）。
 */
export function settleTable(entries, options = {}) {
  const seats = entries.length;
  const scoopBonusEnabled = options.scoopBonus !== false;

  const scores = new Array(seats).fill(0);
  const breakdowns = Array.from({ length: seats }, () => ({
    lanePoints: 0,
    royaltyPoints: 0,
    scoopPoints: 0,
    homerunPoints: 0,
    naturalPoints: 0,
    total: 0,
  }));
  const scoopCounts = new Array(seats).fill(0);
  const comparisons = [];

  for (let i = 0; i < seats; i += 1) {
    for (let j = i + 1; j < seats; j += 1) {
      const pair = comparePlayers(entries[i], entries[j], options);
      comparisons.push(pair);

      const a = pair.seatA;
      const b = pair.seatB;

      breakdowns[a].lanePoints += pair.laneBaseA;
      breakdowns[b].lanePoints -= pair.laneBaseA;

      breakdowns[a].royaltyPoints += pair.royaltyNetA;
      breakdowns[b].royaltyPoints -= pair.royaltyNetA;

      breakdowns[a].scoopPoints += pair.scoop.bonusA;
      breakdowns[b].scoopPoints -= pair.scoop.bonusA;

      breakdowns[a].naturalPoints += pair.naturalNetA;
      breakdowns[b].naturalPoints -= pair.naturalNetA;

      scores[a] += pair.totalNetA;
      scores[b] += pair.totalNetB;

      if (pair.scoop.winner !== null) {
        scoopCounts[pair.scoop.winner] += 1;
      }
    }
  }

  // 4 人局全垒打（一家打枪其余全部 3 家，打枪后收益再翻倍，总计 4 倍）
  let homerun = null;
  if (seats === 4 && scoopBonusEnabled) {
    const hrSeat = scoopCounts.findIndex((cnt) => cnt === 3);
    if (hrSeat !== -1) {
      let totalBonus = 0;
      const perOpponent = {};
      for (const pair of comparisons) {
        if (pair.seatA !== hrSeat && pair.seatB !== hrSeat) continue;
        const opp = pair.seatA === hrSeat ? pair.seatB : pair.seatA;
        const extra = pair.seatA === hrSeat ? pair.totalNetA : pair.totalNetB;
        breakdowns[hrSeat].homerunPoints += extra;
        breakdowns[opp].homerunPoints -= extra;
        scores[hrSeat] += extra;
        scores[opp] -= extra;
        totalBonus += extra;
        perOpponent[opp] = extra;
      }
      homerun = {
        seat: hrSeat,
        multiplier: 2,
        totalBonus,
        perOpponent,
        label: `${hrSeat}号位全垒打（通吃三家，打枪净分再翻倍，额外+${totalBonus}水）`,
      };
    }
  }

  for (let s = 0; s < seats; s += 1) {
    breakdowns[s].total = scores[s];
  }

  const maxScore = Math.max(...scores);
  const winners = [];
  for (let s = 0; s < seats; s += 1) {
    if (scores[s] === maxScore) {
      winners.push(s);
    }
  }

  let reason;
  if (winners.length === seats) {
    reason = `全员平分（均为 ${maxScore} 水），本局平局`;
  } else if (winners.length > 1) {
    const names = winners.map((s) => `${s}号位`).join('、');
    reason = `${names}并列获胜（+${maxScore} 水）`;
  } else {
    const w = winners[0];
    const hrNote = homerun && homerun.seat === w ? '（全垒打）' : '';
    const scoreText = maxScore > 0 ? `+${maxScore}` : `${maxScore}`;
    reason = `${w}号位获胜${hrNote}（净胜 ${scoreText} 水）`;
  }

  return {
    scores,
    winners,
    breakdowns,
    comparisons,
    homerun,
    reason,
  };
}
