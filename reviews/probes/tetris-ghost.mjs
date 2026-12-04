import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import test from 'node:test';

const [gameRoot,serverRoot]=process.argv.slice(2);
const {default:game}=await import(pathToFileURL(resolve(gameRoot,'src/games/tetris/index.mjs')));
const {openRandom}=await import(pathToFileURL(resolve(serverRoot,'src/server/random.mjs')));
const start=()=>game.create({seats:1,rng:openRandom('03'.repeat(32),{game:'tetris',probe:1}).rng,
  options:{mode:'pve-score',maxPieces:35,ghostLevel:2,previewCount:2}});
let s=start(), steps=0;
for(let i=0;i<s._private.sequence.length-6;i+=7){
  assert.equal(new Set(s._private.sequence.slice(i,i+7)).size,7);
}
while(!game.outcome(s) && steps<100){
  const view=game.observe(s,0);
  assert.equal(view.sameSequenceEvidence.sharedSequencePrefix.length,s.player.pieceIndex);
  assert.equal(Object.hasOwn(view,'_private'),false);
  if(steps===3){
    const paused=game.apply(s,0,'pause');
    assert.deepEqual(game.legal(paused,0).map(a=>a.id),['resume']);
    const resumed=game.apply(paused,0,'resume');
    assert.equal(resumed.player.elapsedMs,s.player.elapsedMs);
    assert.deepEqual(resumed.player.board,s.player.board);
    s=resumed;
  }
  s=game.apply(s,0,'hard_drop');
  steps++;
}
const result=game.outcome(s);
assert.ok(result);
assert.equal(result.result,'loss');
const end=game.observe(s,0).sameSequenceEvidence;
console.log(JSON.stringify({steps,result:result.result,playerPieces:s.player.pieceLog.length,ghostPieces:s.ghost.pieceLog.length,
  outcomePrefix:result.sameSequenceEvidence.sharedSequencePrefix.length,observedPrefix:end.sharedSequencePrefix.length}));
test('locked player/ghost pieces and replay use exactly the same bag prefix',()=>{
  let replay=start();
  for(let i=0;i<steps;i++)replay=game.apply(replay,0,'hard_drop');
  assert.deepEqual(game.outcome(replay),result);
  for(const participant of [s.player,s.ghost])participant.pieceLog.forEach((p,i)=>assert.equal(p.piece,s._private.sequence[i]));
});
test('postgame same-sequence evidence agrees between outcome and final observation',()=>{
  assert.deepEqual(result.sameSequenceEvidence.sharedSequencePrefix,end.sharedSequencePrefix);
});
test('the shared history contract can tell a ghost loss from a tie',()=>{
  assert.equal((result.seatResults??result.results)?.[0], 'loss');
});
