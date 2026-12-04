import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const [dir,output]=process.argv.slice(2);
const filename=resolve(dir,'scripts/browser/measure-gomoku-variations.mjs');
const origin=pathToFileURL(filename);
const source=readFileSync(filename,'utf8');
const nextButton="page.getByRole('button',{name:'下一步',exact:true})";
const clickCount="const count = method === 'rank' ? 1 : target;";
assert.equal(source.split(nextButton).length,2);
assert.equal(source.split(clickCount).length,2);
const alternate=source.replace(nextButton,"page.locator('.event-list li[data-idx=\"'+target+'\"] > .event-btn')")
  .replace(clickCount,'const count = 1;')
  .replace("from '../study-gomoku-variations.mjs'","from "+JSON.stringify(new URL('../study-gomoku-variations.mjs',origin).href))
  .replace("import('./host.mjs')",'import('+JSON.stringify(new URL('./host.mjs',origin).href)+')')
  .replaceAll('import.meta.url',JSON.stringify(origin.href));
const child=spawnSync(process.execPath,['--input-type=module'],{input:alternate,encoding:'utf8',maxBuffer:4*1024*1024});
if(child.status!==0)throw Error(child.stderr||String(child.error));
const result=JSON.parse(child.stdout);
assert.equal(result.samples.length,6);
assert.ok(result.samples.every(s=>s.trials.length===6));
const report={baseline:'one known frame in the existing replay event list',candidate:'2d01d0ce2aa7183e8fb7b943785be8c27a0e1c1c',...result};
if(output)writeFileSync(resolve(output),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({listMedianMs:result.manualMedianMs,rankMedianMs:result.rankMedianMs,reduction:result.reduction,
  reachesThirtyPercent:result.meetsTimingTarget,targets:result.samples.length,pairedTrials:result.samples.length*result.repetitions}));
