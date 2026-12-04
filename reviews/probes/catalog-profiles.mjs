import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const [serverRoot,chessRoot,holdemRoot]=process.argv.slice(2);
const load=(dir,file)=>import(pathToFileURL(resolve(dir,file)));
const {loadCatalog}=await load(serverRoot,'src/server/catalog.mjs');
const {publicBotContract}=await load(serverRoot,'src/server/bot-contract.mjs');
const {compileStrategy}=await load(serverRoot,'src/bot-authoring/index.mjs');
const {parseBotProfile,chooseBotAction}=await load(serverRoot,'src/platform/bot.mjs');
let called=0;
const descriptor={id:'pass',label:'过'};
Object.defineProperty(descriptor,'score',{enumerable:true,get(){called++;return 42;}});
const source={signals:[{id:'open',label:'可行'}],actions:[descriptor],sampleProfile:{name:'demo',deck:[3,4]},run(){called++;}};
const projected=publicBotContract({id:'test',botContract:source});
assert.equal(called,0);
assert.deepEqual(projected.actions,['pass']);
assert.equal(projected.actionDescriptors[0].score,undefined);
assert.equal(projected.run,undefined);
assert.equal(projected.sampleProfile.deck,undefined);
for(const [id,root] of [['chess',chessRoot],['holdem',holdemRoot]]){
  const {row,adapter}= (await loadCatalog(resolve(root,'src/games'))).get(id);
  const contract=row.botContract;
  const text=id==='chess'?'如果 isOpening 则 center，否则 pawn_push':'如果 是否面对下注 则 弃牌，否则 过牌';
  const compiled=compileStrategy({game:id,text},contract);
  assert.equal(compiled.ready,true,JSON.stringify(compiled.diagnostics));
  const checked=parseBotProfile(JSON.stringify(compiled.profile),contract);
  const fixed={int:()=>0,shuffle:arr=>[...arr]};
  const state=adapter.create({seats:2,rng:fixed,options:{}});
  const seat=adapter.actors(state)[0], actions=adapter.legal(state,seat);
  const view=adapter.observe(state,seat);
  const chosen=chooseBotAction(checked,adapter.signals(view,actions),actions);
  const picked=actions.find(a=>a.id===chosen);
  assert.ok(picked);
  if(id==='chess')assert.ok(picked.tags.includes('center'));
  else {
    assert.equal(picked.id,'fold');
    const raw=await readFile(join(root,'src/games/holdem/bot-sample.json'),'utf8');
    const sample=parseBotProfile(raw,contract);
    assert.ok(actions.some(a=>a.id===chooseBotAction(sample,adapter.signals(view,actions),actions)));
  }
  console.log(JSON.stringify({game:id,signals:contract.signals.length,actions:contract.actions.length,
    chosen:picked.id,tags:picked.tags}));
}
