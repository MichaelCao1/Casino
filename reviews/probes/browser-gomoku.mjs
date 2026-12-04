import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const qa=process.argv[2];
const {startHost,launchBrowser,uiSource,publicDirectory}=await import(pathToFileURL(resolve(qa,'scripts/browser/host.mjs')));
const host=await startHost();
const browser=await launchBrowser();
const defects=[];
try{
  for(const mode of ['pve','bots']){
    const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'});
    page.setDefaultTimeout(12000);
    await page.goto(host.origin);
    await page.waitForSelector('#conn[data-state="online"]');
    await page.locator('.game-card[href="#/play/gomoku"]').click();
    if(mode==='bots')await page.getByRole('radio',{name:'全 Bot 观战'}).check();
    const creating=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/matches');
    await page.locator('button[type="submit"]').click();
    const opened=await (await creating).json();
    assert.equal(opened.mode,mode);
    const uri='/api/matches/'+opened.id, token=opened.token;
    let actions=0, snapshot=opened;
    const deadline=Date.now()+120000;
    while(!snapshot.outcome && Date.now()<deadline){
      if(snapshot.legal.length){
        const board=page.locator('.stage .goban.is-live');
        await board.waitFor({state:'visible'});
        const first=snapshot.legal[0].id.match(/^r(\d+)c(\d+)$/);
        assert.ok(first);
        const [x,y]=await board.evaluate((svg,[r,c])=>{
          const point=new DOMPoint(13+c*10,13+r*10).matrixTransform(svg.getScreenCTM());
          return [point.x,point.y];
        },[Number(first[1]),Number(first[2])]);
        const submitted=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/actions'));
        await page.mouse.click(x,y);
        assert.equal((await submitted).status(),200);
        actions++;
      }
      await new Promise(done=>setTimeout(done,100));
      snapshot=await host.request(uri,{token});
    }
    assert.ok(snapshot.outcome);
    await page.locator('#outcome-title:visible').waitFor();
    const visibleReason=await page.locator('.outcome-reason').textContent();
    assert.equal(visibleReason,snapshot.outcome.reason);
    await page.getByRole('link',{name:'复盘与分析'}).first().click();
    await page.locator('.event-btn').first().waitFor();
    const replay=await host.request(uri+'/replay',{token});
    assert.equal(replay.events.length,snapshot.sequence);
    assert.deepEqual(replay.events.at(-1).outcome,snapshot.outcome);
    const slider=page.getByRole('slider',{name:'回放进度'});
    const max=Number(await slider.getAttribute('max'));
    await slider.press('End');
    await slider.press('Home');
    const openingStones=await page.locator('.replay-stage .goban .stone').count();
    if(max!==snapshot.sequence || openingStones!==0)defects.push({mode,max,openingStones,expected:snapshot.sequence});
    assert.ok(await page.locator('.event-btn').count()>=snapshot.sequence);
    console.log(JSON.stringify({mode,replayId:opened.id,ui:uiSource(publicDirectory).baseCommit,
      engine:opened.version,actions,steps:snapshot.sequence,winners:snapshot.outcome.winners,openingStones,reason:visibleReason}));
    await page.close();
  }
  assert.deepEqual(defects,[],'initial board must be selectable in both replay modes');
}finally{await browser.close();await host.stop();}
