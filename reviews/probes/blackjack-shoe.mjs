import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const [server,dir]=process.argv.slice(2);
const load=(root,file)=>import(pathToFileURL(resolve(root,file)));
const {default:g}=await load(dir,'src/games/blackjack/index.mjs');
const {openRandom}=await load(server,'src/server/random.mjs');
const key='8760a0f1'.repeat(8), context={game:g.id,study:305};
const runRng=()=>openRandom(key,context).rng;
const pristine=runRng(), noisy=runRng();
for(const domain of ['game','bot','simulation','seats'])
  for(let i=0;i<37;i++)noisy.forDomain(domain).int(39);
const options={decks:1,penetration:0.4,hands:12,startingChips:400,minBet:2,maxBet:10};
let a=g.create({seats:3,rng:pristine,options}), b=g.create({seats:3,rng:noisy,options}),steps=0;
const shoes=new Set();
while(!g.outcome(a)){
  assert.deepEqual(a.shoe,b.shoe);
  shoes.add(a.shoeNumber);
  const seat=g.actors(a)[0], legal=g.legal(a,seat);
  const choice=legal.find(x=>['stand','decline_insurance'].includes(x.id))?.id??legal[0].id;
  a=g.apply(a,seat,choice);
  if(steps%7===4)b=JSON.parse(JSON.stringify(b));
  b=g.apply(b,seat,choice);
  assert.ok(++steps<450);
}
assert.deepEqual(g.outcome(a),g.outcome(b));
assert.ok(shoes.size>=3);
console.log(JSON.stringify({steps,distinctShoes:shoes.size,unrelatedDraws:4*37,restored:true}));
