import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import game, { resolveAction } from '../../src/games/holdem/index.mjs';
import { digest, openRandom } from '../../src/server/random.mjs';
import { championAdapter } from '../../src/platform/champion.mjs';

const study = 'fullhouse-six-100bb-independent-v1';
const seats = 6, groups = 32, stack = 10000, bb = 100;
const sources=['champion','baseline','timeout','invalid','error','busy','empty'];
const frozenFiles={
  'src/games/holdem/index.mjs':'d60f77fd231de95d8b0d774c0e6b33ce0c020edb02c0da531aa02a8e4f98c5ce',
  'src/games/holdem/bot.mjs':'a85500e2297ba29675c8670208b3c388f535789ee90b87e3264158fc105c923c',
  'src/games/holdem/evaluator.mjs':'001cc8dba8a9d7cf4c9bc6a7ee7d3ca89380cdb2c995d1b323f83ceefd92982b',
  'src/games/holdem/pots.mjs':'8b231ae4718a9895ba6107e7f25b2be7542e99a67b15be2cc909d24257b81ab5',
  'src/server/random.mjs':'8cedce477f7a5291c2e73864b095856c13fd4a3ef34f7a89bb35a1a2db1d40a1'
};
const options = { startingStack: stack, smallBlind: 50, bigBlind: bb, ante: 0, dealer: 0 };
const gameSeed = group => digest([study, 'deal', group]);
const newHand = group => game.create({seats, options, rng: openRandom(gameSeed(group), {study}).rng});
const mean = items => items.reduce((a,b) => a+b,0)/items.length;
const fileHash = async path => createHash('sha256').update((await readFile(path,'utf8')).replaceAll('\r\n','\n')).digest('hex');

async function rulesFingerprint() {
  const hashes={};
  for(const name of Object.keys(frozenFiles)) hashes[name]=await fileHash(new URL('../../'+name,import.meta.url));
  assert.deepEqual(hashes,frozenFiles,'The frozen poker referee changed');
  return hashes;
}

function referenceState(visible) {
  const table = visible.table, hero = table.players[visible.seat];
  assert.equal(visible.hand.length,2);
  assert.ok(table.players.every(p=>p.seat===visible.seat || p.cards===null));
  const action_log = [];
  for (const event of visible.recentEvents) {
    if (['small_blind','big_blind','fold','check','call','bet','raise'].includes(event.type)) {
      const aggression=event.type==='bet'||event.type==='raise';
      const action=aggression ? (event.allIn?'all_in':'raise') : event.type;
      action_log.push({seat:event.seat,action,amount:aggression?event.toAmount:(event.amount??0)});
    } else assert.ok(['hand_start','deal_board'].includes(event.type),'Unexpected in-play history event');
  }
  return {
    type:'action_request', street:visible.street, dealer:table.dealer, seat_to_act:visible.seat,
    pot:table.pot, community_cards:visible.board, current_bet:table.currentBet,
    min_raise_to:table.minRaiseTo??0, amount_owed:table.toCall, can_check:table.toCall===0,
    your_cards:visible.hand, your_stack:hero.stack, your_bet_this_street:hero.streetBet,
    players:table.players.map(p=>({seat:p.seat,stack:p.stack,bet_this_street:p.streetBet,is_folded:p.folded,is_all_in:p.allIn})),
    action_log,
  };
}

async function runHand(group,focal,champion,external) {
  let state=newHand(group), restricted=0, network=0, shortStackChart=0;
  const moves=[],workerFrames=[],ordinals=Array(seats).fill(0);
  while (!game.outcome(state)) {
    assert.ok(moves.length<200);
    const [seat]=game.actors(state), legal=game.legal(state,seat), visible=game.observe(state,seat);
    let id;
    if (seat===focal) {
      if (champion) {
        const decision=champion.chooseChampionDetailed(visible,legal,10);
        id=decision.action;
        workerFrames.push({step:moves.length,action:id,source:decision.source,elapsedMs:decision.elapsedMs});
      } else id=game.bot(visible,legal,10);
      assert.ok(legal.some(a=>a.id===id),'Focal policy returned an illegal action');
    } else {
      const seed=digest([study,'sample',group,seat,ordinals[seat]++]);
      const reply=await external({state:referenceState(visible),decisionSeed:seed});
      const action=reply.action;
      assert.ok(action,reply.error);
      if (reply.source==='network') network++;
      else { assert.equal(reply.source,'short-stack-chart');shortStackChart++; }
      if (action.action==='all_in') {
        const allIn=legal.find(a=>a.allIn);
        if (allIn) id=allIn.id;
        else {
          assert.equal(visible.table.minRaiseTo,null,'No legal all in despite raising rights');
          id=legal.find(a=>a.id==='check'||a.id==='call').id;
          restricted++;
        }
      } else if (action.action==='raise') {
        assert.ok(Number.isSafeInteger(action.amount));
        id='raise:'+action.amount;
      } else {
        assert.ok(['fold','check','call'].includes(action.action));
        id=action.action;
      }
      resolveAction(state,seat,id);
    }
    moves.push([seat,id]);
    state=game.apply(state,seat,id);
  }
  const {scores}=game.outcome(state);
  assert.equal(scores.reduce((a,b)=>a+b,0),seats*stack);
  const row={group,focal,netBB:(scores[focal]-stack)/bb,scores,moves,restricted,network,shortStackChart};
  if(champion)row.workerFrames=workerFrames;
  return row;
}

