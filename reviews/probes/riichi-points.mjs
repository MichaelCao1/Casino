import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const {calculateBasePoints,calculatePayments}=await import(pathToFileURL(resolve(process.argv[2],'src/games/mj-riichi/scoring.mjs')));
const up100=x=>100*Math.ceil(x/100);
let figures=0;
for(let han=1;han<=15;han++)for(const fu of [20,25,30,40,50,60,70,80,90,100,110]){
  const capped=han>=13?8000:han>=11?6000:han>=8?4000:han>=6?3000:han>=5?2000:Math.min(2000,fu*2**(han+2));
  const rounded=(han===4&&fu===30)||(han===3&&fu===60)?2000:capped;
  const base=calculateBasePoints({totalHan:han,fu});
  assert.equal(base.basePoints,rounded);
  for(const dealer of [false,true])for(const kind of ['ron','tsumo']){
    const paid=calculatePayments({basePoints:base.basePoints,isDealer:dealer,winType:kind});
    const expected=kind==='ron'?up100(rounded*(dealer?6:4)):dealer?3*up100(rounded*2):up100(rounded*2)+2*up100(rounded);
    assert.equal(paid.total,expected);
    figures++;
  }
}
assert.equal(calculateBasePoints({totalHan:14,fu:30,isRenhouLimit:true}).basePoints,2000);
console.log(JSON.stringify({wrcPaymentCombinations:figures,retainedRiichiDeposits:'reported separately'}));
