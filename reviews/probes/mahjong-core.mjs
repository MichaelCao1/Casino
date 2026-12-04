import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import test from 'node:test';

const [root, eventsRoot] = process.argv.slice(2);
const load = (base,file) => import(pathToFileURL(resolve(base,file)));
const core = await load(root,'src/games/mahjong-core/index.mjs');
const fixtures = await load(root,'src/games/mahjong-core/test/fixtures.mjs');
const events = await load(eventsRoot,'src/events/index.mjs');
const codes = [...'mps'].flatMap(s => Array.from({length:9},(_,i)=>(i+1)+s)).concat(Array.from({length:7},(_,i)=>(i+1)+'z'));
let random = 711;
function int(n) { random = (Math.imul(1664525,random)+1013904223)>>>0; return Math.floor(random/2**32*n); }
function shuffle(values) {
  const arr = [...values];
  for (let i=arr.length-1;i>0;i--) {const j=int(i+1);[arr[i],arr[j]]=[arr[j],arr[i]];}
  return arr;
}
function standard(hand) {
  const c = codes.map(x => hand.filter(t=>t===x).length);
  function groups() {
    const i=c.findIndex(n=>n>0);
    if(i<0)return true;
    const options=[];
    if(c[i]>=3)options.push([i,i,i]);
    if(i<27 && i%9<7 && c[i+1] && c[i+2])options.push([i,i+1,i+2]);
    for(const indexes of options) {
      for(const j of indexes)c[j]--;
      const ok=groups();
      for(const j of indexes)c[j]++;
      if(ok)return true;
    }
    return false;
  }
  for(let i=0;i<34;i++)if(c[i]>=2){
    c[i]-=2;const ok=groups();c[i]+=2;
    if(ok)return true;
  }
  return false;
}
test('four-meld decompositions, mutated hands and single-wild substitutions agree with an independent solver',()=>{
  let valid=0,wild=0;
  for(let i=0;i<2500;i++){
    let hand;
    do {
      const pair=codes[int(33)];
      hand=[pair,pair];
      for(let m=0;m<4;m++){
        if(int(2)){const code=codes[int(33)];hand.push(code,code,code);}
        else {const start=int(3)*9+int(7);hand.push(...codes.slice(start,start+3));}
      }
      if(i%2)hand[int(14)]=codes[int(33)];
    }while(codes.some(c=>hand.filter(t=>t===c).length>4));
    const useWild=i%5===0;
    let expected;
    if(useWild){
      const at=int(14);hand[at]='7z';
      expected=codes.some(c=>standard(hand.map((x,j)=>j===at?c:x)));
      wild++;
    }else expected=standard(hand);
    const actual=core.checkWin(hand,[],{allowSevenPairs:false,allowThirteenOrphans:false,wildCodes:useWild?['7z']:[]}).isWin;
    assert.equal(actual,expected,JSON.stringify(hand));
    valid+=Number(actual);
  }
  console.log(JSON.stringify({hands:2500,valid,wild}));
});

const plugin=fixtures.createRiichiHookHarness();
const original=fixtures.SCENARIO_CLAIM_PRIORITY.hands;
function claim(hands) {
  const wallSpec=fixtures.buildRiggedWallSpec({...fixtures.SCENARIO_CLAIM_PRIORITY,hands,tileSet:'136_aka3',deadWallSize:14});
  const s=plugin.create({seats:4,options:{wallSpec,dice:[2,4]}});
  const discard=plugin.legal(s,0).find(a=>a.type==='discard'&&a.tile?.code==='5m');
  assert.ok(discard);
  return plugin.apply(s,0,discard.id);
}
test('equivalent spectator claim windows can have distinct private next responders',()=>{
  const originalState=claim(original), originalView=plugin.observe(originalState,null);
  const first=plugin.actors(originalState)[0];
  let other;
  for(let i=0;i<220;i++){
    const tiles=shuffle(original.slice(1).flat());
    const s=claim([original[0],tiles.slice(0,13),tiles.slice(13,26),tiles.slice(26)]);
    if(s.phase!==originalState.phase || JSON.stringify(plugin.observe(s,null))!==JSON.stringify(originalView))continue;
    if(plugin.actors(s)[0]!==first){other=plugin.actors(s)[0];break;}
  }
  assert.ok(Number.isInteger(other));
  console.log(JSON.stringify({samePublicClaimWindow:true,firstPrivateActors:[first,other]}));
});

test('shared decision analysis records an identified estimator',()=>{
  const state=plugin.create({seats:4,rng:core.createSeededRng(37)});
  const seat=plugin.actors(state)[0], legal=plugin.legal(state,seat);
  const row=events.assessDecision({adapter:plugin,view:plugin.observe(state,seat),legal,action:legal[0].id,seat,sequence:1,matchId:'public-fixture',level:4});
  assert.ok(row.estimator,'shared Mahjong analysis returned a null estimator');
});