function replay(row) {
  let state=newHand(row.group);
  let chart=0,network=0;
  for (const [seat,id] of row.moves) {
    assert.deepEqual(game.actors(state),[seat]);
    if(seat!==row.focal) {
      const visible=game.observe(state,seat), players=visible.table.players;
      const others=players.filter(p=>p.seat!==seat&&!p.folded).map(p=>p.stack);
      const stack=players[seat].stack, effective=Math.min(stack,others.length?Math.max(...others):stack);
      // The pinned upstream decide() returns its chart exactly on this branch.
      if(visible.street==='preflop' && effective/bb<=12) chart++;
      else network++;
    }
    state=game.apply(state,seat,id);
  }
  assert.deepEqual(game.outcome(state).scores,row.scores);
  assert.equal((row.scores[row.focal]-stack)/bb,row.netBB);
  assert.equal(row.shortStackChart,chart);assert.equal(row.network,network);
}

function metrics(values) {
  const rng=openRandom(digest([study,'interval']),{study}).rng;
  const draws=Array.from({length:5000},()=>mean(Array.from({length:values.length},()=>values[rng.int(values.length)]))).sort((a,b)=>a-b);
  return {bbPer100:100*mean(values),interval95:[100*draws[124],100*draws[4874]]};
}

function groupMeans(rows) {
  return Array.from({length:groups},(_,g)=>mean(rows.slice(g*seats,(g+1)*seats).map(r=>r.netBB)));
}

export function verifyFullhouse(candidate,baseline,policyHash) {
  const baselineHash=createHash('sha256').update(JSON.stringify(baseline)+'\n').digest('hex');
  assert.equal(baselineHash,'5c7397b9477fb9557c93c1d2c623319d94ab483e1c9cb243cde7bb8ca83fcc63','Independent baseline archive mismatch');
  assert.equal(baseline.mode,'baseline');
  assert.equal(candidate.mode,'candidate');
  assert.equal(candidate.policySha256,policyHash);
  assert.match(policyHash,/^[a-f0-9]{64}$/);
  assert.equal(baseline.policySha256,null);
  assert.deepEqual(candidate.files,baseline.files);
  assert.deepEqual(candidate.files,frozenFiles);
  assert.deepEqual(candidate.reference,baseline.reference);
  for (const record of [baseline,candidate]) {
    assert.equal(record.study,study);
    assert.deepEqual([record.groups,record.seats,record.stack,record.bb],[groups,seats,stack,bb]);
    assert.deepEqual(record.options,options);
    assert.equal(record.reference.revision,'e504793d480b1b975f25258d25939b45c6dbd5a4');
    assert.equal(record.reference.files['data/deep_cfr_model.npz'],'1102326b68da95564de147106612df71cb891b42f0726ba0212d3b9a5bcae295');
    assert.equal(record.reference.files['data/preflop_equity.npz'],'6b3b74778854fcebcd3179753c0252392e5f4118e6b623375c98fafa372863b3');
    assert.equal(record.rows.length,groups*seats);
    let external=0, network=0, chart=0, restricted=0;
    for (const [i,row] of record.rows.entries()) {
      assert.equal(row.group,Math.floor(i/seats));assert.equal(row.focal,i%seats);
      replay(row);
      const count=row.moves.filter(([s])=>s!==row.focal).length;
      for(const n of [row.network,row.shortStackChart,row.restricted]) assert.ok(Number.isInteger(n)&&n>=0&&n<=count);
      assert.equal(row.network+row.shortStackChart,count);
      external+=count;network+=row.network;chart+=row.shortStackChart;restricted+=row.restricted;
    }
    assert.deepEqual([record.externalDecisions,record.network,record.shortStackChart,record.restrictedTotal],[external,network,chart,restricted]);
    assert.ok(network>0);assert.deepEqual(record.focal,metrics(groupMeans(record.rows)));
  }
  const old=groupMeans(baseline.rows);
  assert.deepEqual(candidate.pairedVsOriginal,metrics(groupMeans(candidate.rows).map((v,i)=>v-old[i])));
  const runtime=candidate.runtime;
  assert.equal(runtime.budgetMs,420);
  const frames=candidate.rows.reduce((n,r)=>n+r.moves.filter(([s])=>s===r.focal).length,0);
  assert.equal(runtime.decisions,frames);
  const observed=Object.fromEntries(sources.map(source=>[source,0]));
  for(const row of candidate.rows) {
    const expected=row.moves.flatMap(([seat,action],step)=>seat===row.focal?[{step,action}]:[]);
    assert.deepEqual(row.workerFrames.map(({step,action})=>({step,action})),expected);
    for(const frame of row.workerFrames) {
      assert.ok(Number.isFinite(frame.elapsedMs) && frame.elapsedMs>=0 && Object.hasOwn(observed,frame.source));
      observed[frame.source]++;
    }
  }
  for(const source of sources) assert.equal(runtime[source],observed[source],source);
}

