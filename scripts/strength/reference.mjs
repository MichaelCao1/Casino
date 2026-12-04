import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir,readFile,rename,writeFile} from 'node:fs/promises';
import {basename,dirname,resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {openRandom} from '../../src/server/random.mjs';
import {readCandidate} from './evaluate.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
export const referenceOpenings={
  chess:[[],['e2e4','e7e5','g1f3','b8c6'],['d2d4','d7d5','c2c4','e7e6'],['e2e4','c7c5','g1f3','d7d6']],
  xiangqi:[[],['h2e2','h9g7'],['b0c2','h9g7'],['h2g2','b9c7']],
  gomoku:[[],['r7c7','r7c8'],['r7c7','r6c6'],['r7c7','r5c7']]
};
const sha=buffer=>createHash('sha256').update(buffer).digest('hex');
async function save(path,result){
  await mkdir(dirname(path),{recursive:true});
  const pending=path+'.'+process.pid+'.tmp';
  await writeFile(pending,JSON.stringify(result,null,2)+'\n');
  await rename(pending,path);
}
function engineProcess(executable){
  const p=spawn(executable,[],{cwd:dirname(executable),windowsHide:true,stdio:['pipe','pipe','pipe']});
  const stdout=createInterface({input:p.stdout});
  let tail='',stopped=null,waiting=null;
  p.stderr.setEncoding('utf8');
  p.stderr.on('data',s=>{tail=(tail+s).slice(-1000);});
  const abort=error=>{stopped=error;waiting?.reject(error);};
  p.on('error',abort);
  p.stdin.on('error',abort);
  p.on('exit',(code,signal)=>abort(new Error('Reference exited '+code+' '+signal+' '+tail)));
  stdout.on('line',raw=>{
    if(!waiting)return;
    const line=raw.trim();
    if(waiting.lines.length===512)waiting.lines.shift();
    waiting.lines.push(line);
    if(waiting.test(line))waiting.resolve(waiting.lines);
  });
  return {
    async expect(commands,test,ms=60000){
      if(stopped)throw stopped;
      if(waiting)throw Error('Concurrent request to reference engine');
      const reply=new Promise((resolve,reject)=>{waiting={resolve,reject,test,lines:[]};});
      const timer=setTimeout(()=>abort(Error('Reference timed out on '+commands[0]+' '+tail)),ms);
      try{p.stdin.write(commands.join('\n')+'\n');return await reply;}
      finally{clearTimeout(timer);waiting=null;}
    },
    send(line){p.stdin.write(line+'\n');},
    close(){if(!p.killed)p.kill();stdout.close();}
  };
}
function uciInfo(lines){
  const last=lines.filter(l=>l.startsWith('info depth ')&&l.includes(' nodes ')).at(-1)??'';
  const number=key=>{const m=last.match(new RegExp('(?:^| )'+key+' (-?\\d+)'));return m?Number(m[1]):null;};
  return {depth:number('depth'),nodes:number('nodes'),cp:number('score cp'),mate:number('score mate')};
}
async function referenceSession(game,exe,nodes,turnMs){
  const engine=engineProcess(exe);
  try{
    if(game==='gomoku'){
      const name=(await engine.expect(['ABOUT'],s=>s.includes('name='))).at(-1);
      await engine.expect(['START 15'],s=>s==='OK');
      for(const cmd of ['INFO rule 0','INFO thread_num 1','INFO timeout_turn '+turnMs])engine.send(cmd);
      let previous=null;
      const xy=id=>{const m=/^r(\d+)c(\d+)$/.exec(id);assert.ok(m,id);return [Number(m[2]),Number(m[1])];};
      return {name,close:()=>engine.close(),async choose({view,seat,history}){
        let commands;
        if(previous!==null){
          assert.equal(history.length,previous+2,'Expected exactly one intervening opponent turn');
          commands=['TURN '+xy(history.at(-1)).join(',')];
        }else if(history.length){
          const pieces=history.map(id=>{const [x,y]=xy(id);return [x,y,view.board[y][x]===seat?1:2].join(',');});
          commands=['BOARD',...pieces,'DONE'];
        }else commands=['BEGIN'];
        previous=history.length;
        const lines=await engine.expect(['INFO time_left 2147483647',...commands],s=>/^\d+,\d+$/.test(s)||/^(ERROR|UNKNOWN)\b/.test(s));
        if(!/^\d+,\d+$/.test(lines.at(-1)))throw Error(lines.at(-1));
        const [x,y]=lines.at(-1).split(',').map(Number);
        return {id:'r'+y+'c'+x};
      }};
    }
    const hello=await engine.expect(['uci'],s=>s==='uciok');
    const name=hello.find(l=>l.startsWith('id name '))?.slice(8);
    assert.ok(name,'UCI identity missing');
    const settings=['setoption name Threads value 1','setoption name Hash value 32'];
    if(hello.some(l=>l.startsWith('option name UCI_LimitStrength ')))settings.push('setoption name UCI_LimitStrength value false');
    await engine.expect([...settings,'ucinewgame','isready'],s=>s==='readyok');
    return {name,close:()=>engine.close(),async choose({history}){
      const position='position startpos'+(history.length?' moves '+history.join(' '):'');
      const lines=await engine.expect([position,'go nodes '+nodes],s=>s.startsWith('bestmove '));
      return {id:lines.at(-1).split(/\s+/)[1],...uciInfo(lines)};
    }};
  }catch(error){engine.close();throw error;}
}
async function play({adapter,baseline,champion,game,exe,nodes,turnMs,opening,openingIndex,localSeat,level}){
  const {rng}=openRandom('a5'.repeat(32),{study:'offline-reference-v1',game,opening:openingIndex});
  let state=adapter.create({seats:2,rng,options:{}});
  const history=[],moves=[];
  for(const id of opening){
    const actor=adapter.actors(state)[0];
    assert.ok(adapter.legal(state,actor).some(a=>a.id===id),'Opening move unsupported: '+id);
    state=adapter.apply(state,actor,id);history.push(id);
  }
  const engine=await referenceSession(game,exe,nodes,turnMs);
  try{
    while(!adapter.outcome(state)){
      if(moves.length>1200)throw Error('Game hit diagnostic limit without terminal result');
      const seat=adapter.actors(state)[0],view=adapter.observe(state,seat),legal=adapter.legal(state,seat);
      let choice;
      if(seat===localSeat){
        const native=()=>baseline.bot(view,legal,level);
        if(champion){
          const detail=await champion.select(view,legal);
          choice={id:detail.action,source:detail.source,elapsedMs:detail.elapsedMs};
        }else choice={id:native()};
      }else choice=await engine.choose({view,seat,history});
      assert.ok(legal.some(a=>a.id===choice.id),'Rule/protocol move mismatch: '+String(choice.id)+' after '+history.join(' '));
      state=adapter.apply(state,seat,choice.id);
      history.push(choice.id);moves.push({seat,...choice});
    }
    const {winners,scores,reason}=adapter.outcome(state);
    return {engine:engine.name,openingIndex,opening,localSeat,localPoints:winners.length===1?Number(winners[0]===localSeat):0.5,
      plies:history.length,outcome:{winners,scores,reason},moves};
  }finally{engine.close();}
}
export async function runReference(args){
  const {values}=parseArgs({args,options:{
    game:{type:'string'},engine:{type:'string'},baseline:{type:'string',default:root},candidate:{type:'string'},
    level:{type:'string',default:'10'},nodes:{type:'string',default:'100000'},'turn-ms':{type:'string',default:'1000'},
    runtime:{type:'string'},seats:{type:'string',default:'0,1'},
    openings:{type:'string',default:'0'},output:{type:'string'}
  }});
  const game=values.game,exe=resolve(values.engine??''),level=Number(values.level),nodes=Number(values.nodes),turnMs=Number(values['turn-ms']);
  if(!Object.hasOwn(referenceOpenings,game)||!values.engine||!values.output||!Number.isInteger(level)||level<1||level>10||
     !Number.isInteger(nodes)||nodes<1||!Number.isInteger(turnMs)||turnMs<1)throw Error('Invalid reference game, engine, output or budget');
  const ids=values.openings.split(',').map(Number);
  if(!ids.length||ids.some(i=>!Number.isInteger(i)||!referenceOpenings[game][i])||new Set(ids).size!==ids.length)throw Error('Invalid opening IDs');
  const load=(base,path)=>import(pathToFileURL(resolve(base,'src/games',game,path)));
  const {default:baseline}=await load(values.baseline,'index.mjs');
  const adapter=baseline;
  const champion=values.candidate?await readCandidate(values.candidate,game,baseline,resolve(values.baseline,'src/games',game,'index.mjs'),values.runtime):null;
  const policy=champion?{kind:'champion',sha256:champion.identity.policySha256,...champion.identity}:{kind:'frozen-builtin',level};
  const seats=values.seats.split(',').map(Number);
  if(!seats.length||seats.some(n=>n!==0&&n!==1)||new Set(seats).size!==seats.length)throw Error('Invalid seat list');
  const result={protocol:'offline-reference-v1',game,policy,executable:basename(exe),
    executableSha256:sha(await readFile(exe)),budget:game==='gomoku'?{turnMs,threads:1,rule:'freestyle'}:{nodes,threads:1,hashMiB:32},
    complete:false,legs:[]};
  for(const index of ids)for(const localSeat of seats){
    const leg=await play({game,exe,adapter,baseline,champion,level,nodes,turnMs,opening:referenceOpenings[game][index],openingIndex:index,localSeat});
    result.legs.push(leg);await save(resolve(values.output),result);
    console.log(JSON.stringify({game,opening:index,localSeat,engine:leg.engine,plies:leg.plies,localPoints:leg.localPoints,reason:leg.outcome.reason}));
  }
  result.complete=true;
  result.localPoints=result.legs.reduce((sum,l)=>sum+l.localPoints,0);
  await save(resolve(values.output),result);
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  await runReference(process.argv.slice(2));
}
