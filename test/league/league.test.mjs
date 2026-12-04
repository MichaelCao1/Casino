import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createArenaServer } from '../../src/server/index.mjs';
import { openStorage } from '../../src/server/storage.mjs';
import { loadCatalog } from '../../src/server/catalog.mjs';
import { botRuleBudget,chooseBotAction } from '../../src/platform/bot.mjs';
import { fileURLToPath } from 'node:url';
import { templateFor,strategyExample } from '../../public/js/strategy.mjs';
import { seatScore,statistics,leagueRules,rankEntries } from '../../src/league/metrics.mjs';

test('two-worker scheduling advances distinct tables, recovers interrupted decisions and credits every seat once',async t=>{
  const real=await loadCatalog(fileURLToPath(new URL('../../src/games/',import.meta.url))),base=real.get('gomoku');
  const row={...base.row,champion:{id:'concurrency-fixture',game:'gomoku',name:'并行核验',author:'QA fixture',version:'1',fingerprint:'b'.repeat(64)}};
  let active=0,peak=0;
  const adapter={...base.adapter,async chooseChampionAsync(view,legal){
    active++;peak=Math.max(active,peak);
    try{await delay(35);return {action:base.adapter.bot(view,legal,2),source:'champion',elapsedMs:35,budgetMs:450};}
    finally{active--;}
  }};
  const e=await env(t,2,{games:[row],get:id=>id==='gomoku'?{row,adapter}:undefined},2);
  const store=openStorage(e.directory),dev=store.derive('developer','postgame-inspection-v1');store.close();
  const input=i=>({body:{game:'gomoku',key:'concurrent-drill-'+i},dev});
  const tables=await Promise.all([0,1,2,3].map(i=>e.request('league/exhibitions',input(i))));
  const deadline=Date.now()+15000;
  while(active<2&&Date.now()<deadline)await delay(1);
  assert.equal(active,2);
  await e.stop();await delay(60);assert.equal(active,0);await e.start();
  for(const [i,table] of tables.entries())assert.equal((await e.request('league/exhibitions',input(i))).id,table.id);
  await Promise.all(tables.map(table=>e.until('league/tables/'+table.id,x=>x.status==='finished')));
  const board=await e.request('league/boards/gomoku'),champion=board.entries.find(x=>x.kind==='model');
  assert.equal(peak,2);assert.equal(champion.samples,4);assert.equal(board.window.tables,4);
  assert.equal(board.entries.reduce((s,r)=>s+r.samples,0),8);assert.ok(champion.lineups>=2);
});

async function env(t,tickMs=8,catalog,leagueWorkers) {
  const directory=await mkdtemp(join(tmpdir(),'arena-ranked-'));
  let server,base;
  async function start() {
    server=await createArenaServer({directory,leagueTickMs:tickMs,catalog,leagueWorkers});server.listen(0,'127.0.0.1');await once(server,'listening');
    base='http://127.0.0.1:'+server.address().port+'/api/';
  }
  async function stop() {if(server){server.close();await once(server,'close');server=null;}}
  await start();
  t.after(async()=>{await stop();await rm(directory,{recursive:true,force:true});});
  async function request(path,{body,token,status,dev}={}) {
    const response=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',
      ...(token?{Authorization:'Bearer '+token}:{}),...(dev?{'X-Arena-Developer':dev}:{})},body:body===undefined?undefined:JSON.stringify(body)});
    const value=await response.json();if(status) assert.equal(response.status,status,JSON.stringify(value));else assert.ok(response.ok,path+' '+JSON.stringify(value));return value;
  }
  async function until(path,check,opts={}) {
    const end=Date.now()+90000;
    do {const s=await request(path,opts);if(check(s)) return s;assert.notEqual(s.status,'blocked',JSON.stringify(s));await delay(10);} while(Date.now()<end);
    throw Error('timed out '+path);
  }
  return {request,until,start,stop,directory};
}

