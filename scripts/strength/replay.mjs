import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {configuration,openingFor,seedFor,sha} from './design.mjs';
import {openRandom} from '../../src/server/random.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));

// An action's authoritative actor is derived from the replay, including each
// private Mahjong response. No policy is invoked a second time to check a game.
export async function replayReport(raw,master){
  assert.equal(sha(Buffer.from(master,'hex')),raw.cohortCommitment,'Wrong sealed cohort');
  const {game,phase}=raw,design=configuration(game,raw.design.scenario);
  assert.deepEqual(raw.design,design);
  const adapter=(await import(pathToFileURL(resolve(root,'src/games',game,'index.mjs')))).default;
  let games=0,actions=0;
  for(const group of raw.groups){
    assert.ok(!group.error,'A failed group cannot supply a certified game');
    const seed=seedFor(master,phase,game,group.index,design.scenario);
    assert.equal(sha(Buffer.from(seed,'hex')),group.sequenceCommitment);
    assert.deepEqual(group.opening,openingFor(game,phase,group.index,seed,design.scenario));
    for(const leg of group.legs){
      assert.ok(Array.isArray(leg.moveIds)&&leg.moveIds.length===leg.plies,'Missing complete move list');
      const {rng}=openRandom(seed,{study:'independent-strength-v2',game});
      let state=adapter.create({seats:design.seatCount,rng,options:{...design.options}});
      const digest=createHash('sha256');
      function advance(id,record){
        assert.equal(typeof id,'string');
        assert.ok(!adapter.outcome(state),'Recorded action after terminal settlement');
        const seat=adapter.actors(state)[0],legal=adapter.legal(state,seat);
        assert.ok(legal.some(a=>(typeof a==='string'?a:a.id)===id),'Recorded action is illegal');
        if(record)digest.update(JSON.stringify([seat,id])+'\n');
        state=adapter.apply(state,seat,id);
      }
      for(const id of group.opening)advance(id,false);
      for(const id of leg.moveIds)advance(id,true);
      assert.equal(digest.digest('hex'),leg.moveSha256,'Actual move list disagrees with its original fingerprint');
      const result=adapter.outcome(state);assert.ok(result,'The recorded line did not reach settlement');
      assert.deepEqual(leg.winners,result.winners);assert.deepEqual(leg.scores,result.scores);
      assert.equal(leg.finishReason,result.reason??null);assert.equal(leg.settlementMethod,result.detail?.method??null);
      if(result.deltas)assert.deepEqual(leg.deltas,result.deltas);
      if(game==='blackjack')assert.equal(leg.value,result.netProfits[0]);
      if(game==='tetris'){
        const p=adapter.observe(state,0).player;
        for(const field of ['lines','piecesLocked','toppedOut'])assert.equal(leg[field],p[field]);
        assert.equal(leg.value,p.score);
      }
      games++;actions+=leg.plies;
    }
  }
  return {games,actions};
}

