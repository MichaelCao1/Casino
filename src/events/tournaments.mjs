import { createHash } from 'node:crypto';

const boardGames = new Set(['chess','go','gomoku','xiangqi']);
const mahjong = new Set(['mj-riichi','mj-sichuan','mj-guangdong','mj-tuidaohu','mj-hunan','mj-changsha']);
function check(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status });
}
function integer(x, min, max) { return Number.isSafeInteger(x) && x >= min && x <= max; }
function seatsFor(game) {
  if (boardGames.has(game)) return [2,32,'round-robin'];
  if (mahjong.has(game)) return [4,32,'mahjong'];
  if (game === 'holdem') return [2,7,'freezeout'];
  if (game === 'chinese-poker') return [2,4,'chinese-poker'];
  if (game === 'blackjack') return [1,7,'blackjack'];
  if (game === 'tanks') return [4,6,'tanks'];
  if (game === 'tetris') return [1,8,'tetris'];
  throw Object.assign(new Error('该玩法没有赛事模板'), { status:400 });
}

export function createTournament({ game, capacity, rounds = 4, startingStack = 1000, handsPerLevel = 5, mode = 'bots', level, entrants }) {
  const [min,max,format] = seatsFor(game);
  capacity ??= format === 'mahjong' ? 4 : format === 'freezeout' ? 7 : Math.min(4,max);
  check(integer(capacity,min,max) && (format !== 'mahjong' || capacity % 4 === 0), '报名人数超出模板范围，麻将须凑满四人桌');
  check(integer(rounds,1,128) && integer(startingStack,2,1_000_000) && integer(handsPerLevel,1,100), '无效的赛程或筹码参数');
  check(['bots','pve'].includes(mode), '无效模式');
  check(level === undefined || integer(level,1,10), 'Bot 智能等级须在 1 到 10 之间');
  let t = { version:1, game, capacity, rounds, startingStack, handsPerLevel, format, mode,
    ...(level === undefined ? {} : {level}), status:'registering',
    players:[], fixtures:[], results:[], pending:null, forfeited:[], eliminated:[], standings:[] };
  if (entrants === undefined) return t;
  check(format === 'freezeout' && Array.isArray(entrants) && entrants.length === capacity, '德州快速开赛须提供全部参赛席位');
  for (const entrant of entrants) {
    check(entrant && typeof entrant === 'object' && !Array.isArray(entrant), '参赛席位格式无效');
    check(!entrant.human || entrant.profile == null, '真人席位不能附带 Bot 策略');
    t = joinTournament(t, entrant);
  }
  check(t.players.filter(p => p.human).length === (mode === 'pve' ? 1 : 0), '真人模式须指定一个真人席位');
  return startTournament(t, {fillBots:false});
}

export function joinTournament(tournament, { name, human = false, profile = null }) {
  const t = structuredClone(tournament);
  check(t.status === 'registering', '报名已截止',409);
  check(t.players.length < t.capacity && typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 48, '名额已满或玩家名称无效');
  check(typeof human === 'boolean' && (!human || (t.mode === 'pve' && !t.players.some(p => p.human))), '本地赛事仅支持一名真人');
  const id = t.players.length;
  t.players.push({id,name:name.trim(),human,profile,points:0,stack:t.startingStack,score:0,wins:0});
  return t;
}

// Berger circle rotation, with a virtual participant representing a bye.
function boardSchedule(ids) {
  const circle = [...ids];
  if (circle.length % 2) circle.push(null);
  const fixtures = [];
  for (let round=0; round<circle.length-1; round++) {
    for (let i=0; i<circle.length/2; i++) {
      const a=circle[i], b=circle.at(-1-i);
      if (a === null || b === null) continue;
      const modulus = ids.length % 2 ? ids.length : ids.length - 1;
      const aFirst = a === modulus ? b % 2 === 0 : b === modulus ? a % 2 !== 0 :
        (b-a+modulus)%modulus <= (modulus-1)/2;
      const seats = aFirst ? [a,b] : [b,a];
      fixtures.push({round:round+1,seats});
    }
    circle.splice(1,0,circle.pop());
  }
  return fixtures;
}

function fixedSchedule(t) {
  const ids = t.players.map(p => p.id);
  if (t.format === 'round-robin') return boardSchedule(ids);
  if (t.format === 'tetris') {
    const fixtures = [];
    for (let round = 0; round < t.rounds; round++) {
      for (const pid of ids) fixtures.push({ round: round + 1, seats: [pid] });
    }
    return fixtures;
  }
  const fixtures = [];
  for (let round=0; round<t.rounds; round++) {
    if (t.format !== 'mahjong') {
      fixtures.push({round:round+1,seats:ids.map((_,i) => ids[(i+round)%ids.length])});
      continue;
    }
    const tables = ids.length / 4;
    for (let table=0; table<tables; table++) {
      const seats = [];
      for (let pos=0; pos<4; pos++) {
        const group = (pos + round) % 4;
        seats.push(ids[((table + round*group)%tables)*4+group]);
      }
      fixtures.push({round:round+1,seats});
    }
  }
  return fixtures;
}

