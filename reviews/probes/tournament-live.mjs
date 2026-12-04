import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const [project,id]=process.argv.slice(2);
const load=file=>import(pathToFileURL(resolve(project,file)));
const {createArenaServer}=await load('src/server/index.mjs');
const {loadCatalog}=await load('src/server/catalog.mjs');
const eventsModule=await load('src/events/index.mjs');
const catalog=await loadCatalog(resolve(project,'src/games'));
assert.ok(catalog.get(id));
const directory=await mkdtemp(join(tmpdir(),'arena-supervision-tournament-'));
let service,origin;
async function open(){
  service=await createArenaServer({catalog,eventsModule,directory});
  service.listen(0,'127.0.0.1');
  await once(service,'listening');
  origin='http://127.0.0.1:'+service.address().port;
}
async function close(){if(service?.listening)await new Promise((done,fail)=>service.close(e=>e?fail(e):done()));}
async function api(route,token,body){
  const headers=body?{'content-type':'application/json'}:{};
  if(token)headers.authorization='Bearer '+token;
  const result=await fetch(origin+route,{headers,method:body?'POST':'GET',...(body?{body:JSON.stringify(body)}:{})});
  assert.ok(result.ok,route+' returned '+result.status);
  return result.json();
}
try{
  await open();
  const owner=await api('/api/tournaments',null,{game:id,capacity:2,mode:'pve',rounds:2,startingStack:120});
  const path='/api/tournaments/'+owner.id;
  let table=await api(path+'/start',owner.token,{fillBots:true});
  const rounds=[],scores=[0,0],points=[0,0];
  while(table.status==='active'&&rounds.length<5){
    table=await api(path+'/next',owner.token,{});
    if(!table.pending)break;
    const f=table.pending, route='/api/matches/'+f.matchId;
    let snap=await api(route,f.matchToken),actions=0,human=0;
    while(!snap.outcome&&actions<1300){
      const command={sequence:snap.sequence,key:'sup-'+actions};
      if(snap.legal.length){
        const preferred=['agree_score','pass','stand','fold'];
        const pick=preferred.map(p=>snap.legal.find(a=>a.id===p)).find(Boolean)??snap.legal[0];
        snap=await api(route+'/actions',f.matchToken,{...command,action:pick.id});
        human++;
      }else snap=await api(route+'/step',f.matchToken,command);
      actions++;
    }
    assert.ok(snap.outcome);
    let last,count=0;
    for(let from=1;from;){
      const replay=await api(route+'/replay?limit=64&from='+from,f.matchToken);
      count+=replay.events.length;
      last=replay.events.at(-1);
      from=replay.nextSequence;
    }
    assert.equal(count,snap.sequence);
    assert.deepEqual(last.outcome,snap.outcome);
    const command={fixtureId:f.id,matchId:f.matchId};
    table=await api(path+'/settle',owner.token,command);
    assert.deepEqual(await api(path+'/settle',owner.token,command),table);
    for(const [i,participant] of f.seats.entries()){
      scores[participant]+=snap.outcome.scores[i];
      if(table.format==='round-robin')points[participant]+=snap.outcome.winners.length===1?Number(snap.outcome.winners[0]===i):0.5;
      assert.equal(table.players[participant].score,scores[participant]);
      assert.equal(table.players[participant].points,points[participant]);
    }
    rounds.push({seats:f.seats,actions,human,reason:snap.outcome.reason});
    await close();await open();
    assert.deepEqual(await api(path,owner.token),table);
  }
  assert.equal(table.status,'finished');
  assert.ok(table.standings.length===2&&table.results.length===rounds.length&&rounds.length);
  console.log(JSON.stringify({game:id,tournament:owner.id,rounds,standings:table.standings.map(p=>({rank:p.rank,points:p.points,score:p.score,wins:p.wins}))}));
}finally{
  await close();
  assert.equal(dirname(resolve(directory)),resolve(tmpdir()));
  await rm(directory,{recursive:true,force:true});
}
