import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { chooseBotAction, parseBotProfile } from '../../platform/bot.mjs';
import { compileStrategy } from '../../bot-authoring/index.mjs';

import tanks, {
  ALLOWED_SIGNAL_KEYS,
  BOT_EFFORT_BUCKETS,
  CANONICAL_ACTIONS,
  EVALUATOR_VERSION,
  MAPS,
  OBSERVE_SCHEMA_VERSION,
  SAMPLE_BOT_PROFILE,
  SHARED_PROFILE_OPS,
  TACTIC_PRESETS,
  botContract,
  createRng,
  parseTacticText,
  resolveBotBudget,
  runTacticScript,
  validateTacticScript,
} from './index.mjs';

function stepTick(state, actionMap) {
  let next = state;
  const active = tanks.actors(next);
  for (const seat of active) {
    const action = actionMap[seat] ?? 'wait';
    next = tanks.apply(next, seat, action);
  }
  return next;
}

describe('tanks plugin contract & seat bounds (3/4/5/6/7)', () => {
  it('exports required CONTRACT.md metadata and interface methods', () => {
    assert.equal(tanks.id, 'tanks');
    assert.equal(tanks.title, '坦克大战');
    assert.equal(tanks.minSeats, 4);
    assert.equal(tanks.maxSeats, 6);
    for (const fn of [
      'create',
      'observe',
      'actors',
      'legal',
      'apply',
      'outcome',
      'bot',
      'signals',
      'evaluate',
      'resolveAction',
    ]) {
      assert.equal(typeof tanks[fn], 'function', `missing method ${fn}`);
    }
  });

  it('rejects 3 seats, 7 seats, and invalid seat counts', () => {
    for (const invalidSeats of [0, -1, 2, 3, 7, 8, 4.5, NaN, '4', null, undefined]) {
      assert.throws(
        () => tanks.create({ seats: invalidSeats, rng: createRng(1) }),
        /4–6/,
        `expected seats=${String(invalidSeats)} to throw`,
      );
    }
  });

  it('creates valid enclosed arenas for 4, 5, and 6 seats across preset maps', () => {
    for (const map of Object.keys(MAPS)) {
      for (const seats of [4, 5, 6]) {
        const state = tanks.create({ seats, rng: createRng(100 + seats), options: { map } });
        assert.equal(state.seats, seats);
        assert.equal(state.tick, 0);
        assert.equal(tanks.outcome(state), null);
        assert.deepEqual(tanks.actors(state), Array.from({ length: seats }, (_, i) => i));

        // Perimeter must be fully enclosed with steel walls
        for (let x = 0; x < state.width; x += 1) {
          assert.equal(state.tiles[0][x], 'steel');
          assert.equal(state.tiles[state.height - 1][x], 'steel');
        }
        for (let y = 0; y < state.height; y += 1) {
          assert.equal(state.tiles[y][0], 'steel');
          assert.equal(state.tiles[y][state.width - 1], 'steel');
        }

        // All spawns are distinct empty tiles with valid HP and direction
        const coords = new Set();
        for (const t of state.tanks) {
          assert.equal(t.alive, true);
          assert.equal(t.hp, state.maxHp);
          assert.equal(state.tiles[t.y][t.x], 'empty');
          const key = `${t.x},${t.y}`;
          assert.equal(coords.has(key), false, `duplicate spawn at ${key}`);
          coords.add(key);
        }
      }
    }
  });
});

describe('seeded spawn, simultaneous input collection, seat isolation & submission-order invariance', () => {
  it('assigns spawns deterministically from seed and varies across seeds', () => {
    const s1a = tanks.create({ seats: 6, rng: createRng(2026) });
    const s1b = tanks.create({ seats: 6, rng: createRng(2026) });
    assert.deepEqual(s1a, s1b);

    const signatures = new Set();
    for (const seed of [1, 2, 3, 4, 5, 42, 999]) {
      const st = tanks.create({ seats: 6, rng: createRng(seed) });
      signatures.add(st.tanks.map((t) => `${t.x},${t.y},${t.dir}`).join('|'));
    }
    assert.ok(signatures.size >= 3, 'different seeds should produce varied spawn assignments');
  });

  it('collects inputs per seat without advancing tick early and hides pending actions from other seats & spectators', () => {
    const s0 = tanks.create({ seats: 4, rng: createRng(7) });
    const snapshotBefore = JSON.stringify(s0);

    // Seat 0 commits 'fire'
    const s1 = tanks.apply(s0, 0, 'fire');
    // Original state must not be mutated
    assert.equal(JSON.stringify(s0), snapshotBefore);
    assert.equal(s1.tick, 0);
    assert.deepEqual(tanks.actors(s1), [1, 2, 3]);
    assert.deepEqual(tanks.legal(s1, 0), []);

    // Seat 0 sees its own pending action
    const view0 = tanks.observe(s1, 0);
    assert.equal(view0.self.submitted, true);
    assert.equal(view0.self.awaitingInput, false);
    assert.equal(view0.self.pendingAction, 'fire');

    // Seat 1 MUST NOT see Seat 0's chosen action
    const view1 = tanks.observe(s1, 1);
    assert.equal(view1.self.submitted, false);
    assert.equal(view1.self.awaitingInput, true);
    assert.equal(view1.self.pendingAction, null);
    assert.equal(view1.tanks[0].submitted, true);
    assert.equal(JSON.stringify(view1).includes('"fire"'), false);

    // Spectator MUST NOT see any pending action
    const spec = tanks.observe(s1, null);
    assert.equal(spec.isSpectator, true);
    assert.equal(spec.seat, null);
    assert.equal(spec.self, null);
    assert.equal(JSON.stringify(spec).includes('"fire"'), false);

    // Tampered seat IDs must throw
    assert.throws(() => tanks.observe(s1, -1));
    assert.throws(() => tanks.observe(s1, 4));
    assert.throws(() => tanks.observe(s1, '0'));
  });

  it('produces identical post-tick state regardless of seat submission order', () => {
    const base = tanks.create({
      seats: 4,
      options: {
        spawns: [
          { x: 1, y: 1, dir: 'E' },
          { x: 11, y: 1, dir: 'S' },
          { x: 11, y: 11, dir: 'W' },
          { x: 1, y: 11, dir: 'N' },
        ],
      },
    });

    const chosen = { 0: 'fire', 1: 'move_forward', 2: 'fire', 3: 'turn_right' };

    let orderA = base;
    for (const seat of [0, 1, 2, 3]) {
      orderA = tanks.apply(orderA, seat, chosen[seat]);
    }

    let orderB = base;
    for (const seat of [3, 1, 2, 0]) {
      orderB = tanks.apply(orderB, seat, chosen[seat]);
    }

    assert.equal(orderA.tick, 1);
    assert.deepEqual(orderA, orderB);
  });
});

