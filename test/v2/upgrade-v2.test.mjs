// 百局会所 V2 全维度自动化验收测试（Wave 0 ~ Wave 3 全覆盖）
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createArenaServer } from '../../src/server/index.mjs';
import { RealtimeSession, replayDeterministic } from '../../src/realtime/session.mjs';
import { realtimeTanksEngine } from '../../src/games/tanks/realtime.mjs';
import { realtimeTetrisEngine } from '../../src/games/tetris/realtime.mjs';
import { parseBotProfileV2, botRuleBudget, chooseBotAction } from '../../src/platform/bot.mjs';
import { createJsWorkerAgent, createWasmAgent, createStdioAgent } from '../../src/runtime/agent-host.mjs';
import { computeGlicko2, computeOpenSkill } from '../../src/league/metrics.mjs';
import { OPENING_BOOKS, createDuplicateSchedule, runHeadlessBatch } from '../../src/league/fairness.mjs';
import { previewLocalArrangement } from '../../public/js/render/chinese-poker.mjs';
import holdemPlugin from '../../src/games/holdem/index.mjs';
import tetrisPlugin from '../../src/games/tetris/index.mjs';
import gomokuPlugin from '../../src/games/gomoku/index.mjs';

const projectRoot = fileURLToPath(new URL('../../', import.meta.url));

test('V2 Wave 0: 实力册 edition.json 存在且包含全部 15 款游戏', () => {
  const editionPath = join(projectRoot, 'public', 'strength', 'edition.json');
  assert.ok(existsSync(editionPath), 'public/strength/edition.json 必须存在');
  const data = JSON.parse(readFileSync(editionPath, 'utf8'));
  assert.equal(data.rows.length, 15, '实力册必须包含全部 15 款游戏');
});

