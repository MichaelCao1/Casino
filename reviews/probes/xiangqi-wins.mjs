import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const root=process.argv[2],load=file=>import(pathToFileURL(resolve(root,'src/games/xiangqi',file)));
const {default:g}=await load('index.mjs');
const {createPositionFromFen}=await load('rules.mjs');
const initial=g.create({seats:2}), starts=g.legal(initial,0);
assert.equal(starts.length,44);
const second=starts.reduce((n,a)=>n+g.legal(g.apply(initial,0,a.id),1).length,0);
assert.equal(second,1920);
function rotate(fen){
  const [board,side,...rest]=fen.split(' ');
  return [board.split('/').reverse().map(r=>[...r].reverse().map(c=>/[a-z]/.test(c)?c.toUpperCase():c.toLowerCase()).join('')).join('/'),
    side==='w'?'b':'w',...rest].join(' ');
}
const positions=[];
for(const fen of ['4k4/R8/1R7/9/9/9/9/9/9/5K3 w - - 0 1','4k4/9/R8/9/9/3R5/9/9/9/5K3 w - - 0 1']){
  for(const [who,pos] of [[0,fen],[1,rotate(fen)]]){
    const state=createPositionFromFen(pos), legal=g.legal(state,who);
    const wins=legal.map(a=>[a.id,g.apply(state,who,a.id)]).filter(([,s])=>g.outcome(s)?.winners.includes(who));
    const kinds=new Set(wins.map(([,s])=>s.terminationKind));
    assert.ok(kinds.has('checkmate')||kinds.has('stalemate'));
    const selected=g.bot(g.observe(state,who),legal,7);
    assert.ok(wins.some(([id])=>id===selected));
    positions.push({whoseTurn:who,winners:wins.length,kinds:[...kinds],selected});
  }
}
console.log(JSON.stringify({opening:starts.length,twoPly:second,positions}));