test('fifteen ready boards accept their authoritative template and record distinct visitor versions',async t=>{
  const {request:r}=await env(t);
  const {games}=await r('catalog'), reported=(await r('league/games')).games;
  assert.equal(reported.length,15);
  const visitor=await r('league/visitors',{body:{name:'林禾'}}),token=visitor.token;
  for(const game of games){
    const profile=templateFor(game), first=await r('league/strategies',{token,body:{game:game.id,profile,selfReportedModel:'作者自述模型'}});
    assert.equal(first.hash,(await r('bots/validate',{body:{game:game.id,profile}})).hash);
    assert.equal(first.kind,'upload');assert.equal(first.authorId,visitor.visitorId);assert.equal(first.version,'1');assert.equal(first.profile,undefined);
    const board=await r('league/boards/'+game.id);
    assert.ok(board.rules.minSamples>1);assert.ok(board.entries.some(e=>e.id===first.id && e.rank===null && e.samples===0));
    assert.equal((await r('league/strategies',{token,body:{game:game.id,profile,selfReportedModel:'作者自述模型'}})).id,first.id);
    const fromText=await r('league/strategies',{token,body:{game:game.id,name:'中文编译 '+game.title,text:strategyExample(game)}});
    assert.equal(fromText.kind,'upload');assert.equal(fromText.game,game.id);assert.ok(fromText.hash);
  }
  const raw=templateFor(games.find(g=>g.id==='gomoku'));
  const second=await r('league/strategies',{token,body:{game:'gomoku',profile:{...raw,intelligence:raw.intelligence===1?2:1}}});
  assert.equal(second.version,'2');
  await r('league/strategies',{token,body:{game:'gomoku',text:'不合法'},status:400});
  assert.equal((await r('league/me',{token})).strategies.length,31);
});

test('six-seat public Holdem freezes a file, runs unattended, recovers and settles once in BB',async t=>{
  const e=await env(t,20),r=e.request;
  const a=await r('league/visitors',{body:{name:'牌手'}}),b=await r('league/visitors',{body:{name:'牌手'}});
  const token=a.token, profile=templateFor((await r('catalog')).games.find(g=>g.id==='holdem'));
  const entry=await r('league/strategies',{token,body:{game:'holdem',profile}});
  const input={game:'holdem',strategyId:entry.id,key:'one'};
  await r('league/tables',{token:b.token,body:input,status:403});
  const [one,two]=await Promise.all([r('league/tables',{token,body:input}),r('league/tables',{token,body:input})]);
  assert.equal(one.id,two.id);assert.equal(one.seats.length,6);
  await r('league/tables',{token,body:{game:'gomoku',key:'one'},status:409});
  const path='league/tables/'+one.id;
  const publicStart=await r(path);
  assert.equal(publicStart.snapshot.humanSeat,null);
  assert.equal(publicStart.snapshot.view.table.players.filter(p=>p.cards?.length).length,0);
  await r('matches/'+publicStart.snapshot.id,{status:401});
  await r(path+'/actions',{token:b.token,body:{action:'fold',sequence:0,key:'bad'},status:403});
  await e.stop();await e.start();
  const finished=await e.until(path,s=>s.status==='finished');
  assert.equal(finished.snapshot.outcome.scores.reduce((a,b)=>a+b),6000);
  const board=await r('league/boards/holdem');
  const scored=board.entries.filter(x=>x.samples);
  assert.equal(scored.length,6);
  assert.equal(scored.reduce((s,x)=>s+x.netChips,0),0);
  for(const x of scored) {assert.equal(x.total,x.netChips/10);assert.equal(x.bbPer100,x.total*100);assert.equal(x.rank,null);assert.ok(x.winInterval);}
  assert.equal((await r('league/me',{token})).tables[0].id,one.id);
  const summary=await r(path+'/analysis');assert.ok(summary.ranking.length);assert.equal(summary.historical,undefined);
  await r(path+'/developer?seat=0',{dev:'invalid',status:403});
  const keys=openStorage(e.directory), dev=keys.derive('developer','postgame-inspection-v1');keys.close();
  assert.ok((await r(path+'/developer?seat=0',{dev})).decisions.every(d=>d.seat===0 && typeof d.action==='string'));
  const replay=await r(path+'/replay');assert.equal(replay.initial.table.players.filter(p=>p.cards?.length).length,0);
  await e.stop();await e.start();
  assert.deepEqual((await r('league/boards/holdem')).entries,board.entries);
  const authors=await r('league/boards/holdem?group=author&author='+a.visitorId);
  assert.equal(authors.entries.length,1);assert.equal(authors.entries[0].samples,1);
});

