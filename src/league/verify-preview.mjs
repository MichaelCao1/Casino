import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash,randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { openStorage } from '../server/storage.mjs';
import { launchBrowser } from '../../scripts/browser/host.mjs';

const {values}=parseArgs({options:{url:{type:'string'},directory:{type:'string'},release:{type:'string'},output:{type:'string'},rollout:{type:'string'},key:{type:'string'},strict:{type:'boolean'}}});
const origin=new URL(values.url).origin;
assert.ok(/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(origin),'只能核验指定本机预览地址');
assert.ok(/^[a-f\d]{7,40}$/.test(values.release),'需要冻结发行提交');
assert.ok(existsSync(join(values.directory,'arena.sqlite')),'目标服务数据库不存在');
assert.ok(values.output&&values.rollout&&values.key,'需要唯一检查标识及两个报告路径');
const base=origin+'/api/league/';
const report={release:values.release,origin,check:values.key,at:new Date().toISOString(),surface:{},staticFingerprint:[],
  games:[],browsers:[],ordinary:null,exhibition:null,issues:[]};
const label=values.key.slice(0,16)+' '+randomUUID().slice(0,8);
const sha=s=>createHash('sha256').update(s.replaceAll('\r\n','\n')).digest('hex');
async function call(path,{body,dev,status=200}={}) {
  const resp=await fetch(base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(dev?{'X-Arena-Developer':dev}:{})},body:body?JSON.stringify(body):undefined});
  const data=await resp.json();assert.equal(resp.status,status,path+' '+(data.error??''));return data;
}
async function finished(id) {
  const stop=Date.now()+300000;
  do{const t=await call('tables/'+id);if(t.status==='finished')return t;assert.notEqual(t.status,'blocked',t.issue);await delay(150);}while(Date.now()<stop);
  throw Error('对局尚未结算 '+id);
}
const browser=await launchBrowser();let owner;
try{
  const games=(await call('games')).games;assert.equal(games.length,15);assert.ok(games.every(g=>g.ready));
  for(const asset of ['index.html','js/app.mjs','js/views/league.mjs','css/league.css']){
    const resp=await fetch(origin+'/'+asset);assert.equal(resp.status,200);
    const actual=sha(await resp.text()),git=sha(execFileSync('git',['show',values.release+':public/'+asset],{encoding:'utf8'}));
    assert.equal(actual,git,'静态资产与发布提交不符 '+asset);report.staticFingerprint.push({asset,sha256:actual});
  }
  for(const g of games){const page=await fetch(origin+'/strength/index.html?game='+g.id);
    report.games.push({game:g.id,title:g.title,rules:g.version,ready:g.ready,champion:g.champion??null,guideHttp:page.status,minSamples:g.minSamples,unit:g.unit});
  }
  const readyGuides=report.games.filter(g=>g.guideHttp===200).length;
  report.surface.guidesReady=readyGuides;
  const signed=games.filter(g=>g.champion?.author==='Gemini 4 Neon X High'&&g.champion.game===g.id&&/^[a-f0-9]{64}$/.test(g.champion.fingerprint));
  if(signed.length!==15)report.issues.push('目录可核对到官方归属及指纹的策略 '+signed.length+'/15。');
  if(readyGuides!==15)report.issues.push('内置 Bot 能力册可直接打开 '+readyGuides+'/15 个玩法入口。');
  for(const width of [360,1440]){
    const ctx=await browser.newContext({viewport:{width,height:900},hasTouch:width===360}),page=await ctx.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));const verified=[],dossiers=[];
    for(const g of games){await page.goto(origin+'/#/play/'+g.id);await page.getByRole('link',{name:'开发者视图 · 胜率榜'}).click();
      await page.waitForFunction(id=>document.querySelector('select[aria-label="选择排名玩法"]')?.value===id,g.id);
      await page.locator('.league-data table').waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      assert.equal(await page.getByRole('link',{name:'内置 Bot 能力与盲测'}).getAttribute('href'),'/strength/index.html?game='+g.id);verified.push(g.id);
      if(report.games.find(r=>r.game===g.id).guideHttp===200){
        await page.getByRole('link',{name:'内置 Bot 能力与盲测'}).click();
        await page.waitForFunction(()=>!document.querySelector('#games')?.disabled||document.querySelector('#status')?.textContent.includes('尚未发布'));
        const record=page.locator('#record');
        if(await record.isVisible()&&await page.locator('#games').inputValue()===g.id&&
          await record.getByRole('link',{name:'进入该游戏的策略联赛'}).getAttribute('href')==='/#/league?game='+g.id&&
          g.champion&&((await record.locator('header').textContent()).includes(g.champion.author))&&
          (await page.evaluate(()=>document.documentElement.scrollWidth))===width)dossiers.push(g.id);
      }
    }
    assert.deepEqual(errors,[]);report.browsers.push({width,gameRankPages:verified,abilityRecords:dossiers,errors});
    if(readyGuides&&dossiers.length!==15)report.issues.push(width+' 像素浏览器实际渲染已署名能力档 '+dossiers.length+'/15。');
    if(width===1440)owner={ctx,page,errors};else await ctx.close();
  }
  const {page}=owner;
  await page.goto(origin+'/#/league?game=holdem');
  await page.getByPlaceholder('公开昵称，留空自动生成').fill('预览核验 '+label);
  await page.getByRole('button',{name:'建立本机访客身份'}).click();
  await page.getByText('导入或编写策略').click();
  const template=JSON.parse(await page.getByRole('textbox',{name:'策略 JSON 或中文文本'}).inputValue());template.name='预览六席 '+label;
  await page.locator('input[type=file]').setInputFiles({name:'holdem.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(template))});
  await page.getByLabel('自述生成模型').fill('QA 自述 '+label);
  const frozen=page.waitForResponse(r=>r.url()===base+'strategies'&&r.request().method()==='POST');
  await page.getByRole('button',{name:'冻结策略版本'}).click();
  const entry=await (await frozen).json();assert.equal(entry.kind,'upload');assert.ok(entry.hash&&entry.executionHash);
  const created=page.waitForResponse(r=>r.url()===base+'tables'&&r.request().method()==='POST');
  await page.getByRole('button',{name:'派策略上场'}).click();
  const t=await (await created).json(),url=origin+'/#/league/'+t.id;
  await page.waitForURL(url);assert.equal(t.seats.length,6);
  const audience=await browser.newContext({viewport:{width:390,height:844},hasTouch:true}),watch=await audience.newPage();
  await watch.goto(url);await watch.getByText('公开旁观视角',{exact:true}).waitFor();
  const s=await finished(t.id);assert.equal(s.snapshot.humanSeat,null);assert.deepEqual(s.snapshot.legal,[]);
  assert.equal(s.snapshot.outcome.scores.reduce((a,b)=>a+b),6000);
  await call('tables/'+t.id+'/seat',{status:401});
  const frames=await call('tables/'+t.id+'/replay?limit=1');assert.ok(frames.initial.table.players.every(p=>p.cards===null));
  const book=await call('boards/holdem?rules='+encodeURIComponent(t.version)+'&entrant='+entry.id);
  assert.equal(book.entries.length,1);assert.ok(book.entries[0].samples>=1);
  const hist=await call('boards/holdem/history?rules='+encodeURIComponent(t.version)+'&entrant='+entry.id);
  const own=hist.records.find(r=>r.tableId===t.id);assert.ok(own);assert.equal(own.opponents.length,5);assert.equal(own.value,own.netChips/10);
  await watch.getByRole('button',{name:'查看公开决策损失'}).click();await watch.getByText(/Bot 执行来源/).waitFor();
  await watch.getByRole('button',{name:'查看公开回放'}).click();await watch.getByText(/^公开帧 0/).waitFor();await audience.close();
  await page.reload();await page.getByText('各席已结算历史',{exact:true}).waitFor();
  await page.getByRole('link',{name:'返回开发者排名'}).click();await page.getByLabel('排名维度').selectOption('model');
  await page.locator('.league-data').getByRole('button',{name:'QA 自述 '+label,exact:true}).click();
  await page.getByRole('button',{name:new RegExp(template.name+' v1')}).first().click();await page.getByRole('heading',{name:/近期战绩/}).waitFor();
  await page.getByRole('link',{name:/第 \d+ 名/}).first().click();await page.waitForURL(url);
  assert.deepEqual(owner.errors,[]);report.ordinary={id:t.id,game:'holdem',url,seats:6,sequence:s.snapshot.sequence,chipTotal:6000,
    strategyHash:entry.hash,executionHash:entry.executionHash,seat:own.seat,netBB:own.value,netChips:own.netChips,rank:own.rank,
    historySamples:book.entries[0].samples,opponents:own.opponents.length,spectatorRedacted:true,anonymousSeatHttp:401,publicReplay:true,rejoined:true,modelDrilldown:true};
  const store=openStorage(values.directory),dev=store.derive('developer','postgame-inspection-v1');store.close();
  const input={game:'holdem',key:values.key+'-single-official'};
  await call('exhibitions',{body:input,status:403});
  if(!games.find(g=>g.id==='holdem').champion){
    const refusal=await call('exhibitions',{body:input,dev,status:409});report.exhibition={anonymousHttp:403,authorizedHttp:409,settled:false,reason:refusal.error};
    report.issues.push('预览目录尚无冻结的六人德州官方冠军，已授权的揭幕赛按预期拒绝开局。');
  }else{
    const holdem=games.find(g=>g.id==='holdem'),data={...input,version:holdem.version};
    const a=await call('exhibitions',{body:data,dev,status:201}),b=await call('exhibitions',{body:data,dev,status:201});assert.equal(a.id,b.id);
    const end=await finished(a.id),author=a.seats.find(s=>s.kind==='model');assert.equal(a.seats.length,6);assert.ok(author);assert.equal(end.snapshot.outcome.scores.reduce((x,y)=>x+y),6000);
    assert.equal(author.hash,holdem.champion.fingerprint);assert.equal(author.author,holdem.champion.author);assert.equal(a.seats.filter(s=>s.kind==='model').length,1);
    const ownHistory=await call('boards/holdem/history?rules='+encodeURIComponent(a.version)+'&entrant='+author.id);
    const archived=ownHistory.records.find(row=>row.tableId===a.id);assert.ok(archived);assert.equal(archived.opponents.length,5);
    report.exhibition={id:a.id,url:origin+'/#/league/'+a.id,authorizedHttp:201,anonymousHttp:403,settled:true,idempotent:true,author:author.author,hash:author.hash,seats:6,settledRank:archived.rank,netBB:archived.value};
  }
}catch(error){report.issues.push(error.message);process.exitCode=1;}
finally{await browser.close();report.finishedAt=new Date().toISOString();report.complete=report.issues.length===0;
  if(values.strict&&!report.complete)process.exitCode=1;
  await writeFile(values.output,JSON.stringify(report,null,2)+'\n');
  const ordinary=report.ordinary,ex=report.exhibition;
  const lines=['# 预览发布核验','',`已检查 ${report.release}，服务地址 ${origin}。`,
    `权威游戏 ${report.games.length}/15，已登记冠军 ${report.games.filter(g=>g.champion).length}/15，能力册 HTTP 正常 ${report.surface.guidesReady??0}/15。`,
    '',...report.browsers.map(b=>`- ${b.width} 像素实机浏览器通过 ${b.gameRankPages.length}/15 个游戏开局到开发榜入口。`),
    ordinary?`- 上传六人桌 [${ordinary.id}](${ordinary.url})，真实结算 ${ordinary.sequence} 步，净收益 ${ordinary.netBB} BB。第二浏览器旁观、公开回放、原访客重访和模型到版本历史已验证。`:'- 上传链路尚未完成。',
    ex?.settled?`- 官方六席 [${ex.id}](${ex.url}) 已结算，同键复用原桌。`:`- 官方六席返回 ${ex?.authorizedHttp??'未核验'} · ${ex?.reason??'未完成'}。`,
    '',...report.issues.map(s=>'- '+s),''];
  await writeFile(values.rollout,lines.join('\n'));console.log(JSON.stringify({complete:report.complete,ordinary:ordinary?.id,exhibition:ex,issues:report.issues}));}