export function startTournament(tournament, { fillBots = true } = {}) {
  let t = structuredClone(tournament);
  if (t.status !== 'registering') return t;
  check(typeof fillBots === 'boolean','补位开关无效');
  if (t.mode === 'pve' && !t.players.some(p => p.human)) t = joinTournament(t, {name:'你',human:true});
  if (fillBots) while (t.players.length < t.capacity) t = joinTournament(t,{name:'Bot ' + (t.players.length + 1)});
  const [min] = seatsFor(t.game);
  check(t.players.length >= min && (t.format !== 'mahjong' || t.players.length % 4 === 0), '参赛人数不足');
  t.status = 'active';
  if (t.format !== 'freezeout') t.fixtures = fixedSchedule(t);
  return t;
}

const rankingScore = (t,p) => t.format === 'round-robin' || t.format === 'mahjong' || t.format === 'tanks' ? p.points : p.score;

function rank(t) {
  const tuple = p => {
    if (t.format === 'freezeout') {
      const elimination = t.eliminated.find(e => e.id === p.id);
      return elimination ? [0,elimination.hand,elimination.stack] : [1,p.stack,0];
    }
    return [t.forfeited.includes(p.id) ? 0 : 1,rankingScore(t,p),t.format === 'mahjong' ? p.score : 0];
  };
  const order = t.players.map(p => ({p,key:tuple(p)})).sort((a,b) =>
    b.key[0]-a.key[0] || b.key[1]-a.key[1] || b.key[2]-a.key[2] || a.p.id-b.p.id);
  let lastKey = null, position = 0;
  return order.map(({p,key}, i) => {
    const compact = key.join('/');
    if (lastKey !== compact) position = i+1;
    lastKey = compact;
    return {id:p.id,name:p.name,rank:position,points:p.points,score:p.score,stack:p.stack,wins:p.wins,forfeited:t.forfeited.includes(p.id)};
  });
}
function finishIfDue(t) {
  const remaining = t.players.filter(p => !t.forfeited.includes(p.id) && (t.format !== 'freezeout' || p.stack > 0));
  if (!t.pending && (t.format === 'freezeout' ? remaining.length <= 1 : t.results.length >= t.fixtures.length)) t.status = 'finished';
  t.standings = rank(t);
  return t;
}

export function forfeitTournament(tournament, id) {
  const t = structuredClone(tournament);
  check(t.status === 'active' && t.players.some(p => p.id === id),'赛事不在进行中或席位无效',409);
  if (t.forfeited.includes(id)) return t;
  // An in-flight match must finish with its original tournament roster.
  check(!t.pending?.seats.includes(id), '当前对局先完成，再登记该选手弃权',409);
  t.forfeited.push(id);
  if (t.format === 'freezeout' && !t.eliminated.some(e => e.id === id)) t.eliminated.push({id,hand:t.results.length,stack:t.players[id].stack});
  return finishIfDue(t);
}

function nextDealer(seats, previous) {
  if (!previous) return seats[0];
  const after = id => seats.find(seat => seat > id) ?? seats[0];
  if (seats.length === 2 && previous.seats.length > 2) {
    // Derive the last big blind from fields already present in v1 replays.
    // When switching to heads-up the big blind moves first, then its
    // opponent becomes the button/small blind (Poker TDA 34B).
    const buttonIndex = previous.seats.indexOf(previous.dealerId);
    const previousBigBlind = previous.seats[(buttonIndex + 2) % previous.seats.length];
    const bigBlind = after(previousBigBlind);
    return seats.find(id => id !== bigBlind);
  }
  return after(previous.dealerId);
}

export function prepareFixture(tournament) {
  const t = structuredClone(tournament);
  check(t.status !== 'registering','请先开始赛事',409);
  if (t.pending || t.status === 'finished') return t;
  const index=t.results.length;
  if (t.format === 'freezeout') {
    const seats=t.players.filter(p => p.stack>0 && !t.forfeited.includes(p.id)).map(p=>p.id);
    const dealer=nextDealer(seats,t.results.at(-1));
    const level=Math.floor(index/t.handsPerLevel);
    // Use completed hands rather than wall time, so a restart preserves the level.
    const smallBlind=Math.min(t.startingStack*t.players.length, 5 * 2 ** Math.min(level,30));
    t.pending={id:index+1,round:index+1,seats,dealerId:dealer,options:{dealer:seats.indexOf(dealer),
      handNumber:index+1,blindLevel:level+1,stacks:seats.map(s=>t.players[s].stack),smallBlind,bigBlind:smallBlind*2}};
  } else {
    const fixture=t.fixtures[index];
    if (!fixture) return finishIfDue(t);
    const options = t.format === 'blackjack'
      ? {hands:1,stacks:fixture.seats.map(id=>t.players[id].stack)}
      : {};
    t.pending={id:index+1,...fixture,options};
    if (t.format === 'round-robin' && fixture.seats.some(s=>t.forfeited.includes(s))) {
      const active=fixture.seats.map((s,i)=>t.forfeited.includes(s)?null:i).filter(x=>x!==null);
      return settleFixture(t,{fixtureId:t.pending.id,matchId:'forfeit-'+t.pending.id,outcome:{scores:fixture.seats.map(s=>t.forfeited.includes(s)?0:1),winners:active,reason:'弃权判负'},walkover:true});
    }
  }
  return t;
}

