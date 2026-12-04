// Explicit integration run: create and settle 15 actual server-owned tables.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createArenaServer } from '../server/index.mjs';
import { templateFor } from '../../public/js/strategy.mjs';

const directory=await mkdtemp(join(tmpdir(),'arena-league-all-'));
const server=await createArenaServer({directory,leagueTickMs:1});server.listen(0,'127.0.0.1');await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
async function request(path,body,token) {
  const response=await fetch(origin+'/api/'+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});
  const value=await response.json();assert.ok(response.ok,path+' '+JSON.stringify(value));return value;
}
try {
  const games=(await request('catalog')).games, requested=process.argv.slice(2);
  const finished=[],pending=new Map();
  for (const row of games.filter(g=>!requested.length||requested.includes(g.id))) {
    const {token}=await request('league/visitors',{name:'核验席 '+row.title});
    const strategy=await request('league/strategies',{game:row.id,profile:templateFor(row)},token);
    const table=await request('league/tables',{game:row.id,strategyId:strategy.id,key:'official-fixture'},token);
    pending.set(row.id,{id:table.id,entrant:strategy.id});
  }
  const deadline=Date.now()+20*60*1000;
  while (pending.size && Date.now()<deadline) {
    for(const [game,r] of pending) {
      const table=await request('league/tables/'+r.id);
      assert.notEqual(table.status,'blocked',game+' · '+table.issue);
      if(table.status!=='finished') continue;
      const recorded=await request('league/tables/'+r.id+'/monitor');
      assert.equal(recorded.sequence,table.snapshot.sequence);assert.deepEqual(recorded,table.monitor);
      assert.equal(recorded.frame.terminal,true);assert.equal(recorded.from,0);assert.equal(recorded.frame.rows.length,table.seats.length);
      assert.ok(recorded.frame.rows.every(s=>game==='holdem'?Number.isFinite(s.settledNet):Number.isFinite(s.settled?.value)),game);
      const board=await request('league/boards/'+game), mine=board.entries.find(row=>row.id===r.entrant);
      assert.equal(mine.samples,1);assert.equal(mine.wins+mine.draws+mine.losses,1);assert.ok(Number.isFinite(mine.mean));
      const decisions=await request('league/tables/'+r.id+'/analysis'),replay=await request('league/tables/'+r.id+'/replay?limit=2');
      assert.ok(decisions.decisions.length>0);assert.ok(replay.initial);
      finished.push({game,sequence:table.sequence,seats:table.seats.length,seatSamples:board.entries.reduce((n,r)=>n+r.samples,0),unit:board.rules.unit,
        publicMetric:recorded.frame.label,trackedFrom:recorded.from,drops:recorded.drops.length});
      console.log(JSON.stringify(finished.at(-1)));pending.delete(game);
    }
    if(pending.size)await delay(260);
  }
  assert.equal(pending.size,0,'仍在运行 '+[...pending.keys()].join(','));
  assert.equal(finished.length,requested.length||15);
}finally{server.close();await once(server,'close');await delay(5);await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
