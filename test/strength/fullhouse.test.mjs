import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { verifyFullhouse } from '../../experiments/strength-v2/fullhouse-six.mjs';

test('六人第三方对照逐着核对归属，即使两次面的裁判摘要一致也要匹配冻结原版',async()=>{
  const file=new URL('../../experiments/strength-v2/results/fullhouse-baseline.json',import.meta.url);
  const baseline=JSON.parse(await readFile(file,'utf8'));
  const control=structuredClone(baseline), hash='a'.repeat(64);
  control.mode='candidate';control.policySha256=hash;
  control.pairedVsOriginal={bbPer100:0,interval95:[0,0]};
  let decisions=0;
  for(const row of control.rows) {
    row.workerFrames=row.moves.flatMap(([seat,action],step)=>seat===row.focal?[{step,action,source:'baseline',elapsedMs:1}]:[]);
    decisions+=row.workerFrames.length;
  }
  control.runtime={decisions,baseline:decisions,champion:0,timeout:0,busy:0,invalid:0,error:0,empty:0,budgetMs:420};
  verifyFullhouse(control,baseline,hash);
  control.runtime.champion=decisions;control.runtime.baseline=0;
  assert.throws(()=>verifyFullhouse(control,baseline,hash));
  control.runtime.champion=0;control.runtime.baseline=decisions;
  const first=control.rows.find(r=>r.network>0);
  first.network--;first.shortStackChart++;control.network--;control.shortStackChart++;
  assert.throws(()=>verifyFullhouse(control,baseline,hash));
  first.network++;first.shortStackChart--;control.network++;control.shortStackChart--;
  control.files['src/games/holdem/bot.mjs']=hash;
  baseline.files['src/games/holdem/bot.mjs']=hash;
  assert.throws(()=>verifyFullhouse(control,baseline,hash));
});
