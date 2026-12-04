import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const script = fileURLToPath(new URL('../../scripts/certify-games.mjs',import.meta.url));
function check(source) {
  const directory=mkdtempSync(join(tmpdir(),'arena-qa-fixture-'));
  try {
    const game=join(directory,'src','games','holdem');
    mkdirSync(game,{recursive:true});
    writeFileSync(join(game,'index.mjs'),source);
    return spawnSync(process.execPath,[script,'holdem'],{encoding:'utf8',env:{...process.env,ARENA_CANDIDATE:directory}});
  } finally {
    rmSync(directory,{recursive:true,force:true});
  }
}
test('a terminal stub cannot certify a multiplayer engine', () => {
  const stub = check('export default {id:"holdem",minSeats:2,maxSeats:2,create:()=>0,outcome:()=>({winners:[],scores:[0,0]})}');
  assert.equal(stub.status,1);
  assert.match(stub.stderr,/missing adapter method/);
  const immediate = check(`export default {id:"holdem",minSeats:2,maxSeats:7,
    create:({seats})=>{if(seats<2||seats>7)throw Error("seats");return seats},
    actors:()=>[],observe:()=>({}),legal:()=>[],apply:()=>0,bot:()=>null,
    outcome:seats=>({winners:[],scores:Array(seats).fill(0),reason:"fixture"})}`);
  assert.equal(immediate.status,1);
  assert.match(immediate.stderr,/no playable fixture/);
});