test('V2 Wave 0: 服务端支持悔棋 / 认输 / 预演 API 与公开移动标签', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'arena-v2-w0-'));
  const server = await createArenaServer({ directory: dir });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  try {
    // 验证 strength/edition.json 返回 HTTP 200
    const edRes = await fetch(`${base}/strength/edition.json`);
    assert.equal(edRes.status, 200);

    // 创建五子棋 PVE 对局
    const createRes = await fetch(`${base}/api/matches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ game: 'gomoku', seats: 2, mode: 'pve', humanSeat: 0, level: 3 }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    const auth = { Authorization: `Bearer ${created.token}`, 'Content-Type': 'application/json' };

    // 预演合法动作（只读不推进 sequence）
    const prevRes = await fetch(`${base}/api/matches/${created.id}/preview`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ action: created.legal[0].id }),
    });
    assert.equal(prevRes.status, 200);
    const prevData = await prevRes.json();
    assert.equal(prevData.ok, true);

    // 真人落子 -> Bot 应手 -> 悔棋回到 sequence 0
    const actRes = await fetch(`${base}/api/matches/${created.id}/actions`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ action: created.legal[0].id, sequence: created.sequence, key: 'k1' }),
    });
    const afterHuman = await actRes.json();
    assert.equal(afterHuman.sequence, 1);

    const stepRes = await fetch(`${base}/api/matches/${created.id}/step`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ sequence: afterHuman.sequence, key: 'k2' }),
    });
    const afterBot = await stepRes.json();
    assert.equal(afterBot.sequence, 2);
    // 验证公开历史记录包含对手真实落子标签（不再隐藏为“座位 2 已行动”）
    const botEv = afterBot.history[afterBot.history.length - 1];
    assert.ok(typeof botEv.label === 'string' && botEv.label.length > 0 && !botEv.label.includes('已行动'), `公开棋类应展示对手实际落子标签，实际：${botEv.label}`);

    const undoRes = await fetch(`${base}/api/matches/${created.id}/undo`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ sequence: afterBot.sequence, key: 'k3' }),
    });
    assert.equal(undoRes.status, 200);
    const afterUndo = await undoRes.json();
    assert.equal(afterUndo.sequence, 0, 'PVE 悔棋应同步回退 Bot 应手与真人上一步');

    // 认输 API
    const resignRes = await fetch(`${base}/api/matches/${created.id}/resign`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ sequence: afterUndo.sequence, key: 'k4' }),
    });
    assert.equal(resignRes.status, 200);
    const afterResign = await resignRes.json();
    assert.ok(afterResign.outcome, '认输后应立即终局');
    assert.deepEqual(afterResign.outcome.winners, [1]);
  } finally {
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('V2 Wave 1: 十三水手动摆墩实时相公检测与牌型/加分预览', () => {
  // 合法摆墩：头道高牌 < 中道一对 < 尾道三条
  const valid = previewLocalArrangement({
    front: ['2s', '5h', '8d'],
    middle: ['9s', '9h', '3c', '6d', 'Ts'],
    back: ['As', 'Ah', 'Ad', 'Kc', 'Qh'],
  });
  assert.equal(valid.foul, false);
  assert.ok(valid.lanes.back.label.includes('三条'));

  // 相公摆墩：头道三条 A > 尾道高牌
  const foul = previewLocalArrangement({
    front: ['As', 'Ah', 'Ad'],
    middle: ['9s', '9h', '3c', '6d', 'Ts'],
    back: ['2c', '4d', '7h', '8s', 'Jc'],
  });
  assert.equal(foul.foul, true);
  assert.ok(foul.foulReason.length > 0);
});

test('V2 Wave 1: 德州 L5 Bot 翻前不陷入无限最小反加注死循环', () => {
  let seed = 42;
  const rng = {
    next() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; },
    int(n) { return Math.floor(this.next() * n); },
    shuffle(a) { const o = [...a]; for (let i = o.length - 1; i > 0; i--) { const j = this.int(i + 1); [o[i], o[j]] = [o[j], o[i]]; } return o; },
  };
  for (let hand = 0; hand < 12; hand++) {
    let st = holdemPlugin.create({ seats: 4, rng, options: { startingStack: 1000, smallBlind: 5, bigBlind: 10 } });
    let preflopRaises = 0;
    let steps = 0;
    while (!holdemPlugin.outcome(st) && steps < 120) {
      const seat = holdemPlugin.actors(st)[0];
      const view = holdemPlugin.observe(st, seat);
      const legal = holdemPlugin.legal(st, seat);
      const act = holdemPlugin.bot(view, legal, 5);
      if (view.street === 'preflop' && String(act).startsWith('raise')) preflopRaises += 1;
      st = holdemPlugin.apply(st, seat, act);
      steps += 1;
    }
    assert.ok(holdemPlugin.outcome(st), '每手德州应在合理步数内完成');
    assert.ok(preflopRaises <= 8, `翻前加注次数应受控，实际 ${preflopRaises}`);
  }
});

test('V2 Wave 2: 俄罗斯方块 evaluate() 严禁推荐 pause 为最优动作', () => {
  let seed = 7;
  const rng = {
    next() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; },
    int(n) { return Math.floor(this.next() * n); },
    shuffle(a) { const o = [...a]; for (let i = o.length - 1; i > 0; i--) { const j = this.int(i + 1); [o[i], o[j]] = [o[j], o[i]]; } return o; },
  };
  const st = tetrisPlugin.create({ seats: 1, rng, options: { mode: 'pve-score', maxPieces: 15 } });
  const view = tetrisPlugin.observe(st, 0);
  const legal = tetrisPlugin.legal(st, 0);
  const ev = tetrisPlugin.evaluate(view, legal, 64);
  assert.notEqual(ev.bestAction, 'pause');
  const otherVals = Object.entries(ev.values).filter(([k]) => k !== 'pause').map(([, v]) => v);
  assert.ok(ev.values.pause < Math.min(...otherVals), 'pause 分数应严格低于所有竞技动作');
});

test('V2 Wave 2: 原生 WebSocket 60Hz 实时坦克通道 + 连续移动/跳弹/草丛隐身/非阻塞 AI/确定性回放', async () => {
  // 1. 确定性物理与草丛隐身测试
  const st = realtimeTanksEngine.create({ seats: 2, seed: 123, options: { map: 'mist' } });
  // 将 1 号位放入草丛，验证 0 号位看不到其坐标
  const bushIdx = st.grid.indexOf('bush');
  assert.ok(bushIdx >= 0);
  const bCol = bushIdx % 20;
  const bRow = Math.floor(bushIdx / 20);
  st.tanks[1].x = (bCol + 0.5) * 60;
  st.tanks[1].y = (bRow + 0.5) * 60;
  st.tanks[0].x = 120;
  st.tanks[0].y = 120;
  realtimeTanksEngine.step(st, [{ moveX: 0, moveY: 0, turretAngle: 0, fire: false }, { moveX: 0, moveY: 0, turretAngle: 0, fire: false }], 1 / 60);
  const obs0 = realtimeTanksEngine.observe(st, 0);
  const enemyView = obs0.tanks.find((t) => t.seat === 1);
  assert.equal(enemyView.stealthed, true, '草丛内未开火敌方必须隐身');
  assert.equal(enemyView.x, undefined, '隐身坦克严禁泄露坐标');

  // 2. 非阻塞实时 AI 压测：注入 150ms 慢 AI，世界必须在 60Hz 下流畅推进而非冻结
  const slowAi = {
    async decide() {
      await new Promise((r) => setTimeout(r, 150));
      return { moveX: 1, moveY: 0, turretAngle: 0, fire: false, dash: false };
    },
  };
  const liveSession = new RealtimeSession({
    engine: realtimeTanksEngine,
    seats: 2,
    mode: 'bots',
    seed: 99,
    aiControllers: { 0: slowAi, 1: realtimeTanksEngine.createAiController({ seat: 1, level: 3 }) },
    clock: 'realtime',
  });
  liveSession.start();
  await new Promise((r) => setTimeout(r, 320));
  liveSession.close();
  assert.ok(liveSession.state.tick >= 10, `慢 AI 不得阻塞 60Hz 世界推进（实际推进 ${liveSession.state.tick} 帧）`);
  assert.ok(liveSession.metricsSummary()[0].lateFrames > 0, '慢 AI 应记录迟到帧并用 ZOH 保持世界连续');

  // 3. 预算离线模式 + 确定性回放校验
  const headless = new RealtimeSession({
    engine: realtimeTanksEngine,
    seats: 4,
    mode: 'bots',
    seed: 2026,
    options: { map: 'ricochet', maxTime: 25 },
    clock: 'budgeted-headless',
  });
  const run = await headless.runHeadless({ maxTicks: 60 * 25, budgetMs: 8 });
  assert.ok(run.ticks > 60);
  const replayed = replayDeterministic(realtimeTanksEngine, run.replay);
  assert.equal(replayed.matched, true, '仅凭种子与稀疏关键帧回放的 replayHash 必须 100% 匹配');

  // 4. 真实 HTTP + 原生 RFC 6455 WebSocket 联调
  const dir = mkdtempSync(join(tmpdir(), 'arena-v2-ws-'));
  const server = await createArenaServer({ directory: dir });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const createRes = await fetch(`http://127.0.0.1:${port}/api/realtime/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ game: 'tanks', mode: 'pve', seats: 4, options: { map: 'bastion' } }),
    });
    assert.equal(createRes.status, 201);
    const room = await createRes.json();
    const ws = new WebSocket(`ws://127.0.0.1:${port}${room.wsPath}`);
    const msgs = [];
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('WS timeout')), 3000);
      ws.addEventListener('open', () => {
        ws.send(JSON.stringify({ type: 'input', moveX: 0.7, moveY: 0.7, turretAngle: 0.5, fire: true, dash: true }));
      });
      ws.addEventListener('message', (ev) => {
        msgs.push(JSON.parse(String(ev.data)));
        if (msgs.length >= 4) { clearTimeout(t); resolve(); }
      });
      ws.addEventListener('error', reject);
    });
    ws.close();
    assert.ok(msgs.length >= 4);
    assert.ok(msgs[msgs.length - 1].tick > msgs[0].tick, 'WebSocket 持续推送推进中的 60Hz 状态');
  } finally {
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('V2 Wave 2: 60Hz 实时俄罗斯方块 V2（重力、Hold、双人垃圾行对战、确定性回放）', async () => {
  const session = new RealtimeSession({
    engine: realtimeTetrisEngine,
    seats: 2,
    mode: 'bots',
    seed: 777,
    options: { tetrisMode: 'vs' },
    clock: 'budgeted-headless',
  });
  // 测试 Hold 命令
  const beforeType = session.state.players[0].active.type;
  session.submitInput(0, { action: 'hold' });
  session.stepOneTick();
  assert.equal(session.state.players[0].hold, beforeType, 'Hold 应暂存当前方块');

  const run = await session.runHeadless({ maxTicks: 60 * 10, budgetMs: 8 });
  assert.ok(run.ticks > 10 && (run.ticks === 600 || Boolean(run.outcome)));
  const rep = replayDeterministic(realtimeTetrisEngine, run.replay);
  assert.equal(rep.matched, true, '实时俄罗斯方块回放哈希必须 100% 确定性匹配');
});

test('V2 Wave 3: Track A v2 支持 OR/NOT 且不静默截断规则', () => {
  const rules = Array.from({ length: 70 }, (_, i) => ({
    when: i === 69
      ? { any: [{ signal: 'threat', op: 'gte', value: 1 }, { not: { signal: 'safe', op: 'eq', value: 1 } }] }
      : { signal: 'never', op: 'eq', value: 999 },
    action: i === 69 ? 'fire' : 'wait',
  }));
  const profile = parseBotProfileV2(JSON.stringify({
    version: 2,
    name: 'v2完整规则',
    game: 'tanks',
    intelligence: 2,
    fallback: 'wait',
    rules,
  }), { game: 'tanks', signals: ['threat', 'safe', 'never'], actions: ['fire', 'wait'] });
  assert.equal(botRuleBudget(profile), 70, 'v2 严禁按 intelligence 截断用户规则');
  assert.equal(chooseBotAction(profile, { threat: 0, safe: 0, never: 0 }, ['wait', 'fire']), 'fire');
});

test('V2 Wave 3: Track B 沙盒运行时（JS Worker 有状态+超时强杀 / WASM / Python stdio 真实执行）', async () => {
  // 1. JS Worker 有状态记忆 + 安全拦截 + 超时强杀
  await assert.rejects(() => createJsWorkerAgent({ code: 'const fs = require("fs");' }), /沙盒安全校验/);

  const jsAgent = await createJsWorkerAgent({
    code: `export function createAgent() { let calls = 0; return { act(obs, legal) { calls++; return legal[calls % legal.length].id; } }; }`,
  });
  try {
    const r1 = await jsAgent.act({}, [{ id: 'a' }, { id: 'b' }]);
    const r2 = await jsAgent.act({}, [{ id: 'a' }, { id: 'b' }]);
    assert.equal(r1.ok, true);
    assert.equal(r1.value, 'b');
    assert.equal(r2.value, 'a', '同一局内应保留有状态记忆');
  } finally {
    await jsAgent.destroy();
  }

  const hangAgent = await createJsWorkerAgent({
    code: `export function createAgent() { return { act() { while (true) {} } }; }`,
  });
  try {
    const timed = await hangAgent.act({}, [{ id: 'a' }], {}, 60);
    assert.equal(timed.ok, false);
    assert.equal(timed.timeout, true, '死循环算法必须在硬超时内被强杀隔离');
  } finally {
    await hangAgent.destroy();
  }

  // 2. WASM 线性内存沙盒（最小有效 WASM 二进制：export func choose_action(n: i32, t: i32) -> i32 { return t }）
  const minimalWasm = new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    0x01, 0x07, 0x01, 0x60, 0x02, 0x7f, 0x7f, 0x01, 0x7f,
    0x03, 0x02, 0x01, 0x00,
    0x07, 0x11, 0x01, 0x0d, 0x63, 0x68, 0x6f, 0x6f, 0x73, 0x65, 0x5f, 0x61, 0x63, 0x74, 0x69, 0x6f, 0x6e, 0x00, 0x00,
    0x0a, 0x06, 0x01, 0x04, 0x00, 0x20, 0x01, 0x0b,
  ]);
  const wasmAgent = await createWasmAgent({ wasmBytes: minimalWasm });
  const wRes = await wasmAgent.act({}, [{ id: 'm0' }, { id: 'm1' }, { id: 'm2' }], { turn: 2 });
  assert.equal(wRes.ok, true);
  assert.equal(wRes.value, 'm2');
  await wasmAgent.destroy();

  // 3. 真实 Python 3 stdio JSON-Lines 子进程 Agent（回合制 + 60Hz 实时坦克）
  const pyPath = join(projectRoot, 'examples', 'agents', 'python_agent.py');
  const pyAgent = await createStdioAgent({ command: 'python', args: [pyPath], config: { seat: 0 } });
  try {
    const turnMove = await pyAgent.act({ board: [] }, [{ id: '0,0' }, { id: '7,7' }, { id: '14,14' }]);
    assert.equal(turnMove.ok, true);
    assert.equal(turnMove.value, '7,7', 'Python stdio Agent 应准确选出中心落点');

    const tankObs = realtimeTanksEngine.observe(realtimeTanksEngine.create({ seats: 2, seed: 5 }), 0);
    const tankMove = await pyAgent.decide(tankObs, { tick: 1 }, 200);
    assert.ok(tankMove && typeof tankMove.turretAngle === 'number', 'Python stdio Agent 应支持实时坦克连续控制向量');
  } finally {
    await pyAgent.destroy();
  }
});