describe('server legal actions, cooldown enforcement & human input resolution', () => {
  it('enforces fire cooldown and rejects illegal, duplicate, dead-seat, and post-game actions', () => {
    let state = tanks.create({
      seats: 4,
      options: {
        fireCooldown: 2,
        spawns: [
          { x: 1, y: 1, dir: 'E' },
          { x: 11, y: 1, dir: 'S' },
          { x: 11, y: 11, dir: 'W' },
          { x: 1, y: 11, dir: 'N' },
        ],
      },
    });

    // Initially all 6 canonical actions are legal
    assert.deepEqual(
      tanks.legal(state, 0).map((a) => a.id),
      CANONICAL_ACTIONS,
    );

    // Unknown action throws
    assert.throws(() => tanks.apply(state, 0, 'teleport'));

    // Duplicate submission in the same tick throws
    const partial = tanks.apply(state, 0, 'wait');
    assert.throws(() => tanks.apply(partial, 0, 'wait'));

    // Tick 0: Seat 0 fires
    state = stepTick(state, { 0: 'fire' });
    assert.equal(state.tanks[0].cooldown, 2);
    assert.equal(tanks.legal(state, 0).some((a) => a.id === 'fire'), false);
    assert.throws(() => tanks.apply(state, 0, 'fire'), /冷却/);

    // Tick 1: wait -> cooldown 2 -> 1 (still cannot fire)
    state = stepTick(state, {});
    assert.equal(state.tanks[0].cooldown, 1);
    assert.throws(() => tanks.apply(state, 0, 'fire'), /冷却/);

    // Tick 2: wait -> cooldown 1 -> 0 (can fire again!)
    state = stepTick(state, {});
    assert.equal(state.tanks[0].cooldown, 0);
    assert.equal(tanks.legal(state, 0).some((a) => a.id === 'fire'), true);
    state = stepTick(state, { 0: 'fire' });
    assert.equal(state.tanks[0].cooldown, 2);
  });

  it('resolves keyboard, Chinese label, and cardinal directional human inputs via resolveAction', () => {
    const state = tanks.create({
      seats: 4,
      options: {
        spawns: [
          { x: 3, y: 5, dir: 'E' },
          { x: 11, y: 1, dir: 'S' },
          { x: 11, y: 11, dir: 'W' },
          { x: 1, y: 11, dir: 'N' },
        ],
      },
    });

    assert.equal(tanks.resolveAction(state, 0, 'w').id, 'move_forward');
    assert.equal(tanks.resolveAction(state, 0, 'ArrowDown').id, 'move_backward');
    assert.equal(tanks.resolveAction(state, 0, 'A').id, 'turn_left');
    assert.equal(tanks.resolveAction(state, 0, '右转').id, 'turn_right');
    assert.equal(tanks.resolveAction(state, 0, ' ').id, 'fire');
    assert.equal(tanks.resolveAction(state, 0, { key: 'Space' }).id, 'fire');
    assert.equal(tanks.resolveAction(state, 0, '待机').id, 'wait');

    // Relative cardinal direction intent from facing 'E'
    assert.equal(tanks.resolveAction(state, 0, { dir: 'E' }).id, 'move_forward');
    assert.equal(tanks.resolveAction(state, 0, { dir: 'N' }).id, 'turn_left');
    assert.equal(tanks.resolveAction(state, 0, { dir: 'S' }).id, 'turn_right');
    assert.equal(tanks.resolveAction(state, 0, { dir: 'W' }).id, 'move_backward');

    // Invalid human input throws
    assert.throws(() => tanks.resolveAction(state, 0, 'jump'));
    assert.throws(() => tanks.resolveAction(state, 0, { dir: 'NE' }));
  });
});