test('the private human seat can re-enter, while another visitor can only watch and cannot duplicate an action',async t=>{
  const e=await env(t,10), r=e.request;
  const a=await r('league/visitors',{body:{}}),b=await r('league/visitors',{body:{}});
  let table=await r('league/tables',{token:a.token,body:{game:'holdem',mode:'human',key:'play'}});
  let path='league/tables/'+table.id;
  assert.equal((await r(path)).canEnterSeat,false);
  assert.equal((await r(path,{token:b.token})).canEnterSeat,false);
  assert.equal((await r(path,{token:a.token})).canEnterSeat,true);
  assert.equal((await r(path,{token:a.token})).snapshot.humanSeat,null);
  await r(path+'/seat',{token:b.token,status:403});await r(path+'/seat',{status:401});
  await e.stop();await e.start();
  assert.equal((await r('league/me',{token:a.token})).visitorId,a.visitorId);
  let my=await e.until(path+'/seat',s=>s.snapshot.legal.length||s.snapshot.outcome,{token:a.token});
  // A big blind can win before acting if every opponent folds. The seating
  // rotation guarantees a seat that acts first within one six-hand cycle.
  let previous=0;
  while(my.snapshot.outcome && previous<6) {
    previous++;
    table=await r('league/tables',{token:a.token,body:{game:'holdem',mode:'human',key:'rotation-'+previous}});
    path='league/tables/'+table.id;
    my=await e.until(path+'/seat',s=>s.snapshot.legal.length||s.snapshot.outcome,{token:a.token});
  }
  assert.ok(my.snapshot.legal.length);
  const own=my.snapshot.humanSeat;
  assert.ok(my.snapshot.view.table.players[own].cards.length);
  const viewer=await r(path);
  assert.equal(viewer.snapshot.humanSeat,null);assert.deepEqual(viewer.snapshot.legal,[]);
  assert.ok(viewer.snapshot.view.table.players.every(p=>p.cards===null));
  const body={action:'fold',sequence:my.snapshot.sequence,key:'intent'};
  await r(path+'/actions',{body,token:b.token,status:403});
  const x=await r(path+'/actions',{body,token:a.token});const y=await r(path+'/actions',{body,token:a.token});
  assert.ok(y.sequence>=x.sequence);
  await r(path+'/actions',{body:{...body,action:'call'},token:a.token,status:409});
  await e.until(path,s=>s.status==='finished');
  const result=(await r('league/boards/holdem?author='+a.visitorId)).entries.find(i=>i.kind==='human');
  assert.equal(result.samples,previous+1);
});

test('units, explicit seat verdicts, sample gates and finite uncertainty',()=>{
  const blackjack=seatScore('blackjack',{scores:[990,1010],winners:[1],netProfits:[-10,10]},0,{stacks:[1000,1000]});
  assert.deepEqual(blackjack,{chips:-10,value:-10,verdict:'loss'});
  assert.equal(seatScore('mj-riichi',{scores:[27000,33000,30000,30000],deltas:[-3000,3000,0,0],winners:[1]},0,{}).value,-3000);
  assert.equal(seatScore('gomoku',{scores:[0.5,0.5],winners:[]},0,{}).value,.5);
  const score=statistics({n:100,wins:40,draws:10,losses:50,total:15,squared:100,chips:150},leagueRules('holdem'));
  assert.equal(score.bbPer100,15);assert.equal(score.qualified,true);assert.ok(score.winInterval[0]<.4 && score.winInterval[1]>.4);
  assert.ok(score.meanInterval[0]<score.mean && score.meanInterval[1]>score.mean);
});

