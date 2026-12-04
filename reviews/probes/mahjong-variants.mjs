import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const [dir,id]=process.argv.slice(2);
const load=file=>import(pathToFileURL(resolve(dir,'src/games',file)));
const core=await load('mahjong-core/index.mjs');
const {default:game}=await load(id+'/index.mjs');
const runs=[];
for(const seed of [558,816,1937,2117,...process.argv.slice(4).map(Number)]){
  const create=()=>game.create({seats:4,rng:core.createSeededRng(seed),options:{}});
  let state=create(), restored=create();
  let steps=0;
  while(!game.outcome(state)){
    assert.ok(steps<450);
    assert.ok(core.auditTileConservation(state).ok);
    for(const who of [0,1,2,3,null]){
      const check=core.assertNoInformationLeak(game.observe(state,who),state,who);
      assert.ok(check.ok,JSON.stringify(check.issues));
    }
    const actor=game.actors(state)[0], available=game.legal(state,actor);
    const choice=game.bot(game.observe(state,actor),available,1+(seed+actor+steps)%10);
    assert.ok(available.some(a=>a.id===choice));
    assert.throws(()=>game.apply(state,actor,'supervisor-nonexistent-action'));
    state=game.apply(state,actor,choice);
    if(steps%13===4)restored=JSON.parse(JSON.stringify(restored));
    restored=game.apply(restored,actor,choice);
    steps++;
  }
  assert.ok(core.auditTileConservation(state).ok);
  assert.deepEqual(game.outcome(state),game.outcome(restored));
  assert.deepEqual(game.observe(state,null),game.observe(restored,null));
  const out=game.outcome(state);
  const tableDeposit=id==='mj-riichi'?(state.riichiSticks??0)*1000:0;
  assert.equal(out.deltas.reduce((n,x)=>n+x,0)+tableDeposit,0);
  runs.push({seed,steps,reason:out.reason,...(tableDeposit?{tableDeposit}:{})});
}
console.log(JSON.stringify({id,runs}));
