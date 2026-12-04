import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const {default:game}=await import(pathToFileURL(resolve(process.argv[2],'src/games/blackjack/index.mjs')));
const shoe=[5,5,5,7,7,7,10,10,10];
const player=18, bet=10, chips=90;
function standEv(dealer, pool){
  if(dealer>=17)return dealer>21?1:Math.sign(player-dealer);
  let sum=0;
  for(let i=0;i<pool.length;i++)sum+=standEv(dealer+pool[i],pool.filter((_,j)=>j!==i));
  return sum/pool.length;
}
const view={phase:'playing',viewerSeat:0,turnSeat:0,turnHandIndex:0,
  shoe:{unseenValueCounts:{5:3,7:3,10:3}},
  table:{dealer:{upcard:{rank:'6'}},seats:[{chips,activeHandIndex:0,hands:[{
    status:'playing',bet,total:18,cards:[{rank:'10'},{rank:'8'}],
  }]}]}};
const value=game.evaluate(view,[{id:'stand'}]);
const finite=chips+bet*(1+standEv(6,shoe));
const difference=value.values.stand-finite;
console.log(JSON.stringify({finite,reported:value.values.stand,exact:value.exact,difference}));
assert.ok(value.exact!==true || Math.abs(difference)<=0.0001,'a fixed-probability estimate is labelled exact for a finite shoe');
