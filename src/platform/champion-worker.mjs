import { parentPort } from "node:worker_threads";
import { registerHooks } from "node:module";

const originalLocations = new Map();
registerHooks({resolve(specifier,context,next){
  const origin=originalLocations.get(context.parentURL);
  return next(specifier,origin ? {...context,parentURL:origin} : context);
}});

// Only curated local game modules are sent here by the catalog. Uploaded Bot
// profiles continue to use the declarative strategy interpreter.
parentPort.on("message", async ({ game, moduleURL, engineURL, view, legal, control }) => {
  const state = new Int32Array(control);
  let index = -1, code = 3;
  try {
    // The archived bytes are immutable. Their relative game helpers resolve
    // against the original local game whose rule fingerprint matched at lookup.
    originalLocations.set(moduleURL,new URL("./champion.mjs",engineURL).href);
    const [{ chooseChampion }, { default: engine }] = await Promise.all([import(moduleURL), import(engineURL)]);
    const ids = legal.map(action => typeof action === "string" ? action : action.id);
    let invoked = false, saved;
    const baseline = () => {
      if (!invoked) {
        invoked = true;
        saved = engine.bot(view, legal, 10);
      }
      return saved;
    };
    let result;
    try {
      result = chooseChampion(view, legal, Object.freeze({ game, level:10, baseline }));
      if (result && typeof result.then === "function") {
        result.catch?.(() => {});
        throw new TypeError("champion must choose synchronously");
      }
      index = ids.indexOf(result);
      code = result === null || index >= 0 && invoked && result === saved ? 1 : index >= 0 ? 0 : 2;
    } catch { code = 3; }
    if (index < 0) index = ids.indexOf(baseline());
  } catch { code = 3; }
  Atomics.store(state, 1, Math.max(0,index));
  Atomics.store(state, 2, code);
  Atomics.store(state, 0, 1);
  Atomics.notify(state, 0);
});
