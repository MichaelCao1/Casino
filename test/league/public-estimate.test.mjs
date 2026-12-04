import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {publicEstimate,trackEstimate} from '../../src/league/public-estimate.mjs';
import {createArenaServer} from '../../src/server/index.mjs';
import {loadCatalog} from '../../src/server/catalog.mjs';
import {leagueRules} from '../../src/league/metrics.mjs';
import {digest} from '../../src/server/random.mjs';
import {buildRiggedDeck,createSeededRng} from '../../src/games/holdem/fixtures.mjs';

function six(active,board=[]){
  const players=Array.from({length:6},(_,seat)=>({seat,inHand:true,folded:!active.includes(seat)}));
  return {board,street:'flop',table:{players,pots:[{amount:150,eligible:[0,1,2]},{amount:100,eligible:[1,2]},{amount:20,eligible:[2]}]}};
}
test('public hand model separates sole win, ties, fractional equity, current side pots and settlement',()=>{
  const v=six([0,1,2],['As','Ks','Qs','Js','Ts']),e=publicEstimate('holdem',v,6);
  assert.deepEqual(e.rows.map(r=>r.potAward),[50,100,120,0,0,0]);
  assert.deepEqual(e.rows.map(r=>r.uncontested),[0,0,20,0,0,0]);assert.equal(e.samples,0);
  for(const r of e.rows.slice(0,3)){assert.equal(r.sole,0);assert.equal(r.tie,1);assert.ok(Math.abs(r.share-1/3)<1e-6);}
  const e2=publicEstimate('holdem',six([0,1,2,3,4,5]),6);
  assert.equal(e2.samples,512);assert.ok(e2.rows[0].sole<1/6);assert.ok(e2.rows[0].tie>0);
  assert.equal(e2.rows[0].sole,e2.rows[5].sole);
  const terminal=publicEstimate('holdem',{...v,outcome:{showdown:true,payouts:[51,99,120,0,0,0],netChips:[1,-1,0,0,0,0],
    pots:[{amount:150,winners:[0,1],oddChipWinners:[0]}]}},6,{scores:[]});
  assert.equal(terminal.rows[0].value,null);assert.equal(terminal.rows[0].settledPayout,51);assert.deepEqual(terminal.resultPots[0].oddChipWinners,[0]);
  const head=trackEstimate(null,0,e2),finish=trackEstimate(head,1,terminal);
  assert.ok(finish.drops.every(d=>d.seat>=3));assert.ok(finish.drops.length);
});

test('all 15 registered engines produce bounded spectator-only frame metrics',async()=>{
  const catalog=await loadCatalog(fileURLToPath(new URL('../../src/games',import.meta.url)));
  for(const game of catalog.games){
    const adapter=catalog.get(game.id).adapter,r=leagueRules(game.id);
    const state=adapter.create({seats:r.seats,rng:createSeededRng(3),options:r.options}),view=adapter.observe(state,null),m=publicEstimate(game.id,view,r.seats);
    assert.equal(m.rows.length,r.seats,game.id);assert.equal(m.probability,game.id==='holdem');
    assert.ok(m.rows.every(x=>x.value===null||Number.isFinite(x.value)));assert.ok(Object.hasOwn(m,'method'));
  }
});

test('an individual seat retains its largest fall even when 12 bigger changes from other seats fill the table ranking',()=>{
  const frame=(a,b)=>({game:'chess',rows:[{seat:0,value:a},{seat:1,value:b}]});
  let t=trackEstimate(null,0,frame(90,9));
  for(let i=1;i<=15;i++)t=trackEstimate(t,i,frame(90-2*i,8.75));
  assert.equal(t.drops.length,12);assert.ok(t.drops.every(p=>p.seat===0));
  assert.equal(t.seatPeaks[1].sequence,1);assert.equal(t.seatPeaks[1].loss,.25);assert.equal(t.peakFrom,0);
  const legacy={...t,version:1,peakFrom:undefined,seatPeaks:undefined};
  assert.equal(trackEstimate(legacy,16,frame(50,8)).peakFrom,15);
});

