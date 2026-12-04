import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {parseArgs} from 'node:util';
import {launchBrowser} from '../../scripts/browser/host.mjs';
import {createArenaServer} from '../server/index.mjs';
import {digest} from '../server/random.mjs';
import {publicEstimate} from './public-estimate.mjs';
import {INDEX_TO_CARD} from '../games/holdem/evaluator.mjs';

const {values}=parseArgs({options:{output:{type:'string'}}});
if(!values.output)throw Error('请指定 --output');
const report={at:new Date().toISOString(),game:'holdem',profiles:[],browser:[]};
const directory=await mkdtemp(join(tmpdir(),'arena-public-live-')),server=await createArenaServer({directory,leagueTickMs:35});
server.listen(0,'127.0.0.1');await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port,browser=await launchBrowser();
async function request(path,body,token){
  const r=await fetch(origin+'/api/league/'+path,{method:body?'POST':'GET',headers:{'content-type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});
  const v=await r.json();assert.ok(r.ok,v.error);return v;
}
try{
  let guest;
  do{guest=await request('visitors',{name:'局势核验'});}while(parseInt(digest([guest.visitorId,'holdem']).slice(0,8),16)%6!==3);
  const t=await request('tables',{game:'holdem',mode:'human',key:'public-monitor-drill'},guest.token),path='tables/'+t.id;
  const initial=await request(path);assert.equal(initial.monitor.sequence,0);
  const sessions=[];
  for(const width of [360,1440]){
    const ctx=await browser.newContext({viewport:{width,height:900},hasTouch:width===360}),page=await ctx.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+'/#/league/'+t.id);
    await page.getByRole('heading',{name:'本局公开局势'}).waitFor();
    const rows=page.locator('.monitor-seats li');await rows.first().waitFor();
    assert.equal(await rows.count(),6);assert.ok((await rows.first().textContent()).includes('独赢'));
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    sessions.push({ctx,page,width,errors});
  }
  await request(path+'/actions',{sequence:0,key:'first-fold',action:'fold'},guest.token);
  const end=Date.now()+30000;let final;
  do{final=await request(path);if(final.status==='finished')break;await delay(60);}while(Date.now()<end);
  assert.ok(final.snapshot.outcome);const drop=final.monitor.drops.find(p=>p.seat===3&&p.sequence===1);
  assert.ok(drop&&drop.loss>0);
  for(const {ctx,page,width,errors} of sessions){
    await page.locator('.public-monitor').getByText(/公开帧 \d+ · 已结算/).waitFor();
    await page.locator('.monitor-drops').getByRole('button',{name:/第 1 步 · 4 号/}).click();
    await page.getByText(/^公开帧 1 \/ /).waitFor();
    await page.locator('.monitor-seats li').nth(3).getByRole('button',{name:/本席最大下降 .*第 1 步/}).click();
    await page.getByText(/^公开帧 1 \/ /).waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    assert.deepEqual(errors,[]);report.browser.push({width,initialSeats:6,automaticFinal:true,visibleChangeFrom:0,visibleChangeTo:1,openedPublicReplay:1,openedSeatPeak:1,errors});await ctx.close();
  }
  report.publicSteps=final.snapshot.sequence;report.firstFoldDrop=drop;
  const publicView=initial.snapshot.view,boards=[];
  for(let first=0;first<12;first++)for(let second=18;second<26;second++)boards.push([INDEX_TO_CARD[first],INDEX_TO_CARD[second],INDEX_TO_CARD[40+first%8]]);
  for(const stage of ['cold','cached']){
    const times=[];
    for(const board of boards){
      const start=performance.now();publicEstimate('holdem',{...publicView,board},6);times.push(performance.now()-start);
    }
    times.sort((a,b)=>a-b);
    report.profiles.push({stage,flops:boards.length,samples:512,seats:6,medianMs:times[Math.floor(times.length/2)],p95Ms:times[Math.ceil(times.length*.95)-1],maxMs:times.at(-1)});
  }
  await writeFile(values.output,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
}finally{await browser.close();server.close();await once(server,'close');await rm(directory,{recursive:true,force:true,maxRetries:6});}