export function matchRequest(t) {
  const f=t.pending;
  check(f && !f.matchId,'没有待创建的对局',409);
  const humanSeat=f.seats.findIndex(s=>t.players[s].human && !t.forfeited.includes(s));
  const profiles=Object.fromEntries(f.seats.flatMap((id,i)=>t.players[id].profile && !t.forfeited.includes(id) ? [[String(i),t.players[id].profile]] : []));
  return { game:t.game,seats:f.seats.length,mode:humanSeat>=0?'pve':'bots',...(humanSeat>=0?{humanSeat}:{}),
    ...(t.level === undefined ? {} : {level:t.level}),profiles,options:f.options };
}

function digest(outcome) {
  return createHash('sha256').update(JSON.stringify([outcome.scores,outcome.winners,outcome.scoreMode??null,outcome.reason??null])).digest('hex');
}

export function settleFixture(tournament, { fixtureId, matchId, outcome, walkover = false }) {
  const t=structuredClone(tournament);
  check(outcome && Array.isArray(outcome.scores) && Array.isArray(outcome.winners),'仅可结算权威终局',409);
  const deltas = t.format === 'mahjong' ? outcome.deltas : undefined;
  if (deltas !== undefined) {
    check(Array.isArray(deltas) && deltas.length === 4 && deltas.every(Number.isFinite), '麻将子局净分需要四个有限数值',409);
  }
  const signature=digest(outcome);
  const past=t.results.find(r=>r.fixtureId===fixtureId);
  if (past) {
    check(past.matchId===matchId && past.signature===signature,'同一赛程已有不同结果',409);
    if (past.deltas && deltas) check(past.deltas.every((n,i)=>n===deltas[i]), '同一赛程已有不同净分',409);
    return t;
  }
  const f=t.pending;
  check(t.status==='active' && f?.id===fixtureId && typeof matchId === 'string' && matchId.length > 0 &&
    (!f.matchId || f.matchId===matchId) && !t.results.some(r=>r.matchId===matchId),'赛程或对局编号不匹配',409);
  const {scores,winners}=outcome;
  check(scores.length===f.seats.length && scores.every(Number.isFinite) &&
    winners.every(i=>integer(i,0,scores.length-1)) && new Set(winners).size===winners.length,'终局分数或获胜席位不合法');
  if (t.format==='freezeout') {
    const stacks=scores.map((s,i)=>outcome.scoreMode==='delta'?f.options.stacks[i]+s:s);
    check(stacks.every(s=>Number.isSafeInteger(s)&&s>=0) && stacks.reduce((a,b)=>a+b,0)===f.options.stacks.reduce((a,b)=>a+b,0),'德州子局筹码不守恒');
    f.seats.forEach((id,i)=>{
      t.players[id].stack=stacks[i];
      if (!stacks[i]) t.eliminated.push({id,hand:f.id,stack:f.options.stacks[i]});
    });
  } else {
    for (const [i,id] of f.seats.entries()) {
      const player=t.players[id];
      if (t.forfeited.includes(id)) continue;
      if (t.format==='blackjack') {
        const opening = f.options.stacks?.[i] ?? outcome.startingStacks?.[i];
        const delta = outcome.scoreMode === 'delta' ? scores[i] : scores[i] - opening;
        check(Number.isFinite(delta) && player.stack + delta >= 0, '二十一点结果无法与该席初始筹码核对',409);
        player.stack += delta;
        player.score = player.stack - t.startingStack;
      } else player.score+=deltas?.[i] ?? scores[i];
      if (t.format==='round-robin') player.points+=winners.length===1 ? Number(winners[0]===i) : 0.5;
      if (t.format==='mahjong') {
        // Split the sum of the tied places' 3/2/1/0 points equally.
        const above=scores.filter(s=>s>scores[i]).length, tied=scores.filter(s=>s===scores[i]).length;
        player.points+=3-above-(tied-1)/2;
      }
      if (t.format==='tanks') {
        const n=scores.length;
        const above=scores.filter(s=>s>scores[i]).length, tied=scores.filter(s=>s===scores[i]).length;
        player.points+=(n-1)-above-(tied-1)/2;
      }
    }
  }
  if (winners.length===1 && !t.forfeited.includes(f.seats[winners[0]])) t.players[f.seats[winners[0]]].wins++;
  t.results.push({fixtureId,matchId,signature,walkover,round:f.round,seats:[...f.seats],dealerId:f.dealerId??null,
    scores:[...scores],...(deltas ? {deltas:[...deltas]} : {}),winners:winners.map(i=>f.seats[i]),reason:String(outcome.reason??'')});
  t.pending=null;
  return finishIfDue(t);
}

export function standings(t) { return rank(t); }