test('an unsettled blackjack stake leaves historical profit intact and exposes only public stand EV',async()=>{
  const catalog=await loadCatalog(fileURLToPath(new URL('../../src/games',import.meta.url))),a=catalog.get('blackjack').adapter;
  const rules=leagueRules('blackjack');let state=a.create({seats:3,rng:createSeededRng(5),options:rules.options});
  for(let i=0;i<3;i++){
    const seat=a.actors(state)[0],legal=a.legal(state,seat);state=a.apply(state,seat,legal[0].id);
    const v=a.observe(state,null),e=publicEstimate('blackjack',v,3);
    if(!v.handResults.length)assert.deepEqual(e.rows.map(r=>r.value),[0,0,0]);
    if(v.phase==='playing')assert.ok(Number.isFinite(e.rows[v.turnSeat].standNet));
  }
});

test('two real six-seat HTTP tables under permuted hidden hands produce identical live and restored public traces',async t=>{
  const real=await loadCatalog(fileURLToPath(new URL('../../src/games',import.meta.url))),engine=real.get('holdem');
  const holes=[['2h','3h'],['4h','5h'],['6h','7h'],['8h','9h'],['Th','Jh'],['Qh','Kh']];
  const results=[];
  for(const offset of [0,2]){
    const deck=buildRiggedDeck({seats:6,dealer:0,holeCardsBySeat:holes.map((p,i)=>holes[(i+offset)%6]),board:['As','Ks','Qs','Js','Ts']});
    const entry={...engine,adapter:{...engine.adapter,create:args=>engine.adapter.create({...args,options:{...args.options,deck}}),
      bot:(_view,legal)=>(legal.find(a=>a.id==='check')??legal.find(a=>a.id==='call')??legal[0]).id}};
    const catalog={get:id=>id==='holdem'?entry:null,games:[entry.row]};
    const directory=await mkdtemp(join(tmpdir(),'arena-monitor-')),server=await createArenaServer({catalog,directory,leagueTickMs:12});
    server.listen(0,'127.0.0.1');await once(server,'listening');const root='http://127.0.0.1:'+server.address().port+'/api/league/';
    t.after(async()=>{server.close();await once(server,'close');await rm(directory,{recursive:true,force:true,maxRetries:4});});
    async function api(path,body,token){
      const r=await fetch(root+path,{method:body?'POST':'GET',headers:{'content-type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});
      const data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data;
    }
    let guest;
    for(let i=0;i<150;i++){
      guest=await api('visitors',{name:'公众校验'});
      if(parseInt(digest([guest.visitorId,'holdem']).slice(0,8),16)%6===3)break;
    }
    const table=await api('tables',{game:'holdem',mode:'human',key:'hidden-contrast'},guest.token),path='tables/'+table.id;
    const initial=(await api(path)).monitor;
    assert.equal(initial.sequence,0);assert.equal(initial.frame.rows.length,6);
    let own,flop,terminal;const stop=Date.now()+12000;
    do{
      const s=await api(path+'/seat',undefined,guest.token);
      const publicTable=await api(path);
      if(s.snapshot.sequence===publicTable.snapshot.sequence)assert.deepEqual(s.monitor,publicTable.monitor);
      if(s.snapshot.outcome){terminal=s.monitor;break;}
      own??=s.snapshot.view.hand;
      if(s.snapshot.legal.length){
        if(s.snapshot.view.street==='flop')flop??=s.monitor.frame;
        const legal=s.snapshot.legal,act=legal.find(a=>a.id==='check')??legal.find(a=>a.id==='call')??legal[0];
        await api(path+'/actions',{sequence:s.snapshot.sequence,key:'action/'+s.snapshot.sequence,action:act.id},guest.token);
      }
      await delay(3);
    }while(Date.now()<stop);
    assert.ok(terminal?.frame.terminal&&flop&&own);assert.equal(terminal.from,0);assert.equal(terminal.history,'complete');
    const db=new DatabaseSync(join(directory,'league.sqlite'));try{db.prepare("UPDATE tables SET doc=json_remove(doc,'$.monitor') WHERE id=?").run(table.id);}finally{db.close();}
    const recovering=await api(path+'/monitor');assert.equal(recovering.history,'recovering');
    let restored=recovering;
    while(restored.history==='recovering'&&Date.now()<stop){await delay(4);restored=await api(path+'/monitor');}
    assert.deepEqual(restored,terminal);
    results.push({pre:initial.frame,flop,terminal:terminal.frame,own,seat:table.seats.findIndex(s=>s.kind==='human'),offset});
  }
  const [a,b]=results;assert.equal(a.seat,3);assert.equal(b.seat,3);assert.notDeepEqual(a.own,b.own);
  assert.deepEqual(a.pre,b.pre);assert.deepEqual(a.flop,b.flop);assert.deepEqual(a.terminal,b.terminal);
});
