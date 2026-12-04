import { createHash, createHmac } from 'node:crypto';

export const baselineCommit = '4aab833ee2a44e0494e0549bec0caaee97d0bed3';
export const phases = ['screen', 'confirm', 'reserve'];
export const games = [
  'chess', 'xiangqi', 'go', 'gomoku', 'holdem', 'blackjack', 'chinese-poker',
  'mj-riichi', 'mj-sichuan', 'mj-guangdong', 'mj-tuidaohu', 'mj-hunan', 'mj-changsha', 'tanks', 'tetris',
];
export const sha = value => createHash('sha256').update(value).digest('hex');
export const mean = values => {
  const result = values.reduce((s, n) => s + n, 0) / values.length;
  if (Math.abs(result) < 1e-12) return 0;
  return Number(result.toPrecision(14));
};
export const point = (a, b) => a === b ? 0.5 : Number(a > b);

export function configuration(game, scenario='primary') {
  if (!games.includes(game)) throw Error('Unknown game ' + game);
  if (scenario !== 'primary') {
    const base=configuration(game);
    if (game==='go' && scenario==='go19') return {...base,scenario,options:{boardSize:19},metricUnit:'19路终局引擎分差',targets:{screen:3,confirm:3,reserve:3}};
    if (game==='holdem' && scenario==='holdem6') return {...base,scenario,seatCount:6,options:{startingStack:1000,smallBlind:5,bigBlind:10,ante:0,dealer:0},metricUnit:'六人单手末筹码与其他五席平均值之差',targets:{screen:8,confirm:48,reserve:48}};
    throw Error('Unknown game scenario '+game+' '+scenario);
  }
  const mahjong = game.startsWith('mj-');
  const board = ['chess', 'xiangqi', 'go', 'gomoku'].includes(game);
  const solo = game === 'blackjack' || game === 'tetris';
  const seatCount = solo ? 1 : (mahjong || game === 'tanks' ? 4 : 2);
  const card = ['holdem', 'blackjack', 'chinese-poker'].includes(game);
  const sample = board ? 4 : (card ? 16 : 8);
  const confirm = ({chess:4, xiangqi:4, go:12, gomoku:12, holdem:48, blackjack:128, 'chinese-poker':48})[game] ?? 16;
  const options = ({
    blackjack:{hands:1, startingChips:200, minBet:10, maxBet:10},
    tetris:{mode:'classic', maxPieces:60},
    go:{boardSize:9}, holdem:{startingStack:1000, smallBlind:10, bigBlind:20},
  })[game] ?? {};
  const metricUnit = ({
    blackjack:'同靴单手净筹码差', tetris:'同序列单局得分差', holdem:'单手两席末筹码差',
    'chinese-poker':'双人单副结算分差', tanks:'四席终局对其他三席平均引擎分差',
    go:'9路终局引擎分差',
  })[game] ?? (mahjong ? '对其他三席平均净分差' : '棋局双方得分差');
  return {game, scenario, seatCount, solo, board, options, metricUnit, targets:{screen:sample, confirm, reserve:confirm}};
}

const standardLines = {
  chess:[
    [], ['e2e4','e7e5'], ['d2d4','d7d5'], ['g1f3','g8f6'],
    ['e2e4','c7c5'], ['e2e4','e7e6'], ['d2d4','g8f6'], ['c2c4','e7e5'],
    ['e2e4','c7c6'], ['g2g3','d7d5'], ['b2b3','e7e5'], ['g1f3','d7d5'],
  ],
  xiangqi:[
    [], ['h2e2','h9g7'], ['b0c2','h9g7'], ['h2g2','b9c7'],
    ['h0g2','b9c7'], ['b2e2','b9c7'], ['c3c4','h7e7'], ['g3g4','b7e7'],
    ['b0c2','b7e7'], ['h0g2','h7e7'], ['h2e2','b7e7'], ['c3c4','b9c7'],
  ],
};
const developmentMoves={
  chess:[['b1c3','g1f3','d2d3','e2e3','c2c3','d2d4','e2e4','g2g3','c2c4','b2b3'],
    ['b8c6','g8f6','d7d6','e7e6','c7c6','d7d5','e7e5','g7g6','c7c5','b7b6']],
  xiangqi:[['a3a4','c3c4','e3e4','g3g4','i3i4','b0c2','h0g2'],
    ['a6a5','c6c5','e6e5','g6g5','i6i5','b9c7','h9g7']],
};
export function standardContinuations(game,phase,index) {
  const base=standardLines[game][phases.indexOf(phase)*4+index%4];
  if(!base.length)return [[]];
  const available=(choices,line)=>choices.filter(move=>!line.some(old=>old.slice(0,2)===move.slice(0,2)||old.slice(2)===move.slice(2)));
  const [first,second]=developmentMoves[game];
  return available(first,base).flatMap(own=>available(second,[...base,own]).map(reply=>[...base,own,reply]));
}

export function seedFor(master, phase, game, index, scenario='primary') {
  if (!phases.includes(phase) || !games.includes(game) || !Number.isSafeInteger(index) || index < 0 || !/^[a-f0-9]{64}$/.test(master))
    throw Error('Invalid cohort, game or index');
  const domain=['strength-v2', phase, game, index];
  if (scenario!=='primary') domain.push(scenario);
  return createHmac('sha256', Buffer.from(master, 'hex')).update(JSON.stringify(domain)).digest('hex');
}

