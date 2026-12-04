const boardGames = new Set(['go','gomoku','chess','xiangqi']);
export const currentFormat=game=>game.startsWith('mj-')?'league-mj-net-v2':'league-v1';

export function leagueRules(game) {
  if (game === 'holdem') return {seats:6,minSamples:100,unit:'BB/手',metric:'net-bb',label:'六人现金桌 · 每手重置 100 BB，盲注 5/10',options:{startingStack:1000,smallBlind:5,bigBlind:10,ante:0,dealer:0}};
  if (game.startsWith('mj-')) return {seats:4,minSamples:20,unit:'净点/局',metric:'net-points',label:'四人地区规则 · 按净点排名，独居第一为胜，并列第一为和，其余为负',options:{}};
  if (boardGames.has(game)) return {seats:2,minSamples:20,unit:'积分/局',metric:'match-points',label:'胜 1、和 0.5、负 0',options:{}};
  if (game==='blackjack') return {seats:3,minSamples:50,unit:'筹码/手',metric:'net-chips',label:'三席对庄 · 每桌一手，初始 1000 筹码',options:{hands:1,stacks:[1000,1000,1000]}};
  if (game==='chinese-poker') return {seats:4,minSamples:20,unit:'墩分/局',metric:'poker-points',label:'四席十三水 · 按结算净墩分',options:{}};
  if (game==='tetris') return {seats:1,minSamples:20,unit:'积分/局',metric:'arcade-points',label:'同序幽灵 2 级 · 60 块比成绩',options:{mode:'pve-score',ghostLevel:2,maxPieces:60}};
  if (game==='tanks') return {seats:4,minSamples:20,unit:'竞技分/局',metric:'arcade-points',label:'四坦克 · 堡垒竞技场 80 tick',options:{maxTicks:80}};
  throw Error('未定义该玩法的排名单位');
}

export function seatScore(game, result, seat, options,format=currentFormat(game)) {
  const score = result.scores[seat], w = result.winners;
  let verdict = result.seatResults?.[seat] ?? (!w.length || w.includes(seat) && w.length>1 ? 'draw' : w.includes(seat) ? 'win' : 'loss');
  let value, chips = null;
  if (game === 'holdem') {
    chips = score - (result.startingStacks?.[seat] ?? options.startingStack);
    value = chips/options.bigBlind;
  } else if (game === 'blackjack') {
    chips = result.netProfits?.[seat] ?? (score-options.stacks[seat]);
    value = chips;
    verdict = chips>0 ? 'win' : chips<0 ? 'loss' : 'draw';
  } else if (game.startsWith('mj-')) {
    value = result.deltas?.[seat];
    if (format!=='league-v1' && Array.isArray(result.deltas)) {
      const highest=Math.max(...result.deltas);
      verdict=value!==highest?'loss':result.deltas.filter(v=>v===highest).length===1?'win':'draw';
    }
  } else if (boardGames.has(game)) {
    value = verdict==='win' ? 1 : verdict==='draw' ? .5 : 0;
  } else value = score;
  if (!Number.isFinite(value)) throw Error('缺少终局排名计量，未计入积分');
  return {value,chips,verdict};
}

export function statistics({n,wins,draws,losses,total,squared,chips}, rules) {
  const z = 1.959963984540054;
  if (!n) return {samples:0,wins:0,draws:0,losses:0,winRate:null,winInterval:null,total:0,mean:null,
    meanInterval:null,netChips:null,bbPer100:null,qualified:false};
  const p=wins/n, denominator=1+z*z/n, centre=(p+z*z/(2*n))/denominator;
  const radius=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/denominator;
  const mean=total/n, qualified=n>=rules.minSamples;
  const se=n>1 ? Math.sqrt(Math.max(0,squared-total*total/n)/(n*(n-1))) : null;
  return {samples:n,wins,draws,losses,winRate:p,winInterval:[Math.max(0,centre-radius),Math.min(1,centre+radius)],
    total,mean,meanInterval:qualified && se!==null ? [mean-z*se,mean+z*se] : null,
    netChips:chips??null,bbPer100:rules.metric==='net-bb' ? mean*100 : null,qualified};
}

