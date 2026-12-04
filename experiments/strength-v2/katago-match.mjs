import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile, rename } from "node:fs/promises";
import { createInterface } from "node:readline";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import go from "../../src/games/go/index.mjs";

export const fixtures = [[], ["C3", "G7"]];
const baseline = "4aab833ee2a44e0494e0549bec0caaee97d0bed3";
const engineSha256 = "bad55cf31ec42f58dec821a2e428c8d45d9e4697f9e2741b8aa644d03a37acfc";
const networkSha256 = "3d8a24697ba25fe4da39af4c2b6bd405907b0ad8295322f5a550fa2d8fe4a2f4";
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const color = seat => seat === 0 ? "B" : "W";
export function validateGames(report) {
  assert.equal(report.engineSha256,engineSha256);
  assert.equal(report.networkSha256,networkSha256);
  assert.equal(report.visits,32);
  assert.equal(report.version,"1.16.4+b10c128-s1141M");
  assert.equal(report.baseline,baseline);
  assert.equal(report.size,9);
  assert.equal(report.komi,7.5);
  assert.ok(["frozen-builtin","champion"].includes(report.policy));
  if(report.policy==="champion") assert.match(report.policySha256,/^[0-9a-f]{64}$/);
  else assert.equal(report.policySha256,null);
  const games = report.legs;
  assert.equal(games.length,4);
  const counts = {wins:0,draws:0,losses:0};
  for (const [i, leg] of games.entries()) {
    assert.equal(leg.seat,i%2);
    assert.deepEqual(leg.opening,fixtures[Math.floor(i/2)]);
    assert.equal(leg.seed,"arena-dossier-go-v1-"+Math.floor(i/2));
    assert.ok(leg.rules.ko==="POSITIONAL" && leg.rules.scoring==="AREA" && !leg.rules.suicide);
    let state = go.create({seats:2,options:{boardSize:9,komi:7.5}});
    for (const [j, turn] of leg.moves.entries()) {
      assert.deepEqual(go.actors(state),[turn.seat]);
      assert.ok(go.legal(state,turn.seat).some(a=>a.id===turn.id));
      if(j < leg.opening.length) {
        assert.equal(turn.source,"opening");
        assert.equal(turn.id,"play:"+leg.opening[j]);
      } else if(turn.seat!==leg.seat) {
        assert.equal(turn.source,state.phase==="play"?"KataGo":"KataGo-dead-list");
      } else if(report.policy==="frozen-builtin") assert.equal(turn.source,"frozen");
      else assert.ok(["champion","baseline","busy","error","timeout","invalid"].includes(turn.source));
      state = go.apply(state,turn.seat,turn.id);
    }
    const outcome = go.outcome(state);
    assert.deepEqual(outcome,leg.outcome);
    const w=outcome.winners;
    counts[w.length===1 ? w[0]===leg.seat?"wins":"losses" : "draws"]++;
  }
  return counts;
}

