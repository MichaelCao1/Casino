import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { loadStudy, publicBoard, studyRound, variation } from '../study-gomoku-variations.mjs';

const local = fileURLToPath(new URL('../../.arena-local/', import.meta.url));
if (process.argv.slice(2).some(arg => !['--save','--list-baseline'].includes(arg))) throw Error('参数为 --save 和 --list-baseline');
const baseline = process.argv.includes('--list-baseline') ? 'eventList' : 'manual';
await mkdir(local, { recursive: true });
process.env.ARENA_QA_DATA = await mkdtemp(join(local, 'variation-metrics-'));
const { launchBrowser, startHost, grantView } = await import('./host.mjs');
const host = await startHost();
let browser;
const median = values => {
  const sorted = values.slice().sort((a,b) => a-b), half = Math.floor(sorted.length/2);
  return sorted.length % 2 ? sorted[half] : (sorted[half-1] + sorted[half])/2;
};
const ms = value => Number(value.toFixed(2));

function profile(player) {
  if (player === 0) return null;
  const moves = player === 1 ? ['r7c7','r7c6','r7c8','r7c5','r7c9'] : ['r3c3','r4c4','r5c5','r6c6','r7c7'];
  return { version:1, game:'gomoku', name:player === 1 ? '星野' : '青竹', intelligence:8, fallback:moves[0],
    rules:moves.map(action => ({ when:{signal:'moveCount',op:'gte',value:0}, action })) };
}

async function reconstruct(study) {
  const { match } = study;
  const profiles = Object.fromEntries(match.participants.map((p,seat) => [seat,profile(p)]).filter(([,p]) => p));
  const start = await host.request('/api/matches', { data:{game:'gomoku',seats:2,mode:'bots',profiles} });
  const url = '/api/matches/' + start.id, token = start.token;
  assert.equal(start.version, study.version);
  let snap = start;
  for (let i = 0; i < match.frames.length; i++) {
    assert.equal(snap.view.seat, null);
    assert.equal(snap.sequence, i);
    assert.equal(publicBoard(snap.view), match.frames[i].board);
    if (i < match.frames.length-1) snap = await host.request(url + '/step', { token, data:{sequence:i,key:'mirror-'+i} });
  }
  assert.deepEqual(snap.outcome, match.outcome);
  const { ranking } = await host.request(url + '/analysis', { token });
  const targets = study.ranking.filter(d => d.loss > 0 && d.sequence > 1).slice(0,2);
  assert.equal(targets.length, 2);
  for (const d of targets) {
    const actual = ranking.find(r => r.sequence === d.sequence);
    assert.equal(actual.seat, d.seat); assert.equal(actual.loss, d.loss);
    assert.equal(actual.replaySequence, d.sequence-1);
  }
  return { start, targets };
}

// Read the actual SVG stones, independently of the slider or the label.
function renderedBoard(element) {
  const board = Array(225).fill('.');
  for (const stone of element.querySelectorAll('.goban .stone')) {
    const row = (Number(stone.getAttribute('cy')) - 13)/10, col = (Number(stone.getAttribute('cx')) - 13)/10;
    if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || row > 14 || col < 0 || col > 14) throw Error('棋盘交叉点坐标无效');
    board[row*15+col] = stone.classList.contains('stone-b') ? 'B' : 'W';
  }
  return board.join('');
}

async function afterPaint(page) {
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
}

async function timedTrial(page, method, study, decision) {
  const target = decision.sequence-1, slider = page.getByRole('slider',{name:'回放进度'});
  await slider.focus();
  await slider.press('Home');
  assert.equal(await slider.inputValue(), '0');
  await page.evaluate(() => window.scrollTo(0,0));
  await afterPaint(page);
  const controls = {
    rank:page.locator('.loss-btn').filter({ hasText:'序号 ' + decision.sequence + '（行动前第 ' }),
    eventList:page.locator('.event-list li[data-idx="'+target+'"] > .event-btn'),
    manual:page.getByRole('button',{name:'下一步',exact:true}),
  };
  const control = controls[method];
  assert.equal(await control.count(), 1);
  const start = performance.now();
  const count = method === 'manual' ? target : 1;
  for (let i=0; i<count; i++) await control.click();
  await afterPaint(page);
  const elapsed = ms(performance.now()-start);
  assert.equal(Number(await slider.inputValue()), target);
  assert.equal(await page.locator('.replay-stage').evaluate(renderedBoard), study.match.frames[target].board);
  return elapsed;
}

