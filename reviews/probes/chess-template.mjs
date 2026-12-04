import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const [engine,platform]=process.argv.slice(2);
const load=(r,f)=>import(pathToFileURL(resolve(r,f)));
const {default:chess}=await load(engine,'src/games/chess/index.mjs');
const {loadCatalog}=await load(platform,'src/server/catalog.mjs');
const {parseBotProfile,chooseBotAction}=await load(platform,'src/platform/bot.mjs');
const row=(await loadCatalog(resolve(engine,'src/games'))).get('chess').row;
const published=JSON.parse(JSON.stringify(row.botContract));
assert.deepEqual(published.template,chess.botContract.template);
const profile=parseBotProfile(JSON.stringify(published.template),published);
const cases=[];
for(const fen of ['7k/5Q2/6K1/8/8/8/8/8 w - - 0 50','8/8/8/8/8/6k1/5q2/7K b - - 0 50']){
  const state=chess.create({seats:2,options:{fen}});
  const seat=chess.actors(state)[0],legal=chess.legal(state,seat),view=chess.observe(state,seat);
  const selected=chooseBotAction(profile,chess.signals(view,legal),legal);
  const winners=legal.filter(a=>chess.outcome(chess.apply(state,seat,a.id))?.winners?.includes(seat));
  assert.ok(winners.length);
  assert.ok(winners.some(a=>a.id===selected));
  cases.push({seat,matingAlternatives:winners.length,selected});
}
const initial=chess.create({seats:2});
const legal=chess.legal(initial,0);
const replies=legal.reduce((n,a)=>n+chess.legal(chess.apply(initial,0,a.id),1).length,0);
assert.deepEqual([legal.length,replies],[20,400]);
console.log(JSON.stringify({templateRules:profile.rules.length,opening:[legal.length,replies],cases}));
