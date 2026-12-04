import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { check,equalTokens } from '../server/storage.mjs';
import { digest } from '../server/random.mjs';
import { botRuleBudget } from '../platform/bot.mjs';
import {publicEstimate,trackEstimate} from './public-estimate.mjs';
import { leagueRules, seatScore, statistics, modelStatistics, rankEntries, currentFormat, computeLeagueRatings } from './metrics.mjs';

const stamp = () => new Date().toISOString();
const plain = x => x && typeof x === 'object' && !Array.isArray(x);
const safeName = (value,field,max=64) => {
  check(typeof value==='string' && value.trim().length>0 && value.trim().length<=max && !/[\u0000-\u001f\u007f]/u.test(value),400,field+'不合法');
  return value.trim();
};
const decode = row => row && JSON.parse(row.doc);
// Only the executable prefix can change a DSL result. A higher declared level
// matters exactly when the interpreter can reach additional rules.
const effectivePolicy=e=>e.profile?digest([e.game,e.profile.rules.slice(0,botRuleBudget(e.profile)),e.profile.fallback]):e.executionHash??e.hash;
const publicEntry = ({profile,owner,...entry}) => ({...entry,executionHash:effectivePolicy({...entry,profile})});
const matchupKey=t=>digest([t.game,t.version,t.format,t.options,t.lineup.map(effectivePolicy)]);