export function rankEntries(entries,rules) {
  // Freeze numerical ties at eight decimal places before assigning competition
  // rank. Summing integer chips as BB can otherwise split .1 + .2 from .3.
  const orderValue=r=>r.mean===null?-Infinity:Number(r.mean.toFixed(8));
  if(rules.metric==='match-points')for(const row of entries)row.qualified=row.qualified&&row.lineups>=2;
  entries.sort((a,b)=>Number(b.qualified)-Number(a.qualified)||orderValue(b)-orderValue(a)||b.samples-a.samples||a.id.localeCompare(b.id));
  let rank=0,last=null;
  for(const [i,row] of entries.entries()){
    const value=orderValue(row);
    if(row.qualified&&value!==last){rank=i+1;last=value;}
    row.rank=row.qualified?rank:null;
    if(rules.metric==='match-points'){
      row.winInterval=null;row.meanInterval=null;row.winIntervalMethod='descriptive-fixed-board';
    }
  }
  return entries;
}

// An author may share the reported generator with another player at one table.
// Weight a table once, then estimate uncertainty between tables, not between seats.
export function modelStatistics(entrants,results,rules) {
  const groups=new Map(),lookup=new Map();
  for(const e of entrants) {
    if(!['model','upload'].includes(e.kind))continue;
    const source=e.kind==='model'?'verified':e.selfReportedModel?'reported':'unreported';
    const name=source==='verified'?e.author:e.selfReportedModel??'未声明生成模型';
    const id=source+'/'+name.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();
    if(!groups.has(id))groups.set(id,{id,source,name,scripts:new Map(),authors:new Set(),tables:new Map(),contexts:new Set()});
    const g=groups.get(id);g.scripts.set(e.id,e);g.authors.add(e.authorId);lookup.set(e.id,g);
  }
  for(const row of results) {
    const g=lookup.get(row.entrant);if(!g)continue;
    if(!g.tables.has(row.tab))g.tables.set(row.tab,[]);
    g.tables.get(row.tab).push(row);
    if(row.matchup)g.contexts.add(row.matchup);
  }
  return [...groups.values()].map(g=>{
    let seatSamples=0,wins=0,draws=0,losses=0,total=0,netChips=null,means=0,squares=0,winMeans=0;
    for(const table of g.tables.values()){
      let gain=0,tableWins=0;
      for(const r of table){
        seatSamples++;gain+=r.value;total+=r.value;
        if(r.verdict==='win'){wins++;tableWins++;}else if(r.verdict==='draw')draws++;else losses++;
        if(r.chips!==null)netChips=(netChips??0)+r.chips;
      }
      const value=gain/table.length,rate=tableWins/table.length;
      means+=value;squares+=value*value;winMeans+=rate;
    }
    const n=g.tables.size,base=statistics({n,wins:winMeans,draws:0,losses:0,total:means,squared:squares,chips:netChips},rules);
    const rate=n?winMeans/n:null,margin=n?Math.sqrt(Math.log(40)/(2*n)):null;
    const interval=n?[Math.max(0,rate-margin),Math.min(1,rate+margin)]:null;
    return {...base,id:g.id,modelKey:g.id,source:g.source,kind:'generator',name:g.name,author:g.name,authorId:g.id,
      qualified:g.source!=='unreported'&&base.qualified,winRate:rate,winInterval:interval,winIntervalMethod:'table-Hoeffding',
      wins,draws,losses,total,netChips,seatSamples,tableCount:n,authorCount:g.authors.size,scriptCount:new Set([...g.scripts.values()].map(e=>e.hash)).size,
      versionCount:g.scripts.size,policyCount:new Set([...g.scripts.values()].map(e=>e.executionHash??e.hash)).size,lineups:g.contexts.size,
      scripts:[...g.scripts.values()],weighting:'同桌同模型席取均值，每桌等权'};
  });
}

/* ------------------------------------------------------------------ Glicko-2（2 人棋类）与 OpenSkill Plackett-Luce（多人桌） */

