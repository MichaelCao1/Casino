// 确定性 60 Hz 固定步长实时仿真会话与房间管理器（支持非阻塞实时 AI 与预算离线模式）。
import { randomBytes, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';

export const FIXED_HZ = 60;
export const FIXED_DT = 1 / FIXED_HZ;

function inputChanged(prev, next) {
  if (!prev) return true;
  const keys = Object.keys(next);
  if (keys.length !== Object.keys(prev).length) return true;
  for (const k of keys) {
    const a = prev[k];
    const b = next[k];
    if (typeof a === 'number' && typeof b === 'number') {
      if (Math.abs(a - b) > 1e-4) return true;
    } else if (a !== b) return true;
  }
  return false;
}

export class RealtimeSession {
  constructor({
    id = randomUUID(),
    engine,
    seats = 4,
    mode = 'pve',
    seed = Math.floor(Math.random() * 0x7fffffff),
    options = {},
    mySeat = 0,
    botLevel = 3,
    aiControllers = null,
    decisionStride = 3,
    broadcastStride = 2,
    clock = 'realtime',
  }) {
    this.id = id;
    this.engine = engine;
    this.game = engine.id;
    this.seats = seats;
    this.mode = mode;
    this.seed = seed;
    this.options = { ...options };
    this.mySeat = mode === 'bots' ? null : mySeat;
    this.botLevel = botLevel;
    this.decisionStride = Math.max(1, decisionStride);
    this.broadcastStride = Math.max(1, broadcastStride);
    this.clock = clock;

    this.seatTokens = Array.from({ length: seats }, () => randomBytes(16).toString('hex'));
    this.spectatorToken = randomBytes(16).toString('hex');

    this.state = engine.create({ seats, seed, options: this.options, mode });
    this.paused = false;
    this.closed = false;
    this.startedAt = Date.now();
    this.lastActivityAt = Date.now();

    // 持续输入槽 (ZOH) 与离散命令队列
    this.heldInputs = Array.from({ length: seats }, () => engine.defaultInput ? engine.defaultInput() : {});
    this.commandQueues = Array.from({ length: seats }, () => []);
    this.lastRecordedInput = Array.from({ length: seats }, () => null);
    this.keyframes = [];

    // 非阻塞 AI 调度状态与实时性能指标
    this.aiControllers = new Map();
    for (let s = 0; s < seats; s++) {
      if (aiControllers && aiControllers[s]) {
        this.aiControllers.set(s, aiControllers[s]);
      } else if (mode === 'bots' || (mode === 'pve' && s !== this.mySeat)) {
        if (typeof engine.createAiController === 'function') {
          this.aiControllers.set(s, engine.createAiController({ seat: s, level: botLevel, options: this.options }));
        }
      }
    }
    this.aiInFlight = Array.from({ length: seats }, () => false);
    this.aiMetrics = Array.from({ length: seats }, (_, s) => ({
      seat: s,
      isAi: this.aiControllers.has(s),
      decisions: 0,
      lateFrames: 0,
      timeouts: 0,
      totalMs: 0,
      maxMs: 0,
    }));

    this.clients = new Set(); // { conn, seat }
    this._timer = null;
    this._lastWallMs = 0;
    this._accumSec = 0;
  }

  tokenRole(token) {
    if (!token) return null;
    if (token === this.spectatorToken) return { role: 'spectator', seat: null };
    const idx = this.seatTokens.indexOf(token);
    if (idx >= 0) return { role: 'player', seat: idx };
    return null;
  }

  primaryToken() {
    return this.mySeat != null ? this.seatTokens[this.mySeat] : this.spectatorToken;
  }

  start() {
    if (this.closed || this._timer || this.clock !== 'realtime') return;
    this._lastWallMs = performance.now();
    this._accumSec = 0;
    this._timer = setInterval(() => this._onWallTick(), 16);
    this._timer.unref?.();
  }

  stop() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }

  close() {
    this.closed = true;
    this.stop();
    for (const c of [...this.clients]) c.conn.close(1000, 'room closed');
    this.clients.clear();
  }

  attachClient(conn, seat) {
    const entry = { conn, seat };
    this.clients.add(entry);
    this.lastActivityAt = Date.now();
    conn.sendJson({ type: 'state', ...this.observe(seat) });

    conn.on('message', (text) => {
      this.lastActivityAt = Date.now();
      let msg;
      try { msg = JSON.parse(text); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'input' && seat != null) {
        this.submitInput(seat, msg);
      } else if (msg.type === 'control') {
        this.handleControl(msg.action);
      } else if (msg.type === 'ping') {
        conn.sendJson({ type: 'pong', t: msg.t, tick: this.state.tick });
      }
    });

    conn.on('close', () => {
      this.clients.delete(entry);
      if (this.clients.size === 0 && this.state.outcome) {
        this.stop();
      }
    });

    if (!this._timer && !this.state.outcome && this.clock === 'realtime') {
      this.start();
    }
  }

  handleControl(action) {
    if (action === 'pause') {
      this.paused = true;
      this.broadcastState();
    } else if (action === 'resume') {
      this.paused = false;
      this._lastWallMs = performance.now();
      this.broadcastState();
    } else if (action === 'stop') {
      this.stop();
    }
  }

  submitInput(seat, rawInput) {
    if (seat == null || seat < 0 || seat >= this.seats || this.state.outcome) return;
    const sanitized = this.engine.sanitizeInput ? this.engine.sanitizeInput(rawInput) : rawInput;
    if (sanitized && sanitized.action) {
      // 离散动作事件（如俄罗斯方块）
      this.commandQueues[seat].push(sanitized);
    } else if (sanitized) {
      // 持续模拟输入（如坦克 WASD + 炮塔角度）
      this.heldInputs[seat] = { ...this.heldInputs[seat], ...sanitized };
    }
  }

  _dispatchRealtimeAis() {
    if (this.state.outcome || this.paused) return;
    if (this.state.tick % this.decisionStride !== 0) return;

    for (const [seat, controller] of this.aiControllers.entries()) {
      const m = this.aiMetrics[seat];
      if (this.aiInFlight[seat]) {
        // 非阻塞实时核心：上一帧 AI 仍在计算 -> 本帧 ZOH 沿用上帧输入，不阻塞世界步进！
        m.lateFrames += 1;
        continue;
      }
      this.aiInFlight[seat] = true;
      const obs = this.engine.observe(this.state, seat);
      const t0 = performance.now();
      Promise.resolve()
        .then(() => controller.decide(obs, { tick: this.state.tick, dt: FIXED_DT * this.decisionStride }))
        .then((decision) => {
          const dtMs = performance.now() - t0;
          m.decisions += 1;
          m.totalMs += dtMs;
          if (dtMs > m.maxMs) m.maxMs = dtMs;
          if (!this.closed && !this.state.outcome && decision) {
            if (Array.isArray(decision)) {
              for (const item of decision) this.submitInput(seat, item);
            } else {
              this.submitInput(seat, decision);
            }
          }
        })
        .catch(() => {
          m.timeouts += 1;
        })
        .finally(() => {
          this.aiInFlight[seat] = false;
        });
    }
  }

  stepOneTick() {
    if (this.state.outcome) return this.state;

    // 收集本帧每个席位的最终输入并写入稀疏关键帧
    const frameInputs = Array.from({ length: this.seats }, (_, s) => {
      const cmds = this.commandQueues[s].length ? this.commandQueues[s].splice(0) : null;
      const held = this.heldInputs[s];
      if (cmds) {
        for (const cmd of cmds) {
          this.keyframes.push({ tick: this.state.tick, seat: s, input: cmd });
        }
        return { ...held, commands: cmds };
      }
      if (inputChanged(this.lastRecordedInput[s], held)) {
        const snap = { ...held };
        this.lastRecordedInput[s] = snap;
        this.keyframes.push({ tick: this.state.tick, seat: s, input: snap });
      }
      return held;
    });

    this.engine.step(this.state, frameInputs, FIXED_DT);
    return this.state;
  }

  _onWallTick() {
    if (this.closed || this.paused) {
      this._lastWallMs = performance.now();
      return;
    }
    if (this.state.outcome) {
      this.broadcastState();
      this.stop();
      return;
    }
    const now = performance.now();
    const elapsedSec = Math.min(0.1, Math.max(0, (now - this._lastWallMs) / 1000));
    this._lastWallMs = now;
    this._accumSec += elapsedSec;

    let stepped = false;
    let guard = 0;
    while (this._accumSec >= FIXED_DT && guard < 4 && !this.state.outcome) {
      this._dispatchRealtimeAis();
      this.stepOneTick();
      this._accumSec -= FIXED_DT;
      stepped = true;
      guard += 1;
    }

    if (stepped && (this.state.tick % this.broadcastStride === 0 || this.state.outcome)) {
      this.broadcastState();
    }
    if (this.state.outcome) {
      this.stop();
    }
  }

  /**
   * 预算离线仿真：用于联赛批量跑图、AI 压测和确定性验证。
   * 支持同步或异步 AI 控制器，带有严格的每决策帧时间上限（budgetMs）。
   */
  async runHeadless({ maxTicks = 60 * 90, budgetMs = 5 } = {}) {
    while (!this.state.outcome && this.state.tick < maxTicks) {
      if (this.state.tick % this.decisionStride === 0) {
        for (const [seat, controller] of this.aiControllers.entries()) {
          const obs = this.engine.observe(this.state, seat);
          const m = this.aiMetrics[seat];
          const t0 = performance.now();
          try {
            const res = controller.decide(obs, { tick: this.state.tick, dt: FIXED_DT * this.decisionStride });
            let decision;
            if (res && typeof res.then === 'function') {
              let timer;
              decision = await Promise.race([
                res,
                new Promise((resolve) => {
                  timer = setTimeout(() => {
                    m.timeouts += 1;
                    m.lateFrames += 1;
                    resolve(null);
                  }, budgetMs);
                }),
              ]);
              clearTimeout(timer);
            } else {
              decision = res;
            }
            const dtMs = performance.now() - t0;
            m.decisions += 1;
            m.totalMs += dtMs;
            if (dtMs > m.maxMs) m.maxMs = dtMs;
            if (dtMs > budgetMs) m.lateFrames += 1;
            if (decision) {
              if (Array.isArray(decision)) {
                for (const item of decision) this.submitInput(seat, item);
              } else {
                this.submitInput(seat, decision);
              }
            }
          } catch {
            m.timeouts += 1;
          }
        }
      }
      this.stepOneTick();
    }
    return {
      outcome: this.state.outcome,
      ticks: this.state.tick,
      replayHash: this.engine.replayHash ? this.engine.replayHash(this.state) : null,
      metrics: this.metricsSummary(),
      replay: this.getReplay(),
    };
  }

  metricsSummary() {
    return this.aiMetrics.map((m) => ({
      seat: m.seat,
      isAi: m.isAi,
      decisions: m.decisions,
      lateFrames: m.lateFrames,
      timeouts: m.timeouts,
      avgLatencyMs: m.decisions > 0 ? Math.round((m.totalMs / m.decisions) * 100) / 100 : 0,
      maxLatencyMs: Math.round(m.maxMs * 100) / 100,
    }));
  }

  observe(seat = null) {
    const view = this.engine.observe(this.state, seat);
    return {
      ...view,
      roomId: this.id,
      game: this.game,
      mode: this.mode,
      paused: this.paused,
      mySeat: seat,
      metrics: this.metricsSummary(),
    };
  }

  broadcastState() {
    if (!this.clients.size) return;
    for (const { conn, seat } of this.clients) {
      if (conn.open) conn.sendJson({ type: 'state', ...this.observe(seat) });
    }
  }

  getReplay() {
    return {
      id: this.id,
      game: this.game,
      mode: this.mode,
      seats: this.seats,
      seed: this.seed,
      options: this.options,
      hz: FIXED_HZ,
      finalTick: this.state.tick,
      keyframes: this.keyframes,
      outcome: this.state.outcome,
      replayHash: this.engine.replayHash ? this.engine.replayHash(this.state) : null,
    };
  }
}

