import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import riichi from '../../src/games/mj-riichi/index.mjs';
import { openRandom } from '../../src/server/random.mjs';
import { baselineCommit, sha } from './design.mjs';
import { readCandidate, saveJson } from './evaluate.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const {values:v}=parseArgs({options:{wheel:{type:'string'},python:{type:'string',default:'python'},
  candidate:{type:'string'},runtime:{type:'string'},output:{type:'string'}}});
assert.ok(v.wheel && v.output && Boolean(v.candidate)===Boolean(v.runtime),
  'Supply --wheel and --output; a frozen --candidate also needs --runtime');
execFileSync('git',['-C',root,'diff','--quiet',baselineCommit,'--','src/games/mj-riichi','src/games/mahjong-core','src/server/random.mjs']);
const candidate=v.candidate?await readCandidate(resolve(v.candidate),'mj-riichi',riichi,
  resolve(root,'src/games/mj-riichi/index.mjs'),resolve(v.runtime)):null;
const rows=[];
for (let index=0;index<128;index++) {
  const seed=sha('arena-open-riichi-first-turn-v1/'+index);
  const rng=openRandom(seed,{study:'riichi-first-turn-v1'}).rng;
  const state=riichi.create({seats:4,options:{},rng});
  const [seat]=riichi.actors(state);
  const view=riichi.observe(state,seat), legal=riichi.legal(state,seat);
  assert.equal(seat,view.dealer);
  assert.ok(view.players.every(p=>p.seat===seat || (p.hand===null && p.drawnTile===null)));
  const hand=[...view.hand,view.drawnTile].map(tile=>tile.code);
  const indicators=view.doraIndicators.map(tile=>tile.code);
  assert.ok(legal.length && legal.every(action=>action.type==='discard'));
  assert.deepEqual([...new Set(legal.map(a=>a.tile.code))].sort(),[...new Set(hand)].sort());
  const decision=candidate?await candidate.select(view,legal):
    {action:riichi.bot(view,legal,10),source:'frozen-builtin'};
  const choice=legal.find(item=>item.id===decision.action);
  assert.ok(choice,'Strategy did not choose a legal opening discard');
  rows.push({index,seat,hand,indicators,choice:choice.tile.code,action:choice.id,source:decision.source});
}
const script=fileURLToPath(new URL('./riichi-oracle.py',import.meta.url));
const reference=JSON.parse(execFileSync(v.python,['-I','-B',script,resolve(v.wheel)],{
  input:JSON.stringify(rows.map(({hand,indicators})=>({hand,indicators}))),
  encoding:'utf8',maxBuffer:8*1024*1024,timeout:240000,windowsHide:true,
}));
assert.equal(reference.length,rows.length);
let minimumShanten=0,maximumImprovingAtMinimum=0;
for (const [i,row] of rows.entries()) {
  const options=reference[i], choices=Object.values(options);
  assert.deepEqual(Object.keys(options).sort(),[...new Set(row.hand)].sort());
  const distance=Math.min(...choices.map(x=>x.shanten));
  const best=Math.max(...choices.filter(x=>x.shanten===distance).map(x=>x.improvingTiles));
  const chosen=options[row.choice];
  row.minimumShanten=chosen.shanten===distance;
  row.maximumImprovingAtMinimum=row.minimumShanten && chosen.improvingTiles===best;
  if(row.minimumShanten) minimumShanten++;
  if(row.maximumImprovingAtMinimum) maximumImprovingAtMinimum++;
  row.alternatives=options;
}
const result={study:'riichi-first-turn-v1',game:'mj-riichi',baselineCommit,
  policy:candidate?.identity??{role:'frozen-builtin',level:10},reference:{name:'MahjongRepository/mahjong',version:'2.3.0',
    wheelSha256:'536b93a3940a179c17494c5c5c9e388c4d52dbadd395ff7f6d941059f7f7742d'},
  cases:rows.length,minimumShanten,maximumImprovingAtMinimum,rows};
await saveJson(resolve(v.output),result);
console.log(JSON.stringify({cases:result.cases,minimumShanten,maximumImprovingAtMinimum,policy:result.policy}));