async function main() {
  const [mode,python,upstream,path,baselinePath,policyPath]=process.argv.slice(2);
  if (!['baseline','candidate'].includes(mode)||!path||(mode==='candidate'&&(!baselinePath||!policyPath)))
    throw Error('baseline PYTHON UPSTREAM OUT | candidate PYTHON UPSTREAM OUT BASELINE CHAMPION');
  const champion=policyPath?championAdapter(game,pathToFileURL(resolve(policyPath)).href,new URL('../../src/games/holdem/index.mjs',import.meta.url).href):null;
  const baseline=baselinePath?JSON.parse(await readFile(baselinePath,'utf8')):null;
  const files=await rulesFingerprint();
  if (baseline) {
    assert.equal(baseline.study,study); assert.equal(baseline.mode,'baseline');
    assert.deepEqual(baseline.files,files);
    assert.equal(baseline.rows.length,groups*seats);
    for (const [i,row] of baseline.rows.entries()) {
      assert.equal(row.group,Math.floor(i/seats)); assert.equal(row.focal,i%seats); replay(row);
    }
  }
  const bridge=fileURLToPath(new URL('./fullhouse-reference.py',import.meta.url));
  const worker=spawn(python,['-B','-u',bridge,upstream],{stdio:['pipe','pipe','inherit'],windowsHide:true,
    env:{...process.env,OPENBLAS_NUM_THREADS:'1',OMP_NUM_THREADS:'1',MKL_NUM_THREADS:'1'}});
  const ended=once(worker,'exit');
  const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]();
  async function next() { const line=await lines.next();if(line.done)throw Error('Offline reference exited');return JSON.parse(line.value); }
  try {
    const reference=await next();
    if (baseline) assert.deepEqual(reference,baseline.reference);
    const request=async data=>{worker.stdin.write(JSON.stringify(data)+'\n');return next();};
    const rows=[];
    for (let group=0;group<groups;group++) {
      for(let seat=0;seat<seats;seat++) {
        const row=await runHand(group,seat,champion,request);replay(row);rows.push(row);
      }
    }
    const grouped=groupMeans(rows);
    const delta=baseline?grouped.map((v,g)=>v-mean(baseline.rows.slice(g*seats,(g+1)*seats).map(r=>r.netBB))):null;
    const policySha256=policyPath?await fileHash(policyPath):null;
    const report={study,mode,reference,files,policySha256,seats,groups,stack,bb,options,rows,
      focal:metrics(grouped),pairedVsOriginal:delta?metrics(delta):null,
      restrictedTotal:rows.reduce((n,row)=>n+row.restricted,0),
      network:rows.reduce((n,row)=>n+row.network,0),shortStackChart:rows.reduce((n,row)=>n+row.shortStackChart,0),
      externalDecisions:rows.reduce((n,row)=>n+row.moves.filter(([s])=>s!==row.focal).length,0)};
    if (champion) {
      report.runtime=champion.championStats();
      assert.equal(report.runtime.budgetMs,420);
      assert.equal(report.runtime.decisions,rows.reduce((n,row)=>n+row.moves.filter(([s])=>s===row.focal).length,0));
    }
    assert.equal(report.network+report.shortStackChart,report.externalDecisions);
    assert.ok(report.network>0);
    if(champion) verifyFullhouse(report,baseline,policySha256);
    await writeFile(path,JSON.stringify(report)+'\n');
    console.log(JSON.stringify({hands:rows.length,reference:reference.revision,network:report.network,shortStackChart:report.shortStackChart,restricted:report.restrictedTotal,focal:report.focal,paired:report.pairedVsOriginal}));
  } finally {
    worker.stdin.end();
    const [code]=await ended;
    if(code!==0)throw Error('Offline reference exit '+code);
  }
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) await main();
