// Track B 真正 AI 算法运行时宿主（支持 JS 沙盒 Worker / WASM 线性内存沙盒 / 本地 stdio JSON-Lines 子进程 / WebSocket 远端 Agent）。
// 所有外部算法严格只接收与人类/内置冠军完全一致的公开 observe(state, seat) + legal 动作列表，支持局内有状态记忆与硬超时强杀。
import { Worker } from 'node:worker_threads';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { createInterface } from 'node:readline';

const MAX_CODE_BYTES = 128 * 1024;
const FORBIDDEN_JS_PATTERNS = [
  /\brequire\s*\(/,
  /\bimport\s*\(/,
  /\bimport\s+.*from\s+['"]node:/,
  /\bprocess\b/,
  /\bchild_process\b/,
  /\bworker_threads\b/,
  /\bglobalThis\.process\b/,
  /\bFunction\s*\(/,
];

const WORKER_HARNESS = `
const { parentPort, workerData } = require('node:worker_threads');
const vm = require('node:vm');

let agent = null;
const safeConsole = { log() {}, warn() {}, error() {} };
const sandbox = Object.create(null);
sandbox.Math = Math;
sandbox.Number = Number;
sandbox.String = String;
sandbox.Boolean = Boolean;
sandbox.Array = Array;
sandbox.Object = Object;
sandbox.Map = Map;
sandbox.Set = Set;
sandbox.JSON = JSON;
sandbox.Date = Date;
sandbox.Int8Array = Int8Array;
sandbox.Uint8Array = Uint8Array;
sandbox.Int32Array = Int32Array;
sandbox.Float32Array = Float32Array;
sandbox.Float64Array = Float64Array;
sandbox.console = safeConsole;
sandbox.Infinity = Infinity;
sandbox.NaN = NaN;
sandbox.isNaN = isNaN;
sandbox.isFinite = isFinite;
sandbox.parseInt = parseInt;
sandbox.parseFloat = parseFloat;

const ctx = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });

try {
  const transformed = String(workerData.code || '')
    .replace(/export\\s+default\\s+function/g, 'function createAgent')
    .replace(/export\\s+function\\s+createAgent/g, 'function createAgent')
    .replace(/export\\s+const\\s+createAgent/g, 'const createAgent')
    .replace(/export\\s+\\{[^}]*\\};?/g, '');
  const script = new vm.Script(
    transformed + '\\n;typeof createAgent === "function" ? createAgent : null;',
    { filename: 'track-b-agent.js' },
  );
  const factory = script.runInContext(ctx, { timeout: Math.max(50, workerData.initTimeoutMs || 300) });
  if (typeof factory !== 'function') {
    throw new Error('算法代码必须导出或定义 createAgent(config) 工厂函数');
  }
  agent = factory(workerData.config || {});
  if (!agent || (typeof agent.act !== 'function' && typeof agent.decide !== 'function')) {
    throw new Error('createAgent(config) 必须返回包含 act(obs, legal, meta) 或 decide(obs, meta) 的对象');
  }
  parentPort.postMessage({ type: 'ready' });
} catch (err) {
  parentPort.postMessage({ type: 'error', error: err && err.message ? err.message : String(err) });
}

parentPort.on('message', async (msg) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'close') {
    try { if (agent && typeof agent.destroy === 'function') agent.destroy(); } catch {}
    process.exit(0);
  }
  if (msg.type === 'act') {
    try {
      const fn = typeof agent.act === 'function' ? agent.act : agent.decide;
      const out = await fn.call(agent, msg.obs, msg.legal, msg.meta || {});
      parentPort.postMessage({ type: 'result', id: msg.id, value: out });
    } catch (err) {
      parentPort.postMessage({ type: 'result', id: msg.id, error: err && err.message ? err.message : String(err) });
    }
  }
});
`;

export function validateJsAgentSource(code) {
  if (typeof code !== 'string' || !code.trim()) {
    throw new Error('算法源码不能为空');
  }
  if (Buffer.byteLength(code, 'utf8') > MAX_CODE_BYTES) {
    throw new Error(`算法源码不能超过 ${MAX_CODE_BYTES / 1024} KiB`);
  }
  for (const re of FORBIDDEN_JS_PATTERNS) {
    if (re.test(code)) {
      throw new Error(`沙盒安全校验拒绝受限语法：${re.source}`);
    }
  }
  return createHash('sha256').update(code).digest('hex').slice(0, 16);
}

/**
 * 1. JS 沙盒 Worker 实例：独立线程 + 内存上限 + vm 上下文隔离 + 局内有状态记忆 + 硬超时终止。
 */
export async function createJsWorkerAgent({ code, config = {}, maxMemoryMb = 128, initTimeoutMs = 400 } = {}) {
  const hash = validateJsAgentSource(code);
  let worker = null;
  let seq = 0;
  const pending = new Map();
  let dead = false;
  const stats = { calls: 0, timeouts: 0, errors: 0, totalMs: 0, maxMs: 0 };

  function spawnWorker() {
    return new Promise((resolve, reject) => {
      const w = new Worker(WORKER_HARNESS, {
        eval: true,
        workerData: { code, config, initTimeoutMs },
        env: {},
        resourceLimits: {
          maxOldGenerationSizeMb: Math.max(16, Math.min(256, maxMemoryMb)),
          maxYoungGenerationSizeMb: 32,
        },
      });
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          w.terminate().catch(() => {});
          reject(new Error(`算法初始化超时（>${initTimeoutMs}ms）`));
        }
      }, initTimeoutMs + 150);

      w.on('message', (msg) => {
        if (!settled && (msg.type === 'ready' || msg.type === 'error')) {
          settled = true;
          clearTimeout(timer);
          if (msg.type === 'ready') resolve(w);
          else {
            w.terminate().catch(() => {});
            reject(new Error(msg.error || '算法初始化失败'));
          }
          return;
        }
        if (msg.type === 'result' && pending.has(msg.id)) {
          const p = pending.get(msg.id);
          pending.delete(msg.id);
          clearTimeout(p.timer);
          if (msg.error) p.reject(new Error(msg.error));
          else p.resolve(msg.value);
        }
      });
      w.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
        for (const p of pending.values()) {
          clearTimeout(p.timer);
          p.reject(err);
        }
        pending.clear();
      });
      w.on('exit', () => {
        for (const p of pending.values()) {
          clearTimeout(p.timer);
          p.reject(new Error('Agent worker exited'));
        }
        pending.clear();
      });
    });
  }

  worker = await spawnWorker();

  async function call(obs, legal, meta = {}, timeoutMs = 100) {
    if (dead) return { ok: false, reason: 'destroyed', value: null, ms: 0 };
    const t0 = performance.now();
    stats.calls += 1;
    const id = ++seq;
    try {
      const value = await new Promise((resolve, reject) => {
        const timer = setTimeout(async () => {
          pending.delete(id);
          stats.timeouts += 1;
          // 硬超时：直接终止失控线程并重启干净实例
          try { await worker.terminate(); } catch { /* 忽略 */ }
          worker = null;
          reject(new Error(`TIMEOUT>${timeoutMs}ms`));
        }, timeoutMs);
        pending.set(id, { resolve, reject, timer });
        worker.postMessage({ type: 'act', id, obs, legal, meta });
      });
      const ms = performance.now() - t0;
      stats.totalMs += ms;
      if (ms > stats.maxMs) stats.maxMs = ms;
      return { ok: true, value, ms };
    } catch (err) {
      const ms = performance.now() - t0;
      const isTimeout = err && String(err.message).startsWith('TIMEOUT');
      if (!isTimeout) stats.errors += 1;
      if (!worker && !dead) {
        try { worker = await spawnWorker(); } catch { dead = true; }
      }
      return { ok: false, timeout: isTimeout, error: err?.message || String(err), value: null, ms };
    }
  }

  async function destroy() {
    dead = true;
    for (const p of pending.values()) clearTimeout(p.timer);
    pending.clear();
    if (worker) {
      try { await worker.terminate(); } catch { /* 忽略 */ }
      worker = null;
    }
  }

  return {
    kind: 'js-worker',
    hash,
    stats,
    act: (obs, legal, meta, timeoutMs = 100) => call(obs, legal, meta, timeoutMs),
    decide: async (obs, meta = {}, timeoutMs = 12) => {
      const r = await call(obs, [], meta, timeoutMs);
      return r.ok ? r.value : null;
    },
    destroy,
  };
}

