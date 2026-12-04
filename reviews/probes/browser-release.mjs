import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const [project,origin,...requested]=process.argv.slice(2);
const {launchBrowser}=await import(pathToFileURL(resolve(project,'scripts/browser/host.mjs')));
const browser=await launchBrowser();
const touch=process.env.ARENA_SUP_TOUCH==='1';
const activate=el=>touch?el.tap():el.click();
async function read(route,token){
  for(let attempt=0;attempt<3;attempt++){
    try{
      const r=await fetch(origin+route,{headers:{Authorization:'Bearer '+token}});
      assert.equal(r.status,200);
      return await r.json();
    }catch(error){
      if(error.name!=='TypeError'||attempt===2)throw error;
      await new Promise(done=>setTimeout(done,150));
    }
  }
}
async function play(game,mode){
  const page=await browser.newPage({viewport:touch?{width:360,height:800}:{width:1440,height:900},
    reducedMotion:'reduce',hasTouch:touch});
  page.setDefaultTimeout(9000);
  try{
    await page.goto(origin);
    await page.waitForSelector('#conn[data-state="online"]');
    await activate(page.locator('.game-card[href="#/play/'+game+'"]'));
    if(mode==='bots') await activate(page.getByRole('radio',{name:'全 Bot 观战'}));
    if(game==='chess'){
      const level=page.locator('input[type="range"]');
      await level.press('Home');
      assert.equal(await level.inputValue(),'1');
    }
    if(game==='holdem')await page.getByLabel('人数').first().selectOption('2');
    if(game==='go'){
      await page.getByText('桌规选项',{exact:true}).click();
      await page.locator('textarea').fill('{"boardSize":5}');
    }
    const nextPost=suffix=>page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith(suffix));
    const creating=nextPost('/api/matches');
    await activate(page.locator('button[type="submit"]'));
    const opened=await (await creating).json();
    assert.equal(opened.mode,mode);
    const uri='/api/matches/'+opened.id;
    await page.locator('.stage').waitFor();
    const speed=page.locator('input[name="match-speed"][value="instant"]');
    if(await speed.count()&&!await speed.isChecked()) await activate(speed);
    let human=0, snap=opened;
    const deadline=Date.now()+(game==='chess'?1200000:200000);
    while(!snap.outcome&&Date.now()<deadline){
      if(snap.legal.length){
        assert.equal(mode,'pve');
        let move;
        if(game==='gomoku'){
          const [_,r,c]=snap.legal[0].id.match(/^r(\d+)c(\d+)$/);
          const svg=page.locator('.stage .goban.is-live');
          const [x,y]=await svg.evaluate((s,[r,c])=>{const p=new DOMPoint(13+c*10,13+r*10).matrixTransform(s.getScreenCTM());return [p.x,p.y]},[Number(r),Number(c)]);
          move=()=>touch?page.touchscreen.tap(x,y):page.mouse.click(x,y);
        }else if(game==='chinese-poker'){
          move=()=>activate(page.locator('[data-cp-cmd="submit"]'));
        }else{
          const preferred={holdem:['fold','check','call'],go:['agree_score','pass'],tanks:['fire','move_forward','turn_right','wait'],
            blackjack:['stand','decline_insurance','bet:min'],tetris:['hard_drop','hard-drop','drop']};
          const id=(preferred[game]??['tsumo','ron','pass']).find(t=>snap.legal.some(a=>a.id===t))??snap.legal[0].id;
          move=async()=>{
            const esc=await page.evaluate(v=>CSS.escape(v),id), dock=page.locator('.dock');
            const direct=dock.locator('[data-action-id='+esc+']:visible:not(:disabled)').first();
            if(await direct.count())return direct.click();
            const expand=dock.locator('details.all-actions:not([open]) summary').first();
            if(await expand.count())await expand.click();
            for(const select of await dock.locator('select.action-select:visible').all()){
              if(await select.locator('option[value='+esc+']').count()){
                await select.selectOption(id);
                return select.locator('..').getByRole('button',{name:'执行所选动作'}).click();
              }
            }
            const press=dock.locator('button[data-action-id]:visible:not(:disabled)').first();
            assert.ok(await press.count(),'no on-screen move for '+game);
            return press.click();
          };
        }
        const response=nextPost('/actions');
        await move();
        assert.equal((await response).status(),200);
        human++;
      }
      await new Promise(done=>setTimeout(done,65));
      snap=await read(uri,opened.token);
    }
    assert.ok(snap.outcome,'match exceeded deadline: '+game+'/'+mode+' '+snap.sequence);
    assert.equal(human>0,mode==='pve');
    await page.locator('#outcome-title:visible').waitFor();
    assert.equal(await page.locator('.outcome-reason').textContent(),snap.outcome.reason);
    await activate(page.getByRole('link',{name:'复盘与分析'}).first());
    await page.locator('.event-btn').first().waitFor();
    const pages=[];
    for(let from=1;from;){
      const part=await read(uri+'/replay?limit=64&from='+from,opened.token);
      if(from===1)assert.ok(part.initial);
      pages.push(...part.events);
      from=part.nextSequence;
    }
    assert.equal(pages.length,snap.sequence);
    assert.deepEqual(pages.at(-1).outcome,snap.outcome);
    assert.deepEqual(pages.at(-1).view,snap.view);
    const slider=page.getByRole('slider',{name:'回放进度'});
    assert.equal(Number(await slider.getAttribute('max')),snap.sequence);
    if(touch){
      const box=await slider.boundingBox();
      assert.ok(box);
      await page.touchscreen.tap(box.x+box.width-2,box.y+box.height/2);
      assert.equal(Number(await slider.inputValue()),snap.sequence);
      await page.touchscreen.tap(box.x+2,box.y+box.height/2);
      assert.equal(Number(await slider.inputValue()),0);
    }else{
      await slider.press('End');
      await slider.press('Home');
    }
    if(game==='gomoku'||game==='go')assert.equal(await page.locator('.replay-stage .goban .stone').count(),0);
    console.log(JSON.stringify({game,mode,touch,id:opened.id,human,steps:snap.sequence,reason:snap.outcome.reason}));
  }finally{await page.close();}
}
try{
  const results=await Promise.allSettled(requested.map(async game=>{
    await play(game,'pve');
    await play(game,'bots');
  }));
  for(const [i,r] of results.entries()) if(r.status==='rejected')console.error(requested[i],r.reason.message,r.reason.cause?.code??'');
  assert.ok(results.every(r=>r.status==='fulfilled'));
}finally{await browser.close();}