export function openingFor(game, phase, index, seed, scenario='primary') {
  if (scenario==='go19') return [[],['play:D4','play:Q16'],['play:Q4','play:D16','play:D3','play:R16']][index%3];
  if (standardLines[game]) {
    const options=standardContinuations(game,phase,index);
    const draw=createHmac('sha256',Buffer.from(seed,'hex')).update('paired-opening-continuation').digest().readUInt32BE();
    return options[Math.floor(draw*options.length/4294967296)];
  }
  if (game !== 'gomoku' && game !== 'go') return [];
  if (index === 0 && phase === 'screen') return [];
  const bytes = Buffer.from(seed,'hex');
  const size = game === 'gomoku' ? 15 : 9;
  const middle = Math.floor(size / 2);
  const coords = [];
  if (game === 'gomoku') coords.push([middle,middle]);
  else coords.push([bytes[0] % 2 === 0 ? 2 : 6, bytes[1] % 2 === 0 ? 2 : 6]);
  const grid = Array.from({length:25}, (_,i) => ({
    order:createHmac('sha256',bytes).update('opening-'+i).digest('hex'),
    p:[middle - 2 + Math.floor(i/5),middle - 2 + i%5],
  })).sort((a,b)=>a.order.localeCompare(b.order));
  for (const {p} of grid) {
    if (!coords.some(([row,col]) => row === p[0] && col === p[1])) coords.push(p);
    if (coords.length === 4) break;
  }
  return coords.map(([row,col]) => game === 'gomoku' ? 'r' + row + 'c' + col : 'play:' + 'ABCDEFGHJ'[col] + (size-row));
}

export function compareSeats(scores, seat) {
  if (!Array.isArray(scores) || scores.length < 2 || !scores.every(Number.isFinite)) throw Error('Invalid terminal scores');
  const others = scores.filter((_, i) => i !== seat);
  return {points:mean(others.map(v => point(scores[seat], v))), metricDelta:scores[seat] - mean(others)};
}

export function interval(avg, n, alpha = 0.05) {
  if (!Number.isInteger(n) || n < 1) return null;
  if (!Number.isFinite(avg) || avg < 0 || avg > 1 || !(alpha > 0 && alpha < 1)) throw Error('Invalid interval arguments');
  const half = Math.sqrt(Math.log(2 / alpha) / (2 * n));
  return [Math.max(0, avg - half),Math.min(1, avg + half)];
}

export function summarize(groups) {
  const clusters = new Map();
  for (const row of groups) {
    if (row.error) continue;
    if (!Number.isFinite(row.points) || !Number.isFinite(row.metricDelta)) throw Error('Missing terminal comparison');
    if (!clusters.has(row.condition)) clusters.set(row.condition, []);
    clusters.get(row.condition).push(row);
  }
  const values = [...clusters.values()].map(group => ({
    points:mean(group.map(g => g.points)), metricDelta:mean(group.map(g => g.metricDelta)),
  }));
  const n = values.length;
  const meanPoints = n ? mean(values.map(v => v.points)) : null;
  return {
    groups:groups.length, distinctGroups:n, failedGroups:groups.filter(g => g.error).length,
    legs:groups.reduce((count,g) => count + (g.legs?.length ?? 0), 0), meanPoints,
    confidence95:interval(meanPoints,n), familywise95:interval(meanPoints,n,0.05/games.length),
    meanMetricDelta:n ? mean(values.map(g => g.metricDelta)) : null,
    groupRange:n ? [Math.min(...values.map(v => v.metricDelta)),Math.max(...values.map(v => v.metricDelta))] : null,
    groupOutcomes:{
      above:values.filter(v=>v.points>0.5).length, tied:values.filter(v=>v.points===0.5).length,
      below:values.filter(v=>v.points<0.5).length,
    },
  };
}

// The monetary/score estimand is separate from probability of finishing ahead.
// Resample distinct conditions, retaining the entire rotation together.
export function metricInterval(groups, identity, draws=10000) {
  const unique=new Map();
  for(const row of groups){
    if(row.error)continue;
    if(!unique.has(row.condition))unique.set(row.condition,[]);
    unique.get(row.condition).push(row.metricDelta);
  }
  const values=[...unique.values()].map(mean), n=values.length;
  if(n<2)return null;
  let state=Number.parseInt(sha('paired-metric-bootstrap-v1/'+identity).slice(0,8),16);
  function next(){
    state=(state+0x6d2b79f5)>>>0;
    let z=state;z=Math.imul(z^(z>>>15),z|1);
    z^=z+Math.imul(z^(z>>>7),z|61);
    return ((z^(z>>>14))>>>0)/4294967296;
  }
  const samples=new Float64Array(draws);
  for(let i=0;i<draws;i++){
    let total=0;
    for(let j=0;j<n;j++)total+=values[Math.floor(next()*n)];
    samples[i]=total/n;
  }
  samples.sort();
  const quantile=p=>{
    const k=(draws-1)*p, lo=Math.floor(k);
    return samples[lo]+(samples[Math.ceil(k)]-samples[lo])*(k-lo);
  };
  return [quantile(0.025),quantile(0.975)];
}