/**
 * 2. WASM 沙盒运行时：零主机 I/O 导入 + 严格线性内存上限（16 MiB），调用导出的 choose_action(numLegal, seed)。
 */
export async function createWasmAgent({ wasmBytes, maxPages = 256 } = {}) {
  const bytes = wasmBytes instanceof Uint8Array
    ? wasmBytes
    : Buffer.from(String(wasmBytes || ''), 'base64');
  if (!bytes.byteLength || bytes.byteLength > 2 * 1024 * 1024) {
    throw new Error('WASM 字节码大小无效（需在 1B ~ 2MiB 之间）');
  }
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  const memory = new WebAssembly.Memory({ initial: 1, maximum: Math.min(256, maxPages) });
  const compiled = await WebAssembly.compile(bytes);
  const imports = WebAssembly.Module.imports(compiled);
  for (const imp of imports) {
    if (imp.module !== 'env' || !['memory', 'log_i32'].includes(imp.name)) {
      throw new Error(`WASM 沙盒拒绝未授权导入：${imp.module}.${imp.name}`);
    }
  }
  const instance = await WebAssembly.instantiate(compiled, {
    env: { memory, log_i32() {} },
  });
  const fn = instance.exports.choose_action || instance.exports.act;
  if (typeof fn !== 'function') {
    throw new Error('WASM 模块必须导出 choose_action(legalCount, turnOrSeed) 函数');
  }
  const stats = { calls: 0, timeouts: 0, errors: 0, totalMs: 0, maxMs: 0 };

  return {
    kind: 'wasm',
    hash,
    stats,
    async act(obs, legal = [], meta = {}) {
      const t0 = performance.now();
      stats.calls += 1;
      try {
        const idx = Number(fn(legal.length, Number(meta.tick ?? meta.turn ?? obs?.turn ?? 0) | 0));
        const ms = performance.now() - t0;
        stats.totalMs += ms;
        if (ms > stats.maxMs) stats.maxMs = ms;
        if (!legal.length) return { ok: true, value: null, ms };
        const chosen = legal[Math.abs(idx | 0) % legal.length];
        return { ok: true, value: typeof chosen === 'string' ? chosen : chosen.id, ms };
      } catch (err) {
        stats.errors += 1;
        return { ok: false, error: err?.message || String(err), value: null, ms: performance.now() - t0 };
      }
    },
    async destroy() {},
  };
}