describe('walls, deterministic collisions, projectiles, simultaneous hits & elimination', () => {
  it('blocks movement into steel and brick walls, keeps steel intact, and breaches brick on projectile hit', () => {
    let state = tanks.create({
      seats: 4,
      options: {
        map: 'bastion',
        spawns: [
          { x: 1, y: 1, dir: 'N' }, // (1,0) is steel perimeter
          { x: 5, y: 1, dir: 'E' }, // (6,1) is destructible brick
          { x: 11, y: 11, dir: 'W' },
          { x: 1, y: 11, dir: 'N' },
        ],
      },
    });

    // Tick 0: both attempt to move into walls -> blocked
    state = stepTick(state, { 0: 'move_forward', 1: 'move_forward' });
    assert.deepEqual({ x: state.tanks[0].x, y: state.tanks[0].y }, { x: 1, y: 1 });
    assert.deepEqual({ x: state.tanks[1].x, y: state.tanks[1].y }, { x: 5, y: 1 });

    const wallBlocks = state.lastTick.events.filter((e) => e.type === 'wall_block');
    assert.equal(wallBlocks.length, 2);
    assert.equal(wallBlocks.find((e) => e.seat === 0).tile, 'steel');
    assert.equal(wallBlocks.find((e) => e.seat === 1).tile, 'brick');

    // Tick 1: Seat 0 shoots steel wall, Seat 1 shoots brick wall
    state = stepTick(state, { 0: 'fire', 1: 'fire' });
    assert.equal(state.tiles[0][1], 'steel');
    assert.equal(state.tiles[1][6], 'empty');
    assert.equal(state.projectiles.length, 0);

    const wallHits = state.lastTick.events.filter((e) => e.type === 'projectile_hit_wall');
    assert.equal(wallHits.find((e) => e.owner === 0).destroyed, false);
    assert.equal(wallHits.find((e) => e.owner === 1).destroyed, true);

    // Tick 2: Seat 1 now moves through the breached brick tile (6,1)
    state = stepTick(state, { 1: 'move_forward' });
    assert.deepEqual({ x: state.tanks[1].x, y: state.tanks[1].y }, { x: 6, y: 1 });
  });

  it('resolves contested tiles, head-on swaps, chain blocking, and convoys deterministically', () => {
    // 1. Contested empty tile (4,5)
    let contested = tanks.create({
      seats: 4,
      options: {
        spawns: [
          { x: 3, y: 5, dir: 'E' },
          { x: 5, y: 5, dir: 'W' },
          { x: 1, y: 1, dir: 'E' },
          { x: 11, y: 11, dir: 'W' },
        ],
      },
    });
    contested = stepTick(contested, { 0: 'move_forward', 1: 'move_forward' });
    assert.deepEqual({ x: contested.tanks[0].x, y: contested.tanks[0].y }, { x: 3, y: 5 });
    assert.deepEqual({ x: contested.tanks[1].x, y: contested.tanks[1].y }, { x: 5, y: 5 });
    const contestedEvt = contested.lastTick.events.find((e) => e.type === 'tank_collision');
    assert.equal(contestedEvt.reason, 'contested');
    assert.deepEqual(contestedEvt.seats, [0, 1]);

    // 2. Head-on swap between (4,5) and (5,5)
    let swap = tanks.create({
      seats: 4,
      options: {
        spawns: [
          { x: 4, y: 5, dir: 'E' },
          { x: 5, y: 5, dir: 'W' },
          { x: 1, y: 1, dir: 'E' },
          { x: 11, y: 11, dir: 'W' },
        ],
      },
    });
    swap = stepTick(swap, { 0: 'move_forward', 1: 'move_forward' });
    assert.deepEqual({ x: swap.tanks[0].x, y: swap.tanks[0].y }, { x: 4, y: 5 });
    assert.deepEqual({ x: swap.tanks[1].x, y: swap.tanks[1].y }, { x: 5, y: 5 });
    const swapEvt = swap.lastTick.events.find((e) => e.type === 'tank_collision');
    assert.equal(swapEvt.reason, 'swap');
    assert.deepEqual(swapEvt.seats, [0, 1]);

    // 3. Chain block: Seat 0 -> (3,5), Seat 1 -> (4,5), Seat 2 waits at (4,5)
    let chain = tanks.create({
      seats: 4,
      options: {
        spawns: [
          { x: 2, y: 5, dir: 'E' },
          { x: 3, y: 5, dir: 'E' },
          { x: 4, y: 5, dir: 'E' },
          { x: 11, y: 11, dir: 'W' },
        ],
      },
    });
    chain = stepTick(chain, { 0: 'move_forward', 1: 'move_forward', 2: 'wait' });
    assert.equal(chain.tanks[0].x, 2);
    assert.equal(chain.tanks[1].x, 3);
    assert.equal(chain.tanks[2].x, 4);

    // 4. Convoy: Seat 0 -> (3,5) while Seat 1 vacates (3,5) -> (4,5)
    let convoy = tanks.create({
      seats: 4,
      options: {
        spawns: [
          { x: 2, y: 5, dir: 'E' },
          { x: 3, y: 5, dir: 'E' },
          { x: 1, y: 1, dir: 'E' },
          { x: 11, y: 11, dir: 'W' },
        ],
      },
    });
    convoy = stepTick(convoy, { 0: 'move_forward', 1: 'move_forward' });
    assert.equal(convoy.tanks[0].x, 3);
    assert.equal(convoy.tanks[1].x, 4);
  });

  it('prevents tank-projectile tunneling and supports perpendicular dodging', () => {
    // Anti-tunneling: tank steps directly onto incoming shell's tile
    let tunnel = tanks.create({
      seats: 4,
      options: {
        spawns: [
          { x: 3, y: 5, dir: 'E' },
          { x: 6, y: 5, dir: 'W' },
          { x: 1, y: 1, dir: 'E' },
          { x: 11, y: 11, dir: 'W' },
        ],
      },
    });
    // Tick 0: shell moves (3,5)->(4,5)->(5,5)
    tunnel = stepTick(tunnel, { 0: 'fire', 1: 'wait' });
    assert.equal(tunnel.projectiles.length, 1);
    assert.deepEqual({ x: tunnel.projectiles[0].x, y: tunnel.projectiles[0].y }, { x: 5, y: 5 });

    // Tick 1: Seat 1 moves West (6,5)->(5,5) directly into projectile
    tunnel = stepTick(tunnel, { 0: 'wait', 1: 'move_forward' });
    assert.equal(tunnel.tanks[1].hp, 2);
    assert.equal(tunnel.tanks[0].hits, 1);
    assert.equal(tunnel.projectiles.length, 0);

    // Perpendicular dodge: Seat 1 at (7,5) facing 'S' sidesteps to (7,6)
    let dodge = tanks.create({
      seats: 4,
      options: {
        spawns: [
          { x: 3, y: 5, dir: 'E' },
          { x: 7, y: 5, dir: 'S' },
          { x: 1, y: 1, dir: 'E' },
          { x: 11, y: 11, dir: 'W' },
        ],
      },
    });
    dodge = stepTick(dodge, { 0: 'fire', 1: 'wait' });
    const view1 = tanks.observe(dodge, 1);
    assert.equal(view1.self.sensors.incomingThreat, true);
    assert.equal(view1.self.sensors.safeMoveForward, true);

    dodge = stepTick(dodge, { 0: 'wait', 1: 'move_forward' });
    assert.deepEqual({ x: dodge.tanks[1].x, y: dodge.tanks[1].y }, { x: 7, y: 6 });
    assert.equal(dodge.tanks[1].hp, 3);
  });

  it('handles simultaneous mutual hits resulting in mutual elimination tie', () => {
    let state = tanks.create({
      seats: 4,
      options: {
        maxHp: 1,
        spawns: [
          { x: 3, y: 5, dir: 'E', hp: 1 },
          { x: 5, y: 5, dir: 'W', hp: 1 },
          { x: 1, y: 1, dir: 'E', alive: false },
          { x: 11, y: 11, dir: 'W', alive: false },
        ],
      },
    });

    assert.deepEqual(tanks.actors(state), [0, 1]);
    state = stepTick(state, { 0: 'fire', 1: 'fire' });

    assert.equal(state.tanks[0].alive, false);
    assert.equal(state.tanks[1].alive, false);
    assert.equal(state.tanks[0].eliminatedTick, 0);
    assert.equal(state.tanks[1].eliminatedTick, 0);
    assert.equal(state.tanks[0].kills, 1);
    assert.equal(state.tanks[1].kills, 1);
    assert.deepEqual(tanks.actors(state), []);

    const out = tanks.outcome(state);
    assert.ok(out);
    assert.equal(out.ending, 'mutual_elimination');
    assert.equal(out.tie, true);
    assert.deepEqual(out.winners, [0, 1]);
    assert.equal(out.scores[0], out.scores[1]);
    assert.ok(out.scores[0] > out.scores[2]);

    // Post-game actions must be rejected
    assert.throws(() => tanks.apply(state, 0, 'wait'));
  });

  it('credits both attackers on simultaneous multi-hit elimination and removes dead seat from actors', () => {
    let state = tanks.create({
      seats: 4,
      options: {
        maxHp: 3,
        spawns: [
          { x: 3, y: 5, dir: 'E', hp: 3 },
          { x: 7, y: 5, dir: 'W', hp: 3 },
          { x: 5, y: 5, dir: 'N', hp: 2 },
          { x: 11, y: 11, dir: 'W', hp: 3 },
        ],
      },
    });

    state = stepTick(state, { 0: 'fire', 1: 'fire', 2: 'wait', 3: 'wait' });

    assert.equal(state.tanks[2].alive, false);
    assert.equal(state.tanks[2].hp, 0);
    assert.equal(state.tanks[0].hits, 1);
    assert.equal(state.tanks[0].kills, 1);
    assert.equal(state.tanks[1].hits, 1);
    assert.equal(state.tanks[1].kills, 1);

    const elimEvt = state.lastTick.events.find((e) => e.type === 'elimination');
    assert.equal(elimEvt.seat, 2);
    assert.deepEqual(elimEvt.eliminatedBy, [0, 1]);

    // Eliminated seat 2 is removed from actors and cannot act
    assert.deepEqual(tanks.actors(state), [0, 1, 3]);
    assert.deepEqual(tanks.legal(state, 2), []);
    assert.throws(() => tanks.apply(state, 2, 'wait'));
    assert.equal(tanks.outcome(state), null);
  });

  it('ends immediately on last tank standing and resolves ties or score leaders at tick limit', () => {
    // Last standing win
    let duel = tanks.create({
      seats: 4,
      options: {
        maxHp: 1,
        spawns: [
          { x: 3, y: 5, dir: 'E', hp: 1 },
          { x: 5, y: 5, dir: 'N', hp: 1 },
          { x: 1, y: 1, dir: 'E', alive: false },
          { x: 11, y: 11, dir: 'W', alive: false },
        ],
      },
    });
    duel = stepTick(duel, { 0: 'fire', 1: 'wait' });
    const duelOut = tanks.outcome(duel);
    assert.equal(duelOut.ending, 'last_standing');
    assert.equal(duelOut.tie, false);
    assert.deepEqual(duelOut.winners, [0]);
    assert.deepEqual(tanks.actors(duel), []);

    // Tick limit exact 4-way tie
    let tieGame = tanks.create({
      seats: 4,
      rng: createRng(12),
      options: { maxTicks: 3 },
    });
    for (let i = 0; i < 3; i += 1) {
      tieGame = stepTick(tieGame, {});
    }
    const tieOut = tanks.outcome(tieGame);
    assert.equal(tieOut.ending, 'tick_limit');
    assert.equal(tieOut.tie, true);
    assert.deepEqual(tieOut.winners, [0, 1, 2, 3]);

    // Tick limit broken by hit/HP advantage
    let scoreGame = tanks.create({
      seats: 4,
      options: {
        maxTicks: 2,
        maxHp: 3,
        spawns: [
          { x: 3, y: 5, dir: 'E', hp: 3 },
          { x: 5, y: 5, dir: 'N', hp: 3 },
          { x: 1, y: 1, dir: 'E', hp: 3 },
          { x: 11, y: 11, dir: 'W', hp: 3 },
        ],
      },
    });
    scoreGame = stepTick(scoreGame, { 0: 'fire' });
    scoreGame = stepTick(scoreGame, {});
    const scoreOut = tanks.outcome(scoreGame);
    assert.equal(scoreOut.ending, 'tick_limit');
    assert.equal(scoreOut.tie, false);
    assert.deepEqual(scoreOut.winners, [0]);
    assert.ok(scoreOut.scores[0] > scoreOut.scores[2]);
    assert.ok(scoreOut.scores[2] > scoreOut.scores[1]);
  });
});