test('a private mahjong response never identifies the waiting human through the public league status',async t=>{
  const row={id:'mj-riichi',version:'privacy-window',minSeats:4,maxSeats:4};
  const adapter={id:row.id,create:()=>({phase:'claim_window'}),actors:()=>[0,1,2,3],outcome:()=>null,observe:(_s,seat)=>({seat}),
    legal:()=>[{id:'pass',label:'过'}],apply:()=>{throw Error('unused');},bot:()=> 'pass'};
  const e=await env(t,1000,{games:[row],get:()=>({row,adapter})});
  const v=await e.request('league/visitors',{body:{}});
  const table=await e.request('league/tables',{body:{game:row.id,key:'my-private-response'},token:v.token});
  assert.equal(table.status,'active');
  const path='league/tables/'+table.id;
  const mine=await e.request(path+'/seat',{token:v.token}),publicView=await e.request(path);
  assert.equal(publicView.status,'active');assert.equal(publicView.snapshot.turn,null);assert.deepEqual(publicView.snapshot.legal,[]);
  assert.equal((await e.request('league/tables?game=mj-riichi')).tables[0].status,'active');
  assert.equal(mine.status,'waiting');assert.equal(mine.snapshot.turn,mine.snapshot.humanSeat);assert.equal(mine.snapshot.legal[0].id,'pass');
});

test('managed exhibition, version freeze, official and reported model separation and same-table clustering',async t=>{
  const real=await loadCatalog(fileURLToPath(new URL('../../src/games/',import.meta.url))),stock=real.get('holdem');
  const fingerprint='a'.repeat(64), name='QA fixture generator',champion={id:'qa-fixture-holdem',name:'QA 专项策略',game:'holdem',author:name,version:'1.0.0',fingerprint};
  const row={...stock.row,version:stock.row.version+'+champion.'+fingerprint,champion};
  const tracked={...stock, row,adapter:{...stock.adapter,chooseChampionAsync:async(view,legal)=>{
    await delay(1);return {action:stock.adapter.bot(view,legal,2),source:'champion',elapsedMs:1,budgetMs:900};
  }}};
  let promoted=true;
  const catalog={games:real.games.map(g=>g.id==='holdem'?row:g),get(id,version){return id==='holdem'&&(version===row.version||(!version&&promoted))?tracked:real.get(id,version);}};
  const e=await env(t,8,catalog),r=e.request,keyStore=openStorage(e.directory),dev=keyStore.derive('developer','postgame-inspection-v1');keyStore.close();
  const raw=templateFor(row);
  for(const [n,model] of [['A',name],['B',name.toUpperCase()],['C',null]]){
    const visitor=await r('league/visitors',{body:{name:'访客'+n}});
    for(const v of [1,2]) await r('league/strategies',{body:{game:'holdem',profile:{...raw,name:'策略'+n,intelligence:v,
      fallback:{A:'call',B:'fold',C:'raise:min'}[n]},selfReportedModel:model},token:visitor.token});
  }
  const input={game:'holdem',key:'fixture-exhibition',version:row.version};
  await r('league/exhibitions',{body:{...input,version:'stale-version'},dev,status:409});
  await r('league/exhibitions',{body:input,status:403});await r('league/exhibitions',{body:{...input,options:{}},dev,status:400});
  const first=await r('league/exhibitions',{body:input,dev});
  const duplicate=await r('league/exhibitions',{body:input,dev});
  assert.equal(first.id,duplicate.id);assert.equal(first.mode,'exhibition');assert.equal(first.seats.length,6);
  assert.equal(new Set(first.seats.map(s=>s.authorId)).size,6);assert.equal(new Set(first.seats.map(s=>s.hash)).size,6);
  const next=await r('league/exhibitions',{dev,body:{game:'holdem',key:'rotate'}});
  assert.notEqual(next.seats.findIndex(s=>s.kind==='model'),first.seats.findIndex(s=>s.kind==='model'));
  promoted=false;
  assert.equal((await r('league/exhibitions',{body:input,dev})).id,first.id);
  await r('league/exhibitions',{body:{...input,version:'wrong-version'},dev,status:409});
  const path='league/tables/'+first.id;
  const settled=await e.until(path,s=>s.status==='finished');
  assert.equal(settled.version,row.version);
  await e.until('league/tables/'+next.id,s=>s.status==='finished');
  const board=await r('league/boards/holdem?group=model&rules='+encodeURIComponent(row.version));
  const verified=board.entries.find(e=>e.source==='verified'),reported=board.entries.find(e=>e.source==='reported'),unknown=board.entries.find(e=>e.source==='unreported');
  assert.equal(verified.seatSamples,2);assert.equal(verified.tableCount,2);assert.equal(verified.authorCount,1);
  assert.equal(reported.seatSamples,4);assert.equal(reported.tableCount,2);assert.equal(reported.authorCount,2);
  assert.equal(reported.scriptCount,2);assert.equal(reported.versionCount,2);
  assert.equal(reported.winIntervalMethod,'table-Hoeffding');assert.notEqual(reported.id,verified.id);assert.equal(unknown.rank,null);
  const versions=await r('league/boards/holdem?rules='+encodeURIComponent(row.version)+'&modelKey='+encodeURIComponent(reported.modelKey));
  assert.equal(versions.entries.length,2);assert.ok(versions.entries.every(s=>s.kind==='upload'));
  const log=await r('league/boards/holdem/history?rules='+encodeURIComponent(row.version)+'&entrant='+reported.scripts[0].id);
  assert.equal(log.records.length,2);assert.equal(log.window.tables,2);assert.equal(log.records[0].opponents.length,5);assert.ok(log.records.every(s=>s.rank>=1&&s.rank<=6));
  const stats=[await r(path+'/analysis'),await r('league/tables/'+next.id+'/analysis')];assert.ok(stats.some(s=>s.runtime.champion>=1));
  await r('league/exhibitions',{dev,body:{game:'holdem',key:'now-unavailable'},status:409});
  await r('league/boards/holdem?format=other',{status:404});
});

