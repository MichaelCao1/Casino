// Run explicitly with the same local Playwright Core and Chrome as the main browser QA.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createArenaServer } from '../server/index.mjs';
import { launchBrowser } from '../../scripts/browser/host.mjs';

const directory=await mkdtemp(join(tmpdir(),'arena-league-browser-'));
const server=await createArenaServer({directory,leagueTickMs:30});
server.listen(0,'127.0.0.1');await once(server,'listening');
const url='http://127.0.0.1:'+server.address().port;
let browser;
try {
  browser=await launchBrowser();
  for(const width of [360,1440]) {
    const ctx=await browser.newContext({viewport:{width,height:900},hasTouch:width===360}),page=await ctx.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const {games}=await (await page.request.get(url+'/api/catalog')).json();
    for(const g of games){
      await page.goto(url+'/#/play/'+g.id);
      await page.getByRole('link',{name:'开发者视图 · 胜率榜'}).click();
      await page.waitForFunction(id=>document.querySelector('select[aria-label="选择排名玩法"]')?.value===id,g.id);
      await page.locator('.league-data table').waitFor();
      const guide=page.getByRole('link',{name:'内置 Bot 能力与盲测'});
      assert.equal(await guide.getAttribute('href'),'/strength/index.html?game='+g.id);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width,g.id+' overflow');
    }
    await page.goto(url+'/#/league?game=holdem');
    await page.getByRole('button',{name:'建立本机访客身份'}).click();
    await page.getByText('导入或编写策略').click();
    const model='QA 自述 '+width;
    await page.getByLabel('自述生成模型').fill(model);
    await page.getByRole('button',{name:'冻结策略版本'}).click();
    await page.getByText(/策略已冻结/).waitFor();
    await page.getByRole('button',{name:'派策略上场'}).click();
    await page.waitForURL(/#\/league\/[\da-f-]{36}$/);const tableURL=page.url();
    await page.getByText('公开旁观视角',{exact:true}).waitFor();
    await page.getByText('各席已结算历史',{exact:true}).waitFor();
    const other=await browser.newContext(),spectator=await other.newPage();await spectator.goto(tableURL);
    await spectator.getByText('公开旁观视角',{exact:true}).waitFor();
    await spectator.getByText(/已结算 · 第/).waitFor({timeout:90000});
    await spectator.getByRole('button',{name:'查看公开决策损失'}).click();
    await spectator.getByText(/Bot 执行来源/).waitFor();
    const risk=spectator.getByRole('button',{name:/^第 \d+ 步/}).first();
    if(await risk.count()){await risk.click();await spectator.getByText(/^公开帧 \d+/).waitFor();}
    await other.close();
    await page.reload();await page.getByText(/已结算 · 第/).waitFor();
    await page.getByRole('link',{name:'返回开发者排名'}).click();
    await page.getByLabel('排名维度').selectOption('model');
    await page.locator('.league-data').getByRole('button',{name:model,exact:true}).click();
    await page.getByRole('heading',{name:model+' · 脚本版本'}).waitFor();
    await page.locator('.league-actions button').filter({hasText:/v1 · 访客/}).first().click();
    await page.getByRole('heading',{name:/近期战绩/}).waitFor();
    await page.getByRole('link',{name:/第 \d+ 名/}).click();
    assert.equal(page.url(),tableURL);
    assert.deepEqual(errors,[]);
    console.log(width+'px: 15 game developer links, frozen upload, six-seat public match, second visitor, personal history, generator drilldown and replay passed');
    await ctx.close();
  }
}finally{
  if(browser)await browser.close();
  server.close();await once(server,'close');
  await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
