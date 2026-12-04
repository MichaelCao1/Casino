import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const [gameRoot, platformRoot] = process.argv.slice(2);
const load = (root, file) => import(pathToFileURL(resolve(root,file)));
const {default:game} = await load(gameRoot,'src/games/chess/index.mjs');
const {compileStrategy} = await load(platformRoot,'src/bot-authoring/index.mjs');
const {parseBotProfile} = await load(platformRoot,'src/platform/bot.mjs');
const failures = [];
function check(name, fn) {
  try { fn(); } catch (e) { failures.push({name,error:e.message}); }
}
let repeat = game.create({seats:2});
for(const move of ['g1f3','g8f6','f3g1','f6g8','g1f3','g8f6','f3g1']) {
  repeat = game.apply(repeat,game.actors(repeat)[0],move);
}
const fifty=game.create({seats:2,options:{fen:'6k1/8/8/8/8/8/R7/6K1 w - - 99 51'}});
for(const [label,state] of [['threefold',repeat],['fifty',fifty]]) {
  const actions=game.legal(state,game.actors(state)[0]);
  check(label,()=>assert.ok(actions.some(a=>/claim/.test(a.id)),'no claim before intended move'));
}
const initial=game.create({seats:2});
const initialView=game.observe(initial,0), openingLegal=game.legal(initial,0);
const signals=game.signals(initialView,openingLegal);
check('flat signals',()=>assert.ok(Object.values(signals).filter(Number.isFinite).length>0));
const text='if inCheck then evade_check; else tactical';
const draft=compileStrategy({game:'chess',text},game.botContract);
check('text with declared ids',()=>assert.equal(draft.ready,true,JSON.stringify(draft.diagnostics)));
check('shared profile',()=>parseBotProfile(JSON.stringify({version:1,name:'审查',game:'chess',
  intelligence:5,fallback:'tactical',rules:[]}),game.botContract));
const one=game.evaluate(initialView,openingLegal,{level:1,depth:1,nodes:64});
check('estimator identity',()=>assert.ok(one.evaluatorVersion||game.evaluatorVersion));
const used = [];
game.create({seats:2,options:{randomColors:true},rng:{
  int:()=>{used.push('game');return 0;},
  forDomain:name=>({int:()=>{used.push(name);return 0;}}),
}});
check('colour draw domain',()=>assert.deepEqual(used,['seats']));
console.log(JSON.stringify({openingSignals:Object.values(signals).filter(Number.isFinite).length,failures}));
assert.equal(failures.length,0);