const GLICKO2_SCALE = 173.7178;

function glickoG(phi) {
  return 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
}

function glickoE(mu, muJ, phiJ) {
  return 1 / (1 + Math.exp(-glickoG(phiJ) * (mu - muJ)));
}

/**
 * 标准 Mark Glickman Glicko-2 评级计算。
 * matches: Array<{ a: string, b: string, scoreA: 1 | 0.5 | 0 }>
 */
export function computeGlicko2(matches = [], { defaultRating = 1500, defaultRd = 350, defaultVol = 0.06, tau = 0.5 } = {}) {
  const players = new Map();
  const ensure = (id) => {
    if (!players.has(id)) {
      players.set(id, {
        id,
        mu: (defaultRating - 1500) / GLICKO2_SCALE,
        phi: defaultRd / GLICKO2_SCALE,
        sigma: defaultVol,
        games: 0,
      });
    }
    return players.get(id);
  };

  for (const m of matches) {
    if (!m || !m.a || !m.b || m.a === m.b) continue;
    const pa = ensure(m.a);
    const pb = ensure(m.b);
    const sA = Number(m.scoreA);
    const sB = 1 - sA;

    const stepPlayer = (p, opp, s) => {
      const g = glickoG(opp.phi);
      const e = glickoE(p.mu, opp.mu, opp.phi);
      const v = 1 / Math.max(1e-9, g * g * e * (1 - e));
      const delta = v * g * (s - e);
      const a = Math.log(p.sigma * p.sigma);
      const f = (x) => {
        const ex = Math.exp(x);
        const d2 = delta * delta;
        const p2 = p.phi * p.phi;
        return (ex * (d2 - p2 - v - ex)) / (2 * Math.pow(p2 + v + ex, 2)) - (x - a) / (tau * tau);
      };
      let A = a;
      let B;
      if (delta * delta > p.phi * p.phi + v) {
        B = Math.log(delta * delta - p.phi * p.phi - v);
      } else {
        let k = 1;
        while (f(a - k * tau) < 0 && k < 50) k += 1;
        B = a - k * tau;
      }
      let fA = f(A);
      let fB = f(B);
      for (let iter = 0; iter < 40 && Math.abs(B - A) > 1e-6; iter++) {
        const C = A + ((A - B) * fA) / (fB - fA);
        const fC = f(C);
        if (fC * fB <= 0) { A = B; fA = fB; }
        else fA /= 2;
        B = C; fB = fC;
      }
      const newSigma = Math.exp(A / 2);
      const phiStar = Math.sqrt(p.phi * p.phi + newSigma * newSigma);
      const newPhi = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
      const newMu = p.mu + newPhi * newPhi * g * (s - e);
      return { mu: newMu, phi: newPhi, sigma: newSigma };
    };

    const nextA = stepPlayer(pa, pb, sA);
    const nextB = stepPlayer(pb, pa, sB);
    Object.assign(pa, nextA, { games: pa.games + 1 });
    Object.assign(pb, nextB, { games: pb.games + 1 });
  }

  const out = new Map();
  for (const [id, p] of players) {
    const rating = Math.round(p.mu * GLICKO2_SCALE + 1500);
    const rd = Math.round(p.phi * GLICKO2_SCALE);
    out.set(id, {
      system: 'glicko2',
      rating,
      rd,
      volatility: Math.round(p.sigma * 10000) / 10000,
      interval: [Math.round(rating - 1.96 * rd), Math.round(rating + 1.96 * rd)],
      games: p.games,
    });
  }
  return out;
}

/**
 * OpenSkill（Plackett-Luce 模型）多人桌实力评级。
 * tables: Array<Array<{ id: string, score: number }>>（每桌为全部席位列表，score 越高名次越前）
 */