/**
 * 3. 本地子进程 stdio JSON-Lines 协议（支持 Python / C++ / Rust / Go / Java 任意语言算法）。
 */
export async function createStdioAgent({ command, args = [], cwd = process.cwd(), initTimeoutMs = 1500, config = {} } = {}) {
  if (typeof command !== 'string' || !command.trim()) {
    throw new Error('stdio 算法必须提供可执行命令（如 python 或可执行文件路径）');
  }
  const child = spawn(command, args, {
    cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { PATH: process.env.PATH || '', SYSTEMROOT: process.env.SYSTEMROOT || '', PYTHONIOENCODING: 'utf-8' },
  });

  const rl = createInterface({ input: child.stdout });
  const waiters = [];
  let closed = false;
  let stderrTail = '';
  const stats = { calls: 0, timeouts: 0, errors: 0, totalMs: 0, maxMs: 0 };

  child.stderr.on('data', (d) => { stderrTail = (stderrTail + d.toString('utf8')).slice(-500); });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const w = waiters.shift();
    if (w) {
      clearTimeout(w.timer);
      try { w.resolve(JSON.parse(trimmed)); }
      catch (e) { w.reject(new Error(`stdio 返回非法 JSON：${trimmed.slice(0, 120)}`)); }
    }
  });
  child.on('exit', () => {
    closed = true;
    while (waiters.length) {
      const w = waiters.shift();
      clearTimeout(w.timer);
      w.reject(new Error(`stdio 子进程意外退出${stderrTail ? `：${stderrTail}` : ''}`));
    }
  });

  function sendAndWait(payload, timeoutMs) {
    if (closed) return Promise.reject(new Error('stdio 子进程已关闭'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = waiters.findIndex((x) => x.resolve === resolve);
        if (idx >= 0) waiters.splice(idx, 1);
        stats.timeouts += 1;
        reject(new Error(`TIMEOUT>${timeoutMs}ms`));
      }, timeoutMs);
      waiters.push({ resolve, reject, timer });
      child.stdin.write(JSON.stringify(payload) + '\n');
    });
  }

  // 发送初始化握手
  const initResp = await sendAndWait({ type: 'init', config }, initTimeoutMs);
  const hash = createHash('sha256').update(JSON.stringify([command, args, initResp?.name || ''])).digest('hex').slice(0, 16);

  async function call(obs, legal = [], meta = {}, timeoutMs = 150) {
    const t0 = performance.now();
    stats.calls += 1;
    try {
      const resp = await sendAndWait({ type: 'act', obs, legal, meta }, timeoutMs);
      const ms = performance.now() - t0;
      stats.totalMs += ms;
      if (ms > stats.maxMs) stats.maxMs = ms;
      const val = resp && typeof resp === 'object' ? (resp.action ?? resp.input ?? resp.value ?? null) : resp;
      return { ok: true, value: val, ms };
    } catch (err) {
      const ms = performance.now() - t0;
      const isTimeout = err && String(err.message).startsWith('TIMEOUT');
      if (!isTimeout) stats.errors += 1;
      return { ok: false, timeout: isTimeout, error: err?.message || String(err), value: null, ms };
    }
  }

  async function destroy() {
    closed = true;
    try { child.stdin.write(JSON.stringify({ type: 'close' }) + '\n'); } catch { /* 忽略 */ }
    rl.close();
    try { child.kill(); } catch { /* 忽略 */ }
  }

  return {
    kind: 'stdio',
    hash,
    name: initResp?.name || command,
    stats,
    act: (obs, legal, meta, timeoutMs = 150) => call(obs, legal, meta, timeoutMs),
    decide: async (obs, meta = {}, timeoutMs = 20) => {
      const r = await call(obs, [], meta, timeoutMs);
      return r.ok ? r.value : null;
    },
    destroy,
  };
}