/**
 * 确定性回放验证：仅凭 { seed, options, seats, keyframes } 重新跑完所有物理帧，校验 replayHash 完全一致。
 */
export function replayDeterministic(engine, replayData) {
  const state = engine.create({
    seats: replayData.seats,
    seed: replayData.seed,
    options: replayData.options || {},
    mode: replayData.mode || 'bots',
  });
  const held = Array.from({ length: replayData.seats }, () => (engine.defaultInput ? engine.defaultInput() : {}));
  const byTick = new Map();
  for (const kf of replayData.keyframes || []) {
    if (!byTick.has(kf.tick)) byTick.set(kf.tick, []);
    byTick.get(kf.tick).push(kf);
  }
  const maxTick = replayData.finalTick ?? 0;
  for (let tick = 0; tick < maxTick && !state.outcome; tick++) {
    const cmds = Array.from({ length: replayData.seats }, () => []);
    const list = byTick.get(tick);
    if (list) {
      for (const kf of list) {
        if (kf.input && kf.input.action) cmds[kf.seat].push(kf.input);
        else if (kf.input) held[kf.seat] = { ...held[kf.seat], ...kf.input };
      }
    }
    const frameInputs = held.map((h, s) => (cmds[s].length ? { ...h, commands: cmds[s] } : h));
    engine.step(state, frameInputs, FIXED_DT);
  }
  const hash = engine.replayHash ? engine.replayHash(state) : null;
  return {
    state,
    ticks: state.tick,
    outcome: state.outcome,
    replayHash: hash,
    matched: replayData.replayHash ? hash === replayData.replayHash : true,
  };
}

