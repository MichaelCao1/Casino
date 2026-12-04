// Isolated load and restart drill with an existing, registered champion package.
// There is deliberately no option for a target URL or persistent database.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp,rm,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { createArenaServer } from '../server/index.mjs';
import { openStorage } from '../server/storage.mjs';
import { auditSeason,openingJobs } from './season-audit.mjs';

const {values:v}=parseArgs({options:{runtime:{type:'string'},game:{type:'string'},output:{type:'string'}}});
if(!v.runtime||!v.game||!v.output)throw Error('需要 --runtime 候选发布目录 --game 已有真实冠军的玩法 --output JSON');
const root=resolve(v.runtime),{loadCatalog}=await import(pathToFileURL(join(root,'src/server/catalog.mjs')));
const report={at:new Date().toISOString(),game:v.game,tickMs:10,target:'ephemeral loopback and temporary databases',runs:[]};
for(const workers of [1,2]){
  const directory=await mkdtemp(join(tmpdir(),'arena-opening-drill-'));
  let server,origin,dev;
  const catalog=await loadCatalog(join(root,'src/games'),{archiveDirectory:join(directory,'champion-archive')});
  const game=catalog.get(v.game)?.row;
  assert.ok(game?.champion?.fingerprint,'请使用含真实冠军的候选发布目录');
  async function start(){
    server=await createArenaServer({directory,catalog,leagueTickMs:report.tickMs,leagueWorkers:workers});
    server.listen(0,'127.0.0.1');await once(server,'listening');origin='http://127.0.0.1:'+server.address().port;
    const store=openStorage(directory);dev=store.derive('developer','postgame-inspection-v1');store.close();
  }
  async function stop(){if(!server)return;server.close();await once(server,'close');server=null;}
  const get=async p=>{const r=await fetch(origin+'/api/league/'+p);assert.ok(r.ok);return r.json();};
  async function enter(job){
    const r=await fetch(origin+'/api/league/exhibitions',{method:'POST',headers:{'Content-Type':'application/json','X-Arena-Developer':dev},body:JSON.stringify({...job,version:game.version})});
    const data=await r.json();assert.ok(r.ok,data.error);return data.id;
  }
  try{
    await start();const season='isolated-'+v.game;
    const rules=(await get('games')).games.find(g=>g.id===v.game);
    const jobs=openingJobs([rules],season),ids=new Map(),active=new Set();
    const started=performance.now(),deadline=Date.now()+30*60_000;
    let restarted=false;
    for(;;){
      while(active.size<6&&ids.size<jobs.length){
        const job=jobs[ids.size],id=await enter(job);
        assert.ok(!active.has(id));ids.set(job.key,id);active.add(id);
      }
      if(!restarted&&ids.size>=Math.min(6,jobs.length)){
        await stop();await start();restarted=true;
        for(const [key,id] of ids)assert.equal(await enter({game:v.game,key}),id);
      }
      const latest=await get('tables?game='+v.game);
      for(const t of latest.tables){assert.notEqual(t.status,'blocked',t.issue);if(t.status==='finished')active.delete(t.id);}
      const visible=new Set(latest.tables.map(t=>t.id));
      for(const id of active)if(!visible.has(id)){
        const table=await get('tables/'+id);
        assert.notEqual(table.status,'blocked',table.issue);
        if(table.status==='finished')active.delete(id);
      }
      if(!active.size&&ids.size===jobs.length)break;
      assert.ok(Date.now()<deadline,'超时');await delay(40);
    }
    const wallMs=Math.round(performance.now()-started);
    const audited=await auditSeason({url:origin,season,directory,selected:v.game,runtimeDirectory:root});
    assert.equal(audited.complete,true,JSON.stringify(audited.issues));assert.equal(new Set(ids.values()).size,jobs.length);
    report.runs.push({workers,wallMs,restartAndKeysPreserved:restarted,submitted:ids.size,...audited.games[0]});
    console.log(JSON.stringify({workers,game:v.game,wallMs,submitted:ids.size,decisions:audited.games[0].actualRuntimeSources}));
  }finally{await stop();await rm(directory,{recursive:true,force:true,maxRetries:6,retryDelay:150});}
}
report.elapsedChange=(report.runs[0].wallMs-report.runs[1].wallMs)/report.runs[0].wallMs;
report.scope='各组使用权威新发牌与正式冠军，单次测量，不能将速度比外推至其他游戏或并行环境；临时样本不计入正式开季。';
await writeFile(v.output,JSON.stringify(report,null,2)+'\n');