describe('observe renderer schema, contrasting patrol scripts, DSL sandbox, signals & deterministic replay', () => {
  it('emits complete concrete observe schema for renderer and defends against view mutation', () => {
    let state = tanks.create({ seats: 4, rng: createRng(55) });
    state = stepTick(state, { 0: 'fire', 1: 'move_forward', 2: 'turn_left', 3: 'wait' });

    const view = tanks.observe(state, 0);
    assert.equal(view.kind, 'tanks');
    assert.equal(view.schemaVersion, OBSERVE_SCHEMA_VERSION);
    assert.equal(view.seat, 0);
    assert.equal(view.isSpectator, false);
    assert.equal(view.phase, 'collecting');
    assert.equal(view.tick, 1);
    assert.equal(view.board.width, 13);
    assert.equal(view.board.height, 13);
    assert.equal(view.board.tiles.length, 13);
    assert.equal(view.tanks.length, 4);
    assert.equal(view.tanks[0].isSelf, true);
    assert.equal(view.tanks[1].isSelf, false);
    assert.equal(typeof view.tanks[0].color, 'string');
    assert.equal(typeof view.tanks[0].label, 'string');
    assert.equal(typeof view.self.sensors.frontBlocked, 'boolean');
    assert.equal(view.table.seats, 4);
    assert.equal(view.table.scores.length, 4);
    assert.equal(view.lastTick.tick, 0);
    assert.equal(typeof view.message, 'string');

    // View is pure JSON and mutating it cannot corrupt engine state
    const roundTripped = JSON.parse(JSON.stringify(view));
    assert.deepEqual(roundTripped, view);
    view.board.tiles[1][1] = 'steel';
    assert.equal(state.tiles[1][1], 'empty');
  });

  it('parses and runs canonical text DSL ("前方阻挡则转向，可见对手且路径通畅则发射，否则巡逻")', () => {
    const scriptText = `
      # 前方阻挡则转向，可见对手且路径通畅则发射，否则巡逻
      priority 100: when enemyInSight == 1 and canFire == 1 => fire
      priority 80: when frontBlocked == 1 => turn_right
      priority 10: always => move_forward
    `;
    const parsed = parseTacticText(scriptText, { name: '经典巡逻炮手' });

    // Case 1: Clear enemy in front sight -> fires
    const combatState = tanks.create({
      seats: 4,
      options: {
        spawns: [
          { x: 3, y: 5, dir: 'E' },
          { x: 7, y: 5, dir: 'W' },
          { x: 1, y: 1, dir: 'E' },
          { x: 11, y: 11, dir: 'W' },
        ],
      },
    });
    const resFire = runTacticScript(
      parsed,
      tanks.observe(combatState, 0),
      tanks.legal(combatState, 0),
    );
    assert.equal(resFire.action, 'fire');
    assert.equal(resFire.fallbackUsed, false);

    // Case 2: Blocked in front by steel wall -> turns right
    const wallState = tanks.create({
      seats: 4,
      options: {
        spawns: [
          { x: 1, y: 1, dir: 'N' },
          { x: 11, y: 1, dir: 'S' },
          { x: 11, y: 11, dir: 'W' },
          { x: 1, y: 11, dir: 'E' },
        ],
      },
    });
    const resTurn = runTacticScript(
      parsed,
      tanks.observe(wallState, 0),
      tanks.legal(wallState, 0),
    );
    assert.equal(resTurn.action, 'turn_right');

    // Case 3: Clear path ahead, no opponent in sight -> moves forward
    const patrolState = tanks.create({
      seats: 4,
      options: {
        spawns: [
          { x: 1, y: 1, dir: 'E' },
          { x: 11, y: 1, dir: 'S' },
          { x: 11, y: 11, dir: 'W' },
          { x: 1, y: 11, dir: 'N' },
        ],
      },
    });
    const resPatrol = runTacticScript(
      parsed,
      tanks.observe(patrolState, 0),
      tanks.legal(patrolState, 0),
    );
    assert.equal(resPatrol.action, 'move_forward');
  });

  it('produces distinctly different trajectories for contrasting patrol scripts in the exact same scenario', () => {
    function runPatrolTrajectory(scriptPreset, ticks = 8) {
      let state = tanks.create({
        seats: 4,
        options: {
          map: 'bastion',
          spawns: [
            { x: 1, y: 1, dir: 'E' },
            { x: 11, y: 1, dir: 'S' },
            { x: 11, y: 11, dir: 'W' },
            { x: 1, y: 11, dir: 'N' },
          ],
        },
      });
      const trail = [{ x: state.tanks[0].x, y: state.tanks[0].y, dir: state.tanks[0].dir }];
      for (let t = 0; t < ticks; t += 1) {
        const view0 = tanks.observe(state, 0);
        const action0 = tanks.bot(view0, tanks.legal(state, 0), scriptPreset);
        state = stepTick(state, { 0: action0, 1: 'wait', 2: 'wait', 3: 'wait' });
        trail.push({ x: state.tanks[0].x, y: state.tanks[0].y, dir: state.tanks[0].dir });
      }
      return trail;
    }

    const cwTrail = runPatrolTrajectory('patrol_clockwise', 8);
    const ccwTrail = runPatrolTrajectory('patrol_counterclockwise', 8);

    // First 4 ticks advance east (1,1) -> (5,1) identically
    assert.deepEqual(cwTrail[4], { x: 5, y: 1, dir: 'E' });
    assert.deepEqual(ccwTrail[4], { x: 5, y: 1, dir: 'E' });

    // At (5,1) brick wall (6,1) blocks ahead: clockwise turns S and moves down, counter-clockwise turns N -> W and sweeps back
    assert.deepEqual(cwTrail[8], { x: 5, y: 4, dir: 'S' });
    assert.deepEqual(ccwTrail[8], { x: 3, y: 1, dir: 'W' });
    assert.notDeepEqual(cwTrail, ccwTrail);
  });

  it('enforces whitelist validation, resource budgets, and safe legal fallback on malicious or invalid scripts', () => {
    const state = tanks.create({ seats: 4, rng: createRng(9) });
    const view = tanks.observe(state, 0);
    const legalActions = tanks.legal(state, 0);

    // 1. Unauthorized signal name (attempting to access hidden state)
    const unauthorized = {
      name: 'cheat',
      rules: [
        {
          id: 'peek',
          priority: 100,
          when: [{ signal: 'pendingInputs', op: '==', value: 1 }],
          action: 'fire',
        },
      ],
    };
    assert.equal(validateTacticScript(unauthorized).valid, false);
    const r1 = runTacticScript(unauthorized, view, legalActions);
    assert.equal(r1.fallbackUsed, true);
    assert.equal(r1.fallbackReason, 'script_invalid');
    assert.equal(r1.action, 'wait');

    // 2. Prototype pollution payload via JSON.parse
    const protoPayload = JSON.parse('{"__proto__":{"polluted":true},"rules":[]}');
    assert.equal(validateTacticScript(protoPayload).valid, false);
    const r2 = runTacticScript(protoPayload, view, legalActions);
    assert.equal(r2.fallbackUsed, true);
    assert.equal(r2.fallbackReason, 'script_invalid');
    assert.equal(r2.action, 'wait');

    // 3. Size limit exceeded
    const oversized = {
      name: 'big',
      description: 'x'.repeat(20000),
      rules: [],
    };
    const r3 = runTacticScript(oversized, view, legalActions);
    assert.equal(r3.fallbackUsed, true);
    assert.equal(r3.fallbackReason, 'size_limit_exceeded');
    assert.equal(r3.action, 'wait');

    // 4. Rule count limit exceeded
    const tooManyRules = {
      name: 'many',
      rules: Array.from({ length: 40 }, (_, i) => ({
        id: `r${i}`,
        priority: i,
        when: [],
        action: 'wait',
      })),
    };
    const r4 = runTacticScript(tooManyRules, view, legalActions);
    assert.equal(r4.fallbackUsed, true);
    assert.equal(r4.fallbackReason, 'rule_limit_exceeded');

    // 5. Ops budget exceeded
    const r5 = runTacticScript(TACTIC_PRESETS.hunter, view, legalActions, { maxOps: 2 });
    assert.equal(r5.fallbackUsed, true);
    assert.equal(r5.fallbackReason, 'ops_budget_exceeded');
    assert.equal(r5.action, 'wait');
  });

  it('exposes complete scalar signals and deterministic tactical evaluator favoring shots & dodges', () => {
    const state = tanks.create({
      seats: 4,
      options: {
        spawns: [
          { x: 3, y: 5, dir: 'E' },
          { x: 6, y: 5, dir: 'N' },
          { x: 1, y: 1, dir: 'E' },
          { x: 11, y: 11, dir: 'W' },
        ],
      },
    });
    const view0 = tanks.observe(state, 0);
    const legal0 = tanks.legal(state, 0);

    const sig = tanks.signals(view0, legal0);
    for (const key of ALLOWED_SIGNAL_KEYS) {
      assert.equal(typeof sig[key], 'number', `signal ${key} must be number`);
      assert.ok(Number.isFinite(sig[key]), `signal ${key} must be finite`);
    }
    assert.equal(sig.enemyInSight, 1);
    assert.equal(sig.enemyInSightDistance, 3);
    assert.equal(sig.canFire, 1);

    const evalA = tanks.evaluate(view0, legal0, { depth: 2 });
    const evalB = tanks.evaluate(view0, legal0, { depth: 2 });
    assert.deepEqual(evalA, evalB);
    assert.equal(evalA.evaluatorVersion, EVALUATOR_VERSION);
    assert.equal(evalA.version, EVALUATOR_VERSION);
    assert.equal(evalA.estimatorVersion, EVALUATOR_VERSION);
    assert.equal(evalA.calibrated, false);
    assert.equal(evalA.bestAction, 'fire');
    assert.ok(evalA.values.fire > evalA.values.wait);
    assert.equal(tanks.bot(view0, legal0, 'hard'), 'fire');

    const emptyEval = tanks.evaluate(tanks.observe(state, null), []);
    assert.equal(emptyEval.evaluatorVersion, EVALUATOR_VERSION);
    assert.equal(emptyEval.version, EVALUATOR_VERSION);
    assert.equal(emptyEval.estimatorVersion, EVALUATOR_VERSION);
    assert.equal(emptyEval.bestAction, null);
  });

  it('maps intelligence 1..10 into consistent increasing effort buckets, supports legacy labels, and avoids level-10 fallback regression', () => {
    // 1. Effort bucket table monotonicity across intelligence 1..10
    let prev = null;
    for (let lvl = 1; lvl <= 10; lvl += 1) {
      const b = resolveBotBudget(lvl);
      assert.equal(b.intelligence, lvl);
      assert.deepEqual(b, BOT_EFFORT_BUCKETS[lvl]);
      assert.deepEqual(resolveBotBudget(String(lvl)), b);
      assert.deepEqual(resolveBotBudget(`level${lvl}`), b);
      if (prev) {
        assert.ok(b.bucket >= prev.bucket, `bucket decreased at level ${lvl}`);
        assert.ok(b.depth >= prev.depth, `depth decreased at level ${lvl}`);
        assert.ok(b.lookahead >= prev.lookahead, `lookahead decreased at level ${lvl}`);
        assert.ok(b.beamWidth >= prev.beamWidth, `beamWidth decreased at level ${lvl}`);
        assert.ok(b.threatHorizon >= prev.threatHorizon, `threatHorizon decreased at level ${lvl}`);
        assert.ok(b.samples > prev.samples, `samples budget must increase at level ${lvl}`);
      }
      prev = b;
    }

    // Legacy label mappings and boundary clamping
    assert.equal(resolveBotBudget('beginner').intelligence, 1);
    assert.equal(resolveBotBudget('easy').intelligence, 2);
    assert.equal(resolveBotBudget('normal').intelligence, 5);
    assert.equal(resolveBotBudget('medium').intelligence, 5);
    assert.equal(resolveBotBudget('hard').intelligence, 8);
    assert.equal(resolveBotBudget('expert').intelligence, 9);
    assert.equal(resolveBotBudget('master').intelligence, 10);
    assert.equal(resolveBotBudget(0).intelligence, 1);
    assert.equal(resolveBotBudget(-5).intelligence, 1);
    assert.equal(resolveBotBudget(15).intelligence, 10);

    // 2. Targeted regression for opening seat=1 corner state (sequence=1):
    //    level 2 uses hunter (turn_left), level 3..10 use evaluator (move_forward), never falling back at level 10
    let cornerState = tanks.create({
      seats: 4,
      options: {
        map: 'bastion',
        spawns: [
          { x: 11, y: 1, dir: 'W' },
          { x: 1, y: 1, dir: 'S' },
          { x: 11, y: 11, dir: 'N' },
          { x: 1, y: 11, dir: 'E' },
        ],
      },
    });
    cornerState = tanks.apply(cornerState, 0, 'wait');
    assert.deepEqual(tanks.actors(cornerState), [1, 2, 3]);
    const cornerView1 = tanks.observe(cornerState, 1);
    const cornerLegal1 = tanks.legal(cornerState, 1);

    assert.equal(tanks.bot(cornerView1, cornerLegal1, 2), 'turn_left');
    assert.equal(tanks.bot(cornerView1, cornerLegal1, 'easy'), 'turn_left');
    for (const lvl of [3, 4, 5, 6, 7, 8, 9, 10, '3', '10', 'level10', 'normal', 'medium', 'hard', 'expert', 'master']) {
      assert.equal(
        tanks.bot(cornerView1, cornerLegal1, lvl),
        'move_forward',
        `expected move_forward for level=${String(lvl)}`,
      );
    }

    // Seed=1, seats=4, sequence=1, seat=1 check: level 10 matches top-tier evaluator (never falls back to hunter)
    let seeded = tanks.create({ seats: 4, rng: createRng(1) });
    const seat0Action = tanks.bot(tanks.observe(seeded, 0), tanks.legal(seeded, 0), 5);
    seeded = tanks.apply(seeded, 0, seat0Action);
    assert.deepEqual(tanks.actors(seeded), [1, 2, 3]);
    const seededView1 = tanks.observe(seeded, 1);
    const seededLegal1 = tanks.legal(seeded, 1);
    const seededLegalIds = new Set(seededLegal1.map((a) => a.id));

    for (let lvl = 1; lvl <= 10; lvl += 1) {
      const picked = tanks.bot(seededView1, seededLegal1, lvl);
      assert.ok(seededLegalIds.has(picked), `level ${lvl} returned illegal action ${picked}`);
      if (lvl >= 3) {
        const expected = tanks.evaluate(seededView1, seededLegal1, resolveBotBudget(lvl)).bestAction;
        assert.equal(picked, expected, `level ${lvl} must follow its evaluator effort bucket`);
      }
    }

    // 3. Evaluator actual sample counts strictly increase across evaluator intelligence tiers 3..10
    let prevSamples = 0;
    for (let lvl = 3; lvl <= 10; lvl += 1) {
      const ev = tanks.evaluate(seededView1, seededLegal1, { intelligence: lvl });
      assert.ok(
        ev.samples > prevSamples,
        `expected evaluate samples at intelligence=${lvl} (${ev.samples}) > previous (${prevSamples})`,
      );
      prevSamples = ev.samples;
    }

    // 4. Higher tactical depth catches enemy loaded sightline exposure missed by depth=1
    const ambushState = tanks.create({
      seats: 4,
      options: {
        map: 'bastion',
        spawns: [
          { x: 4, y: 5, dir: 'E' },
          { x: 5, y: 7, dir: 'N', cooldown: 0 },
          { x: 1, y: 1, dir: 'E' },
          { x: 11, y: 11, dir: 'W' },
        ],
      },
    });
    const ambushView = tanks.observe(ambushState, 0);
    const ambushLegal = tanks.legal(ambushState, 0);
    const evalShallow = tanks.evaluate(ambushView, ambushLegal, { intelligence: 3 });
    const evalDeep = tanks.evaluate(ambushView, ambushLegal, { intelligence: 5 });
    assert.ok(evalDeep.samples > evalShallow.samples);
    assert.ok(
      evalDeep.values.move_forward < evalShallow.values.move_forward,
      'depth>=2 evaluator should penalize stepping into an armed enemy firing lane',
    );
  });

  it('declares botContract with Chinese labels/aliases and exports a real shared-platform sample-profile.json accepted by parseBotProfile', () => {
    assert.equal(tanks.botContract, botContract);
    assert.equal(botContract.version, 1);
    assert.equal(botContract.game, 'tanks');
    assert.deepEqual(botContract.actions, CANONICAL_ACTIONS);
    assert.deepEqual(botContract.signals, ALLOWED_SIGNAL_KEYS);
    assert.deepEqual(botContract.ops, SHARED_PROFILE_OPS);
    assert.equal(botContract.fallback, 'wait');
    assert.equal(botContract.defaultFallback, 'wait');
    assert.equal(Object.keys(botContract.actionLabels).length, CANONICAL_ACTIONS.length);
    assert.equal(Object.keys(botContract.signalLabels).length, ALLOWED_SIGNAL_KEYS.length);

    for (const actionId of CANONICAL_ACTIONS) {
      assert.equal(typeof botContract.actionLabels[actionId], 'string');
      assert.ok(/[\u4e00-\u9fff]/.test(botContract.actionLabels[actionId]), `missing Chinese actionLabel for ${actionId}`);
    }
    for (const signalKey of ALLOWED_SIGNAL_KEYS) {
      assert.equal(typeof botContract.signalLabels[signalKey], 'string');
      assert.ok(/[\u4e00-\u9fff]/.test(botContract.signalLabels[signalKey]), `missing Chinese signalLabel for ${signalKey}`);
    }

    // Verify every alias points to an actual declared & observed canonical ID without colliding with another label
    const probeState = tanks.create({ seats: 4, rng: createRng(17) });
    const probeSig = tanks.signals(tanks.observe(probeState, 0), tanks.legal(probeState, 0));
    for (const [alias, target] of Object.entries(botContract.actionAliases)) {
      assert.ok(CANONICAL_ACTIONS.includes(target), `actionAlias ${alias} -> ${target} not in actions`);
      for (const [id, label] of Object.entries(botContract.actionLabels)) {
        if (label === alias) {
          assert.equal(id, target, `actionAlias ${alias} collides with actionLabel for ${id}`);
        }
      }
    }
    for (const [alias, target] of Object.entries(botContract.signalAliases)) {
      assert.ok(ALLOWED_SIGNAL_KEYS.includes(target), `signalAlias ${alias} -> ${target} not in signals`);
      assert.ok(Number.isFinite(probeSig[target]), `signalAlias target ${target} missing from signals()`);
      for (const [id, label] of Object.entries(botContract.signalLabels)) {
        if (label === alias) {
          assert.equal(id, target, `signalAlias ${alias} collides with signalLabel for ${id}`);
        }
      }
    }

    const rawSample = readFileSync(new URL('./sample-profile.json', import.meta.url), 'utf8');
    const profileFromFile = JSON.parse(rawSample);
    assert.deepEqual(profileFromFile, SAMPLE_BOT_PROFILE);
    assert.deepEqual(profileFromFile, tanks.sampleProfile);
    assert.deepEqual(profileFromFile, botContract.sampleProfile);

    const parsedSample = parseBotProfile(rawSample, botContract);
    assert.deepEqual(parsedSample, SAMPLE_BOT_PROFILE);
    assert.deepEqual(parseBotProfile(JSON.stringify(SAMPLE_BOT_PROFILE), botContract), SAMPLE_BOT_PROFILE);
    assert.deepEqual(parseBotProfile(JSON.stringify(botContract.sampleProfile), botContract), SAMPLE_BOT_PROFILE);

    assert.equal(profileFromFile.version, 1);
    assert.equal(typeof profileFromFile.name, 'string');
    assert.equal(profileFromFile.game, 'tanks');
    assert.ok(
      Number.isInteger(profileFromFile.intelligence) &&
        profileFromFile.intelligence >= 1 &&
        profileFromFile.intelligence <= 10,
    );
    assert.ok(CANONICAL_ACTIONS.includes(profileFromFile.fallback));
    assert.notEqual(profileFromFile.fallback, 'bot');
    assert.ok(Array.isArray(profileFromFile.rules) && profileFromFile.rules.length >= 3);
    for (const rule of profileFromFile.rules) {
      assert.equal(typeof rule.when, 'object');
      assert.equal(Array.isArray(rule.when), false);
      assert.ok(botContract.signals.includes(rule.when.signal));
      assert.ok(SHARED_PROFILE_OPS.includes(rule.when.op));
      assert.notEqual(rule.when.op, '==');
      assert.equal(typeof rule.when.value, 'number');
      assert.ok(botContract.actions.includes(rule.action));
    }
    assert.equal(validateTacticScript(profileFromFile).valid, true);

    // Real shared validator rejects legacy/invalid fields, mismatched game, out-of-range intelligence, and hidden signals
    assert.throws(() => parseBotProfile(JSON.stringify({ ...profileFromFile, fallback: 'bot' }), botContract));
    assert.throws(() =>
      parseBotProfile(
        JSON.stringify({
          ...profileFromFile,
          rules: [{ when: { signal: 'frontBlocked', op: '==', value: 1 }, action: 'turn_right' }],
        }),
        botContract,
      ),
    );
    assert.throws(() => parseBotProfile(JSON.stringify({ ...profileFromFile, game: 'chess' }), botContract));
    assert.throws(() =>
      parseBotProfile(
        JSON.stringify({
          ...profileFromFile,
          rules: [{ when: { signal: 'pendingInputs', op: 'eq', value: 1 }, action: 'fire' }],
        }),
        botContract,
      ),
    );
    assert.equal(validateTacticScript({ ...profileFromFile, game: 'chess' }).valid, false);
    assert.equal(validateTacticScript({ ...profileFromFile, intelligence: 11 }).valid, false);

    // 1. Sample file drives FIRE when enemy is in clear front sight (via both chooseBotAction and tanks.bot)
    const fireState = tanks.create({
      seats: 4,
      options: {
        spawns: [
          { x: 3, y: 5, dir: 'E' },
          { x: 7, y: 5, dir: 'W' },
          { x: 1, y: 1, dir: 'E' },
          { x: 11, y: 11, dir: 'W' },
        ],
      },
    });
    const fireView = tanks.observe(fireState, 0);
    const fireLegal = tanks.legal(fireState, 0);
    assert.equal(chooseBotAction(parsedSample, tanks.signals(fireView, fireLegal), fireLegal), 'fire');
    assert.equal(tanks.bot(fireView, fireLegal, profileFromFile), 'fire');

    // 2. Sample file drives TURN (turn_right on wall block, turn_left on enemy to left)
    const blockState = tanks.create({
      seats: 4,
      options: {
        spawns: [
          { x: 1, y: 1, dir: 'N' },
          { x: 11, y: 1, dir: 'S' },
          { x: 11, y: 11, dir: 'W' },
          { x: 1, y: 11, dir: 'E' },
        ],
      },
    });
    const blockView = tanks.observe(blockState, 0);
    const blockLegal = tanks.legal(blockState, 0);
    assert.equal(chooseBotAction(parsedSample, tanks.signals(blockView, blockLegal), blockLegal), 'turn_right');
    assert.equal(tanks.bot(blockView, blockLegal, profileFromFile), 'turn_right');

    const flankState = tanks.create({
      seats: 4,
      options: {
        spawns: [
          { x: 5, y: 5, dir: 'S' },
          { x: 8, y: 5, dir: 'W' },
          { x: 1, y: 1, dir: 'E' },
          { x: 11, y: 11, dir: 'W' },
        ],
      },
    });
    const flankView = tanks.observe(flankState, 0);
    const flankLegal = tanks.legal(flankState, 0);
    assert.equal(chooseBotAction(parsedSample, tanks.signals(flankView, flankLegal), flankLegal), 'turn_left');
    assert.equal(tanks.bot(flankView, flankLegal, profileFromFile), 'turn_left');

    // 3. Sample file drives MOVE when front path is clear and safe
    const moveState = tanks.create({
      seats: 4,
      options: {
        spawns: [
          { x: 1, y: 1, dir: 'E' },
          { x: 11, y: 1, dir: 'S' },
          { x: 11, y: 11, dir: 'W' },
          { x: 1, y: 11, dir: 'N' },
        ],
      },
    });
    const moveView = tanks.observe(moveState, 0);
    const moveLegal = tanks.legal(moveState, 0);
    assert.equal(chooseBotAction(parsedSample, tanks.signals(moveView, moveLegal), moveLegal), 'move_forward');
    assert.equal(tanks.bot(moveView, moveLegal, profileFromFile), 'move_forward');

    // 4. When no rule matches (front tile threatened by shell), legal fallback 'wait' avoids stepping into fire
    const threatState = tanks.create({
      seats: 4,
      options: {
        spawns: [
          { x: 3, y: 5, dir: 'E' },
          { x: 11, y: 1, dir: 'S' },
          { x: 11, y: 11, dir: 'W' },
          { x: 1, y: 11, dir: 'N' },
        ],
        projectiles: [{ owner: 1, x: 4, y: 5, dir: 'S' }],
      },
    });
    const threatView = tanks.observe(threatState, 0);
    const threatLegal = tanks.legal(threatState, 0);
    assert.equal(chooseBotAction(parsedSample, tanks.signals(threatView, threatLegal), threatLegal), 'wait');
    const threatRes = runTacticScript(profileFromFile, threatView, threatLegal);
    assert.equal(threatRes.fallbackUsed, true);
    assert.equal(threatRes.fallbackReason, 'no_matching_legal_rule');
    assert.equal(threatRes.action, 'wait');
  });

  it('compiles exact Chinese phrase via real compileStrategy, executes via chooseBotAction, and distinguishes two board trajectories', () => {
    const rightDraft = compileStrategy(
      {
        game: 'tanks',
        name: '中文右转巡逻',
        intelligence: 6,
        text: '前方阻挡则转向，可见对手且路径通畅则发射，否则巡逻',
      },
      tanks.botContract,
    );
    assert.equal(rightDraft.ready, true);
    assert.deepEqual(rightDraft.diagnostics, []);
    assert.ok(rightDraft.profile);
    assert.equal(rightDraft.profile.fallback, 'move_forward');
    assert.deepEqual(rightDraft.profile.rules, [
      { when: { signal: 'frontBlocked', op: 'eq', value: 1 }, action: 'turn_right' },
      {
        when: {
          all: [
            { signal: 'enemyInSight', op: 'eq', value: 1 },
            { signal: 'frontClear', op: 'eq', value: 1 },
          ],
        },
        action: 'fire',
      },
    ]);
    assert.deepEqual(
      parseBotProfile(JSON.stringify(rightDraft.profile), tanks.botContract),
      rightDraft.profile,
    );
    assert.equal(validateTacticScript(rightDraft.profile).valid, true);

    // Verify combat fire, wall-blocked sightline, cooldown legality, wall turn, and clear patrol
    const combatState = tanks.create({
      seats: 4,
      options: {
        spawns: [
          { x: 3, y: 5, dir: 'E' },
          { x: 7, y: 5, dir: 'W' },
          { x: 1, y: 1, dir: 'E' },
          { x: 11, y: 11, dir: 'W' },
        ],
      },
    });
    const combatView = tanks.observe(combatState, 0);
    const combatLegal = tanks.legal(combatState, 0);
    assert.equal(
      chooseBotAction(rightDraft.profile, tanks.signals(combatView, combatLegal), combatLegal),
      'fire',
    );
    assert.equal(tanks.bot(combatView, combatLegal, rightDraft.profile), 'fire');

    const cooldownState = tanks.create({
      seats: 4,
      options: {
        spawns: [
          { x: 3, y: 5, dir: 'E', cooldown: 2 },
          { x: 7, y: 5, dir: 'W' },
          { x: 1, y: 1, dir: 'E' },
          { x: 11, y: 11, dir: 'W' },
        ],
      },
    });
    const cdView = tanks.observe(cooldownState, 0);
    const cdLegal = tanks.legal(cooldownState, 0);
    assert.equal(
      chooseBotAction(rightDraft.profile, tanks.signals(cdView, cdLegal), cdLegal),
      'move_forward',
    );
    assert.equal(tanks.bot(cdView, cdLegal, rightDraft.profile), 'move_forward');

    const occludedState = tanks.create({
      seats: 4,
      options: {
        map: 'bastion',
        spawns: [
          { x: 1, y: 1, dir: 'E' },
          { x: 11, y: 1, dir: 'W' },
          { x: 11, y: 11, dir: 'W' },
          { x: 1, y: 11, dir: 'N' },
        ],
      },
    });
    const occView = tanks.observe(occludedState, 0);
    const occLegal = tanks.legal(occludedState, 0);
    assert.equal(
      chooseBotAction(rightDraft.profile, tanks.signals(occView, occLegal), occLegal),
      'move_forward',
    );

    const wallState = tanks.create({
      seats: 4,
      options: {
        spawns: [
          { x: 1, y: 1, dir: 'N' },
          { x: 11, y: 1, dir: 'S' },
          { x: 11, y: 11, dir: 'W' },
          { x: 1, y: 11, dir: 'E' },
        ],
      },
    });
    const wallView = tanks.observe(wallState, 0);
    const wallLegal = tanks.legal(wallState, 0);
    assert.equal(
      chooseBotAction(rightDraft.profile, tanks.signals(wallView, wallLegal), wallLegal),
      'turn_right',
    );

    // Contrasting compiled Chinese strategy produces a distinct real board trajectory
    const leftDraft = compileStrategy(
      {
        game: 'tanks',
        name: '中文左转巡逻',
        intelligence: 6,
        text: '前方阻挡则左转，可见对手且路径通畅则发射，否则巡逻',
      },
      tanks.botContract,
    );
    assert.equal(leftDraft.ready, true);
    assert.deepEqual(leftDraft.diagnostics, []);
    assert.equal(leftDraft.profile.rules[0].action, 'turn_left');

    function runCompiledTrajectory(profile, ticks = 8) {
      let state = tanks.create({
        seats: 4,
        options: {
          map: 'bastion',
          spawns: [
            { x: 1, y: 1, dir: 'E' },
            { x: 11, y: 1, dir: 'S' },
            { x: 11, y: 11, dir: 'W' },
            { x: 1, y: 11, dir: 'N' },
          ],
        },
      });
      const trail = [{ x: state.tanks[0].x, y: state.tanks[0].y, dir: state.tanks[0].dir }];
      for (let t = 0; t < ticks; t += 1) {
        const view0 = tanks.observe(state, 0);
        const legal0 = tanks.legal(state, 0);
        const action0 = chooseBotAction(profile, tanks.signals(view0, legal0), legal0);
        assert.equal(tanks.bot(view0, legal0, profile), action0);
        state = stepTick(state, { 0: action0, 1: 'wait', 2: 'wait', 3: 'wait' });
        trail.push({ x: state.tanks[0].x, y: state.tanks[0].y, dir: state.tanks[0].dir });
      }
      return trail;
    }

    const rightTrail = runCompiledTrajectory(rightDraft.profile, 8);
    const leftTrail = runCompiledTrajectory(leftDraft.profile, 8);
    assert.deepEqual(rightTrail[4], { x: 5, y: 1, dir: 'E' });
    assert.deepEqual(leftTrail[4], { x: 5, y: 1, dir: 'E' });
    assert.deepEqual(rightTrail[8], { x: 5, y: 4, dir: 'S' });
    assert.deepEqual(leftTrail[8], { x: 3, y: 1, dir: 'W' });
    assert.notDeepEqual(rightTrail, leftTrail);

    // Rejects undeclared/hidden terms cleanly
    const hiddenDraft = compileStrategy(
      {
        game: 'tanks',
        name: '非法越权测试',
        intelligence: 5,
        text: 'pendingInputs 等于 1 则 发射，否则 待机',
      },
      tanks.botContract,
    );
    assert.equal(hiddenDraft.ready, false);
    assert.equal(hiddenDraft.profile, null);
    assert.ok(hiddenDraft.diagnostics.length > 0);
  });

  it('runs deterministic full 4-seat and 6-seat bot matches to completion and replays identically', () => {
    function playFullBotMatch(seats, seed, profiles) {
      let state = tanks.create({ seats, rng: createRng(seed), options: { maxTicks: 60 } });
      const actionLog = [];

      while (tanks.outcome(state) === null) {
        // Verify JSON serialization round-trip mid-game
        if (state.tick === 5 && Object.keys(state.pendingInputs).length === 0) {
          state = JSON.parse(JSON.stringify(state));
        }
        const active = tanks.actors(state);
        assert.ok(active.length > 0, 'non-terminal state must have active actors');
        for (const seat of active) {
          const view = tanks.observe(state, seat);
          const legalActions = tanks.legal(state, seat);
          const actionId = tanks.bot(view, legalActions, profiles[seat]);
          assert.ok(
            legalActions.some((a) => a.id === actionId),
            `bot returned illegal action ${actionId}`,
          );
          actionLog.push([seat, actionId]);
          state = tanks.apply(state, seat, actionId);
        }
      }

      assert.deepEqual(tanks.actors(state), []);
      const out = tanks.outcome(state);
      assert.ok(out.winners.length >= 1);
      assert.equal(out.scores.length, seats);
      return { finalState: state, actionLog, out };
    }

    // 4-seat contrasting scripts match + exact action-log deterministic replay
    const profiles4 = ['patrol_clockwise', 'patrol_counterclockwise', 'hunter', 'sentinel'];
    const run4A = playFullBotMatch(4, 202601, profiles4);
    const run4B = playFullBotMatch(4, 202601, profiles4);
    assert.deepEqual(run4A.finalState, run4B.finalState);

    // Replay purely from actionLog without invoking bots
    let replayed = tanks.create({ seats: 4, rng: createRng(202601), options: { maxTicks: 60 } });
    for (const [seat, actionId] of run4A.actionLog) {
      replayed = tanks.apply(replayed, seat, actionId);
    }
    assert.deepEqual(replayed, run4A.finalState);

    // 6-seat mixed difficulty levels ('easy', 'normal', 'hard') match
    const profiles6 = ['easy', 'normal', 'hard', 'patrol_clockwise', 'patrol_counterclockwise', 'sentinel'];
    const run6A = playFullBotMatch(6, 202606, profiles6);
    const run6B = playFullBotMatch(6, 202606, profiles6);
    assert.deepEqual(run6A.finalState, run6B.finalState);
  });

  it('matches golden renderer observe fixture and contrasting script fixtures in fixtures.json', () => {
    const fixtures = JSON.parse(
      readFileSync(new URL('./fixtures.json', import.meta.url), 'utf8'),
    );

    const { setup, expectedViewSeat0 } = fixtures.rendererObserveFixture;
    let state = tanks.create({ seats: setup.seats, options: setup.options });
    state = stepTick(state, setup.tick0Actions);
    assert.deepEqual(tanks.observe(state, 0), expectedViewSeat0);

    const cwScript = parseTacticText(fixtures.contrastingPatrolScripts.clockwiseText);
    const ccwScript = parseTacticText(fixtures.contrastingPatrolScripts.counterClockwiseText);
    assert.equal(validateTacticScript(cwScript).valid, true);
    assert.equal(validateTacticScript(ccwScript).valid, true);
  });
});
