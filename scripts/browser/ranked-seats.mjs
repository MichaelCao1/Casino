import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {templateFor} from '../../public/js/strategy.mjs';
import {createArenaServer} from '../../src/server/index.mjs';
import {loadCatalog} from '../../src/server/catalog.mjs';
import {digest} from '../../src/server/random.mjs';
import {launchBrowser} from './host.mjs';

const {values}=parseArgs({options:{'champion-games':{type:'string'},output:{type:'string'}}});
assert.ok(values.output,'--output is required');
await mkdir(dirname(values.output),{recursive:true});
const directory=await mkdtemp(join(tmpdir(),'arena-seat-labels-'));
const archive={archiveDirectory:join(directory,'champions')};
const base=await loadCatalog(fileURLToPath(new URL('../../src/games',import.meta.url)),archive);
const frozen=values['champion-games']?await loadCatalog(values['champion-games'],archive):base;
const chinese=frozen.get('chinese-poker');
assert.ok(chinese?.row.champion,'Provide a signed Chinese poker catalog through --champion-games');
const catalog={games:base.games.map(g=>g.id==='chinese-poker'?chinese.row:g),
  get:(id,version)=>(id==='chinese-poker'?frozen:base).get(id,version)};
const server=await createArenaServer({directory,catalog,leagueTickMs:12});
server.listen(0,'127.0.0.1');await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port,browser=await launchBrowser();
const report={at:new Date().toISOString(),games:[],checks:[]};
async function api(path,token,body,status) {
  const response=await fetch(origin+'/api/league/'+path,{method:body?'POST':'GET',
    headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},
    body:body?JSON.stringify(body):undefined});
  const data=await response.json();
  if(status)assert.equal(response.status,status);else assert.ok(response.ok,data.error);
  return data;
}
async function tableLabels(scope,entries,game) {
  const plates=scope.locator(game==='holdem'?'.seat[aria-label]':'.cp-opp[aria-label], .cp-panel[aria-label]');
  await plates.first().waitFor();
  const labels=await plates.evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label')));
  for(const [i,e] of entries.entries())assert.ok(labels.some(label=>label.startsWith((i+1)+' 号位 '+e.name+'，')),JSON.stringify(labels));
}
async function seeRoster(scope,entries) {
  const list=scope.locator('.league-roster').first();
  const summary=list.locator('summary');
  if(await list.getAttribute('open')!==null)await summary.click();
  await summary.focus();await summary.press('Enter');
  const rows=await list.locator('li').allTextContents(),labels={human:'真人',upload:'上传策略',builtin:'内置对手',model:'官方署名模型'};
  assert.deepEqual(rows,entries.map((e,i)=>(i+1)+' 号 · '+e.name+'（'+labels[e.kind]+'）'));
  assert.ok(await list.locator('li').evaluateAll(lis=>lis.every(li=>li.scrollWidth<=li.clientWidth+1)));
}
try {
  const uploader=await api('visitors',null,{name:'策略作者'});
  for(const game of ['holdem','chinese-poker']){
    const isPoker=game==='holdem',count=isPoker?6:4,first=isPoker?3:0;
    let owner;
    do{owner=await api('visitors',null,{name:'桌面核验'});}while(parseInt(digest([owner.visitorId,game]).slice(0,8),16)%count!==first);
    await api('strategies',uploader.token,{game,profile:{...templateFor(catalog.get(game).row),name:'上传的长名称策略用于手机展开核验'}});
    const t=await api('tables',owner.token,{game,mode:'human',key:'seats-check'}),path='tables/'+t.id;
    const table=await api(path);
    assert.equal(table.seats.length,count);assert.equal(table.seats[first].kind,'human');
    for(const kind of ['human','upload','builtin',...(!isPoker?['model']:[])])assert.ok(table.seats.some(e=>e.kind===kind));
    await api(path+'/seat',null,null,401);await api(path+'/seat',uploader.token,null,403);
    report.games.push({game,id:t.id,entries:table.seats.map(({kind,name})=>({kind,name})),champion:catalog.get(game).row.champion?.fingerprint??null});
    let lastPage,lastContext;
    for(const width of [390,1440])for(const who of ['anonymous','other','owner']){
      const ctx=await browser.newContext({viewport:{width,height:width===390?844:900},hasTouch:width===390});
      const guest=who==='owner'?owner:who==='other'?uploader:null;
      if(guest)await ctx.addInitScript(data=>localStorage.setItem('arena.league.visitor.v1',JSON.stringify(data)),guest);
      const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
      await page.goto(origin+'/#/league/'+t.id);
      const enter=page.getByRole('button',{name:'进入本人席位'}),leave=page.getByRole('button',{name:'切换公开旁观'});
      if(who==='owner'){
        await page.getByText('本人私有座位 · '+(first+1)+' 号席',{exact:true}).waitFor();
        assert.equal(await enter.count(),0);await leave.click();
        await enter.waitFor();assert.equal(await leave.count(),0);
      }
      await page.getByText('公开旁观视角',{exact:true}).waitFor();
      const stage=page.locator('.league-stage');await tableLabels(stage,table.seats,game);
      await seeRoster(page,table.seats);
      if(isPoker){
        const index=table.seats.findIndex(e=>e.kind==='upload'),entry=table.seats[index];
        await page.locator('.league-roster summary').first().click();
        await stage.getByRole('button',{name:'查看'+(index+1)+'号位'+entry.name+'的完整身份'}).click();
        const focused=await page.evaluate(()=>document.activeElement?.textContent);
        assert.ok(focused?.includes(entry.name)&&focused.includes('上传策略'));
      }
      if(who!=='owner'){assert.equal(await enter.count(),0);assert.equal(await leave.count(),0);}
      if(isPoker)assert.ok((await stage.locator('.table-msg').innerText()).includes('4号位'));
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      if(who==='anonymous')await page.locator('.league-stage').screenshot({path:join(dirname(values.output),game+'-seats-'+width+'.png')});
      if(who==='owner'){await enter.click();await leave.waitFor();}
      assert.deepEqual(errors,[]);report.checks.push({game,width,who,live:true,fullNames:true,roleControls:true});
      if(who==='anonymous'&&width===1440){lastPage=page;lastContext=ctx;}else await ctx.close();
    }
    for(let i=0;i<240;i++){
      const current=await api(path+'/seat',owner.token);
      if(current.snapshot.outcome)break;
      const legal=current.snapshot.legal;
      if(legal.length)await api(path+'/actions',owner.token,{action:(legal.find(a=>a.id==='fold')??legal[0]).id,sequence:current.snapshot.sequence,key:'action-'+current.snapshot.sequence});
      else await delay(30);
    }
    const final=await api(path);assert.ok(final.snapshot.outcome);
    await lastPage.getByRole('button',{name:'查看公开回放'}).click();
    await lastPage.getByText(/^公开帧 0 \/ /).waitFor();
    const replay=lastPage.locator('.stage').last();await tableLabels(replay,table.seats,game);
    for(let i=1;i<=final.snapshot.sequence;i++){
      await lastPage.getByRole('button',{name:'下一帧'}).click();
      await lastPage.getByText('公开帧 '+i+' / '+final.snapshot.sequence,{exact:true}).waitFor();
    }
    await tableLabels(replay,table.seats,game);
    assert.equal(await lastPage.getByRole('button',{name:'进入本人席位'}).count(),0);
    report.checks.push({game,replay:[0,final.snapshot.sequence],finished:true});await lastContext.close();
  }
  await writeFile(values.output,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({checks:report.checks.length,games:report.games.map(t=>t.game)}));
}finally{await browser.close();server.close();await once(server,'close');await rm(directory,{recursive:true,force:true,maxRetries:5});}