class Gtp {
  constructor(exe, model, seed) {
    const options = ["numSearchThreads=1","numEigenThreadsPerModel=1","maxVisits=32",
      "ponderingEnabled=false","allowResignation=false","chosenMoveTemperature=0",
      "chosenMoveTemperatureEarly=0","nnCacheSizePowerOfTwo=15","logAllGTPCommunication=false",
      "logSearchInfo=false","nnRandSeed="+seed,"searchRandSeed="+seed];
    this.engine = spawn(exe,["gtp","-model",model,"-config",resolve(dirname(exe),"default_gtp.cfg"),
      "-override-config",options.join(",")],{cwd:dirname(exe),windowsHide:true,stdio:["pipe","pipe","pipe"]});
    this.lines = createInterface({input:this.engine.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
    this.stderr = "";
    this.engine.stderr.on("data",data=>{this.stderr=(this.stderr+data).slice(-2000);});
    this.engine.on("error",error=>{this.stderr=String(error);});
    this.engine.stdin.on("error",error=>{this.stderr=String(error);});
  }
  async command(input) {
    this.engine.stdin.write(input+"\n");
    const timer = setTimeout(()=>this.engine.kill(),120000);
    try {
      const answer=[];
      while(true) {
        const {value,done}=await this.lines.next();
        if(done)throw Error("GTP 在 "+input+" 退出 "+this.stderr);
        if(value==="") { if(answer.length) break; continue; }
        answer.push(value);
      }
      assert.match(answer[0],/^=/,"GTP "+input+" "+answer.join(" "));
      return [answer[0].slice(1).trim(),...answer.slice(1)].join("\n").trim();
    } finally { clearTimeout(timer); }
  }
  close() { this.engine.kill(); }
}

async function run(exe,network,output,policy,runTree) {
  assert.equal(sha(await readFile(exe)),engineSha256);
  assert.equal(sha(await readFile(network)),networkSha256);
  const challenger = policy !== "baseline";
  let local,policySha256=null;
  if(challenger) {
    policySha256=sha((await readFile(policy,"utf8")).replace(/\r\n/g,"\n"));
    const {championAdapter}=await import(pathToFileURL(resolve(runTree,"src/platform/champion.mjs")));
    local=championAdapter(go,pathToFileURL(resolve(policy)).href,new URL("../../src/games/go/index.mjs",import.meta.url).href);
  }
  const report={version:"1.16.4+b10c128-s1141M",engineSha256,networkSha256,visits:32,
    network:"kata1-b10c128-s1141046784-d204142634",engineSource:"https://github.com/lightvector/KataGo/releases/tag/v1.16.4",
    modelSource:"https://katagotraining.org/networks/",size:9,komi:7.5,
    policy:challenger?"champion":"frozen-builtin",policySha256,baseline,legs:[]};
  for (const [index,opening] of fixtures.entries()) for(const seat of [0,1]) {
    const seed="arena-dossier-go-v1-"+index;
    const ref=new Gtp(exe,network,seed);
    try {
      assert.equal(await ref.command("name"),"KataGo");
      assert.equal(await ref.command("version"),report.version);
      await ref.command("boardsize 9");
      await ref.command("kata-set-rules chinese");
      await ref.command("kata-set-rule ko POSITIONAL");
      const rules=JSON.parse(await ref.command("kata-get-rules"));
      assert.ok(rules.ko==="POSITIONAL" && rules.scoring==="AREA" && !rules.suicide);
      await ref.command("komi 7.5");
      let state=go.create({seats:2,options:{boardSize:9,komi:7.5}});
      const moves=[];
      const apply=(turn,id,source)=>{
        assert.ok(go.legal(state,turn).some(a=>a.id===id),"GTP/本站动作不一致 "+id);
        state=go.apply(state,turn,id);
        moves.push({seat:turn,id,source});
      };
      for(const coord of opening) {
        const [turn]=go.actors(state);
        await ref.command("play "+color(turn)+" "+coord);
        apply(turn,"play:"+coord,"opening");
      }
      let dead=null;
      while(!go.outcome(state)) {
        assert.ok(moves.length<900,"未在 900 着内取得本站终局");
        const [turn]=go.actors(state),view=go.observe(state,turn),legal=go.legal(state,turn);
        if(turn===seat) {
          const chosen=challenger?await local.chooseChampionAsync(view,legal,10):{action:go.bot(view,legal,10),source:"frozen"};
          const id=chosen.action;
          if(view.phase==="play" && id!=="resign")await ref.command("play "+color(turn)+" "+id.replace(/^play:/,""));
          apply(turn,id,chosen.source);
        } else if(view.phase==="play") {
          const gtp=(await ref.command("genmove "+color(turn))).toUpperCase();
          apply(turn,gtp==="PASS"?"pass":gtp==="RESIGN"?"resign":"play:"+gtp,"KataGo");
        } else {
          if(!dead)dead=new Set((await ref.command("final_status_list dead")).toUpperCase().split(/\s+/).filter(Boolean));
          const mark=legal.find(a=>a.id.startsWith("mark_dead:")&&dead.has(a.id.slice(10)));
          const unmark=legal.find(a=>a.id.startsWith("unmark_dead:")&&!dead.has(a.id.slice(12)));
          apply(turn,mark?.id??unmark?.id??"agree_score","KataGo-dead-list");
        }
        if(state.phase==="play")dead=null;
      }
      report.legs.push({opening,seat,seed,rules,moves,outcome:go.outcome(state)});
      await writeFile(output+".partial.json",JSON.stringify(report)+"\n");
      console.log(report.policy,index,seat,moves.length,go.outcome(state).reason);
    } finally { ref.close(); }
  }
  report.summary=validateGames(report);
  await writeFile(output+".complete",JSON.stringify(report)+"\n");
  await rename(output+".complete",output);
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [exe,network,output,policy,runTree]=process.argv.slice(2);
  assert.ok(exe&&network&&output&&policy&&(policy==="baseline"||runTree));
  await run(resolve(exe),resolve(network),resolve(output),policy,runTree);
}
