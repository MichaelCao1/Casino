import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const qa=process.argv[2];
const load=file=>import(pathToFileURL(resolve(qa,file)));
const {startHost,launchBrowser,grantView,local}=await load('scripts/browser/host.mjs');
const {openStorage}=await load('src/server/storage.mjs');
const host=await startHost();
const store=openStorage(local);
const key=store.derive('developer','postgame-inspection-v1');
store.close();
const browser=await launchBrowser();
try {
  let opened, candidate, devReplay, devAnalysis, rank, publicReplay;
  for(let attempt=0;attempt<4 && !candidate;attempt++){
    opened=await host.request('/api/matches',{data:{game:'mj-riichi',seats:4,mode:'bots',level:1}});
    const route='/api/matches/'+opened.id;
    let current=opened;
    while(!current.outcome && current.sequence<450) {
      current=await host.request(route+'/step',{token:opened.token,data:{sequence:current.sequence,key:'probe-'+current.sequence}});
    }
    assert.ok(current.outcome);
    publicReplay=await host.request(route+'/replay?limit=256',{token:opened.token});
    assert.ok(publicReplay.events.every(e=>!e.privateResponses));
    async function inspect(type,seat){
      const response=await fetch(host.origin+route+'/developer/'+type+'?seat='+seat+'&limit=256',{
        headers:{Authorization:'Bearer '+opened.token,'X-Arena-Developer':key},
      });
      assert.equal(response.status,200);
      return response.json();
    }
    for(let seat=0;seat<4 && !candidate;seat++){
      devReplay=await inspect('replay',seat);
      devAnalysis=await inspect('analysis',seat);
      const choices=devAnalysis.ranking.slice(0,80);
      for(const step of devReplay.events.flatMap(item=>item.privateResponses??[])){
        rank=choices.findIndex(row=>row.replaySequence===step.sequence && row.replaySubstep===step.substep);
        if(rank>=0){candidate=step;break;}
      }
    }
  }
  assert.ok(candidate,'the four completed real games must provide a ranked concealed response');
  const frames=[{sequence:0}];
  for(const event of devReplay.events){
    for(const step of event.privateResponses??[]){
      frames.push({sequence:event.sequence,substep:step.substep,phase:'before'});
      frames.push({sequence:event.sequence,substep:step.substep,phase:'after'});
    }
    frames.push({sequence:event.sequence});
  }
  const find=phase=>frames.findIndex(f=>f.sequence===candidate.sequence&&f.substep===candidate.substep&&f.phase===phase);
  const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce'});
  await grantView(context,host.origin,opened);
  const page=await context.newPage();
  page.setDefaultTimeout(12000);
  await page.goto(host.origin+'/#/analysis/'+opened.id);
  const slider=page.getByRole('slider',{name:'回放进度'});
  await page.locator('.event-btn').first().waitFor();
  assert.equal(Number(await slider.getAttribute('max')),publicReplay.sequence);
  await page.locator('.dev-details summary').click();
  await page.locator('input[aria-label="开发者口令"]').fill(key);
  await page.locator('select[aria-label="查看座位"]').selectOption(String(candidate.seat));
  await page.locator('.dev-form button[type="submit"]').click();
  await page.locator('.dev-banner:visible').waitFor();
  const loss=page.locator('.loss-btn').nth(rank);
  await loss.click();
  assert.equal(Number(await slider.inputValue()),find('before'));
  assert.match(await page.locator('.replay-label').textContent(),/行动前/);
  await page.getByRole('checkbox',{name:'跳到行动后的局面'}).check();
  await loss.click();
  assert.equal(Number(await slider.inputValue()),find('after'));
  assert.match(await page.locator('.replay-label').textContent(),/行动后/);
  await page.getByRole('button',{name:'退出并清除口令'}).click();
  assert.equal(Number(await slider.getAttribute('max')),publicReplay.sequence);
  const leak=await page.evaluate(secret=>Object.values(localStorage).some(v=>String(v).includes(secret)),key);
  assert.equal(leak,false);
  console.log(JSON.stringify({id:opened.id,publicFrames:publicReplay.sequence+1,seat:candidate.seat,
    sequence:candidate.sequence,substep:candidate.substep,before:find('before'),after:find('after'),privateAction:candidate.action}));
} finally {await browser.close();await host.stop();}