test('V2 Wave 3: Glicko-2 / OpenSkill 评级 + 开局库 + 复式发牌 + Track B 在线对抗接口', async () => {
  // Glicko-2：强手连胜评分显著高于弱手且 RD 收敛
  const g2 = computeGlicko2([
    { a: 'alpha', b: 'beta', scoreA: 1 },
    { a: 'alpha', b: 'beta', scoreA: 1 },
    { a: 'alpha', b: 'beta', scoreA: 1 },
    { a: 'alpha', b: 'gamma', scoreA: 1 },
  ]);
  assert.ok(g2.get('alpha').rating > g2.get('beta').rating + 120);
  assert.ok(g2.get('alpha').rd < 350);

  // OpenSkill：四人桌稳定名次拉开 rating
  const os = computeOpenSkill([
    [{ id: 'p1', score: 100 }, { id: 'p2', score: 40 }, { id: 'p3', score: -40 }, { id: 'p4', score: -100 }],
    [{ id: 'p1', score: 90 }, { id: 'p2', score: 30 }, { id: 'p3', score: -30 }, { id: 'p4', score: -90 }],
  ]);
  assert.ok(os.get('p1').rating > os.get('p4').rating);

  // 平衡开局库与复式排班
  assert.ok(OPENING_BOOKS.gomoku.length >= 6);
  assert.ok(OPENING_BOOKS.chess.length >= 6);
  const dup = createDuplicateSchedule(['A', 'B', 'C', 'D'], { baseSeed: 500, deals: 2 });
  assert.equal(dup.length, 8);
  assert.equal(dup[0].seed, dup[1].seed);
  assert.notEqual(dup[0].lineup[0], dup[1].lineup[0]);

  // 零磁盘批量跑局 + 真实 HTTP /api/agents/register & /api/agents/arena-match
  const batch = await runHeadlessBatch({
    adapter: gomokuPlugin,
    entrants: [
      { id: 'bot-l3', name: 'L3', kind: 'builtin', level: 3 },
      { id: 'bot-l1', name: 'L1', kind: 'builtin', level: 1 },
    ],
    matches: 2,
    openingBook: true,
    duplicate: true,
    maxSteps: 60,
  });
  assert.equal(batch.matchesPlayed, 2);
  assert.equal(batch.openingBookUsed, true);
  assert.equal(batch.standings.length, 2);

  const dir = mkdtempSync(join(tmpdir(), 'arena-v2-agents-'));
  const server = await createArenaServer({ directory: dir });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const code = readFileSync(join(projectRoot, 'examples', 'agents', 'js_tanks_intercept.mjs'), 'utf8');
    const regRes = await fetch(`${base}/api/agents/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Intercept V2', kind: 'js-worker', game: 'tanks', code }),
    });
    assert.equal(regRes.status, 201);
    const reg = await regRes.json();
    assert.equal(reg.verifiedRuntime, true);

    const matchRes = await fetch(`${base}/api/agents/arena-match`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ game: 'tanks', agentId: reg.id, realtime: true, seats: 2, matches: 1, opponentLevel: 3 }),
    });
    assert.equal(matchRes.status, 200);
    const report = await matchRes.json();
    assert.equal(report.matchesPlayed, 1);
    assert.equal(report.standings.length, 2);
  } finally {
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
});
