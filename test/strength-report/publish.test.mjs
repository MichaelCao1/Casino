import test from "node:test";
import assert from "node:assert/strict";
import { measured, verifyReference, verifySupplement } from "../../scripts/strength-report/publish.mjs";
test("实力记录锁定实际脚本，缺失样本保持未知，零胜如实显示", () => {
  const r = {
    policySha256: "a",
    status: "measured",
    meanPoints: 0,
    legs: 2,
    confidence95: [0, 0.4],
    familywise95: null,
    references: [
      { role: "champion", engine: "reference", wins: 0, draws: 0, losses: 2 },
    ],
  };
  assert.throws(() => measured(r, "b"), /摘要/);
  assert.throws(() => measured({...r,candidateCommit:"old-same-policy"}, "a", "new-ability-and-tests"), /提交/);
  assert.throws(() => measured({...r,candidateCommit:"current",supplementary:[{...r,candidateCommit:"superseded"}]}, "a", "current"), /提交/);
  const out = measured(r, "a");
  assert.equal(out.meanPoints, 0);
  assert.equal(out.meanMetricDelta, null);
  assert.equal(out.references[0].wins, 0);
  assert.equal(out.familywise95, null);
  assert.deepEqual(out.confidence95, [0, 0.4]);
});

test("二十一点独立局面重算结论并排除重复组合", () => {
  const ranks = ["A","2","3","4","5","6","7","8","9","10"], rows=[];
  for (let i=0;i<ranks.length;i++) for (let j=i;j<ranks.length;j++) {
    if (i===0 && ranks[j]==="10") continue;
    for (const up of ranks) rows.push({hand:[ranks[i],ranks[j]],up,expected:"stand",original:"hit",champion:"stand"});
  }
  const result = {rows, executableSha256:"48b0f45c3a2096c11487b4f1d7dd1e1dc0569ff18421971d648a2dfc6b464d6e",
    rules:"6 decks, S17, DOA, DAS, SPL3, NRSA, CDZ-",summary:{positions:540,originalMatches:0,championMatches:540}};
  assert.doesNotThrow(()=>verifySupplement("blackjack",result));
  assert.throws(()=>verifySupplement("blackjack",{...result,rows:[rows[1],...rows.slice(1)]}));
  assert.throws(()=>verifySupplement("blackjack",{...result,summary:{...result.summary,originalMatches:540}}));
});

test('离线棋谱的程序、策略、预算与逐局胜负须属于同一次测量',()=>{
 const hash='c'.repeat(64),engine='Stockfish 19';
 const match={game:'chess',complete:true,policy:{kind:'champion',sha256:hash},budget:{nodes:32},executableSha256:'a'.repeat(64),legs:[
  {engine,openingIndex:0,localSeat:0,localPoints:0,outcome:{winners:[1]}},
  {engine,openingIndex:0,localSeat:1,localPoints:.5,outcome:{winners:[]}}]};
 const ref={role:'champion',policySha256:hash,complete:true,budget:'nodes · 32',engine,distinctOpenings:1,wins:0,draws:1,losses:1};
 assert.doesNotThrow(()=>verifyReference(match,ref,'chess',hash));
 assert.throws(()=>verifyReference({...match,policy:{kind:'champion',sha256:'different'}},ref,'chess',hash),/当前冠军/);
 assert.throws(()=>verifyReference(match,{...ref,wins:2},'chess',hash),/终局/);
 assert.throws(()=>verifyReference({...match,complete:false},ref,'chess',hash));
 assert.throws(()=>verifyReference({...match,legs:[{...match.legs[0],localPoints:9}]},ref,'chess',hash));
});