export function computeOpenSkill(tables = [], { mu0 = 25, sigma0 = 25 / 3, beta = 25 / 6 } = {}) {
  const players = new Map();
  const ensure = (id) => {
    if (!players.has(id)) players.set(id, { id, mu: mu0, sigma: sigma0, games: 0 });
    return players.get(id);
  };
  const beta2 = beta * beta;

  for (const table of tables) {
    if (!Array.isArray(table) || table.length < 2) continue;
    // 同桌若有重复 id，合并取平均分
    const merged = new Map();
    for (const row of table) {
      if (!row || !row.id) continue;
      if (!merged.has(row.id)) merged.set(row.id, { id: row.id, sum: 0, count: 0 });
      const e = merged.get(row.id);
      e.sum += Number(row.score) || 0;
      e.count += 1;
    }
    const list = [...merged.values()].map((e) => ({ id: e.id, score: e.sum / e.count, p: ensure(e.id) }));
    if (list.length < 2) continue;
    list.sort((a, b) => b.score - a.score);

    const k = list.length;
    const c = Math.sqrt(list.reduce((acc, x) => acc + x.p.sigma * x.p.sigma + beta2, 0) / k);
    const expMu = list.map((x) => Math.exp(x.p.mu / c));
    const suffixSum = new Array(k).fill(0);
    for (let i = k - 1; i >= 0; i--) {
      suffixSum[i] = expMu[i] + (i + 1 < k ? suffixSum[i + 1] : 0);
    }

    const updates = list.map((item, i) => {
      const p = item.p;
      let omega = 0;
      let delta = 0;
      for (let q = 0; q <= i; q++) {
        // 同分平局时按 0.5 权重平滑
        const tieCount = list.filter((x) => Math.abs(x.score - list[q].score) < 1e-9).length;
        const prob = expMu[i] / Math.max(1e-9, suffixSum[q]);
        const winWeight = Math.abs(item.score - list[q].score) < 1e-9 ? 1 / tieCount : 0;
        omega += (winWeight - prob) / c;
        delta += (prob * (1 - prob)) / (c * c);
      }
      const s2 = p.sigma * p.sigma;
      const newMu = p.mu + (s2 / c) * omega * c;
      const gamma = Math.max(0.05, 1 - (s2 / (c * c)) * delta * 0.5);
      const newSigma = Math.max(1.2, p.sigma * Math.sqrt(gamma));
      return { p, newMu, newSigma };
    });

    for (const u of updates) {
      u.p.mu = u.newMu;
      u.p.sigma = u.newSigma;
      u.p.games += 1;
    }
  }

  const out = new Map();
  for (const [id, p] of players) {
    const ordinal = Math.round((p.mu - 3 * p.sigma) * 100) / 100;
    const rating = Math.round(1500 + (p.mu - mu0) * 40);
    const rd = Math.round(p.sigma * 40);
    out.set(id, {
      system: 'openskill',
      mu: Math.round(p.mu * 100) / 100,
      sigma: Math.round(p.sigma * 100) / 100,
      ordinal,
      rating,
      rd,
      interval: [Math.round(rating - 1.96 * rd), Math.round(rating + 1.96 * rd)],
      games: p.games,
    });
  }
  return out;
}

/**
 * 统一评级入口：2 人桌自动使用 Glicko-2，3–6 人桌自动使用 OpenSkill。
 * tableRows: Array<{ tab, entrant, value, verdict }>
 */
export function computeLeagueRatings(tableRows = [], rules = { seats: 2 }) {
  const byTab = new Map();
  for (const r of tableRows) {
    if (!byTab.has(r.tab)) byTab.set(r.tab, []);
    byTab.get(r.tab).push(r);
  }
  if ((rules?.seats ?? 2) === 2) {
    const matches = [];
    for (const rows of byTab.values()) {
      if (rows.length !== 2) continue;
      const [r0, r1] = rows;
      const scoreA = r0.verdict === 'win' ? 1 : r0.verdict === 'draw' ? 0.5 : 0;
      matches.push({ a: r0.entrant, b: r1.entrant, scoreA });
    }
    return computeGlicko2(matches);
  }
  const tables = [];
  for (const rows of byTab.values()) {
    if (rows.length >= 2) {
      tables.push(rows.map((r) => ({ id: r.entrant, score: r.value })));
    }
  }
  return computeOpenSkill(tables);
}