export function createLeague({directory,catalog,service,derive,tickMs=100,workers=1}) {
  if(!Number.isSafeInteger(workers)||workers<1||workers>2)throw Error('排名调度并发数必须为 1 或 2');
  const db = new DatabaseSync(join(directory,'league.sqlite'));
  let closed=false;
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS guests(id TEXT PRIMARY KEY, tokenHash TEXT UNIQUE NOT NULL, name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS entrants(id TEXT PRIMARY KEY, game TEXT NOT NULL, owner TEXT, name TEXT NOT NULL, hash TEXT NOT NULL, doc TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS lg_entrant_game ON entrants(game,owner);
    CREATE TABLE IF NOT EXISTS tables(id TEXT PRIMARY KEY, game TEXT NOT NULL, owner TEXT NOT NULL, req TEXT NOT NULL, input TEXT NOT NULL,
      status TEXT NOT NULL, tick INTEGER NOT NULL DEFAULT 0, doc TEXT NOT NULL, UNIQUE(owner,req));
    CREATE INDEX IF NOT EXISTS lg_worker ON tables(status,tick);
    CREATE TABLE IF NOT EXISTS scores(tab TEXT NOT NULL REFERENCES tables(id),seat INTEGER NOT NULL,game TEXT NOT NULL,
      rules TEXT NOT NULL,entrant TEXT NOT NULL,author TEXT NOT NULL,value REAL NOT NULL,chips REAL,verdict TEXT NOT NULL,PRIMARY KEY(tab,seat));
    CREATE INDEX IF NOT EXISTS lg_scores ON scores(game,rules,entrant);
    CREATE TABLE IF NOT EXISTS formats(game TEXT NOT NULL,rules TEXT NOT NULL,format TEXT NOT NULL,doc TEXT NOT NULL,PRIMARY KEY(game,rules,format));`);
  if (!db.prepare('PRAGMA table_info(scores)').all().some(c=>c.name==='format')) db.exec("ALTER TABLE scores ADD COLUMN format TEXT NOT NULL DEFAULT 'league-v1'");
  if (!db.prepare('PRAGMA table_info(tables)').all().some(c=>c.name==='matchup')) db.exec('ALTER TABLE tables ADD COLUMN matchup TEXT');
  if (!db.prepare('PRAGMA table_info(tables)').all().some(c=>c.name==='matchupVersion')) db.exec('ALTER TABLE tables ADD COLUMN matchupVersion INTEGER NOT NULL DEFAULT 0');
  const backfill=db.prepare('UPDATE tables SET matchup=?,matchupVersion=2 WHERE id=?');
  for(const row of db.prepare('SELECT id,doc FROM tables WHERE matchup IS NULL OR matchupVersion<2').all())backfill.run(matchupKey(decode(row)),row.id);
  const stmt = sql => db.prepare(sql);
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {const value=fn();db.exec('COMMIT');return value;} catch(error){db.exec('ROLLBACK');throw error;}
  }
  function current(game) {
    const entry=catalog.get(game);
    check(entry,404,'玩法尚未就绪');
    return entry.row;
  }
  function visitorFor(token) {
    if (typeof token!=='string' || !token || token.length>256) return null;
    return stmt('SELECT id,name FROM guests WHERE tokenHash=?').get(digest(token));
  }
  function authenticate(token) {
    check(typeof token==='string' && token.length<=256 && token,401,'需要访客身份');
    const visitor=visitorFor(token);
    check(visitor,403,'访客凭据无效');return visitor;
  }
  function frozenRules(game,version,format=currentFormat(game)) {
    const record=decode(stmt('SELECT doc FROM formats WHERE game=? AND rules=? AND format=?').get(game,version,format));
    if(record)return record;
    check(format===currentFormat(game) && version===current(game).version,404,'没有这个规则版本和赛制的冻结计量');
    const rules=leagueRules(game);
    stmt('INSERT OR IGNORE INTO formats VALUES(?,?,?,?)').run(game,version,format,JSON.stringify(rules));
    return rules;
  }
  function selectedFormat(game,version,requested) {
    if(requested!==null)return requested;
    const latest=currentFormat(game);
    if(current(game).version===version)return latest;
    const stored=stmt('SELECT format FROM formats WHERE game=? AND rules=? ORDER BY rowid DESC').all(game,version);
    return stored.some(r=>r.format===latest)?latest:stored[0]?.format??latest;
  }
  function createVisitor(body) {
    const id=randomUUID(),token=randomBytes(32).toString('hex');
    const name=safeName(body.name??('访客 '+id.slice(0,6)),'公开显示名',40);
    stmt('INSERT INTO guests VALUES(?,?,?)').run(id,digest(token),name);
    return {visitorId:id,token,name};
  }
  function remember(entry) {
    stmt('INSERT OR IGNORE INTO entrants VALUES(?,?,?,?,?,?)').run(entry.id,entry.game,entry.owner??null,entry.name,entry.hash,JSON.stringify(entry));
    return decode(stmt('SELECT doc FROM entrants WHERE id=?').get(entry.id));
  }
  function register(visitor,body) {
    const row=current(body.game);
    check(Object.hasOwn(body,'text') !== Object.hasOwn(body,'profile'),400,'请选择一种策略输入');
    let input=body.profile;
    if (Object.hasOwn(body,'text')) {
      const compiled=service.botDraft('compile',body);
      check(compiled.ready,400,(compiled.diagnostics??[]).map(d=>'第 '+d.line+' 行 '+d.message).join(' / ') || '策略编译失败');
      input=compiled.profile;
    }
    const {profile,hash}=service.botDraft('validate',{game:row.id,profile:input});
    const selfReportedModel=body.selfReportedModel ? safeName(body.selfReportedModel,'自述模型',80) : null;
    const game=row.id,name=profile.name;
    const id=digest(['upload',visitor.id,game,hash,selfReportedModel]);
    return transaction(() => {
      const prior=decode(stmt('SELECT doc FROM entrants WHERE id=?').get(id));
      if (prior) return publicEntry(prior);
      const count=stmt('SELECT COUNT(*) AS n FROM entrants WHERE owner=? AND game=? AND name=?').get(visitor.id,game,name).n;
      return publicEntry(remember({id,game,name,kind:'upload',owner:visitor.id,authorId:visitor.id,author:visitor.name,
        version:String(count+1),hash,profile,selfReportedModel,createdAt:stamp()}));
    });
  }
  function official(game) {
    const row=current(game), champion=row.champion, items=[];
    if (champion?.id && champion?.version && champion?.fingerprint && typeof champion.author==='string') {
      const hash=digest([champion.id,champion.version,champion.fingerprint]);
      items.push(remember({id:hash,game,name:champion.name,kind:'model',authorId:'model/'+champion.author,author:champion.author,
        version:champion.version,hash:champion.fingerprint,level:10,rule:row.version}));
    }
    for (const level of [2,3,4,5,6,7]) {
      const hash=digest(['builtin',game,row.version,level]);
      items.push(remember({id:hash,game,name:'内置 Bot L'+level,kind:'builtin',authorId:'builtin/'+game+'/'+level,
        author:'引擎内置',version:String(level),hash,level,rule:row.version}));
    }
    return items;
  }
  function liveHuman(visitor,game) {
    const id=digest(['human',visitor.id,game]);
    return remember({id,game,name:visitor.name,kind:'human',owner:visitor.id,authorId:visitor.id,author:visitor.name,version:'真人',
      hash:id});
  }
  const publicTable = t => ({id:t.id,game:t.game,createdAt:t.createdAt,finishedAt:t.finishedAt,mode:t.mode,
    status:t.game.startsWith('mj-')&&t.status==='waiting'?'active':t.status,version:t.version,seats:t.lineup.map(publicEntry),format:t.format,sequence:t.sequence??0,
    ...(t.issue ? {issue:t.issue} : {})});
  const tableById = id => {
    const t=decode(stmt('SELECT doc FROM tables WHERE id=?').get(id));
    check(t,404,'排名局不存在');return t;
  };
  function saveTable(t) {
    stmt("UPDATE tables SET doc=?,status=?,tick=? WHERE id=? AND status!='finished' AND json_extract(doc,'$.sequence')<=?")
      .run(JSON.stringify(t),t.status,Date.now(),t.id,t.sequence);
  }
  function start(visitor,body,exhibition=false) {
    const allowed=exhibition?['game','key','version']:['game','strategyId','key','mode'];
    check(Object.keys(body).every(k=>allowed.includes(k)),400,'排名桌的对手、座位与规则由服务器安排');
    const game=body.game, row=current(game), rules=frozenRules(game,row.version);
    const key=safeName(body.key,'幂等键',100);
    const mode=exhibition?'exhibition':body.mode??(body.strategyId?'strategy':'human');
    check(exhibition||['strategy','human'].includes(mode),400,'请选择真人或策略入场');
    check(mode==='strategy' ? typeof body.strategyId==='string' : !body.strategyId,400,'策略与入场模式不一致');
    const input=digest([game,mode,body.strategyId??null]);
    const table=transaction(() => {
      const prior=stmt('SELECT doc,input FROM tables WHERE owner=? AND req=?').get(visitor.id,key);
      if (prior) {
        check(prior.input===input,409,'幂等键已用于不同报名');
        const existing=decode(prior);
        check(body.version===undefined||existing.version===body.version,409,'幂等键已绑定其他冻结版本');
        return existing;
      }
      check(body.version===undefined||row.version===body.version,409,'目录版本已更新，请核对冻结的赛季清单');
      const active=stmt("SELECT COUNT(*) AS n FROM tables WHERE owner=? AND status IN ('queued','active','waiting')").get(visitor.id).n;
      check(active<(exhibition?1024:12),429,'未结束排名局已达队列上限');
      if (mode==='human') check(!stmt("SELECT 1 FROM tables WHERE owner=? AND game=? AND json_extract(doc,'$.mode')='human' AND status!='finished' LIMIT 1").get(visitor.id,game),409,'请先重进并完成本玩法已有的真人排名局');
      const stock=official(game);
      const slot=exhibition?stock.find(x=>x.kind==='model'):mode==='human'?liveHuman(visitor,game):
        decode(stmt('SELECT doc FROM entrants WHERE id=? AND owner=? AND game=?').get(body.strategyId,visitor.id,game));
      if(exhibition)check(slot,409,'该引擎没有已冻结的官方冠军');
      check(slot && (exhibition||mode==='human'||slot.kind==='upload'),403,'只能以本人冻结的策略参赛');
      const roster=[slot], authors=new Set([slot.authorId]), policies=new Set([effectivePolicy(slot)]);
      const opponents=stmt('SELECT doc FROM entrants WHERE game=? AND owner IS NOT NULL ORDER BY rowid DESC').all(game).map(decode)
        .filter(x=>x.kind==='upload' && x.owner!==visitor.id);
      // Shuffle distinct authors, retaining their latest entered version. The
      // official model has a reserved opponent seat when the catalogue supplies one.
      const newest=new Map();
      for (const entry of opponents) if (!newest.has(entry.authorId)) newest.set(entry.authorId,entry);
      const humans=[...newest.values()];
      for (let i=humans.length-1;i>0;i--) {const j=randomInt(i+1);[humans[i],humans[j]]=[humans[j],humans[i]];}
      const count=stmt('SELECT COUNT(*) AS n FROM tables WHERE owner=? AND game=?').get(visitor.id,game).n;
      const champion=stock.filter(x=>x.kind==='model'), pool=stock.filter(x=>x.kind==='builtin');
      const cycle=Math.floor(count/rules.seats);
      const baselines=pool.map((_,i)=>pool[(i+cycle)%pool.length]);
      const candidates=rules.seats===2 && cycle%2 ? [...humans,...champion,...baselines] : [...champion,...humans,...baselines];
      for (const opponent of candidates) if (!authors.has(opponent.authorId) && !policies.has(effectivePolicy(opponent)) && roster.length<rules.seats) {
        roster.push(opponent);authors.add(opponent.authorId);policies.add(effectivePolicy(opponent));
      }
      check(roster.length===rules.seats,409,'可用席位不足');
      // Rotate the requesting entrant across all physical seats before a repeated cycle.
      const offset=(Number.parseInt(digest([visitor.id,game]).slice(0,8),16)+count)%rules.seats;
      const lineup=roster.map((_,i)=>roster[(i-offset+roster.length)%roster.length]);
      const id=randomUUID();
      const t={id,game,owner:visitor.id,mode,lineup,seat:offset,version:row.version,format:currentFormat(game),options:rules.options,
        status:'queued',sequence:0,createdAt:stamp()};
      stmt('INSERT INTO tables(id,game,owner,req,input,status,tick,doc,matchup,matchupVersion) VALUES(?,?,?,?,?,?,?,?,?,2)').run(id,game,visitor.id,key,input,t.status,0,JSON.stringify(t),matchupKey(t));
      return t;
    });
    if (table.status==='queued') attach(table);
    return publicTable(tableById(table.id));
  }
  function attach(t) {
    const profiles=Object.fromEntries(t.lineup.flatMap((e,i)=>e.profile ? [[i,e.profile]] : []));
    const data={game:t.game,seats:t.lineup.length,mode:t.mode==='human'?'pve':'bots',
      humanSeat:t.seat,profiles,options:t.options};
    const created=service.createMatch(data,{key:'league/'+t.id,version:t.version,seatLevels:t.lineup.map(e=>e.level??5)});
    t.match=created.id;
    update(t,created);
  }
  const ownerToken = t => derive('owner',t.match);
  // A pre-monitor archive reconstructs public frames only after the table has
  // closed. One history at a time, yielding to HTTP between small work slices.
  let repair=null;
  const restoreFailures=new Set();
  function startMonitorRepair(t){
    if(repair||restoreFailures.has(t.id)||typeof service.publicFrames!=='function')return;
    const frames=service.publicFrames(t.match,ownerToken(t));
    repair=t.id;
    let trace=null;
    function chunk(){
      if(closed){frames.return();repair=null;return;}
      try{
        const until=performance.now()+5;
        do{
          const item=frames.next();
          if(item.done){
            stmt("UPDATE tables SET doc=json_set(doc,'$.monitor',json(?)) WHERE id=? AND status='finished'").run(JSON.stringify(trace),t.id);
            repair=null;return;
          }
          const p=item.value;
          trace=trackEstimate(trace,p.sequence,publicEstimate(t.game,p.view,t.lineup.length,p.outcome,t.options,t.format));
        }while(performance.now()<until);
        setImmediate(chunk);
      }catch{frames.return();repair=null;restoreFailures.add(t.id);}
    }
    setImmediate(chunk);
  }
  function readMonitor(t){
    let trace=t.monitor;
    if(!trace){
      const s=service.readMatch(t.match,ownerToken(t),true,false);
      trace=trackEstimate(null,s.sequence,publicEstimate(t.game,s.view,t.lineup.length,s.outcome,t.options,t.format));
    }
    const complete=trace.from===0&&trace.peakFrom===0&&trace.version===2;
    if(t.status==='finished'&&!complete)startMonitorRepair(t);
    return {...trace,history:complete?'complete':restoreFailures.has(t.id)?'unavailable':t.status==='finished'?'recovering':'partial'};
  }
  function update(t,snap) {
    delete t.issue;
    t.sequence=snap.sequence;
    if(!t.monitor||t.monitor.sequence!==snap.sequence){
      const publicSnap=snap.humanSeat===null?snap:service.readMatch(t.match,ownerToken(t),true,false);
      t.monitor=trackEstimate(t.monitor,snap.sequence,publicEstimate(t.game,publicSnap.view,t.lineup.length,publicSnap.outcome,t.options,t.format));
    }
    if (snap.outcome) {
      const results=t.lineup.map((e,i)=>({e,...seatScore(t.game,snap.outcome,i,t.options,t.format)}));
      transaction(() => {
        const insert=stmt('INSERT OR IGNORE INTO scores(tab,seat,game,rules,entrant,author,value,chips,verdict,format) VALUES(?,?,?,?,?,?,?,?,?,?)');
        for (const [i,r] of results.entries()) insert.run(t.id,i,t.game,t.version,r.e.id,r.e.authorId,r.value,r.chips,r.verdict,t.format);
        t.status='finished'; t.finishedAt??=stamp();
        saveTable(t);
      });
    } else { t.status=snap.legal.length ? 'waiting' : 'active'; saveTable(t); }
  }
  async function advance(t) {
    try {
      if (!t.match) {attach(t);return;}
      let snap=service.readMatch(t.match,ownerToken(t),false,false);
      if (!snap.outcome && !snap.legal.length) {
        snap=await service.advanceBot(t.match,ownerToken(t),{sequence:snap.sequence,key:'league-step/'+snap.sequence},()=>!closed,false);
      }
      if(closed)return;
      update(t,snap);
    } catch(error) {
      if(closed)return;
      t.issue=error.status===409?'冻结版本暂不可用或状态冲突':'权威服务未能推进，等待复核';
      t.status='blocked'; saveTable(t);
    }
  }
  function board(game,query) {
    const rows=current(game),stock=official(game),version=query.get('rules')??rows.version;
    const format=selectedFormat(game,version,query.get('format')),rules=frozenRules(game,version,format),byAuthor=query.get('group')==='author',byModel=query.get('group')==='model';
    const isCurrent=version===rows.version&&format===currentFormat(game);
    const column=byAuthor?'author':'entrant';
    const stats=stmt(`SELECT s.${column} AS id,COUNT(*) n,COUNT(DISTINCT t.matchup) lineups,SUM(verdict='win') wins,SUM(verdict='draw') draws,SUM(verdict='loss') losses,
      SUM(value) total,SUM(value*value) squared,SUM(chips) chips FROM scores s JOIN tables t ON s.tab=t.id WHERE s.game=? AND s.rules=? AND s.format=? GROUP BY s.${column}`).all(game,version,format);
    const historical=stmt('SELECT DISTINCT e.doc FROM entrants e JOIN scores s ON s.entrant=e.id WHERE s.game=? AND s.rules=? AND s.format=?').all(game,version,format).map(decode);
    const registered=isCurrent?stmt('SELECT doc FROM entrants WHERE game=? AND owner IS NOT NULL').all(game).map(decode):[];
    const entries=new Map();
    const sourceEntries=[...new Map([...historical,...registered,...(isCurrent?stock:[])].map(e=>[e.id,publicEntry(e)])).values()];
    for (const e of sourceEntries) {
      const id=byAuthor?e.authorId:e.id;
      if (!entries.has(id)) entries.set(id,byAuthor?{id,kind:e.kind==='upload'||e.kind==='human'?'visitor':e.kind,name:e.kind==='builtin'?e.name:e.author,
        author:e.author,authorId:e.authorId}:publicEntry(e));
    }
    const measure=new Map(stats.map(x=>[x.id,x]));
    const modelKey=query.get('modelKey');
    const allScoreRows = stmt('SELECT tab,entrant,author,value,chips,verdict,t.matchup FROM scores s JOIN tables t ON s.tab=t.id WHERE s.game=? AND s.rules=? AND s.format=?').all(game,version,format);
    const models=byModel||modelKey?modelStatistics(sourceEntries,allScoreRows,rules):[];
    const ratingRows = byAuthor ? allScoreRows.map(r => ({ ...r, entrant: r.author })) : allScoreRows;
    const ratingsMap = byModel ? new Map() : computeLeagueRatings(ratingRows, rules);
    const ranked=rankEntries(byModel?models:[...entries.values()].map(e=>{
      const rt = ratingsMap.get(e.id);
      return {...e,lineups:measure.get(e.id)?.lineups??0,...statistics(measure.get(e.id)??{n:0},rules),
        ...(rt ? { rating: rt.rating, ratingRd: rt.rd, ratingSystem: rt.system, ratingInterval: rt.interval } : {})};
    }),rules);
    const window=stmt("SELECT MIN(json_extract(t.doc,'$.finishedAt')) AS first,MAX(json_extract(t.doc,'$.finishedAt')) AS last,COUNT(DISTINCT s.tab) AS tables FROM scores s JOIN tables t ON t.id=s.tab WHERE s.game=? AND s.rules=? AND s.format=?").get(game,version,format);
    return {game,rule:version,format,group:byModel?'model':byAuthor?'author':'version',rules,updatedAt:stamp(),window,
      formats:stmt('SELECT DISTINCT format FROM formats WHERE game=? AND rules=?').all(game,version).map(r=>r.format),
      versions:[...new Set([rows.version,...stmt('SELECT DISTINCT rules FROM formats WHERE game=?').all(game).map(s=>s.rules)])],
      entries:ranked.filter(e=>(!query.get('author')||e.authorId===query.get('author'))&&(!query.get('entrant')||e.id===query.get('entrant'))&&
        (!modelKey || (byModel?e.id===modelKey:models.find(m=>m.id===modelKey)?.scripts.some(s=>s.id===e.id))))};
  }
  function detail(t,token,seatView) {
    if (seatView) {
      check(authenticate(token).id===t.owner,403,'只有本局报名者可查看本人席位');
      check(t.mode==='human',409,'策略桌提供公开观战');
    }
    const snapshot=t.match?service.readMatch(t.match,ownerToken(t),!seatView):null;
    return {...publicTable(t),canEnterSeat:t.mode==='human' && (seatView || visitorFor(token)?.id===t.owner),
      ...(seatView?{status:t.status}:{}),snapshot,monitor:snapshot?readMonitor(t):null};
  }
  function history(game,query) {
    const currentRule=current(game),version=query.get('rules')??currentRule.version,format=selectedFormat(game,version,query.get('format'));
    const frozen=frozenRules(game,version,format),byAuthor=query.get('group')==='author',id=query.get(byAuthor?'author':'entrant');
    check(typeof id==='string' && id.length>0 && id.length<256,400,'请指定策略版本或作者');
    const column=byAuthor?'author':'entrant';
    const select=`FROM scores s JOIN tables t ON s.tab=t.id WHERE s.game=? AND s.rules=? AND s.format=? AND s.${column}=?`;
    const args=[game,version,format,id];
    const window=stmt("SELECT MIN(json_extract(t.doc,'$.finishedAt')) AS first,MAX(json_extract(t.doc,'$.finishedAt')) AS last,COUNT(DISTINCT s.tab) AS tables "+select).get(...args);
    const rows=stmt('SELECT s.seat,s.value,s.verdict,s.chips,t.doc '+select+" ORDER BY json_extract(t.doc,'$.finishedAt') DESC,t.id DESC LIMIT 30").all(...args);
    return {id,game,version,format,rules:frozen,window,limit:30,records:rows.map(r=>{
      const t=decode(r),members=t.lineup.map(publicEntry),ghost=game==='tetris';
      const rank=ghost?(r.verdict==='loss'?2:1):1+stmt('SELECT COUNT(*) n FROM scores WHERE tab=? AND value>?').get(t.id,r.value).n;
      return {tableId:t.id,at:t.finishedAt,seat:r.seat,entrant:members[r.seat],value:r.value,netChips:r.chips,verdict:r.verdict,rank,
        opponents:ghost?[{kind:'ghost',name:'同序幽灵 Bot L'+t.options.ghostLevel,version:String(t.options.ghostLevel)}]:members.filter((_,i)=>i!==r.seat)};
    })};
  }
  function request({method,path,body,token,query,developerKey}) {
    check(plain(body),400,'需要 JSON 对象');
    if(method==='POST' && path==='/api/league/visitors') return {status:201,body:createVisitor(body)};
    if(method==='GET' && path==='/api/league/games') return {body:{games:catalog.games.map(r=>({id:r.id,title:r.title,ready:r.ready,
      version:r.version,champion:r.champion??null,...leagueRules(r.id)}))}};
    if(method==='GET' && path==='/api/league/me') {
      const visitor=authenticate(token);
      return {body:{visitorId:visitor.id,name:visitor.name,strategies:stmt('SELECT doc FROM entrants WHERE owner=? ORDER BY rowid DESC').all(visitor.id)
        .map(decode).filter(e=>e.kind==='upload').map(publicEntry),tables:stmt('SELECT doc FROM tables WHERE owner=? ORDER BY rowid DESC LIMIT 100').all(visitor.id).map(decode).map(publicTable)}};
    }
    if(method==='POST'&&path==='/api/league/strategies') return {status:201,body:register(authenticate(token),body)};
    if(method==='POST'&&path==='/api/league/tables') return {status:201,body:start(authenticate(token),body)};
    if(method==='POST'&&path==='/api/league/exhibitions') {
      check(equalTokens(developerKey,derive('developer','postgame-inspection-v1')),403,'揭幕赛需要本机开发者口令');
      return {status:201,body:start({id:'official-opening'},body,true)};
    }
    if(method==='GET'&&path==='/api/league/tables') {
      const game=query.get('game');current(game);
      return {body:{tables:stmt('SELECT doc FROM tables WHERE game=? ORDER BY rowid DESC LIMIT 60').all(game).map(decode).map(publicTable)}};
    }
    const ranking=/^\/api\/league\/boards\/([a-z-]+)(\/history)?$/.exec(path);
    if(method==='GET' && ranking) return {body:ranking[2]?history(ranking[1],query):board(ranking[1],query)};
    const match=/^\/api\/league\/tables\/([a-f\d-]{36})(?:\/(seat|actions|analysis|developer|replay|developer-replay|monitor))?$/.exec(path);
    if (!match) return null;
    const t=tableById(match[1]),route=match[2];
    if(method==='GET' && (!route || route==='seat')) return {body:detail(t,token,route==='seat')};
    check(t.match,409,'排名局正在准备');
    if(method==='GET'&&route==='monitor')return {body:readMonitor(t)};
    if(method==='POST' && route==='actions') {
      check(authenticate(token).id===t.owner && t.mode==='human',403,'只有本人可在真人席行动');
      const actor=ownerToken(t);
      service.act(t.match,actor,'actions',body);
      update(t,service.readMatch(t.match,actor));
      return {body:detail(t,token,true)};
    }
    if(method==='GET' && (route==='replay'||route==='developer-replay')) {
      const dev=route==='developer-replay',seat=query.get('seat');
      if(dev) check(seat!==null && /^\d+$/.test(seat) && Number(seat)<t.lineup.length,400,'请选择有效的复盘座位');
      return {body:service.replay(t.match,ownerToken(t),{from:Number(query.get('from')??1),limit:Number(query.get('limit')??32)},
        dev?{key:developerKey,seat:Number(seat)}:undefined,!dev)};
    }
    if(method==='GET' && (route==='analysis'||route==='developer')) {
      const seat=query.get('seat');
      check(seat===null || /^\d+$/.test(seat) && Number(seat)<t.lineup.length,400,'座位无效');
      const dev=route==='developer';
      if(dev) check(seat!==null,400,'请选择开发者观察席位');
      return {body:service.analysis(t.match,ownerToken(t),seat===null?{}:{seat:Number(seat)},
        dev?{key:developerKey,seat:Number(seat)}:undefined,!dev,true)};
    }
    return null;
  }
  // A worker can recover a child already created or an action already committed.
  // Sleeping human seats never occupy the recurring Bot queue.
  db.exec("UPDATE tables SET status='active' WHERE status IN ('waiting','blocked')");
  const working=new Map();
  function tick() {
    if(closed)return Promise.resolve();
    const available=workers-working.size;
    if(available){
      const busy=[...working.keys()];
      const exclude=busy.length?' AND id NOT IN ('+busy.map(()=>'?').join(',')+')':'';
      const rows=stmt("SELECT doc FROM tables WHERE status IN ('queued','active')"+exclude+" ORDER BY tick,id LIMIT ?").all(...busy,available);
      for(const row of rows){
        const table=decode(row);
        working.set(table.id,advance(table).finally(()=>working.delete(table.id)));
      }
    }
    return Promise.all(working.values());
  }
  const timer=setInterval(tick,tickMs); timer.unref();
  return {request,tick,close(){closed=true;clearInterval(timer);db.close();}};
}