export function createRealtimeManager({ engines = new Map() } = {}) {
  const rooms = new Map();

  // 定期清理长时间无活动的房间（超过 30 分钟）
  const gc = setInterval(() => {
    const cutoff = Date.now() - 30 * 60 * 1000;
    for (const [id, room] of rooms) {
      if (room.clients.size === 0 && room.lastActivityAt < cutoff) {
        room.close();
        rooms.delete(id);
      }
    }
  }, 60 * 1000);
  gc.unref?.();

  return {
    engines,
    rooms,
    registerEngine(engine) {
      engines.set(engine.id, engine);
    },
    createRoom(body = {}) {
      const game = String(body.game || 'tanks');
      const engine = engines.get(game);
      if (!engine) return { error: `不支持的实时游戏：${game}`, status: 400 };
      const mode = ['pve', 'bots', 'solo'].includes(body.mode) ? body.mode : 'pve';
      const defaultSeats = game === 'tetris' ? (mode === 'solo' ? 1 : 2) : 4;
      const minSeats = engine.minSeats ?? 1;
      const maxSeats = engine.maxSeats ?? 6;
      const rawSeats = Number.isInteger(body.seats) ? body.seats : defaultSeats;
      const seats = Math.max(minSeats, Math.min(maxSeats, rawSeats));
      const seed = Number.isInteger(body.seed) ? body.seed : Math.floor(Math.random() * 0x7fffffff);
      const botLevel = Number.isFinite(Number(body.botLevel)) ? Number(body.botLevel) : 3;
      const session = new RealtimeSession({
        engine,
        seats,
        mode,
        seed,
        options: body.options && typeof body.options === 'object' ? body.options : {},
        mySeat: mode === 'bots' ? null : (Number.isInteger(body.mySeat) ? body.mySeat : 0),
        botLevel,
        aiControllers: body.aiControllers || null,
        clock: body.clock || 'realtime',
      });
      rooms.set(session.id, session);
      if (session.clock === 'realtime' && body.autoStart !== false) {
        session.start();
      }
      const token = session.primaryToken();
      return {
        status: 201,
        body: {
          id: session.id,
          game: session.game,
          mode: session.mode,
          seats: session.seats,
          mySeat: session.mySeat,
          token,
          seatTokens: session.seatTokens,
          spectatorToken: session.spectatorToken,
          wsPath: `/ws/realtime/${session.id}?token=${encodeURIComponent(token)}`,
          state: session.observe(session.mySeat),
        },
      };
    },
    getRoom(id) {
      return rooms.get(id) || null;
    },
    closeAll() {
      clearInterval(gc);
      for (const room of rooms.values()) room.close();
      rooms.clear();
    },
  };
}