/**
 * 4. WebSocket 远端 Agent 桥接适配器（将任意支持 JSON-Lines 的 WS 端点包装为统一 Track B Agent）。
 */
export async function createWsRemoteAgent({ url, connectTimeoutMs = 1500, config = {} } = {}) {
  if (typeof url !== 'string' || !/^wss?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])/i.test(url)) {
    throw new Error('远端 WebSocket Agent 目前仅允许连接本机地址（ws://127.0.0.1 或 ws://localhost）');
  }
  const ws = new WebSocket(url);
  const stats = { calls: 0, timeouts: 0, errors: 0, totalMs: 0, maxMs: 0 };
  const pending = new Map();
  let seq = 0;

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WS Agent 连接超时')), connectTimeoutMs);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('WS Agent 连接失败')); }, { once: true });
  });

  ws.addEventListener('message', (ev) => {
    let msg;
    try { msg = JSON.parse(String(ev.data)); } catch { return; }
    if (msg && msg.id != null && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      clearTimeout(p.timer);
      p.resolve(msg.action ?? msg.input ?? msg.value ?? null);
    }
  });
  ws.send(JSON.stringify({ type: 'init', config }));

  async function call(obs, legal = [], meta = {}, timeoutMs = 120) {
    const t0 = performance.now();
    stats.calls += 1;
    const id = ++seq;
    try {
      const value = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          stats.timeouts += 1;
          reject(new Error(`TIMEOUT>${timeoutMs}ms`));
        }, timeoutMs);
        pending.set(id, { resolve, reject, timer });
        ws.send(JSON.stringify({ type: 'act', id, obs, legal, meta }));
      });
      const ms = performance.now() - t0;
      stats.totalMs += ms;
      if (ms > stats.maxMs) stats.maxMs = ms;
      return { ok: true, value, ms };
    } catch (err) {
      const ms = performance.now() - t0;
      const isTimeout = err && String(err.message).startsWith('TIMEOUT');
      if (!isTimeout) stats.errors += 1;
      return { ok: false, timeout: isTimeout, error: err?.message || String(err), value: null, ms };
    }
  }

  return {
    kind: 'ws-remote',
    hash: createHash('sha256').update(url).digest('hex').slice(0, 16),
    stats,
    act: (obs, legal, meta, timeoutMs = 120) => call(obs, legal, meta, timeoutMs),
    decide: async (obs, meta = {}, timeoutMs = 20) => {
      const r = await call(obs, [], meta, timeoutMs);
      return r.ok ? r.value : null;
    },
    async destroy() { try { ws.close(); } catch { /* 忽略 */ } },
  };
}

