import { randomBytes, randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { createTournament, joinTournament, startTournament, forfeitTournament, prepareFixture, settleFixture, matchRequest, standings } from './tournaments.mjs';

function fail(status, message) { throw Object.assign(new Error(message), {status}); }
function hash(value) { return createHash('sha256').update(value).digest(); }
function project(store) {
  const t=store.tournament;
  const pending=t.pending ? {...t.pending} : null;
  if (pending?.matchId) pending.matchToken=store.children[pending.id]?.token;
  return {id:store.id,game:t.game,format:t.format,mode:t.mode,status:t.status,capacity:t.capacity,rounds:t.rounds,
    handsPerLevel:t.handsPerLevel,startingStack:t.startingStack,...(t.level === undefined ? {} : {level:t.level}),
    players:t.players.map(({profile,...player})=>player),
    standings:standings(t), results:t.results.map(({signature,...r})=>r), pending,
    completed:t.results.length,total:t.format==='freezeout'?null:t.fixtures.length};
}

// One tournament store per local server. Each mutation is serialized against its
// tournament and atomically replaces a versioned manifest after validation.
export function createTournamentApi({ directory, createMatch, readMatch }) {
  if (!directory || typeof createMatch!=='function' || typeof readMatch!=='function') throw Error('赛事需要持久目录和权威对局服务');
  const locks=new Map();
  async function save(store) {
    await mkdir(directory,{recursive:true});
    const filename=join(directory,store.id+'.tournament.json'), temporary=filename+'.'+randomUUID()+'.tmp';
    try {
      await writeFile(temporary,JSON.stringify(store),{flag:'wx',mode:0o600});
      await rename(temporary,filename);
    } finally { await unlink(temporary).catch(e=>{if(e.code!=='ENOENT') throw e}); }
  }
  async function locked(id, task) {
    const prior=locks.get(id) ?? Promise.resolve();
    const current=prior.catch(()=>{}).then(task);
    locks.set(id,current);
    try { return await current; } finally { if(locks.get(id)===current) locks.delete(id); }
  }
  async function handle({ method, path, body = {}, token }) {
    const pathname=path.split('?')[0];
    if (pathname!=='/api/tournaments' && !pathname.startsWith('/api/tournaments/')) return null;
    if (!body || typeof body!=='object' || Array.isArray(body)) fail(400,'请求应是 JSON 对象');
    if (pathname==='/api/tournaments' && method==='POST') {
      const ownerToken=randomBytes(32).toString('hex');
      const store={version:1,id:randomUUID(),ownerHash:hash(ownerToken).toString('hex'),tournament:createTournament(body),children:{}};
      await save(store);
      return {status:201,body:{...project(store),token:ownerToken}};
    }
    const matched=/^\/api\/tournaments\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/(join|start|next|settle|forfeit|replay))?$/.exec(pathname);
    if (!matched) fail(404,'找不到赛事路由');
    const [,id,op]=matched;
    return locked(id,async()=>{
      let store;
      try { store=JSON.parse(await readFile(join(directory,id+'.tournament.json'),'utf8')); }
      catch(e){ if(e.code==='ENOENT') fail(404,'赛事不存在'); throw e; }
      if (!token || typeof token!=='string' || !timingSafeEqual(hash(token),Buffer.from(store.ownerHash,'hex'))) fail(403,'需要本赛事凭据');
      if (method==='GET' && !op) return {status:200,body:project(store)};
      if (method==='GET' && op==='replay') return {status:200,body:{id,events:store.tournament.results.map(({signature,...r})=>({
        ...r,...(store.children[r.fixtureId]?{matchToken:store.children[r.fixtureId].token}:{})}))}};
      if (method!=='POST') fail(405,'不支持此方法');
      let t=store.tournament;
      if (op==='join') t=joinTournament(t,body);
      else if (op==='start') t=startTournament(t,body);
      else if (op==='forfeit') t=forfeitTournament(t,body.playerId);
      else if (op==='next') {
        do { t=prepareFixture(t); } while(t.status==='active' && !t.pending);
        if (t.pending && !t.pending.matchId) {
          // Persist intent first. createMatch uses the stable internal key on
          // restart, including a crash between allocation and the second save.
          store.tournament=t;
          await save(store);
          const child=await createMatch(matchRequest(t),{key:id+':'+t.pending.id});
          if (!child?.id || !child.token) fail(502,'子局服务未返回可恢复凭据');
          t.pending.matchId=child.id;
          store.children[t.pending.id]={id:child.id,token:child.token};
        }
      } else if (op==='settle') {
        if (!Number.isSafeInteger(body.fixtureId) || typeof body.matchId!=='string') fail(400,'请提交赛程编号与子局编号');
        const bound=store.children[body.fixtureId];
        if (!bound || bound.id!==body.matchId) fail(409,'子局与赛程不匹配');
        if (!t.results.some(r=>r.fixtureId===body.fixtureId)) {
          const child=await readMatch(bound.id,bound.token);
          if (child?.id!==bound.id || child.game!==t.game || child.seats!==t.pending?.seats.length) fail(409,'被关联的子局状态不一致');
          let outcome=child.outcome;
          // Legacy v1 blackjack fixtures did not request a starting bankroll.
          // Recover their actual money-in from the authoritative public table.
          if (outcome && t.format==='blackjack' && !t.pending.options.stacks && !outcome.startingStacks) {
            const seats=child.view?.table?.seats ?? child.view?.table?.players;
            const startingStacks=Array.isArray(seats) ? t.pending.seats.map((_,i)=>seats.find(s=>s.seat===i)?.startingChips) : null;
            outcome={...outcome,startingStacks};
          }
          t=settleFixture(t,{fixtureId:body.fixtureId,matchId:bound.id,outcome});
        }
      } else fail(404,'找不到赛事操作');
      store.tournament=t;
      await save(store);
      return {status:200,body:project(store)};
    });
  }
  return async request=>{
    try { return await handle(request); }
    catch(error){ const status=error.status ?? error.statusCode ?? 500;
      return {status,body:{error:status>=500?'赛事暂时无法完成此操作':error.message}}; }
  };
}