test('Mahjong league victory follows unique/tied net points, including real blood-battle and drawn-hand counterexamples',()=>{
  for(const [game,winners,deltas,expected] of [
    ['mj-sichuan',[3,0,1],[-2,0,-2,4],['loss','loss','loss','win']],
    ['mj-guangdong',[],[2,-1,-1,0],['win','loss','loss','loss']],
    ['mj-changsha',[1],[9,2,-8,-3],['win','loss','loss','loss']],
    ['mj-riichi',[0],[10,10,-20,0],['draw','draw','loss','loss']],
    ['mj-hunan',[],[0,0,0,0],['draw','draw','draw','draw']],
  ]){
    const outcome={winners,scores:deltas.map(x=>30000+x),deltas};
    assert.deepEqual(deltas.map((_,i)=>seatScore(game,outcome,i,{}).verdict),expected);
    if(game==='mj-guangdong')assert.deepEqual(deltas.map((_,i)=>seatScore(game,outcome,i,{},'league-v1').verdict),['draw','draw','draw','draw']);
  }
});

test('competition ranks handle twelve ties, binary BB rounding, cold starts and repeated deterministic lineups',()=>{
  const same=Array.from({length:12},(_,i)=>({id:'p'+i,samples:100,qualified:true,mean:i%2?.1+.2:.3}));
  const rows=rankEntries([...same,{id:'next',samples:110,qualified:true,mean:0},{id:'cold',samples:1,qualified:false,mean:100},
    {id:'new',samples:0,qualified:false,mean:null}],leagueRules('holdem'));
  assert.deepEqual(rows.slice(0,12).map(r=>r.rank),Array(12).fill(1));assert.equal(rows[12].rank,13);
  assert.ok(rows.slice(13).every(e=>e.rank===null));
  const bots=rankEntries([1,2].map(n=>({id:'p'+n,mean:1,samples:120,qualified:true,lineups:n,winInterval:[.97,1],meanInterval:[1,1]})),leagueRules('chess'));
  assert.deepEqual(bots.map(e=>[e.id,e.rank,e.winInterval,e.meanInterval]),[['p2',1,null,null],['p1',null,null,null]]);
});