// Validate the archived public study UI independently from the running match
// mirror. On each branch the output is checked against the rules engine.
async function verifyStudyUI(context, studies) {
  const page = await context.newPage();
  const apiRequests = [], errors = [];
  page.on('request', r => { if (new URL(r.url()).pathname.startsWith('/api/')) apiRequests.push(r.url()); });
  page.on('pageerror', err => errors.push(err.message));
  await page.goto(host.origin+'/examples/gomoku-cup.html');
  await page.getByRole('link',{name:'对比首轮第 5 手的实战 I8 与变招 G7'}).click();
  const opening = variation(studies[0],5);
  await page.locator('#study').waitFor();
  assert.equal(await page.locator('#played').evaluate(renderedBoard),opening.played[0].board);
  assert.equal(await page.locator('#alternative').evaluate(renderedBoard),opening.alternative[0].board);
  const totals = [];
  for (const width of [360,1440]) {
    await page.setViewportSize({width,height:900});
    let targets = 0;
    for (const study of studies) {
      await page.getByLabel('赛事轮次').selectOption(String(study.match.round));
      for (const decision of study.decisions) {
        await page.locator('#losses button').filter({hasText:'第 '+decision.sequence+' 手 ·'}).click();
        const line = variation(study,decision.sequence);
        const slider = page.getByRole('slider',{name:'双线推演步数'});
        for (let i=0; i<=Math.max(line.played.length,line.alternative.length); i++) {
          if (i > 0) await slider.press('ArrowRight');
          for (const type of ['played','alternative']) {
            const expected = i === 0 ? line.before : line[type][Math.min(i,line[type].length)-1].board;
            assert.equal(await page.locator('#'+type).evaluate(renderedBoard), expected);
          }
        }
        targets++;
      }
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    const address = page.url();
    const oldBoard = await page.locator('#alternative').evaluate(renderedBoard);
    await page.reload(); await page.locator('#study').waitFor();
    assert.equal(page.url(),address);
    assert.equal(await page.locator('#alternative').evaluate(renderedBoard),oldBoard);
    totals.push({width,targets});
  }
  assert.deepEqual(apiRequests, []); assert.deepEqual(errors, []);
  await page.close();
  return totals;
}

try {
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport:{width:1440,height:900} });
  const { cup, version, archiveHash } = await loadStudy();
  const studies = cup.matches.map(m => studyRound(cup,version,m.round));
  const samples = [];
  for (const study of studies) {
    const { start, targets } = await reconstruct(study);
    await grantView(context, host.origin, start);
    const page = await context.newPage();
    await page.goto(host.origin + '/#/analysis/' + start.id + '/0');
    await page.locator('.loss-btn').first().waitFor();
    for (const [index, decision] of targets.entries()) {
      const row = { round:study.match.round, archivedMatch:study.match.matchId, sequence:decision.sequence,
        seat:decision.seat, targetFrame:decision.sequence-1, loss:decision.loss, rankClicks:1,
        [baseline+'Clicks']:baseline === 'eventList' ? 1 : decision.sequence-1, trials:[] };
      // One untimed warm-up of both paths. Alternate the first path across targets and repetitions.
      await timedTrial(page,'rank',study,decision); await timedTrial(page,baseline,study,decision);
      for (let i=0; i<6; i++) {
        const order = (i+index+study.match.round)%2 ? ['rank',baseline] : [baseline,'rank'];
        const t = {first:order[0]};
        for (const method of order) t[method] = await timedTrial(page,method,study,decision);
        row.trials.push(t);
      }
      samples.push(row);
    }
    await page.close();
  }
  const ui = await verifyStudyUI(context, studies);
  const rankMs = median(samples.flatMap(s => s.trials.map(t => t.rank)));
  const baselineMs = median(samples.flatMap(s => s.trials.map(t => t[baseline])));
  const reduction = 1-rankMs/baselineMs;
  const report = { version:1, tournamentId:cup.tournamentId, archiveHash, engineVersion:version,
    node:process.version, browser:browser.version(), platform:process.platform, viewport:[1440,900],
    repetitions:6, threshold:0.3, rankMedianMs:ms(rankMs), [baseline+'MedianMs']:ms(baselineMs),
    reduction:Number(reduction.toFixed(4)), meetsTimingTarget:reduction>=0.3, ui, samples };
  if (process.argv.includes('--save')) {
    const output = baseline === 'eventList' ? 'gomoku-list-navigation.json' : 'gomoku-navigation.json';
    await writeFile(new URL('../../examples/studies/'+output,import.meta.url),JSON.stringify(report,null,2)+'\n');
  }
  console.log(JSON.stringify(report,null,2));
} finally {
  if (browser) await browser.close();
  await host.stop();
  await rm(process.env.ARENA_QA_DATA,{recursive:true,force:true});
}
