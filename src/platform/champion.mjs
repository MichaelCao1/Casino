import { Worker } from "node:worker_threads";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";

const sourceNames = ["champion", "baseline", "invalid", "error"];
const budgets = { chess:750, xiangqi:750, go:600, gomoku:450, "chinese-poker":650, tanks:220, tetris:260 };
const all = new Set(), idle = new Set();

function acquire() {
  let worker = idle.values().next().value;
  if (worker) idle.delete(worker);
  else {
    if (all.size >= 2) return;
    worker = new Worker(new URL("./champion-worker.mjs", import.meta.url), {
      execArgv:[], resourceLimits:{ maxOldGenerationSizeMb:128 }
    });
    worker.on("error", () => {});
    worker.on("exit", () => { all.delete(worker); idle.delete(worker); });
    all.add(worker);
  }
  worker.ref();
  return worker;
}

function release(worker, broken) {
  if (!worker) return;
  if (broken) {
    idle.delete(worker);
    // Count a terminating thread towards the capacity until it really exits.
    worker.terminate().catch(() => {});
  } else if (all.has(worker)) idle.add(worker);
  worker.unref();
}

function start(worker, payload) {
  const control = new SharedArrayBuffer(3 * Int32Array.BYTES_PER_ELEMENT);
  worker.postMessage({ ...payload, control });
  return new Int32Array(control);
}

// Selection returns the first legal action only on operational failure when
// the baseline has not returned. The caller persists the reason separately.
export function championAdapter(engine, moduleURL, engineURL) {
  const game = engine.id, budgetMs = budgets[game] ?? 420;
  const baselineBot = engine.bot.bind(engine);
  const counters = { decisions:0, champion:0, baseline:0, timeout:0, invalid:0, error:0, busy:0, empty:0 };
  const isTop = level => (typeof level === "object" ? level?.intelligence : level) === 10;
  const payload = (view,legal) => ({game,moduleURL,engineURL,view,legal});
  function report(legal, state, reason, begin) {
    const source = reason ?? sourceNames[Atomics.load(state,2)];
    const slot = legal[state && !reason ? Atomics.load(state,1) : 0];
    counters.decisions++;
    counters[source]++;
    return {action:typeof slot === "string" ? slot : slot?.id ?? null,source,budgetMs,
      elapsedMs:Math.round((performance.now()-begin)*100)/100};
  }
  function direct(view,legal,level,begin) {
    const value=baselineBot(view,legal,level);
    const index=legal.findIndex(a=>(typeof a==="string"?a:a.id)===value);
    return report(index>=0?[legal[index]]:legal,null,index>=0?"baseline":"invalid",begin);
  }
  function chooseChampionDetailed(view,legal,level=10) {
    const begin=performance.now();
    if (!legal.length) return report(legal,null,"empty",begin);
    if (!isTop(level)) return direct(view,legal,level,begin);
    const worker=acquire();
    if (!worker) return report(legal,null,"busy",begin);
    let broken=true;
    try {
      const state=start(worker,payload(view,legal));
      if (Atomics.wait(state,0,0,budgetMs)==="timed-out") return report(legal,null,"timeout",begin);
      broken=false;
      return report(legal,state,null,begin);
    } catch { return report(legal,null,"error",begin); }
    finally { release(worker,broken); }
  }
  async function chooseChampionAsync(view,legal,level=10) {
    const begin=performance.now();
    if (!legal.length) return report(legal,null,"empty",begin);
    if (!isTop(level)) return direct(view,legal,level,begin);
    let worker=acquire();
    while (!worker && performance.now()-begin < budgetMs) {
      await delay(Math.min(5,Math.max(1,budgetMs-(performance.now()-begin))));
      if (performance.now()-begin>=budgetMs) break;
      worker=acquire();
    }
    if (!worker) return report(legal,null,"busy",begin);
    let broken=true;
    try {
      const state=start(worker,payload(view,legal));
      const remaining=Math.max(0,budgetMs-(performance.now()-begin));
      const waiter=Atomics.waitAsync(state,0,0,remaining);
      if ((await waiter.value)==="timed-out") return report(legal,null,"timeout",begin);
      broken=false;
      return report(legal,state,null,begin);
    } catch { return report(legal,null,"error",begin); }
    finally { release(worker,broken); }
  }
  return {...engine,baselineBot,chooseChampionAsync,chooseChampionDetailed,
    championStats:()=>({...counters,budgetMs}),
    bot:(view,legal,level)=>isTop(level)?chooseChampionDetailed(view,legal,level).action:baselineBot(view,legal,level)};
}