/**
 * 内存注册表与统一对抗赛运行器：让 Track B 算法直接与官方 L10 冠军同场公平对决。
 */
export function createAgentRegistry() {
  const agents = new Map();

  return {
    list() {
      return [...agents.values()].map(({ code, wasmBytes, ...pub }) => pub);
    },
    get(id) {
      return agents.get(id) || null;
    },
    async register(spec) {
      const id = randomUUID();
      const name = String(spec.name || '未命名算法').trim().slice(0, 64);
      const kind = spec.kind || 'js-worker';
      const game = String(spec.game || 'any');
      let hash;
      if (kind === 'js-worker') {
        hash = validateJsAgentSource(spec.code);
        // 沙盒自检：实例化并跑一次空动作测试，确保代码语法与接口合规
        const probe = await createJsWorkerAgent({ code: spec.code, config: { game, seat: 0, seats: 2 } });
        try {
          await probe.act({ turn: 0 }, [{ id: 'probe', label: 'probe' }], { game, seat: 0 }, 200);
        } finally {
          await probe.destroy();
        }
      } else if (kind === 'wasm') {
        const probe = await createWasmAgent({ wasmBytes: spec.wasmBytes });
        hash = probe.hash;
        await probe.destroy();
      } else {
        throw new Error(`注册表在线验证支持 js-worker / wasm，本地 stdio 请通过 CLI 或本机参数传入`);
      }
      const entry = {
        id,
        name,
        kind,
        game,
        hash,
        verifiedRuntime: true,
        createdAt: new Date().toISOString(),
        code: spec.code || null,
        wasmBytes: spec.wasmBytes || null,
      };
      agents.set(id, entry);
      const { code: _c, wasmBytes: _w, ...pub } = entry;
      return pub;
    },
    async instantiate(idOrSpec, config = {}) {
      const spec = typeof idOrSpec === 'string' ? agents.get(idOrSpec) : idOrSpec;
      if (!spec) throw new Error('未找到指定的 Track B 算法');
      if (spec.kind === 'js-worker') return createJsWorkerAgent({ code: spec.code, config });
      if (spec.kind === 'wasm') return createWasmAgent({ wasmBytes: spec.wasmBytes });
      if (spec.kind === 'stdio') return createStdioAgent({ ...spec, config });
      if (spec.kind === 'ws-remote') return createWsRemoteAgent({ ...spec, config });
      throw new Error(`不支持的算法类型：${spec.kind}`);
    },
  };
}
