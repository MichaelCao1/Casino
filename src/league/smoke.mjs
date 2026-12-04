import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { templateFor } from '../../public/js/strategy.mjs';

const {values}=parseArgs({options:{url:{type:'string'},output:{type:'string'}}});
const address=new URL(values.url);
assert.ok(address.protocol==='http:' && ['127.0.0.1','localhost','[::1]'].includes(address.hostname),'需要已启动的本机测试服务地址');
async function request(path,{body,token}={}) {
  const res=await fetch(address.origin+'/api/'+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
    body:body?JSON.stringify(body):undefined});
  const data=await res.json();assert.ok(res.ok,path+' '+res.status+' '+(data.error??''));return data;
}
const {games}=await request('catalog'),game=games.find(e=>e.id==='holdem');
assert.ok(game?.ready);
const {token}=await request('league/visitors',{body:{name:'发行核验访客'}});
const entry=await request('league/strategies',{token,body:{game:'holdem',profile:templateFor(game)}});
const input={game:'holdem',strategyId:entry.id,key:'release-smoke'};
const enrolled=await request('league/tables',{body:input,token});
assert.equal((await request('league/tables',{body:input,token})).id,enrolled.id);
const path='league/tables/'+enrolled.id,stop=Date.now()+300000;
let table;
while(Date.now()<stop) {
  table=await request(path);assert.notEqual(table.status,'blocked',table.issue);
  assert.equal(table.snapshot.humanSeat,null);assert.deepEqual(table.snapshot.legal,[]);
  if(table.status==='finished')break;
  await delay(180);
}
assert.equal(table.status,'finished');assert.equal(table.seats.length,6);
const outcome=table.snapshot.outcome;
assert.equal(outcome.scores.reduce((a,b)=>a+b),6000);
const board=await request('league/boards/holdem?rules='+encodeURIComponent(table.version));
const records=await request('league/boards/holdem/history?rules='+encodeURIComponent(table.version)+'&entrant='+entry.id);
const mine=records.records.find(r=>r.tableId===table.id);
assert.ok(mine);assert.equal(mine.opponents.length,5);
const totals=board.entries.find(x=>x.id===entry.id);
assert.ok(totals.samples>=1);assert.equal(mine.value,mine.netChips/10);
const publicReplay=await request(path+'/replay?limit=1');
assert.equal(publicReplay.initial.table.players.filter(p=>p.cards?.length).length,0);
const summary={complete:true,seats:table.seats.length,settled:true,game:'holdem',tableId:table.id,rulesVersion:table.version,
  strategyHash:entry.hash,steps:table.sequence,seat:mine.seat,netChips:mine.netChips,netBB:mine.value,samples:totals.samples,
  replayVerified:true,idempotent:true,chipTotal:outcome.scores.reduce((a,b)=>a+b),at:new Date().toISOString()};
if(values.output)await writeFile(values.output,JSON.stringify(summary,null,2)+'\n');
console.log(JSON.stringify(summary));
