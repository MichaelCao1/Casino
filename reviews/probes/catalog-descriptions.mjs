import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const [platform,engine]=process.argv.slice(2);
const load=(r,f)=>import(pathToFileURL(resolve(r,f)));
const {loadCatalog}=await load(platform,'src/server/catalog.mjs');
const {publicBotContract}=await load(platform,'src/server/bot-contract.mjs');
const {default:chess}=await load(engine,'src/games/chess/index.mjs');
const row=(await loadCatalog(resolve(engine,'src/games'))).get('chess').row;
for(const [ids,key] of [['signals','signalDescriptions'],['actions','actionDescriptions']]){
  for(const id of row.botContract[ids]){
    assert.equal(typeof row.botContract[key]?.[id],'string',key+'.'+id);
    assert.equal(row.botContract[key][id],chess.botContract[key][id]);
  }
}
let called=0;
const labels={move:'可公开的着法',unpublished:'未声明的条目',empty:null};
Object.defineProperty(labels,'watch',{enumerable:true,get(){called++;return '动态描述';}});
const safe=publicBotContract({id:'sample',botContract:{
  signals:['turn'],actions:['move','watch'],signalDescriptions:{turn:'当前行动者'},actionDescriptions:labels
}});
assert.equal(safe.actionDescriptions.move,'可公开的着法');
assert.equal(safe.actionDescriptions.unpublished,undefined);
assert.equal(safe.actionDescriptions.watch,undefined);
assert.equal(called,0);
console.log(JSON.stringify({signals:row.botContract.signals.length,actions:row.botContract.actions.length,called}));