test('a complete exhibition cycle pairs each two-seat baseline with both colors',async t=>{
  const catalog=await loadCatalog(fileURLToPath(new URL('../../src/games/',import.meta.url))),entry=catalog.get('gomoku');
  const row={...entry.row,champion:{id:'rotation-probe',game:'gomoku',author:'Fixture',name:'专项',version:'1',fingerprint:'a'.repeat(64)}};
  const e=await env(t,60000,{games:[row],get:id=>id==='gomoku'?{adapter:entry.adapter,row}:undefined});
  const keys=openStorage(e.directory),dev=keys.derive('developer','postgame-inspection-v1');keys.close();
  const combinations=new Set();
  for(let i=0;i<12;i++) {
    const match=await e.request('league/exhibitions',{dev,body:{game:'gomoku',key:'pair-'+i}});
    const seat=match.seats.findIndex(s=>s.kind==='model'),opponent=match.seats[1-seat];
    combinations.add([opponent.id,seat].join('/'));
  }
  assert.equal(combinations.size,12);
});

test('identical DSL executables do not face one another under new names, levels, or generator claims',async t=>{
  const e=await env(t,60000),r=e.request;
  const profile=templateFor((await r('catalog')).games.find(g=>g.id==='holdem'));
  const a=await r('league/visitors',{body:{}}),b=await r('league/visitors',{body:{}});
  const one=await r('league/strategies',{token:a.token,body:{game:'holdem',profile}});
  const two=await r('league/strategies',{token:b.token,body:{game:'holdem',profile:{...profile,name:'换皮',intelligence:1},selfReportedModel:'另一模型'}});
  assert.notEqual(one.hash,two.hash);
  assert.equal(one.executionHash,two.executionHash);
  const match=await r('league/tables',{token:a.token,body:{game:'holdem',strategyId:one.id,key:'anti-copy'}});
  assert.ok(match.seats.some(e=>e.id===one.id));assert.ok(match.seats.every(e=>e.id!==two.id));
});

test('league execution keys respect the same intelligence rule prefix as the live interpreter',async t=>{
  const e=await env(t,60000),r=e.request;
  const actors=await Promise.all(['短预算','长预算','刚好够用'].map(name=>r('league/visitors',{body:{name}})));
  const rules=Array.from({length:8},(_,i)=>({when:{signal:'canCall',op:'eq',value:i===7?1:0},action:'call'}));
  const profiles=[1,10,2].map(intelligence=>({version:1,name:'八条规则',game:'holdem',intelligence,rules,fallback:'fold'}));
  assert.deepEqual(profiles.map(botRuleBudget),[7,8,8]);
  const actions=profiles.map(p=>chooseBotAction(p,{canCall:1},[{id:'call'},{id:'fold'}]));
  assert.deepEqual(actions,['fold','call','call']);
  const docs=await Promise.all(profiles.map((profile,i)=>r('league/strategies',{token:actors[i].token,body:{game:'holdem',profile}})));
  assert.notEqual(docs[0].executionHash,docs[1].executionHash);assert.equal(docs[1].executionHash,docs[2].executionHash);
  const table=await r('league/tables',{token:actors[0].token,body:{game:'holdem',strategyId:docs[0].id,key:'budget-test'}});
  assert.equal(table.seats.filter(s=>s.kind==='upload').length,2);
  assert.equal(new Set(table.seats.map(s=>s.executionHash)).size,6);
  for(let level=1;level<=10;level++){
    const full={...profiles[0],intelligence:level,rules:Array(64).fill(rules[7])};
    assert.equal(botRuleBudget(full),Math.ceil(level*64/10));
  }
});
