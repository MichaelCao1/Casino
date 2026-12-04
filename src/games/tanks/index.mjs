/**
 * 坦克大战 (Tank Battle) — 4–6 席抽象街机同步固定 Tick 规则插件
 * 遵循 CONTRACT.md v1 与 MASTER_PROMPT.md
 * 零外部依赖，Node 24 原生 ESM，状态与视图完全 JSON 可序列化且确定性可重放。
 */

export const GAME_ID = 'tanks';
export const GAME_TITLE = '坦克大战';
export const ENGINE_VERSION = '1.0.0';
export const EVALUATOR_VERSION = 'tanks-eval-v1';
export const OBSERVE_SCHEMA_VERSION = 1;
export const MIN_SEATS = 4;
export const MAX_SEATS = 6;

export const DEFAULT_MAX_TICKS = 80;
export const DEFAULT_MAX_HP = 3;
export const DEFAULT_FIRE_COOLDOWN = 2;
export const DEFAULT_PROJECTILE_SPEED = 2;
export const DEFAULT_MAP_ID = 'bastion';

export const DIRS = Object.freeze(['N', 'E', 'S', 'W']);

export const DIR_VECTORS = Object.freeze({
  N: Object.freeze({ dx: 0, dy: -1, label: '北' }),
  E: Object.freeze({ dx: 1, dy: 0, label: '东' }),
  S: Object.freeze({ dx: 0, dy: 1, label: '南' }),
  W: Object.freeze({ dx: -1, dy: 0, label: '西' }),
});

export const SEAT_COLORS = Object.freeze([
  '#38bdf8', // 1号：天蓝
  '#f59e0b', // 2号：琥珀
  '#10b981', // 3号：翡翠
  '#f43f5e', // 4号：玫红
  '#a855f7', // 5号：紫罗兰
  '#14b8a6', // 6号：青绿
]);

export const TILE_TYPES = Object.freeze({
  EMPTY: 'empty',
  STEEL: 'steel',
  BRICK: 'brick',
});

const CHAR_TO_TILE = Object.freeze({
  '.': TILE_TYPES.EMPTY,
  '#': TILE_TYPES.STEEL,
  B: TILE_TYPES.BRICK,
});

export const ACTION_DEFS = Object.freeze({
  move_forward: Object.freeze({
    id: 'move_forward',
    label: '前进',
    hotkey: 'W',
    category: 'move',
    description: '沿当前朝向前进 1 格',
  }),
  turn_left: Object.freeze({
    id: 'turn_left',
    label: '左转',
    hotkey: 'A',
    category: 'turn',
    description: '原地逆时针旋转 90°',
  }),
  turn_right: Object.freeze({
    id: 'turn_right',
    label: '右转',
    hotkey: 'D',
    category: 'turn',
    description: '原地顺时针旋转 90°',
  }),
  move_backward: Object.freeze({
    id: 'move_backward',
    label: '后退',
    hotkey: 'S',
    category: 'move',
    description: '保持朝向不变并后退 1 格',
  }),
  fire: Object.freeze({
    id: 'fire',
    label: '开火',
    hotkey: 'Space',
    category: 'combat',
    description: '沿当前朝向发射一枚炮弹',
  }),
  wait: Object.freeze({
    id: 'wait',
    label: '待机',
    hotkey: 'E',
    category: 'wait',
    isDefault: true,
    timeoutFallback: true,
    description: '原地待命 1 刻并继续冷却',
  }),
});

export const CANONICAL_ACTIONS = Object.freeze([
  'move_forward',
  'turn_left',
  'turn_right',
  'move_backward',
  'fire',
  'wait',
]);

const ACTION_ALIASES = Object.freeze({
  move_forward: 'move_forward',
  forward: 'move_forward',
  up: 'move_forward',
  w: 'move_forward',
  arrowup: 'move_forward',
  前进: 'move_forward',

  move_backward: 'move_backward',
  backward: 'move_backward',
  back: 'move_backward',
  reverse: 'move_backward',
  down: 'move_backward',
  s: 'move_backward',
  arrowdown: 'move_backward',
  后退: 'move_backward',

  turn_left: 'turn_left',
  left: 'turn_left',
  a: 'turn_left',
  arrowleft: 'turn_left',
  左转: 'turn_left',

  turn_right: 'turn_right',
  right: 'turn_right',
  d: 'turn_right',
  arrowright: 'turn_right',
  右转: 'turn_right',

  fire: 'fire',
  shoot: 'fire',
  f: 'fire',
  space: 'fire',
  ' ': 'fire',
  enter: 'fire',
  开火: 'fire',
  射击: 'fire',

  wait: 'wait',
  hold: 'wait',
  stay: 'wait',
  noop: 'wait',
  e: 'wait',
  '.': 'wait',
  待机: 'wait',
});

export const MAPS = Object.freeze({
  bastion: Object.freeze({
    id: 'bastion',
    name: '堡垒街区',
    grid: Object.freeze([
      '#############',
      '#.....B.....#',
      '#.#B.....B#.#',
      '#.B.......B.#',
      '#...B.#.B...#',
      '#...........#',
      '#B..#.B.#..B#',
      '#...........#',
      '#...B.#.B...#',
      '#.B.......B.#',
      '#.#B.....B#.#',
      '#.....B.....#',
      '#############',
    ]),
    spawns: Object.freeze([
      Object.freeze({ x: 1, y: 1, facings: Object.freeze(['E', 'S']) }),
      Object.freeze({ x: 11, y: 1, facings: Object.freeze(['S', 'W']) }),
      Object.freeze({ x: 11, y: 11, facings: Object.freeze(['W', 'N']) }),
      Object.freeze({ x: 1, y: 11, facings: Object.freeze(['N', 'E']) }),
      Object.freeze({ x: 6, y: 2, facings: Object.freeze(['E', 'W']) }),
      Object.freeze({ x: 6, y: 10, facings: Object.freeze(['W', 'E']) }),
    ]),
  }),
  crossroads: Object.freeze({
    id: 'crossroads',
    name: '十字要冲',
    grid: Object.freeze([
      '#############',
      '#...B...B...#',
      '#.#.B...B.#.#',
      '#.....#.....#',
      '#BB.......BB#',
      '#....B.B....#',
      '#..#.....#..#',
      '#....B.B....#',
      '#BB.......BB#',
      '#.....#.....#',
      '#.#.B...B.#.#',
      '#...B...B...#',
      '#############',
    ]),
    spawns: Object.freeze([
      Object.freeze({ x: 1, y: 1, facings: Object.freeze(['E', 'S']) }),
      Object.freeze({ x: 11, y: 1, facings: Object.freeze(['W', 'S']) }),
      Object.freeze({ x: 11, y: 11, facings: Object.freeze(['W', 'N']) }),
      Object.freeze({ x: 1, y: 11, facings: Object.freeze(['E', 'N']) }),
      Object.freeze({ x: 6, y: 1, facings: Object.freeze(['E', 'W']) }),
      Object.freeze({ x: 6, y: 11, facings: Object.freeze(['W', 'E']) }),
    ]),
  }),
});

export const SCRIPT_LIMITS = Object.freeze({
  maxBytes: 16384,
  maxRules: 32,
  maxConditionsPerRule: 8,
  maxOps: 256,
  maxStringLen: 64,
});

export const ALLOWED_SCRIPT_OPS = Object.freeze(['==', '!=', '<', '<=', '>', '>=']);
export const SHARED_PROFILE_OPS = Object.freeze(['eq', 'lt', 'lte', 'gt', 'gte']);

export const ALLOWED_SIGNAL_KEYS = Object.freeze([
  'alive',
  'hp',
  'hpRatio',
  'cooldown',
  'canFire',
  'frontBlocked',
  'frontClear',
  'frontWall',
  'frontBrick',
  'frontSteel',
  'frontTank',
  'backBlocked',
  'leftBlocked',
  'rightBlocked',
  'enemyInSight',
  'enemyInSightDistance',
  'enemyToLeft',
  'enemyToRight',
  'enemyBehind',
  'enemyAnyAxis',
  'nearestEnemyDistance',
  'nearestEnemyFront',
  'nearestEnemyLeft',
  'nearestEnemyRight',
  'nearestEnemyBack',
  'incomingThreat',
  'frontSafe',
  'backSafe',
  'tick',
  'ticksRemaining',
  'aliveOpponents',
  'tickParity',
  'turnPhase',
  'legalCount',
]);

const ALLOWED_SIGNAL_SET = new Set(ALLOWED_SIGNAL_KEYS);
const ALLOWED_OP_SET = new Set([...ALLOWED_SCRIPT_OPS, ...SHARED_PROFILE_OPS]);
const ALLOWED_ACTION_SET = new Set(CANONICAL_ACTIONS);
const ALLOWED_FALLBACK_MODES = new Set(['bot', 'first', 'last', 'auto', 'default']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const ACTION_LABELS = Object.freeze({
  move_forward: '前进',
  turn_left: '左转',
  turn_right: '右转',
  move_backward: '后退',
  fire: '开火',
  wait: '待机',
});

export const BOT_ACTION_ALIASES = Object.freeze({
  巡逻: 'move_forward',
  前进巡逻: 'move_forward',
  前移: 'move_forward',
  推进: 'move_forward',
  转向: 'turn_right',
  向右转: 'turn_right',
  顺时针转向: 'turn_right',
  向左转: 'turn_left',
  逆时针转向: 'turn_left',
  后撤: 'move_backward',
  撤退: 'move_backward',
  发射: 'fire',
  射击: 'fire',
  开炮: 'fire',
  等待: 'wait',
  停留: 'wait',
  原地待机: 'wait',
});

export const SIGNAL_LABELS = Object.freeze({
  alive: '自身存活',
  hp: '当前生命值',
  hpRatio: '生命值比例',
  cooldown: '火炮冷却刻数',
  canFire: '当前可开火',
  frontBlocked: '前方受阻',
  frontClear: '前方路径通畅',
  frontWall: '前方有墙体',
  frontBrick: '前方为砖墙',
  frontSteel: '前方为钢墙',
  frontTank: '前方有坦克',
  backBlocked: '后方受阻',
  leftBlocked: '左侧受阻',
  rightBlocked: '右侧受阻',
  enemyInSight: '前方直瞄可见敌方',
  enemyInSightDistance: '前方直瞄敌方距离',
  enemyToLeft: '左侧直瞄可见敌方',
  enemyToRight: '右侧直瞄可见敌方',
  enemyBehind: '后方直瞄可见敌方',
  enemyAnyAxis: '任一轴向可见敌方',
  nearestEnemyDistance: '最近敌方距离',
  nearestEnemyFront: '最近敌方在前方',
  nearestEnemyLeft: '最近敌方在左侧',
  nearestEnemyRight: '最近敌方在右侧',
  nearestEnemyBack: '最近敌方在后方',
  incomingThreat: '存在来袭弹道威胁',
  frontSafe: '前进格安全',
  backSafe: '后退格安全',
  tick: '当前刻数',
  ticksRemaining: '剩余刻数',
  aliveOpponents: '存活敌方数量',
  tickParity: '刻数奇偶',
  turnPhase: '四刻周期相位',
  legalCount: '合法动作数量',
});

export const BOT_SIGNAL_ALIASES = Object.freeze({
  前方阻挡: 'frontBlocked',
  前方有阻挡: 'frontBlocked',
  前方被阻挡: 'frontBlocked',
  前方遇阻: 'frontBlocked',
  路径通畅: 'frontClear',
  前方通畅: 'frontClear',
  前路通畅: 'frontClear',
  前方无阻: 'frontClear',
  可见对手: 'enemyInSight',
  可见敌方: 'enemyInSight',
  发现对手: 'enemyInSight',
  发现敌方: 'enemyInSight',
  前方可见对手: 'enemyInSight',
  前方可见敌方: 'enemyInSight',
  左侧可见对手: 'enemyToLeft',
  左侧可见敌方: 'enemyToLeft',
  右侧可见对手: 'enemyToRight',
  右侧可见敌方: 'enemyToRight',
  后方可见对手: 'enemyBehind',
  后方可见敌方: 'enemyBehind',
  可发射: 'canFire',
  可以发射: 'canFire',
  可开火: 'canFire',
  可以开火: 'canFire',
  来袭威胁: 'incomingThreat',
  弹道威胁: 'incomingThreat',
  前方安全: 'frontSafe',
  后方安全: 'backSafe',
  前方有砖墙: 'frontBrick',
  前方有钢墙: 'frontSteel',
  左侧阻挡: 'leftBlocked',
  右侧阻挡: 'rightBlocked',
  后方阻挡: 'backBlocked',
});

export const SAMPLE_BOT_PROFILE = Object.freeze({
  version: 1,
  name: '堡垒巡逻炮手',
  game: GAME_ID,
  intelligence: 7,
  fallback: 'wait',
  rules: Object.freeze([
    Object.freeze({
      when: Object.freeze({ signal: 'enemyInSight', op: 'eq', value: 1 }),
      action: 'fire',
    }),
    Object.freeze({
      when: Object.freeze({ signal: 'enemyToLeft', op: 'eq', value: 1 }),
      action: 'turn_left',
    }),
    Object.freeze({
      when: Object.freeze({ signal: 'enemyToRight', op: 'eq', value: 1 }),
      action: 'turn_right',
    }),
    Object.freeze({
      when: Object.freeze({ signal: 'frontBlocked', op: 'eq', value: 1 }),
      action: 'turn_right',
    }),
    Object.freeze({
      when: Object.freeze({ signal: 'frontSafe', op: 'eq', value: 1 }),
      action: 'move_forward',
    }),
  ]),
});

export const sampleProfile = SAMPLE_BOT_PROFILE;

export const botContract = Object.freeze({
  version: 1,
  game: GAME_ID,
  actions: CANONICAL_ACTIONS,
  signals: ALLOWED_SIGNAL_KEYS,
  ops: SHARED_PROFILE_OPS,
  actionLabels: ACTION_LABELS,
  actionAliases: BOT_ACTION_ALIASES,
  signalLabels: SIGNAL_LABELS,
  signalAliases: BOT_SIGNAL_ALIASES,
  fallback: 'wait',
  defaultFallback: 'wait',
  intelligenceRange: Object.freeze({ min: 1, max: 10, default: 5 }),
  sampleProfile: SAMPLE_BOT_PROFILE,
});

export const TACTIC_PRESETS = Object.freeze({
  patrol_clockwise: Object.freeze({
    name: '顺时针巡逻',
    id: 'patrol_clockwise',
    version: '1.0.0',
    style: 'patrol',
    description: '前方阻挡则右转，可见对手且路径通畅则发射，否则前进巡逻',
    defaultAction: 'wait',
    rules: Object.freeze([
      Object.freeze({
        id: 'fire_clear_sight',
        priority: 100,
        when: Object.freeze([
          Object.freeze({ signal: 'enemyInSight', op: '==', value: 1 }),
          Object.freeze({ signal: 'canFire', op: '==', value: 1 }),
        ]),
        action: 'fire',
      }),
      Object.freeze({
        id: 'turn_right_on_block',
        priority: 80,
        when: Object.freeze([
          Object.freeze({ signal: 'frontBlocked', op: '==', value: 1 }),
        ]),
        action: 'turn_right',
      }),
      Object.freeze({
        id: 'advance_patrol',
        priority: 10,
        when: Object.freeze([]),
        action: 'move_forward',
      }),
    ]),
  }),

  patrol_counterclockwise: Object.freeze({
    name: '逆时针巡逻',
    id: 'patrol_counterclockwise',
    version: '1.0.0',
    style: 'patrol',
    description: '前方阻挡则左转，可见对手且路径通畅则发射，否则前进巡逻',
    defaultAction: 'wait',
    rules: Object.freeze([
      Object.freeze({
        id: 'fire_clear_sight',
        priority: 100,
        when: Object.freeze([
          Object.freeze({ signal: 'enemyInSight', op: '==', value: 1 }),
          Object.freeze({ signal: 'canFire', op: '==', value: 1 }),
        ]),
        action: 'fire',
      }),
      Object.freeze({
        id: 'turn_left_on_block',
        priority: 80,
        when: Object.freeze([
          Object.freeze({ signal: 'frontBlocked', op: '==', value: 1 }),
        ]),
        action: 'turn_left',
      }),
      Object.freeze({
        id: 'advance_patrol',
        priority: 10,
        when: Object.freeze([]),
        action: 'move_forward',
      }),
    ]),
  }),

  hunter: Object.freeze({
    name: '主动追击',
    id: 'hunter',
    version: '1.0.0',
    style: 'aggressive',
    description: '优先规避来袭弹道，发现目标立即转向与开火，必要时破砖推进',
    defaultAction: 'wait',
    rules: Object.freeze([
      Object.freeze({
        id: 'dodge_forward',
        priority: 120,
        when: Object.freeze([
          Object.freeze({ signal: 'incomingThreat', op: '==', value: 1 }),
          Object.freeze({ signal: 'frontSafe', op: '==', value: 1 }),
        ]),
        action: 'move_forward',
      }),
      Object.freeze({
        id: 'dodge_backward',
        priority: 115,
        when: Object.freeze([
          Object.freeze({ signal: 'incomingThreat', op: '==', value: 1 }),
          Object.freeze({ signal: 'backSafe', op: '==', value: 1 }),
        ]),
        action: 'move_backward',
      }),
      Object.freeze({
        id: 'fire_target',
        priority: 100,
        when: Object.freeze([
          Object.freeze({ signal: 'enemyInSight', op: '==', value: 1 }),
          Object.freeze({ signal: 'canFire', op: '==', value: 1 }),
        ]),
        action: 'fire',
      }),
      Object.freeze({
        id: 'aim_left',
        priority: 90,
        when: Object.freeze([
          Object.freeze({ signal: 'enemyToLeft', op: '==', value: 1 }),
        ]),
        action: 'turn_left',
      }),
      Object.freeze({
        id: 'aim_right',
        priority: 85,
        when: Object.freeze([
          Object.freeze({ signal: 'enemyToRight', op: '==', value: 1 }),
        ]),
        action: 'turn_right',
      }),
      Object.freeze({
        id: 'breach_brick',
        priority: 75,
        when: Object.freeze([
          Object.freeze({ signal: 'frontBrick', op: '==', value: 1 }),
          Object.freeze({ signal: 'canFire', op: '==', value: 1 }),
          Object.freeze({ signal: 'nearestEnemyFront', op: '==', value: 1 }),
        ]),
        action: 'fire',
      }),
      Object.freeze({
        id: 'avoid_block_left',
        priority: 65,
        when: Object.freeze([
          Object.freeze({ signal: 'frontBlocked', op: '==', value: 1 }),
          Object.freeze({ signal: 'leftBlocked', op: '==', value: 0 }),
        ]),
        action: 'turn_left',
      }),
      Object.freeze({
        id: 'avoid_block_right',
        priority: 60,
        when: Object.freeze([
          Object.freeze({ signal: 'frontBlocked', op: '==', value: 1 }),
        ]),
        action: 'turn_right',
      }),
      Object.freeze({
        id: 'track_left',
        priority: 50,
        when: Object.freeze([
          Object.freeze({ signal: 'nearestEnemyLeft', op: '==', value: 1 }),
          Object.freeze({ signal: 'nearestEnemyFront', op: '==', value: 0 }),
        ]),
        action: 'turn_left',
      }),
      Object.freeze({
        id: 'track_right',
        priority: 45,
        when: Object.freeze([
          Object.freeze({ signal: 'nearestEnemyRight', op: '==', value: 1 }),
          Object.freeze({ signal: 'nearestEnemyFront', op: '==', value: 0 }),
        ]),
        action: 'turn_right',
      }),
      Object.freeze({
        id: 'advance_hunt',
        priority: 10,
        when: Object.freeze([
          Object.freeze({ signal: 'frontSafe', op: '==', value: 1 }),
        ]),
        action: 'move_forward',
      }),
      Object.freeze({
        id: 'fallback_turn',
        priority: 5,
        when: Object.freeze([]),
        action: 'turn_right',
      }),
    ]),
  }),

  sentinel: Object.freeze({
    name: '稳健哨兵',
    id: 'sentinel',
    version: '1.0.0',
    style: 'defensive',
    description: '遇袭优先后撤拉距，冷却期间风筝，稳定旋转索敌射击',
    defaultAction: 'wait',
    rules: Object.freeze([
      Object.freeze({
        id: 'evade_back',
        priority: 120,
        when: Object.freeze([
          Object.freeze({ signal: 'incomingThreat', op: '==', value: 1 }),
          Object.freeze({ signal: 'backSafe', op: '==', value: 1 }),
        ]),
        action: 'move_backward',
      }),
      Object.freeze({
        id: 'evade_forward',
        priority: 115,
        when: Object.freeze([
          Object.freeze({ signal: 'incomingThreat', op: '==', value: 1 }),
          Object.freeze({ signal: 'frontSafe', op: '==', value: 1 }),
        ]),
        action: 'move_forward',
      }),
      Object.freeze({
        id: 'fire_on_sight',
        priority: 100,
        when: Object.freeze([
          Object.freeze({ signal: 'enemyInSight', op: '==', value: 1 }),
          Object.freeze({ signal: 'canFire', op: '==', value: 1 }),
        ]),
        action: 'fire',
      }),
      Object.freeze({
        id: 'snap_left',
        priority: 90,
        when: Object.freeze([
          Object.freeze({ signal: 'enemyToLeft', op: '==', value: 1 }),
        ]),
        action: 'turn_left',
      }),
      Object.freeze({
        id: 'snap_right',
        priority: 85,
        when: Object.freeze([
          Object.freeze({ signal: 'enemyToRight', op: '==', value: 1 }),
        ]),
        action: 'turn_right',
      }),
      Object.freeze({
        id: 'turn_behind',
        priority: 70,
        when: Object.freeze([
          Object.freeze({ signal: 'enemyBehind', op: '==', value: 1 }),
        ]),
        action: 'turn_right',
      }),
      Object.freeze({
        id: 'kite_on_reload',
        priority: 50,
        when: Object.freeze([
          Object.freeze({ signal: 'enemyInSight', op: '==', value: 1 }),
          Object.freeze({ signal: 'canFire', op: '==', value: 0 }),
          Object.freeze({ signal: 'backSafe', op: '==', value: 1 }),
        ]),
        action: 'move_backward',
      }),
      Object.freeze({
        id: 'close_gap_when_far',
        priority: 30,
        when: Object.freeze([
          Object.freeze({ signal: 'frontSafe', op: '==', value: 1 }),
          Object.freeze({ signal: 'nearestEnemyDistance', op: '>', value: 6 }),
        ]),
        action: 'move_forward',
      }),
      Object.freeze({
        id: 'scan_rotate',
        priority: 10,
        when: Object.freeze([]),
        action: 'turn_right',
      }),
    ]),
  }),
});

// ---------------------------------------------------------------------------
// Deterministic Seeded RNG Helper (fallback when caller omits rng)
// ---------------------------------------------------------------------------

/**
 * 创建确定性无偏伪随机数发生器，匹配 CONTRACT.md { int(n), shuffle(array) } 接口。
 */
export function createRng(seed = 1337) {
  let state = (Number(seed) >>> 0) || 1;
  function nextU32() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  }

  function int(n) {
    if (!Number.isInteger(n) || n <= 0) {
      throw new RangeError(`rng.int(n) 需要正整数，收到 ${n}`);
    }
    if (n === 1) return 0;
    const limit = Math.floor(0x100000000 / n) * n;
    let value = nextU32();
    while (value >= limit) {
      value = nextU32();
    }
    return value % n;
  }

  function shuffle(array) {
    const copy = Array.from(array);
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = int(i + 1);
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  return { int, shuffle };
}

function normalizeRng(rng, seed) {
  if (!rng) {
    return createRng(seed ?? 1337);
  }
  if (typeof rng.int !== 'function') {
    throw new TypeError('rng 必须提供 int(n) 方法');
  }
  const shuffle =
    typeof rng.shuffle === 'function'
      ? (arr) => Array.from(rng.shuffle(Array.from(arr)))
      : (arr) => {
          const copy = Array.from(arr);
          for (let i = copy.length - 1; i > 0; i -= 1) {
            const j = rng.int(i + 1);
            const tmp = copy[i];
            copy[i] = copy[j];
            copy[j] = tmp;
          }
          return copy;
        };
  return {
    int: (n) => rng.int(n),
    shuffle,
  };
}

// ---------------------------------------------------------------------------
// Direction & Grid Utilities
// ---------------------------------------------------------------------------

export function turnLeft(dir) {
  const idx = DIRS.indexOf(dir);
  if (idx === -1) throw new RangeError(`非法朝向: ${dir}`);
  return DIRS[(idx + 3) % 4];
}

export function turnRight(dir) {
  const idx = DIRS.indexOf(dir);
  if (idx === -1) throw new RangeError(`非法朝向: ${dir}`);
  return DIRS[(idx + 1) % 4];
}

export function oppositeDir(dir) {
  const idx = DIRS.indexOf(dir);
  if (idx === -1) throw new RangeError(`非法朝向: ${dir}`);
  return DIRS[(idx + 2) % 4];
}

function inBounds(width, height, x, y) {
  return x >= 0 && x < width && y >= 0 && y < height;
}

function cloneTiles(tiles) {
  return tiles.map((row) => row.slice());
}

function parseGrid(gridLines) {
  if (!Array.isArray(gridLines) || gridLines.length < 5) {
    throw new RangeError('地图网格至少需要 5 行');
  }
  const height = gridLines.length;
  const width = gridLines[0].length;
  if (width < 5) {
    throw new RangeError('地图网格至少需要 5 列');
  }
  const tiles = [];
  for (let y = 0; y < height; y += 1) {
    const line = gridLines[y];
    if (typeof line !== 'string' || line.length !== width) {
      throw new RangeError(`地图第 ${y} 行长度不一致`);
    }
    const row = [];
    for (let x = 0; x < width; x += 1) {
      const ch = line[x];
      const tile = CHAR_TO_TILE[ch];
      if (!tile) {
        throw new RangeError(`地图包含未知瓦片字符 "${ch}" 于 (${x},${y})`);
      }
      const isPerimeter = x === 0 || y === 0 || x === width - 1 || y === height - 1;
      if (isPerimeter && tile !== TILE_TYPES.STEEL) {
        throw new RangeError(`封闭竞技场外圈 (${x},${y}) 必须为不可破坏钢墙 "#"`);
      }
      row.push(tile);
    }
    tiles.push(row);
  }
  return { width, height, tiles };
}

function validateSeatIndex(seat, seatsCount) {
  if (!Number.isInteger(seat) || seat < 0 || seat >= seatsCount) {
    throw new RangeError(`非法座位号: ${seat}（有效范围 0..${seatsCount - 1}）`);
  }
}

function assertValidState(state) {
  if (!state || typeof state !== 'object' || state.kind !== GAME_ID) {
    throw new TypeError('无效的坦克大战状态对象');
  }
}

// ---------------------------------------------------------------------------
// Scoring & Outcome Calculation
// ---------------------------------------------------------------------------

function computeLiveScores(state) {
  const { tanks, outcome } = state;
  if (outcome) {
    return outcome.scores.slice();
  }
  return tanks.map((t) => {
    const alivePoints = t.alive ? t.hp * 20 : 0;
    return t.survivedTicks + t.kills * 100 + t.hits * 25 + alivePoints;
  });
}

function evaluateOutcome(state) {
  const { tanks, tick, maxTicks } = state;
  const aliveTanks = tanks.filter((t) => t.alive);
  const aliveCount = aliveTanks.length;

  let ending = null;
  if (aliveCount === 1) {
    ending = 'last_standing';
  } else if (aliveCount === 0) {
    ending = 'mutual_elimination';
  } else if (tick >= maxTicks) {
    ending = 'tick_limit';
  } else {
    return null;
  }

  let maxElimTick = -Infinity;
  if (ending === 'mutual_elimination') {
    for (const t of tanks) {
      if (t.eliminatedTick !== null && t.eliminatedTick > maxElimTick) {
        maxElimTick = t.eliminatedTick;
      }
    }
  }

  // Finalist tier bonus strictly exceeds any possible non-finalist combat + survival score
  const tierBonus = Math.max(10000, (maxTicks + 10) * 50);

  const scores = tanks.map((t) => {
    const isFinalist =
      ending === 'mutual_elimination'
        ? t.eliminatedTick === maxElimTick
        : t.alive;
    const base = isFinalist ? tierBonus : 0;
    const hpScore = t.alive ? t.hp * 20 : 0;
    return base + t.survivedTicks + t.kills * 100 + t.hits * 25 + hpScore;
  });

  const bestScore = Math.max(...scores);
  const winners = [];
  for (let s = 0; s < scores.length; s += 1) {
    if (scores[s] === bestScore) {
      winners.push(s);
    }
  }

  const tie = winners.length > 1;
  let reason = '最后存活获胜';
  if (ending === 'last_standing') {
    reason = '最后存活获胜';
  } else if (ending === 'mutual_elimination') {
    reason = tie ? '同刻互毁平局' : '同刻全灭，按战绩判定胜者';
  } else if (ending === 'tick_limit') {
    reason = tie ? '到达回合上限，平局' : '到达回合上限，按战绩判定胜者';
  }

  return {
    winners,
    scores,
    reason,
    tie,
    ending,
  };
}

// ---------------------------------------------------------------------------
// State Creation
// ---------------------------------------------------------------------------

/**
 * 创建初始对局状态。
 * @param {{ seats: number, rng?: { int: Function, shuffle?: Function }, options?: object }} params
 */
export function create({ seats, rng, options = {} } = {}) {
  if (!Number.isInteger(seats) || seats < MIN_SEATS || seats > MAX_SEATS) {
    throw new RangeError(
      `坦克大战席位数必须为 ${MIN_SEATS}–${MAX_SEATS} 的整数，收到: ${seats}`,
    );
  }
  if (options !== null && typeof options !== 'object') {
    throw new TypeError('options 必须为对象');
  }
  const opts = options || {};

  const maxTicks = opts.maxTicks ?? DEFAULT_MAX_TICKS;
  if (!Number.isInteger(maxTicks) || maxTicks < 1 || maxTicks > 2000) {
    throw new RangeError(`maxTicks 必须为 1..2000 的整数，收到: ${maxTicks}`);
  }

  const maxHp = opts.maxHp ?? DEFAULT_MAX_HP;
  if (!Number.isInteger(maxHp) || maxHp < 1 || maxHp > 10) {
    throw new RangeError(`maxHp 必须为 1..10 的整数，收到: ${maxHp}`);
  }

  const fireCooldown = opts.fireCooldown ?? DEFAULT_FIRE_COOLDOWN;
  if (!Number.isInteger(fireCooldown) || fireCooldown < 0 || fireCooldown > 10) {
    throw new RangeError(`fireCooldown 必须为 0..10 的整数，收到: ${fireCooldown}`);
  }

  const projectileSpeed = opts.projectileSpeed ?? DEFAULT_PROJECTILE_SPEED;
  if (!Number.isInteger(projectileSpeed) || projectileSpeed < 1 || projectileSpeed > 3) {
    throw new RangeError(`projectileSpeed 必须为 1..3 的整数，收到: ${projectileSpeed}`);
  }

  const prng = normalizeRng(rng, opts.seed);

  let mapId = opts.map ?? DEFAULT_MAP_ID;
  let parsed;
  let defaultSpawns;

  if (opts.grid) {
    mapId = opts.map ?? 'custom';
    parsed = parseGrid(opts.grid);
    defaultSpawns = null;
  } else {
    const mapPreset = MAPS[mapId];
    if (!mapPreset) {
      throw new RangeError(`未知地图预设: ${mapId}（可选: ${Object.keys(MAPS).join(', ')}）`);
    }
    parsed = parseGrid(mapPreset.grid);
    defaultSpawns = mapPreset.spawns;
  }

  const { width, height, tiles } = parsed;
  const tanks = [];

  if (Array.isArray(opts.spawns)) {
    if (opts.spawns.length !== seats) {
      throw new RangeError(`自定义 spawns 长度 (${opts.spawns.length}) 必须等于 seats (${seats})`);
    }
    const occupied = new Set();
    for (let seat = 0; seat < seats; seat += 1) {
      const sp = opts.spawns[seat];
      if (!sp || !Number.isInteger(sp.x) || !Number.isInteger(sp.y)) {
        throw new RangeError(`spawns[${seat}] 坐标无效`);
      }
      if (!inBounds(width, height, sp.x, sp.y) || tiles[sp.y][sp.x] !== TILE_TYPES.EMPTY) {
        throw new RangeError(`spawns[${seat}] (${sp.x},${sp.y}) 必须为空地`);
      }
      const key = `${sp.x},${sp.y}`;
      if (occupied.has(key)) {
        throw new RangeError(`spawns[${seat}] 与其他出生点重叠: (${sp.x},${sp.y})`);
      }
      occupied.add(key);

      const dir = sp.dir ?? 'E';
      if (!DIR_VECTORS[dir]) {
        throw new RangeError(`spawns[${seat}] 朝向无效: ${dir}`);
      }
      const alive = sp.alive !== undefined ? Boolean(sp.alive) : true;
      const hp = alive ? (sp.hp ?? maxHp) : 0;
      if (alive && (!Number.isInteger(hp) || hp < 1 || hp > maxHp)) {
        throw new RangeError(`spawns[${seat}] hp 无效: ${hp}`);
      }
      const cooldown = sp.cooldown ?? 0;
      if (!Number.isInteger(cooldown) || cooldown < 0 || cooldown > fireCooldown) {
        throw new RangeError(`spawns[${seat}] cooldown 无效: ${cooldown}`);
      }
      tanks.push({
        seat,
        x: sp.x,
        y: sp.y,
        dir,
        hp,
        maxHp,
        alive,
        cooldown,
        kills: 0,
        hits: 0,
        survivedTicks: 0,
        eliminatedTick: alive ? null : (sp.eliminatedTick ?? -1),
      });
    }
  } else {
    if (!defaultSpawns || defaultSpawns.length < seats) {
      throw new RangeError('使用自定义 grid 时必须同时提供有效的 options.spawns');
    }
    const slotPool = seats === 4 ? defaultSpawns.slice(0, 4) : defaultSpawns.slice(0, 6);
    const chosenSlots = prng.shuffle(slotPool).slice(0, seats);
    for (let seat = 0; seat < seats; seat += 1) {
      const slot = chosenSlots[seat];
      const dir = slot.facings[prng.int(slot.facings.length)];
      tanks.push({
        seat,
        x: slot.x,
        y: slot.y,
        dir,
        hp: maxHp,
        maxHp,
        alive: true,
        cooldown: 0,
        kills: 0,
        hits: 0,
        survivedTicks: 0,
        eliminatedTick: null,
      });
    }
  }

  const initialProjectiles = [];
  let nextProjectileId = 1;
  if (Array.isArray(opts.projectiles)) {
    for (const p of opts.projectiles) {
      if (
        !p ||
        !Number.isInteger(p.owner) ||
        p.owner < 0 ||
        p.owner >= seats ||
        !Number.isInteger(p.x) ||
        !Number.isInteger(p.y) ||
        !DIR_VECTORS[p.dir] ||
        !inBounds(width, height, p.x, p.y)
      ) {
        throw new RangeError('options.projectiles 包含无效炮弹配置');
      }
      initialProjectiles.push({
        id: `p-${nextProjectileId++}`,
        owner: p.owner,
        x: p.x,
        y: p.y,
        prevX: p.prevX ?? p.x,
        prevY: p.prevY ?? p.y,
        dir: p.dir,
        speed: projectileSpeed,
        spawnTick: p.spawnTick ?? 0,
      });
    }
  }

  const state = {
    kind: GAME_ID,
    version: ENGINE_VERSION,
    seats,
    mapId,
    width,
    height,
    tiles,
    tick: 0,
    maxTicks,
    maxHp,
    fireCooldown,
    projectileSpeed,
    tanks,
    projectiles: initialProjectiles,
    nextProjectileId,
    pendingInputs: {},
    lastTick: null,
    history: [],
    outcome: null,
  };

  state.outcome = evaluateOutcome(state);
  return state;
}

// ---------------------------------------------------------------------------
// Actors, Legal Actions & Human Input Resolution
// ---------------------------------------------------------------------------

/**
 * 返回当前刻尚未提交输入且存活的座位列表；已终局时返回空数组。
 */
export function actors(state) {
  assertValidState(state);
  if (state.outcome !== null) {
    return [];
  }
  const result = [];
  for (const tank of state.tanks) {
    if (tank.alive && state.pendingInputs[String(tank.seat)] === undefined) {
      result.push(tank.seat);
    }
  }
  return result;
}

/**
 * 返回指定座位当前合法动作列表。非行动席位或已终局时返回空数组。
 */
export function legal(state, seat) {
  assertValidState(state);
  validateSeatIndex(seat, state.seats);
  if (state.outcome !== null) {
    return [];
  }
  const tank = state.tanks[seat];
  if (!tank.alive || state.pendingInputs[String(seat)] !== undefined) {
    return [];
  }
  const actions = [
    { ...ACTION_DEFS.move_forward },
    { ...ACTION_DEFS.turn_left },
    { ...ACTION_DEFS.turn_right },
    { ...ACTION_DEFS.move_backward },
  ];
  if (tank.cooldown === 0) {
    actions.push({ ...ACTION_DEFS.fire });
  }
  actions.push({ ...ACTION_DEFS.wait });
  return actions;
}

/**
 * 解析真人键盘/方向/触屏输入，经规则验证后返回对应的规范合法动作描述。
 */
export function resolveAction(state, seat, input) {
  assertValidState(state);
  validateSeatIndex(seat, state.seats);
  const legalList = legal(state, seat);
  if (legalList.length === 0) {
    throw new Error(`座位 ${seat} 当前不可提交动作`);
  }

  let canonicalId = null;

  if (typeof input === 'string') {
    const trimmed = input === ' ' ? ' ' : input.trim();
    const key = trimmed === ' ' ? ' ' : trimmed.toLowerCase();
    canonicalId = ACTION_ALIASES[key] ?? null;
  } else if (input && typeof input === 'object') {
    if (typeof input.dir === 'string') {
      const targetDir = input.dir.trim().toUpperCase();
      if (!DIR_VECTORS[targetDir]) {
        throw new Error(`无效方向输入: ${input.dir}`);
      }
      const curDir = state.tanks[seat].dir;
      if (targetDir === curDir) {
        canonicalId = 'move_forward';
      } else if (targetDir === turnLeft(curDir)) {
        canonicalId = 'turn_left';
      } else if (targetDir === turnRight(curDir)) {
        canonicalId = 'turn_right';
      } else {
        canonicalId = 'move_backward';
      }
    } else {
      const raw = input.action ?? input.actionId ?? input.id ?? input.key;
      if (typeof raw === 'string') {
        const trimmed = raw === ' ' ? ' ' : raw.trim();
        const key = trimmed === ' ' ? ' ' : trimmed.toLowerCase();
        canonicalId = ACTION_ALIASES[key] ?? null;
      }
    }
  }

  if (!canonicalId) {
    throw new Error(`无法识别的动作输入: ${JSON.stringify(input)}`);
  }

  const found = legalList.find((a) => a.id === canonicalId);
  if (!found) {
    if (canonicalId === 'fire' && state.tanks[seat].cooldown > 0) {
      throw new Error(`座位 ${seat} 火炮冷却中（剩余 ${state.tanks[seat].cooldown} 刻），无法开火`);
    }
    throw new Error(`动作 "${canonicalId}" 当前不合法`);
  }
  return { ...found };
}

// ---------------------------------------------------------------------------
// Simultaneous Fixed-Tick Resolution
// ---------------------------------------------------------------------------

function resolveTick(state, committedInputs) {
  const tick = state.tick;
  const width = state.width;
  const height = state.height;
  const tiles = cloneTiles(state.tiles);
  const tanks = state.tanks.map((t) => ({ ...t }));
  let projectiles = state.projectiles.map((p) => ({
    ...p,
    prevX: p.x,
    prevY: p.y,
  }));
  let nextProjectileId = state.nextProjectileId;
  const events = [];

  const aliveStartSeats = tanks.filter((t) => t.alive).map((t) => t.seat);
  const actionsRecord = {};
  for (const s of aliveStartSeats) {
    actionsRecord[String(s)] = committedInputs[String(s)];
  }

  // Phase 1: Simultaneous turns (in-place)
  for (const s of aliveStartSeats) {
    const action = committedInputs[String(s)];
    const tank = tanks[s];
    if (action === 'turn_left') {
      const fromDir = tank.dir;
      tank.dir = turnLeft(tank.dir);
      events.push({ type: 'turn', seat: s, fromDir, toDir: tank.dir, action });
    } else if (action === 'turn_right') {
      const fromDir = tank.dir;
      tank.dir = turnRight(tank.dir);
      events.push({ type: 'turn', seat: s, fromDir, toDir: tank.dir, action });
    }
  }

  // Phase 2: Simultaneous grid motion with symmetric, order-independent collision resolution
  const fromPos = new Map();
  const destPos = new Map();
  const wantedMove = new Set();

  for (const s of aliveStartSeats) {
    const tank = tanks[s];
    const from = { x: tank.x, y: tank.y };
    fromPos.set(s, from);

    const action = committedInputs[String(s)];
    if (action === 'move_forward' || action === 'move_backward') {
      const vec = DIR_VECTORS[tank.dir];
      const sign = action === 'move_forward' ? 1 : -1;
      const tx = tank.x + vec.dx * sign;
      const ty = tank.y + vec.dy * sign;
      if (!inBounds(width, height, tx, ty) || tiles[ty][tx] !== TILE_TYPES.EMPTY) {
        const wallTile = inBounds(width, height, tx, ty) ? tiles[ty][tx] : TILE_TYPES.STEEL;
        destPos.set(s, from);
        events.push({
          type: 'wall_block',
          seat: s,
          from: { ...from },
          target: { x: tx, y: ty },
          tile: wallTile,
        });
      } else {
        destPos.set(s, { x: tx, y: ty });
        wantedMove.add(s);
      }
    } else {
      destPos.set(s, from);
    }
  }

  // 2a. Head-on swap collisions (A -> B.from and B -> A.from)
  const swapCancelled = new Set();
  for (let i = 0; i < aliveStartSeats.length; i += 1) {
    const a = aliveStartSeats[i];
    if (!wantedMove.has(a) || swapCancelled.has(a)) continue;
    const aFrom = fromPos.get(a);
    const aDest = destPos.get(a);
    for (let j = i + 1; j < aliveStartSeats.length; j += 1) {
      const b = aliveStartSeats[j];
      if (!wantedMove.has(b) || swapCancelled.has(b)) continue;
      const bFrom = fromPos.get(b);
      const bDest = destPos.get(b);
      if (
        aDest.x === bFrom.x &&
        aDest.y === bFrom.y &&
        bDest.x === aFrom.x &&
        bDest.y === aFrom.y
      ) {
        swapCancelled.add(a);
        swapCancelled.add(b);
        destPos.set(a, aFrom);
        destPos.set(b, bFrom);
        events.push({
          type: 'tank_collision',
          reason: 'swap',
          seats: [a, b],
          tiles: [{ ...aFrom }, { ...bFrom }],
        });
      }
    }
  }

  // 2b. Fixed-point destination contention & chain blocking
  let changed = true;
  while (changed) {
    changed = false;
    const byTile = new Map();
    for (const s of aliveStartSeats) {
      const d = destPos.get(s);
      const key = `${d.x},${d.y}`;
      let list = byTile.get(key);
      if (!list) {
        list = [];
        byTile.set(key, list);
      }
      list.push(s);
    }

    for (const [key, occupants] of byTile.entries()) {
      if (occupants.length < 2) continue;
      const movers = [];
      const stationary = [];
      for (const s of occupants) {
        const f = fromPos.get(s);
        const d = destPos.get(s);
        if (f.x !== d.x || f.y !== d.y) {
          movers.push(s);
        } else {
          stationary.push(s);
        }
      }
      if (movers.length === 0) continue;

      const [txStr, tyStr] = key.split(',');
      const tileCoord = { x: Number(txStr), y: Number(tyStr) };
      for (const m of movers) {
        destPos.set(m, fromPos.get(m));
        changed = true;
      }
      events.push({
        type: 'tank_collision',
        reason: stationary.length > 0 ? 'occupied' : 'contested',
        seats: occupants.slice().sort((x, y) => x - y),
        tile: tileCoord,
      });
    }
  }

  // Commit final tank positions
  for (const s of aliveStartSeats) {
    const tank = tanks[s];
    const from = fromPos.get(s);
    const dest = destPos.get(s);
    if (dest.x !== from.x || dest.y !== from.y) {
      tank.x = dest.x;
      tank.y = dest.y;
      events.push({
        type: 'move',
        seat: s,
        from: { ...from },
        to: { ...dest },
        action: committedInputs[String(s)],
      });
    }
  }

  // Helper to apply simultaneous hit list cleanly (order-independent)
  function applySimultaneousHits(hitList, substep) {
    if (hitList.length === 0) return;
    const hitsByTarget = new Map();
    for (const hit of hitList) {
      let arr = hitsByTarget.get(hit.target);
      if (!arr) {
        arr = [];
        hitsByTarget.set(hit.target, arr);
      }
      arr.push(hit);
    }

    const sortedTargets = Array.from(hitsByTarget.keys()).sort((a, b) => a - b);
    for (const targetSeat of sortedTargets) {
      const targetTank = tanks[targetSeat];
      const targetHits = hitsByTarget.get(targetSeat);
      const attackers = new Set();

      for (const hit of targetHits) {
        tanks[hit.attacker].hits += 1;
        attackers.add(hit.attacker);
      }

      const damage = targetHits.length;
      targetTank.hp = Math.max(0, targetTank.hp - damage);

      for (const hit of targetHits) {
        events.push({
          type: 'hit',
          substep,
          projectileId: hit.projectileId,
          attacker: hit.attacker,
          target: targetSeat,
          x: hit.x,
          y: hit.y,
          damage: 1,
          remainingHp: targetTank.hp,
        });
      }

      if (targetTank.alive && targetTank.hp <= 0) {
        targetTank.alive = false;
        targetTank.eliminatedTick = tick;
        const eliminatedBy = Array.from(attackers).sort((a, b) => a - b);
        for (const attackerSeat of eliminatedBy) {
          tanks[attackerSeat].kills += 1;
        }
        events.push({
          type: 'elimination',
          substep,
          seat: targetSeat,
          eliminatedBy,
          x: targetTank.x,
          y: targetTank.y,
          tick,
        });
      }
    }
  }

  // Phase 2.5: Prevent tank-vs-projectile tunneling when a tank moves directly onto an existing enemy shell
  {
    const consumedIds = new Set();
    const stepHits = [];
    for (const p of projectiles) {
      for (const tank of tanks) {
        if (!tank.alive || tank.seat === p.owner) continue;
        if (tank.x === p.x && tank.y === p.y) {
          consumedIds.add(p.id);
          stepHits.push({
            projectileId: p.id,
            attacker: p.owner,
            target: tank.seat,
            x: p.x,
            y: p.y,
          });
          break;
        }
      }
    }
    if (consumedIds.size > 0) {
      projectiles = projectiles.filter((p) => !consumedIds.has(p.id));
      applySimultaneousHits(stepHits, 0);
    }
  }

  // Phase 3: Simultaneous firing (assign IDs deterministically in ascending seat order)
  const firedSeats = new Set();
  for (const s of aliveStartSeats) {
    const tank = tanks[s];
    if (!tank.alive) continue;
    if (committedInputs[String(s)] === 'fire') {
      const proj = {
        id: `p-${nextProjectileId++}`,
        owner: s,
        x: tank.x,
        y: tank.y,
        prevX: tank.x,
        prevY: tank.y,
        dir: tank.dir,
        speed: state.projectileSpeed,
        spawnTick: tick,
      };
      projectiles.push(proj);
      tank.cooldown = state.fireCooldown;
      firedSeats.add(s);
      events.push({
        type: 'fire',
        seat: s,
        projectileId: proj.id,
        x: tank.x,
        y: tank.y,
        dir: tank.dir,
      });
    }
  }

  // Phase 4: Projectile sub-step movement & simultaneous collision/hit detection
  for (let substep = 1; substep <= state.projectileSpeed; substep += 1) {
    if (projectiles.length === 0) break;

    const consumedIds = new Set();
    const destroyedBricks = new Set();
    const stepHits = [];

    for (const p of projectiles) {
      const vec = DIR_VECTORS[p.dir];
      const nx = p.x + vec.dx;
      const ny = p.y + vec.dy;
      p.x = nx;
      p.y = ny;

      if (!inBounds(width, height, nx, ny)) {
        consumedIds.add(p.id);
        events.push({
          type: 'projectile_hit_wall',
          substep,
          projectileId: p.id,
          owner: p.owner,
          x: nx,
          y: ny,
          wallType: TILE_TYPES.STEEL,
          destroyed: false,
        });
        continue;
      }

      const tile = tiles[ny][nx];
      if (tile === TILE_TYPES.STEEL) {
        consumedIds.add(p.id);
        events.push({
          type: 'projectile_hit_wall',
          substep,
          projectileId: p.id,
          owner: p.owner,
          x: nx,
          y: ny,
          wallType: TILE_TYPES.STEEL,
          destroyed: false,
        });
        continue;
      }

      if (tile === TILE_TYPES.BRICK) {
        consumedIds.add(p.id);
        destroyedBricks.add(`${nx},${ny}`);
        events.push({
          type: 'projectile_hit_wall',
          substep,
          projectileId: p.id,
          owner: p.owner,
          x: nx,
          y: ny,
          wallType: TILE_TYPES.BRICK,
          destroyed: true,
        });
        continue;
      }

      for (const tank of tanks) {
        if (!tank.alive || tank.seat === p.owner) continue;
        if (tank.x === nx && tank.y === ny) {
          consumedIds.add(p.id);
          stepHits.push({
            projectileId: p.id,
            attacker: p.owner,
            target: tank.seat,
            x: nx,
            y: ny,
          });
          break;
        }
      }
    }

    // Apply brick destructions after all projectiles in this substep have been inspected
    for (const coordKey of destroyedBricks) {
      const [bx, by] = coordKey.split(',').map(Number);
      tiles[by][bx] = TILE_TYPES.EMPTY;
    }

    // Apply all simultaneous tank hits in this substep
    applySimultaneousHits(stepHits, substep);

    // Keep surviving projectiles
    projectiles = projectiles.filter((p) => !consumedIds.has(p.id));
  }

  // Phase 5: End-of-tick survival accounting & cooldown recovery
  for (const s of aliveStartSeats) {
    const tank = tanks[s];
    if (tank.alive) {
      tank.survivedTicks += 1;
      if (!firedSeats.has(s) && tank.cooldown > 0) {
        tank.cooldown -= 1;
      }
    }
  }

  const tickSummary = {
    tick,
    actions: actionsRecord,
    events,
  };

  const nextState = {
    kind: GAME_ID,
    version: state.version,
    seats: state.seats,
    mapId: state.mapId,
    width,
    height,
    tiles,
    tick: tick + 1,
    maxTicks: state.maxTicks,
    maxHp: state.maxHp,
    fireCooldown: state.fireCooldown,
    projectileSpeed: state.projectileSpeed,
    tanks,
    projectiles,
    nextProjectileId,
    pendingInputs: {},
    lastTick: tickSummary,
    history: [...state.history, tickSummary],
    outcome: null,
  };

  nextState.outcome = evaluateOutcome(nextState);
  return nextState;
}

/**
 * 提交单席本刻动作；收齐所有存活席位输入后自动推进 1 个固定 tick。
 * 不修改原 state，非法输入抛错，不读取真实时间或外部随机源。
 */
export function apply(state, seat, actionId) {
  assertValidState(state);
  validateSeatIndex(seat, state.seats);

  if (state.outcome !== null) {
    throw new Error('对局已结束，不可继续提交动作');
  }

  const tank = state.tanks[seat];
  if (!tank.alive) {
    throw new Error(`座位 ${seat} 已被淘汰，无法行动`);
  }

  const seatKey = String(seat);
  if (state.pendingInputs[seatKey] !== undefined) {
    throw new Error(`座位 ${seat} 本刻已提交动作`);
  }

  if (typeof actionId !== 'string') {
    throw new Error(`非法动作 ID: ${String(actionId)}`);
  }

  const legalList = legal(state, seat);
  if (!legalList.some((a) => a.id === actionId)) {
    if (actionId === 'fire' && tank.cooldown > 0) {
      throw new Error(`座位 ${seat} 火炮冷却中，无法开火`);
    }
    throw new Error(`座位 ${seat} 提交了非法动作 "${actionId}"`);
  }

  const nextPending = {
    ...state.pendingInputs,
    [seatKey]: actionId,
  };

  // Check if all alive seats have submitted inputs for this tick
  const allSubmitted = state.tanks.every(
    (t) => !t.alive || nextPending[String(t.seat)] !== undefined,
  );

  if (allSubmitted) {
    return resolveTick(state, nextPending);
  }

  return {
    ...state,
    tiles: cloneTiles(state.tiles),
    tanks: state.tanks.map((t) => ({ ...t })),
    projectiles: state.projectiles.map((p) => ({ ...p })),
    pendingInputs: nextPending,
    history: state.history.slice(),
  };
}

/**
 * 未结束返回 null，终局返回 { winners, scores, reason, tie, ending }。
 */
export function outcome(state) {
  assertValidState(state);
  if (!state.outcome) {
    return null;
  }
  return {
    winners: state.outcome.winners.slice(),
    scores: state.outcome.scores.slice(),
    reason: state.outcome.reason,
    tie: state.outcome.tie,
    ending: state.outcome.ending,
  };
}

// ---------------------------------------------------------------------------
// Per-Seat Tactical Sensors & Observation View
// ---------------------------------------------------------------------------

function inspectAdjacentTile(tiles, width, height, tanks, x, y, dir, selfSeat) {
  const vec = DIR_VECTORS[dir];
  const nx = x + vec.dx;
  const ny = y + vec.dy;
  if (!inBounds(width, height, nx, ny)) {
    return { tile: TILE_TYPES.STEEL, blocked: true, hasTank: false, x: nx, y: ny };
  }
  const tile = tiles[ny][nx];
  if (tile !== TILE_TYPES.EMPTY) {
    return { tile, blocked: true, hasTank: false, x: nx, y: ny };
  }
  const hasTank = tanks.some((t) => t.alive && t.seat !== selfSeat && t.x === nx && t.y === ny);
  return { tile, blocked: hasTank, hasTank, x: nx, y: ny };
}

function scanClearSight(tiles, width, height, tanks, x, y, dir, selfSeat) {
  const vec = DIR_VECTORS[dir];
  let cx = x + vec.dx;
  let cy = y + vec.dy;
  let dist = 1;
  while (inBounds(width, height, cx, cy)) {
    const tile = tiles[cy][cx];
    if (tile !== TILE_TYPES.EMPTY) {
      return { hitEnemy: false, distance: null, enemySeat: null, blockedBy: tile };
    }
    const target = tanks.find((t) => t.alive && t.seat !== selfSeat && t.x === cx && t.y === cy);
    if (target) {
      return { hitEnemy: true, distance: dist, enemySeat: target.seat, blockedBy: null };
    }
    cx += vec.dx;
    cy += vec.dy;
    dist += 1;
  }
  return { hitEnemy: false, distance: null, enemySeat: null, blockedBy: TILE_TYPES.STEEL };
}

function computeThreatTiles(tiles, width, height, projectiles, selfSeat, horizonTicks = 2) {
  const threatMap = new Map(); // "x,y" -> Set(approachDir)
  for (const p of projectiles) {
    if (p.owner === selfSeat) continue;
    const approachDir = oppositeDir(p.dir);
    const vec = DIR_VECTORS[p.dir];
    const maxSteps = (p.speed || DEFAULT_PROJECTILE_SPEED) * horizonTicks;

    // Include current projectile tile (for Phase 2.5 movement safety)
    const curKey = `${p.x},${p.y}`;
    if (!threatMap.has(curKey)) threatMap.set(curKey, new Set());
    threatMap.get(curKey).add(approachDir);

    let cx = p.x;
    let cy = p.y;
    for (let step = 1; step <= maxSteps; step += 1) {
      cx += vec.dx;
      cy += vec.dy;
      if (!inBounds(width, height, cx, cy)) break;
      if (tiles[cy][cx] !== TILE_TYPES.EMPTY) break;
      const key = `${cx},${cy}`;
      if (!threatMap.has(key)) threatMap.set(key, new Set());
      threatMap.get(key).add(approachDir);
    }
  }
  return threatMap;
}

function computeSensors(tiles, width, height, tanks, projectiles, seat) {
  const self = tanks[seat];
  if (!self || !self.alive) {
    return {
      frontBlocked: true,
      frontTile: TILE_TYPES.STEEL,
      frontTank: false,
      backBlocked: true,
      backTile: TILE_TYPES.STEEL,
      leftBlocked: true,
      leftTile: TILE_TYPES.STEEL,
      rightBlocked: true,
      rightTile: TILE_TYPES.STEEL,
      enemyInFrontSight: false,
      enemyInFrontDistance: null,
      enemyInFrontSeat: null,
      enemyInSightDirs: [],
      enemyToLeft: false,
      enemyToRight: false,
      enemyBehind: false,
      nearestEnemyDistance: null,
      nearestEnemySeat: null,
      nearestEnemyDir: null,
      nearestEnemyRelativeDirs: [],
      incomingThreat: false,
      incomingThreatDirs: [],
      safeMoveForward: false,
      safeMoveBackward: false,
      brickInFront: false,
      steelInFront: false,
    };
  }

  const frontDir = self.dir;
  const leftDir = turnLeft(self.dir);
  const rightDir = turnRight(self.dir);
  const backDir = oppositeDir(self.dir);

  const front = inspectAdjacentTile(tiles, width, height, tanks, self.x, self.y, frontDir, seat);
  const back = inspectAdjacentTile(tiles, width, height, tanks, self.x, self.y, backDir, seat);
  const left = inspectAdjacentTile(tiles, width, height, tanks, self.x, self.y, leftDir, seat);
  const right = inspectAdjacentTile(tiles, width, height, tanks, self.x, self.y, rightDir, seat);

  const sightFront = scanClearSight(tiles, width, height, tanks, self.x, self.y, frontDir, seat);
  const sightLeft = scanClearSight(tiles, width, height, tanks, self.x, self.y, leftDir, seat);
  const sightRight = scanClearSight(tiles, width, height, tanks, self.x, self.y, rightDir, seat);
  const sightBack = scanClearSight(tiles, width, height, tanks, self.x, self.y, backDir, seat);

  const enemyInSightDirs = [];
  for (const d of DIRS) {
    if (scanClearSight(tiles, width, height, tanks, self.x, self.y, d, seat).hitEnemy) {
      enemyInSightDirs.push(d);
    }
  }

  // Nearest alive opponent by Manhattan distance (tie-break by lowest seat)
  let nearest = null;
  let nearestDist = Infinity;
  for (const t of tanks) {
    if (!t.alive || t.seat === seat) continue;
    const dist = Math.abs(t.x - self.x) + Math.abs(t.y - self.y);
    if (dist < nearestDist || (dist === nearestDist && nearest && t.seat < nearest.seat)) {
      nearestDist = dist;
      nearest = t;
    }
  }

  let nearestEnemyDir = null;
  const nearestEnemyRelativeDirs = [];
  if (nearest) {
    const dx = nearest.x - self.x;
    const dy = nearest.y - self.y;
    if (Math.abs(dx) >= Math.abs(dy)) {
      nearestEnemyDir = dx >= 0 ? 'E' : 'W';
    } else {
      nearestEnemyDir = dy >= 0 ? 'S' : 'N';
    }

    const relChecks = [
      ['front', frontDir],
      ['left', leftDir],
      ['right', rightDir],
      ['back', backDir],
    ];
    for (const [relName, dir] of relChecks) {
      const vec = DIR_VECTORS[dir];
      const nextDist = Math.abs(nearest.x - (self.x + vec.dx)) + Math.abs(nearest.y - (self.y + vec.dy));
      if (nextDist < nearestDist) {
        nearestEnemyRelativeDirs.push(relName);
      }
    }
  }

  const threatMap2 = computeThreatTiles(tiles, width, height, projectiles, seat, 2);
  const threatMap1 = computeThreatTiles(tiles, width, height, projectiles, seat, 1);

  const curThreatSet = threatMap2.get(`${self.x},${self.y}`);
  const incomingThreatDirs = curThreatSet ? Array.from(curThreatSet).sort() : [];
  const incomingThreat = incomingThreatDirs.length > 0;

  const safeMoveForward = !front.blocked && !threatMap1.has(`${front.x},${front.y}`);
  const safeMoveBackward = !back.blocked && !threatMap1.has(`${back.x},${back.y}`);

  return {
    frontBlocked: front.blocked,
    frontTile: front.tile,
    frontTank: front.hasTank,
    backBlocked: back.blocked,
    backTile: back.tile,
    leftBlocked: left.blocked,
    leftTile: left.tile,
    rightBlocked: right.blocked,
    rightTile: right.tile,
    enemyInFrontSight: sightFront.hitEnemy,
    enemyInFrontDistance: sightFront.distance,
    enemyInFrontSeat: sightFront.enemySeat,
    enemyInSightDirs,
    enemyToLeft: sightLeft.hitEnemy,
    enemyToRight: sightRight.hitEnemy,
    enemyBehind: sightBack.hitEnemy,
    nearestEnemyDistance: nearest ? nearestDist : null,
    nearestEnemySeat: nearest ? nearest.seat : null,
    nearestEnemyDir,
    nearestEnemyRelativeDirs,
    incomingThreat,
    incomingThreatDirs,
    safeMoveForward,
    safeMoveBackward,
    brickInFront: front.tile === TILE_TYPES.BRICK,
    steelInFront: front.tile === TILE_TYPES.STEEL,
  };
}

/**
 * 构建指定席位（或 null 旁观视角）的公开投影视图。
 * 严格隔离其他席位尚未结算的 pendingInputs，不包含内部状态或 RNG。
 */
export function observe(state, seat = null) {
  assertValidState(state);
  const isSpectator = seat === null || seat === undefined;
  if (!isSpectator) {
    validateSeatIndex(seat, state.seats);
  }

  const pendingSeats = actors(state);
  const pendingSet = new Set(pendingSeats);
  const aliveTanks = state.tanks.filter((t) => t.alive);
  const submittedCount = aliveTanks.length - pendingSeats.length;

  const publicTanks = state.tanks.map((t) => {
    const vec = DIR_VECTORS[t.dir];
    return {
      seat: t.seat,
      label: `${t.seat + 1}号坦克`,
      color: SEAT_COLORS[t.seat % SEAT_COLORS.length],
      x: t.x,
      y: t.y,
      dir: t.dir,
      dx: vec.dx,
      dy: vec.dy,
      hp: t.hp,
      maxHp: t.maxHp,
      alive: t.alive,
      cooldown: t.cooldown,
      fireCooldown: state.fireCooldown,
      canFire: t.alive && t.cooldown === 0,
      kills: t.kills,
      hits: t.hits,
      survivedTicks: t.survivedTicks,
      eliminatedTick: t.eliminatedTick,
      isSelf: !isSpectator && t.seat === seat,
      submitted: t.alive && !pendingSet.has(t.seat),
    };
  });

  const publicProjectiles = state.projectiles.map((p) => {
    const vec = DIR_VECTORS[p.dir];
    return {
      id: p.id,
      owner: p.owner,
      x: p.x,
      y: p.y,
      prevX: p.prevX,
      prevY: p.prevY,
      dir: p.dir,
      dx: vec.dx,
      dy: vec.dy,
      speed: p.speed,
      spawnTick: p.spawnTick,
    };
  });

  let selfView = null;
  if (!isSpectator) {
    const t = state.tanks[seat];
    const submitted = t.alive && state.pendingInputs[String(seat)] !== undefined;
    const sensors = computeSensors(
      state.tiles,
      state.width,
      state.height,
      state.tanks,
      state.projectiles,
      seat,
    );
    selfView = {
      seat,
      alive: t.alive,
      awaitingInput: state.outcome === null && t.alive && !submitted,
      submitted,
      pendingAction: submitted ? state.pendingInputs[String(seat)] : null,
      x: t.x,
      y: t.y,
      dir: t.dir,
      hp: t.hp,
      maxHp: t.maxHp,
      cooldown: t.cooldown,
      canFire: t.alive && t.cooldown === 0,
      sensors,
    };
  }

  const out = outcome(state);
  let message;
  if (out) {
    const winnerLabels = out.winners.map((w) => `${w + 1}号坦克`).join('、');
    message = `对局结束：${out.reason}（胜者：${winnerLabels}）`;
  } else if (!isSpectator && selfView && selfView.awaitingInput) {
    message = `第 ${state.tick} 刻：轮到 ${seat + 1}号坦克提交指令`;
  } else {
    message = `第 ${state.tick} 刻：等待 ${pendingSeats.length} 名玩家提交指令`;
  }

  return {
    kind: GAME_ID,
    schemaVersion: OBSERVE_SCHEMA_VERSION,
    seat: isSpectator ? null : seat,
    isSpectator,
    phase: out ? 'finished' : 'collecting',
    tick: state.tick,
    maxTicks: state.maxTicks,
    ticksRemaining: Math.max(0, state.maxTicks - state.tick),
    mapId: state.mapId,
    board: {
      width: state.width,
      height: state.height,
      tiles: cloneTiles(state.tiles),
      legend: {
        empty: '空地',
        steel: '钢墙',
        brick: '砖墙',
      },
    },
    tanks: publicTanks,
    projectiles: publicProjectiles,
    self: selfView,
    table: {
      seats: state.seats,
      aliveCount: aliveTanks.length,
      pendingSeats,
      submittedCount,
      projectileSpeed: state.projectileSpeed,
      fireCooldown: state.fireCooldown,
      scores: computeLiveScores(state),
    },
    lastTick: state.lastTick
      ? {
          tick: state.lastTick.tick,
          actions: { ...state.lastTick.actions },
          events: state.lastTick.events.map((e) => ({ ...e })),
        }
      : null,
    outcome: out,
    message,
  };
}

// ---------------------------------------------------------------------------
// Declarative Signals Dictionary
// ---------------------------------------------------------------------------

function extractActionIds(actionList) {
  if (!Array.isArray(actionList)) return [];
  return actionList
    .map((a) => (typeof a === 'string' ? a : a?.id))
    .filter((id) => typeof id === 'string');
}

/**
 * 从当前座位可见投影提取声明式 Bot 与战术脚本使用的标量信号字典。
 */
export function signals(view, actionList = []) {
  const legalIds = extractActionIds(actionList);
  const legalSet = new Set(legalIds);
  const self = view?.self;

  if (!view || !self || !self.alive) {
    return {
      alive: 0,
      hp: 0,
      hpRatio: 0,
      cooldown: 0,
      canFire: 0,
      frontBlocked: 1,
      frontClear: 0,
      frontWall: 1,
      frontBrick: 0,
      frontSteel: 1,
      frontTank: 0,
      backBlocked: 1,
      leftBlocked: 1,
      rightBlocked: 1,
      enemyInSight: 0,
      enemyInSightDistance: 99,
      enemyToLeft: 0,
      enemyToRight: 0,
      enemyBehind: 0,
      enemyAnyAxis: 0,
      nearestEnemyDistance: 99,
      nearestEnemyFront: 0,
      nearestEnemyLeft: 0,
      nearestEnemyRight: 0,
      nearestEnemyBack: 0,
      incomingThreat: 0,
      frontSafe: 0,
      backSafe: 0,
      tick: view?.tick ?? 0,
      ticksRemaining: view?.ticksRemaining ?? 0,
      aliveOpponents: 0,
      tickParity: (view?.tick ?? 0) % 2,
      turnPhase: (view?.tick ?? 0) % 4,
      legalCount: legalIds.length,
    };
  }

  const s =
    self.sensors ||
    computeSensors(
      view.board.tiles,
      view.board.width,
      view.board.height,
      view.tanks,
      view.projectiles,
      self.seat,
    );

  const relSet = new Set(s.nearestEnemyRelativeDirs || []);
  const canFireNow =
    self.cooldown === 0 && (legalIds.length === 0 ? true : legalSet.has('fire'));
  const aliveOpponents = Math.max(0, (view.table?.aliveCount ?? 1) - 1);

  return {
    alive: 1,
    hp: self.hp,
    hpRatio: self.maxHp > 0 ? Number((self.hp / self.maxHp).toFixed(4)) : 0,
    cooldown: self.cooldown,
    canFire: canFireNow ? 1 : 0,
    frontBlocked: s.frontBlocked ? 1 : 0,
    frontClear: s.frontBlocked ? 0 : 1,
    frontWall: s.brickInFront || s.steelInFront ? 1 : 0,
    frontBrick: s.brickInFront ? 1 : 0,
    frontSteel: s.steelInFront ? 1 : 0,
    frontTank: s.frontTank ? 1 : 0,
    backBlocked: s.backBlocked ? 1 : 0,
    leftBlocked: s.leftBlocked ? 1 : 0,
    rightBlocked: s.rightBlocked ? 1 : 0,
    enemyInSight: s.enemyInFrontSight ? 1 : 0,
    enemyInSightDistance: s.enemyInFrontDistance ?? 99,
    enemyToLeft: s.enemyToLeft ? 1 : 0,
    enemyToRight: s.enemyToRight ? 1 : 0,
    enemyBehind: s.enemyBehind ? 1 : 0,
    enemyAnyAxis: (s.enemyInSightDirs && s.enemyInSightDirs.length > 0) ? 1 : 0,
    nearestEnemyDistance: s.nearestEnemyDistance ?? 99,
    nearestEnemyFront: relSet.has('front') ? 1 : 0,
    nearestEnemyLeft: relSet.has('left') ? 1 : 0,
    nearestEnemyRight: relSet.has('right') ? 1 : 0,
    nearestEnemyBack: relSet.has('back') ? 1 : 0,
    incomingThreat: s.incomingThreat ? 1 : 0,
    frontSafe: s.safeMoveForward ? 1 : 0,
    backSafe: s.safeMoveBackward ? 1 : 0,
    tick: view.tick,
    ticksRemaining: view.ticksRemaining,
    aliveOpponents,
    tickParity: view.tick % 2,
    turnPhase: view.tick % 4,
    legalCount: legalIds.length,
  };
}

// ---------------------------------------------------------------------------
// Restricted Whitelist Tactical Script DSL Validator, Parser & Interpreter
// ---------------------------------------------------------------------------

function hasForbiddenKeys(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const proto = Object.getPrototypeOf(obj);
  if (proto !== Object.prototype && proto !== null) return true;
  for (const key of Object.getOwnPropertyNames(obj)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
  }
  return false;
}

/**
 * 校验白名单战术脚本结构、字段、运算符与资源上限。
 * 返回 { valid: boolean, errors: string[], reason: string|null, byteLength: number }。
 */
export function validateTacticScript(script, limits = {}) {
  const maxBytes = Math.min(limits.maxBytes ?? SCRIPT_LIMITS.maxBytes, SCRIPT_LIMITS.maxBytes);
  const maxRules = Math.min(limits.maxRules ?? SCRIPT_LIMITS.maxRules, SCRIPT_LIMITS.maxRules);
  const maxConditionsPerRule = Math.min(
    limits.maxConditionsPerRule ?? SCRIPT_LIMITS.maxConditionsPerRule,
    SCRIPT_LIMITS.maxConditionsPerRule,
  );
  const maxStringLen = SCRIPT_LIMITS.maxStringLen;

  const errors = [];
  if (!script || typeof script !== 'object' || Array.isArray(script)) {
    return {
      valid: false,
      errors: ['脚本必须为非空 JSON 对象'],
      reason: 'script_invalid',
      byteLength: 0,
    };
  }

  let serialized;
  try {
    serialized = JSON.stringify(script);
  } catch {
    return {
      valid: false,
      errors: ['脚本无法 JSON 序列化'],
      reason: 'script_invalid',
      byteLength: 0,
    };
  }

  const byteLength = new TextEncoder().encode(serialized).length;
  if (byteLength > maxBytes) {
    return {
      valid: false,
      errors: [`脚本大小 ${byteLength}B 超出上限 ${maxBytes}B`],
      reason: 'size_limit_exceeded',
      byteLength,
    };
  }

  if (hasForbiddenKeys(script)) {
    return {
      valid: false,
      errors: ['脚本包含被禁止的原型链键名'],
      reason: 'script_invalid',
      byteLength,
    };
  }

  const allowedRootKeys = new Set([
    'id',
    'name',
    'game',
    'version',
    'style',
    'description',
    'intelligence',
    'fallback',
    'defaultAction',
    'rules',
  ]);
  for (const key of Object.keys(script)) {
    if (!allowedRootKeys.has(key)) {
      errors.push(`未知顶层字段: "${key}"`);
    }
  }

  if (script.name !== undefined) {
    if (typeof script.name !== 'string' || script.name.length > maxStringLen) {
      errors.push('name 必须为不超过 64 字符的字符串');
    }
  }

  if (script.game !== undefined) {
    if (script.game !== GAME_ID) {
      errors.push(`game 必须为 "${GAME_ID}"，收到 "${script.game}"`);
    }
  }

  if (script.version !== undefined) {
    const validNumVersion =
      typeof script.version === 'number' && Number.isInteger(script.version) && script.version >= 1;
    const validStrVersion =
      typeof script.version === 'string' && script.version.length > 0 && script.version.length <= maxStringLen;
    if (!validNumVersion && !validStrVersion) {
      errors.push('version 必须为正整数或不超过 64 字符的非空字符串');
    }
  }

  if (script.intelligence !== undefined) {
    if (
      typeof script.intelligence !== 'number' ||
      !Number.isInteger(script.intelligence) ||
      script.intelligence < 1 ||
      script.intelligence > 10
    ) {
      errors.push('intelligence 必须为 1..10 的整数');
    }
  }

  if (script.fallback !== undefined) {
    if (!ALLOWED_ACTION_SET.has(script.fallback) && !ALLOWED_FALLBACK_MODES.has(script.fallback)) {
      errors.push(`非法 fallback: "${script.fallback}"`);
    }
  }

  if (script.defaultAction !== undefined) {
    if (!ALLOWED_ACTION_SET.has(script.defaultAction)) {
      errors.push(`非法 defaultAction: "${script.defaultAction}"`);
    }
  }

  if (!Array.isArray(script.rules)) {
    errors.push('rules 必须为规则数组');
    return { valid: false, errors, reason: 'script_invalid', byteLength };
  }

  if (script.rules.length > maxRules) {
    return {
      valid: false,
      errors: [`规则条数 ${script.rules.length} 超出上限 ${maxRules}`],
      reason: 'rule_limit_exceeded',
      byteLength,
    };
  }

  const allowedRuleKeys = new Set(['id', 'priority', 'when', 'action']);
  const allowedCondKeys = new Set(['signal', 'op', 'value']);

  for (let i = 0; i < script.rules.length; i += 1) {
    const rule = script.rules[i];
    const prefix = `rules[${i}]`;
    if (!rule || typeof rule !== 'object' || Array.isArray(rule) || hasForbiddenKeys(rule)) {
      errors.push(`${prefix} 必须为普通对象`);
      continue;
    }
    for (const k of Object.keys(rule)) {
      if (!allowedRuleKeys.has(k)) {
        errors.push(`${prefix} 包含未授权字段: "${k}"`);
      }
    }
    if (rule.id !== undefined && (typeof rule.id !== 'string' || rule.id.length > maxStringLen)) {
      errors.push(`${prefix}.id 必须为不超过 64 字符的字符串`);
    }
    if (
      rule.priority !== undefined &&
      (typeof rule.priority !== 'number' || !Number.isFinite(rule.priority))
    ) {
      errors.push(`${prefix}.priority 必须为有限数字`);
    }
    if (!ALLOWED_ACTION_SET.has(rule.action)) {
      errors.push(`${prefix}.action 非法: "${rule.action}"`);
    }

    let condList;
    let isAllGroup = false;
    if (Array.isArray(rule.when)) {
      condList = rule.when;
    } else if (rule.when && typeof rule.when === 'object' && !hasForbiddenKeys(rule.when)) {
      if (Object.prototype.hasOwnProperty.call(rule.when, 'all')) {
        const whenKeys = Object.keys(rule.when);
        if (whenKeys.length !== 1 || !Array.isArray(rule.when.all) || rule.when.all.length === 0) {
          errors.push(`${prefix}.when.all 必须为非空条件数组且不得含额外字段`);
          continue;
        }
        condList = rule.when.all;
        isAllGroup = true;
      } else {
        condList = [rule.when];
      }
    } else {
      errors.push(`${prefix}.when 必须为条件对象或条件数组`);
      continue;
    }

    if (condList.length > maxConditionsPerRule) {
      errors.push(`${prefix}.when 条件数 ${condList.length} 超出上限 ${maxConditionsPerRule}`);
      continue;
    }
    for (let j = 0; j < condList.length; j += 1) {
      const cond = condList[j];
      const cPrefix = isAllGroup
        ? `${prefix}.when.all[${j}]`
        : Array.isArray(rule.when)
          ? `${prefix}.when[${j}]`
          : `${prefix}.when`;
      if (!cond || typeof cond !== 'object' || Array.isArray(cond) || hasForbiddenKeys(cond)) {
        errors.push(`${cPrefix} 必须为条件对象`);
        continue;
      }
      for (const k of Object.keys(cond)) {
        if (!allowedCondKeys.has(k)) {
          errors.push(`${cPrefix} 包含未授权字段: "${k}"`);
        }
      }
      if (!ALLOWED_SIGNAL_SET.has(cond.signal)) {
        errors.push(`${cPrefix}.signal 不在白名单中: "${cond.signal}"`);
      }
      if (!ALLOWED_OP_SET.has(cond.op)) {
        errors.push(`${cPrefix}.op 不在白名单中: "${cond.op}"`);
      }
      if (typeof cond.value !== 'number' || !Number.isFinite(cond.value)) {
        errors.push(`${cPrefix}.value 必须为有限数字`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    reason: errors.length === 0 ? null : 'script_invalid',
    byteLength,
  };
}

/**
 * 解析受限白名单文本战术脚本为结构化脚本对象。
 * 语法示例：
 *   priority 100: when enemyInSight == 1 and canFire == 1 => fire
 *   priority 80: when frontBlocked == 1 => turn_right
 *   priority 10: always => move_forward
 */
export function parseTacticText(text, meta = {}) {
  if (typeof text !== 'string') {
    throw new TypeError('战术脚本文本必须为字符串');
  }
  const byteLength = new TextEncoder().encode(text).length;
  if (byteLength > SCRIPT_LIMITS.maxBytes) {
    throw new Error(`战术脚本文本超出 ${SCRIPT_LIMITS.maxBytes}B 上限`);
  }

  const rules = [];
  const lines = text.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx += 1) {
    const rawLine = lines[idx].trim();
    if (!rawLine || rawLine.startsWith('#') || rawLine.startsWith('//')) {
      continue;
    }
    const lineNo = idx + 1;
    const match = rawLine.match(
      /^(?:priority\s+(-?\d+(?:\.\d+)?)\s*:\s*)?(?:(always)|when\s+(.+?))\s*=>\s*([a-z_]+)$/i,
    );
    if (!match) {
      throw new Error(`第 ${lineNo} 行语法无效: "${rawLine}"`);
    }
    const priority = match[1] !== undefined ? Number(match[1]) : 100 - rules.length * 10;
    const isAlways = Boolean(match[2]);
    const condExpr = match[3];
    const action = match[4].toLowerCase();

    const when = [];
    if (!isAlways) {
      const clauses = condExpr.split(/\s+and\s+/i);
      for (const clause of clauses) {
        const cm = clause.trim().match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*(==|!=|<=|>=|<|>)\s*(-?\d+(?:\.\d+)?)$/);
        if (!cm) {
          throw new Error(`第 ${lineNo} 行条件无效: "${clause.trim()}"`);
        }
        when.push({
          signal: cm[1],
          op: cm[2],
          value: Number(cm[3]),
        });
      }
    }
    rules.push({
      id: `line_${lineNo}`,
      priority,
      when,
      action,
    });
  }

  const script = {
    name: meta.name ?? '自定义战术脚本',
    version: meta.version ?? '1.0.0',
    style: meta.style ?? 'custom',
    defaultAction: meta.defaultAction ?? 'wait',
    rules,
  };

  const check = validateTacticScript(script);
  if (!check.valid) {
    throw new Error(`战术脚本校验失败: ${check.errors.join('; ')}`);
  }
  return script;
}

function compareScalar(actual, op, expected) {
  switch (op) {
    case '==':
    case 'eq':
      return actual === expected;
    case '!=':
      return actual !== expected;
    case '<':
    case 'lt':
      return actual < expected;
    case '<=':
    case 'lte':
      return actual <= expected;
    case '>':
    case 'gt':
      return actual > expected;
    case '>=':
    case 'gte':
      return actual >= expected;
    default:
      return false;
  }
}

function pickFallbackAction(legalIds, preferred = 'wait') {
  if (legalIds.includes(preferred)) return preferred;
  if (legalIds.includes('wait')) return 'wait';
  return legalIds[0];
}

/**
 * 在受限沙盒预算内执行战术脚本；仅消费当前座位观测视图与合法动作列表。
 * 任何校验失败、越界或超预算均安全回退到合法兜底动作并记录原因。
 */
export function runTacticScript(script, stateView, legalActions, limits = {}) {
  const legalIds = extractActionIds(legalActions);
  if (legalIds.length === 0) {
    throw new Error('runTacticScript 需要至少一个合法动作');
  }
  const legalSet = new Set(legalIds);
  const sig = signals(stateView, legalActions);
  const maxOps = Math.min(limits.maxOps ?? SCRIPT_LIMITS.maxOps, SCRIPT_LIMITS.maxOps);

  const validation = validateTacticScript(script, limits);
  if (!validation.valid) {
    return {
      action: pickFallbackAction(legalIds, 'wait'),
      matchedRuleId: null,
      fallbackUsed: true,
      fallbackReason: validation.reason,
      errors: validation.errors,
      opsUsed: 0,
      signals: sig,
    };
  }

  const hasExplicitPriority = script.rules.some((r) => typeof r.priority === 'number');
  const orderedRules = script.rules
    .map((rule, index) => ({
      rule,
      index,
      priority:
        typeof rule.priority === 'number'
          ? rule.priority
          : (hasExplicitPriority ? 0 : -index),
    }))
    .sort((a, b) => b.priority - a.priority || a.index - b.index);

  let opsUsed = 0;

  for (const { rule } of orderedRules) {
    // Charge 1 op per rule check + 1 op per condition
    opsUsed += 1;
    if (opsUsed > maxOps) {
      return {
        action: pickFallbackAction(legalIds, 'wait'),
        matchedRuleId: null,
        fallbackUsed: true,
        fallbackReason: 'ops_budget_exceeded',
        errors: [`运算步数超出预算 (${maxOps})`],
        opsUsed,
        signals: sig,
      };
    }

    const condList = Array.isArray(rule.when)
      ? rule.when
      : (rule.when && Object.prototype.hasOwnProperty.call(rule.when, 'all')
        ? rule.when.all
        : [rule.when]);
    let matched = true;
    for (const cond of condList) {
      opsUsed += 1;
      if (opsUsed > maxOps) {
        return {
          action: pickFallbackAction(legalIds, 'wait'),
          matchedRuleId: null,
          fallbackUsed: true,
          fallbackReason: 'ops_budget_exceeded',
          errors: [`运算步数超出预算 (${maxOps})`],
          opsUsed,
          signals: sig,
        };
      }
      if (!compareScalar(sig[cond.signal], cond.op, cond.value)) {
        matched = false;
        break;
      }
    }

    if (matched && legalSet.has(rule.action)) {
      return {
        action: rule.action,
        matchedRuleId: rule.id ?? null,
        fallbackUsed: false,
        fallbackReason: null,
        errors: [],
        opsUsed,
        signals: sig,
      };
    }
  }

  const fallbackSpec = script.fallback ?? script.defaultAction ?? 'wait';
  if (fallbackSpec === 'bot' || fallbackSpec === 'auto' || fallbackSpec === 'default') {
    const botAction = runBuiltinBot(stateView, legalActions, script.intelligence ?? 5);
    return {
      action: botAction,
      matchedRuleId: null,
      fallbackUsed: true,
      fallbackReason: 'fallback_to_bot',
      errors: [],
      opsUsed,
      signals: sig,
    };
  }
  if (fallbackSpec === 'first') {
    return {
      action: legalIds[0],
      matchedRuleId: null,
      fallbackUsed: true,
      fallbackReason: 'no_matching_legal_rule',
      errors: [],
      opsUsed,
      signals: sig,
    };
  }
  if (fallbackSpec === 'last') {
    return {
      action: legalIds[legalIds.length - 1],
      matchedRuleId: null,
      fallbackUsed: true,
      fallbackReason: 'no_matching_legal_rule',
      errors: [],
      opsUsed,
      signals: sig,
    };
  }

  const fallback = pickFallbackAction(legalIds, fallbackSpec);
  return {
    action: fallback,
    matchedRuleId: null,
    fallbackUsed: true,
    fallbackReason: 'no_matching_legal_rule',
    errors: [],
    opsUsed,
    signals: sig,
  };
}

// ---------------------------------------------------------------------------
// Intelligence Effort Buckets (1..10) & Legacy Level Labels
// ---------------------------------------------------------------------------

export const BOT_EFFORT_BUCKETS = Object.freeze({
  1: Object.freeze({
    intelligence: 1,
    bucket: 1,
    label: 'beginner',
    mode: 'script',
    preset: 'patrol_clockwise',
    depth: 0,
    lookahead: 0,
    beamWidth: 0,
    threatHorizon: 0,
    opponentResponse: false,
    samples: 6,
  }),
  2: Object.freeze({
    intelligence: 2,
    bucket: 2,
    label: 'easy',
    mode: 'script',
    preset: 'hunter',
    depth: 0,
    lookahead: 0,
    beamWidth: 0,
    threatHorizon: 1,
    opponentResponse: false,
    samples: 12,
  }),
  3: Object.freeze({
    intelligence: 3,
    bucket: 3,
    label: 'tactical_1',
    mode: 'evaluate',
    preset: null,
    depth: 1,
    lookahead: 1,
    beamWidth: 0,
    threatHorizon: 1,
    opponentResponse: false,
    samples: 18,
  }),
  4: Object.freeze({
    intelligence: 4,
    bucket: 3,
    label: 'tactical_2',
    mode: 'evaluate',
    preset: null,
    depth: 1,
    lookahead: 1,
    beamWidth: 0,
    threatHorizon: 2,
    opponentResponse: false,
    samples: 24,
  }),
  5: Object.freeze({
    intelligence: 5,
    bucket: 4,
    label: 'normal',
    mode: 'evaluate',
    preset: null,
    depth: 2,
    lookahead: 1,
    beamWidth: 0,
    threatHorizon: 2,
    opponentResponse: false,
    samples: 36,
  }),
  6: Object.freeze({
    intelligence: 6,
    bucket: 4,
    label: 'medium_plus',
    mode: 'evaluate',
    preset: null,
    depth: 2,
    lookahead: 2,
    beamWidth: 2,
    threatHorizon: 2,
    opponentResponse: false,
    samples: 48,
  }),
  7: Object.freeze({
    intelligence: 7,
    bucket: 5,
    label: 'advanced',
    mode: 'evaluate',
    preset: null,
    depth: 3,
    lookahead: 2,
    beamWidth: 3,
    threatHorizon: 2,
    opponentResponse: false,
    samples: 72,
  }),
  8: Object.freeze({
    intelligence: 8,
    bucket: 5,
    label: 'hard',
    mode: 'evaluate',
    preset: null,
    depth: 3,
    lookahead: 2,
    beamWidth: 4,
    threatHorizon: 2,
    opponentResponse: false,
    samples: 96,
  }),
  9: Object.freeze({
    intelligence: 9,
    bucket: 6,
    label: 'expert',
    mode: 'evaluate',
    preset: null,
    depth: 3,
    lookahead: 2,
    beamWidth: 5,
    threatHorizon: 3,
    opponentResponse: true,
    samples: 128,
  }),
  10: Object.freeze({
    intelligence: 10,
    bucket: 6,
    label: 'master',
    mode: 'evaluate',
    preset: null,
    depth: 3,
    lookahead: 2,
    beamWidth: 6,
    threatHorizon: 3,
    opponentResponse: true,
    samples: 160,
  }),
});

export const LEGACY_LEVEL_MAP = Object.freeze({
  beginner: 1,
  easy: 2,
  normal: 5,
  medium: 5,
  hard: 8,
  expert: 9,
  master: 10,
});

/**
 * 将数字智能等级（1–10）、数字字符串或历史难度标签规范化为一致递增的努力档位预算对象。
 */
export function resolveBotBudget(level = 'normal') {
  let intelligence = LEGACY_LEVEL_MAP.normal;

  if (typeof level === 'number' && Number.isFinite(level)) {
    intelligence = Math.max(1, Math.min(10, Math.round(level)));
  } else if (typeof level === 'string') {
    const norm = level.trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(LEGACY_LEVEL_MAP, norm)) {
      intelligence = LEGACY_LEVEL_MAP[norm];
    } else {
      const m = norm.match(/^(?:(?:level|lvl|l)[_\s-]*)?(-?\d+(?:\.\d+)?)$/);
      if (m) {
        const parsed = Number(m[1]);
        if (Number.isFinite(parsed)) {
          intelligence = Math.max(1, Math.min(10, Math.round(parsed)));
        }
      }
    }
  } else if (level && typeof level === 'object' && !hasForbiddenKeys(level)) {
    const nested = level.intelligence ?? level.level;
    if (typeof nested === 'number' || typeof nested === 'string') {
      return resolveBotBudget(nested);
    }
  }

  return BOT_EFFORT_BUCKETS[intelligence];
}

// ---------------------------------------------------------------------------
// Tactical Evaluator (for Developer Analysis & Intelligent Bot)
// ---------------------------------------------------------------------------

function simulateSelfAction(view, selfSeat, actionId) {
  const { width, height, tiles } = view.board;
  const self = view.self;
  let simX = self.x;
  let simY = self.y;
  let simDir = self.dir;
  let fired = false;

  if (actionId === 'turn_left') {
    simDir = turnLeft(self.dir);
  } else if (actionId === 'turn_right') {
    simDir = turnRight(self.dir);
  } else if (actionId === 'move_forward' || actionId === 'move_backward') {
    const vec = DIR_VECTORS[self.dir];
    const sign = actionId === 'move_forward' ? 1 : -1;
    const nx = self.x + vec.dx * sign;
    const ny = self.y + vec.dy * sign;
    const occupiedByTank = view.tanks.some(
      (t) => t.alive && t.seat !== selfSeat && t.x === nx && t.y === ny,
    );
    if (inBounds(width, height, nx, ny) && tiles[ny][nx] === TILE_TYPES.EMPTY && !occupiedByTank) {
      simX = nx;
      simY = ny;
    }
  } else if (actionId === 'fire') {
    fired = true;
  }

  return { simX, simY, simDir, fired };
}

function buildNextTickProjection(view, selfSeat, proj) {
  const { width, height, tiles: origTiles } = view.board;
  const speed = view.table?.projectileSpeed ?? DEFAULT_PROJECTILE_SPEED;
  const fireCooldown = view.table?.fireCooldown ?? DEFAULT_FIRE_COOLDOWN;

  let tiles = origTiles;
  if (proj.fired) {
    const vec = DIR_VECTORS[proj.simDir];
    let cx = proj.simX;
    let cy = proj.simY;
    for (let step = 1; step <= speed; step += 1) {
      cx += vec.dx;
      cy += vec.dy;
      if (!inBounds(width, height, cx, cy)) break;
      const tile = tiles[cy][cx];
      if (tile === TILE_TYPES.STEEL) break;
      if (tile === TILE_TYPES.BRICK) {
        tiles = cloneTiles(origTiles);
        tiles[cy][cx] = TILE_TYPES.EMPTY;
        break;
      }
      if (view.tanks.some((t) => t.alive && t.seat !== selfSeat && t.x === cx && t.y === cy)) {
        break;
      }
    }
  }

  const nextProjectiles = [];
  for (const p of view.projectiles) {
    if (p.owner === selfSeat) continue;
    const vec = DIR_VECTORS[p.dir];
    const pSpeed = p.speed || speed;
    let cx = p.x;
    let cy = p.y;
    let stopped = false;
    for (let step = 1; step <= pSpeed; step += 1) {
      cx += vec.dx;
      cy += vec.dy;
      if (!inBounds(width, height, cx, cy) || tiles[cy][cx] !== TILE_TYPES.EMPTY) {
        stopped = true;
        break;
      }
      if (
        (cx === proj.simX && cy === proj.simY) ||
        view.tanks.some(
          (t) => t.alive && t.seat !== p.owner && t.seat !== selfSeat && t.x === cx && t.y === cy,
        )
      ) {
        stopped = true;
        break;
      }
    }
    if (!stopped) {
      nextProjectiles.push({
        ...p,
        prevX: p.x,
        prevY: p.y,
        x: cx,
        y: cy,
      });
    }
  }

  const nextCooldown = proj.fired ? fireCooldown : Math.max(0, (view.self.cooldown ?? 0) - 1);
  const nextTanks = view.tanks.map((t) => {
    if (t.seat === selfSeat) {
      return {
        ...t,
        x: proj.simX,
        y: proj.simY,
        dir: proj.simDir,
        cooldown: nextCooldown,
        canFire: nextCooldown === 0,
      };
    }
    if (!t.alive) return { ...t };
    const ec = Math.max(0, (t.cooldown ?? 0) - 1);
    return { ...t, cooldown: ec, canFire: ec === 0 };
  });

  const nextSelf = {
    ...view.self,
    x: proj.simX,
    y: proj.simY,
    dir: proj.simDir,
    cooldown: nextCooldown,
    canFire: nextCooldown === 0,
    sensors: null,
  };

  const nextLegalIds = ['move_forward', 'turn_left', 'turn_right', 'move_backward'];
  if (nextCooldown === 0) {
    nextLegalIds.push('fire');
  }
  nextLegalIds.push('wait');

  return {
    nextView: {
      ...view,
      tick: (view.tick ?? 0) + 1,
      board: {
        ...view.board,
        tiles,
      },
      tanks: nextTanks,
      projectiles: nextProjectiles,
      self: nextSelf,
    },
    nextLegalIds,
  };
}

function scoreProjectedPosition(view, selfSeat, simX, simY, simDir, fired, actionId, depth, opts = {}) {
  const { width, height, tiles } = view.board;
  const threatHorizon = opts.threatHorizon ?? (depth >= 2 ? 2 : 1);
  const opponentResponse = Boolean(opts.opponentResponse);
  const simTanks = view.tanks.map((t) =>
    t.seat === selfSeat
      ? { ...t, x: simX, y: simY, dir: simDir }
      : { ...t },
  );
  const s = computeSensors(tiles, width, height, simTanks, view.projectiles, selfSeat);
  const origSelf = view.self;
  const origSensors =
    origSelf.sensors ||
    computeSensors(tiles, width, height, view.tanks, view.projectiles, selfSeat);

  let score = 0;

  // 1. Incoming projectile survival (highest priority)
  const threat1 = computeThreatTiles(tiles, width, height, view.projectiles, selfSeat, 1);
  const threat2 = threatHorizon >= 2
    ? computeThreatTiles(tiles, width, height, view.projectiles, selfSeat, 2)
    : null;
  const threat3 = threatHorizon >= 3
    ? computeThreatTiles(tiles, width, height, view.projectiles, selfSeat, 3)
    : null;
  const posKey = `${simX},${simY}`;
  if (threat1.has(posKey)) {
    score -= 9.0;
  } else if (threat2 && threat2.has(posKey)) {
    score -= 3.5;
  } else if (threat3 && threat3.has(posKey)) {
    score -= 1.2;
  } else if (origSensors.incomingThreat) {
    score += 4.5; // Successfully stepped out of danger!
  }

  // 2. Firing value
  if (fired) {
    if (origSensors.enemyInFrontSight) {
      const dist = origSensors.enemyInFrontDistance ?? 6;
      // Closer clear shot is much harder for opponent to dodge
      score += 6.5 + Math.max(0, 6 - dist) * 0.7;
    } else if (origSensors.brickInFront) {
      const rel = origSensors.nearestEnemyRelativeDirs || [];
      score += rel.includes('front') ? 1.8 : 0.4;
    } else {
      // Blind shot wastes cooldown
      score -= 1.6;
    }
  }

  // 3. Movement wall bump penalty
  const triedMove = actionId === 'move_forward' || actionId === 'move_backward';
  if (triedMove && simX === origSelf.x && simY === origSelf.y) {
    score -= 2.2;
  }

  // 4. Aiming & sightlines at projected position
  if (s.enemyInFrontSight) {
    const readyBonus = !fired && origSelf.cooldown <= 1 ? 2.8 : 1.0;
    score += readyBonus + Math.max(0, 5 - (s.enemyInFrontDistance ?? 5)) * 0.25;
  } else if (s.enemyToLeft || s.enemyToRight) {
    score += 0.6;
  }

  // 5. Exposure to enemies currently facing our projected tile (deeper tactical check)
  if (depth >= 2) {
    for (const enemy of view.tanks) {
      if (!enemy.alive || enemy.seat === selfSeat) continue;
      const enemySight = scanClearSight(
        tiles,
        width,
        height,
        simTanks,
        enemy.x,
        enemy.y,
        enemy.dir,
        enemy.seat,
      );
      if (enemySight.hitEnemy && enemySight.enemySeat === selfSeat) {
        score -= enemy.cooldown === 0 ? 2.6 : 1.0;
      } else if (opponentResponse && enemy.cooldown === 0) {
        const leftSight = scanClearSight(
          tiles,
          width,
          height,
          simTanks,
          enemy.x,
          enemy.y,
          turnLeft(enemy.dir),
          enemy.seat,
        );
        const rightSight = scanClearSight(
          tiles,
          width,
          height,
          simTanks,
          enemy.x,
          enemy.y,
          turnRight(enemy.dir),
          enemy.seat,
        );
        if (
          (leftSight.hitEnemy && leftSight.enemySeat === selfSeat && (leftSight.distance ?? 99) <= 4) ||
          (rightSight.hitEnemy && rightSight.enemySeat === selfSeat && (rightSight.distance ?? 99) <= 4)
        ) {
          score -= 0.7;
        }
      }
    }
  }

  // 6. Positional mobility & pursuit
  let openNeighbors = 0;
  if (!s.frontBlocked) openNeighbors += 1;
  if (!s.backBlocked) openNeighbors += 1;
  if (!s.leftBlocked) openNeighbors += 1;
  if (!s.rightBlocked) openNeighbors += 1;
  score += openNeighbors * 0.25;

  if (s.nearestEnemyDistance !== null) {
    // Prefer medium combat range (~3–5 tiles)
    const idealDelta = Math.abs(s.nearestEnemyDistance - 4);
    score -= idealDelta * 0.18;
  }

  if (actionId === 'wait' && !origSensors.incomingThreat) {
    score -= 0.4;
  }

  return score;
}

function resolveEvalConfig(budget) {
  if (
    budget &&
    typeof budget === 'object' &&
    (budget.intelligence !== undefined || budget.level !== undefined)
  ) {
    const resolved = resolveBotBudget(budget.intelligence ?? budget.level);
    const depth = Number.isInteger(budget.depth)
      ? Math.max(1, Math.min(3, budget.depth))
      : Math.max(1, resolved.depth);
    const lookahead = Number.isInteger(budget.lookahead)
      ? Math.max(1, Math.min(2, budget.lookahead))
      : Math.max(1, resolved.lookahead);
    const beamWidth = Number.isInteger(budget.beamWidth)
      ? Math.max(0, Math.min(CANONICAL_ACTIONS.length, budget.beamWidth))
      : (lookahead >= 2 ? Math.max(2, resolved.beamWidth) : 0);
    const threatHorizon = Number.isInteger(budget.threatHorizon)
      ? Math.max(1, Math.min(3, budget.threatHorizon))
      : Math.max(1, resolved.threatHorizon);
    const opponentResponse =
      budget.opponentResponse !== undefined
        ? Boolean(budget.opponentResponse)
        : resolved.opponentResponse;
    return { depth, lookahead, beamWidth, threatHorizon, opponentResponse };
  }

  const numericBudget =
    typeof budget === 'number'
      ? budget
      : (budget?.samples ?? budget?.budget ?? 36);

  let depth;
  let lookahead;
  let beamWidth;
  let threatHorizon;
  let opponentResponse;

  if (budget && typeof budget === 'object' && Number.isInteger(budget.depth)) {
    depth = Math.max(1, Math.min(3, budget.depth));
    lookahead = Number.isInteger(budget.lookahead)
      ? Math.max(1, Math.min(2, budget.lookahead))
      : (depth >= 3 ? 2 : 1);
    beamWidth = Number.isInteger(budget.beamWidth)
      ? Math.max(0, Math.min(CANONICAL_ACTIONS.length, budget.beamWidth))
      : (lookahead >= 2 ? 4 : 0);
    threatHorizon = Number.isInteger(budget.threatHorizon)
      ? Math.max(1, Math.min(3, budget.threatHorizon))
      : (depth >= 2 ? 2 : 1);
    opponentResponse = Boolean(budget.opponentResponse);
  } else if (numericBudget >= 160) {
    depth = 3;
    lookahead = 2;
    beamWidth = 6;
    threatHorizon = 3;
    opponentResponse = true;
  } else if (numericBudget >= 128) {
    depth = 3;
    lookahead = 2;
    beamWidth = 5;
    threatHorizon = 3;
    opponentResponse = true;
  } else if (numericBudget >= 96) {
    depth = 3;
    lookahead = 2;
    beamWidth = 4;
    threatHorizon = 2;
    opponentResponse = false;
  } else if (numericBudget >= 72) {
    depth = 3;
    lookahead = 2;
    beamWidth = 3;
    threatHorizon = 2;
    opponentResponse = false;
  } else if (numericBudget >= 48) {
    depth = 2;
    lookahead = 2;
    beamWidth = 2;
    threatHorizon = 2;
    opponentResponse = false;
  } else if (numericBudget >= 24) {
    depth = 2;
    lookahead = 1;
    beamWidth = 0;
    threatHorizon = 2;
    opponentResponse = false;
  } else if (numericBudget >= 18) {
    depth = 1;
    lookahead = 1;
    beamWidth = 0;
    threatHorizon = 2;
    opponentResponse = false;
  } else {
    depth = 1;
    lookahead = 1;
    beamWidth = 0;
    threatHorizon = 1;
    opponentResponse = false;
  }

  if (budget && typeof budget === 'object') {
    if (Number.isInteger(budget.lookahead)) {
      lookahead = Math.max(1, Math.min(2, budget.lookahead));
    }
    if (Number.isInteger(budget.beamWidth)) {
      beamWidth = Math.max(0, Math.min(CANONICAL_ACTIONS.length, budget.beamWidth));
    }
    if (Number.isInteger(budget.threatHorizon)) {
      threatHorizon = Math.max(1, Math.min(3, budget.threatHorizon));
    }
    if (budget.opponentResponse !== undefined) {
      opponentResponse = Boolean(budget.opponentResponse);
    }
  }

  return { depth, lookahead, beamWidth, threatHorizon, opponentResponse };
}

/**
 * 基于当前座位可见视图对候选合法动作进行战术估值，返回确定性标量映射。
 */
export function evaluate(view, actionList = [], budget = {}) {
  const legalIds = extractActionIds(actionList);
  const self = view?.self;

  if (!view || !self || !self.alive || legalIds.length === 0) {
    return {
      metric: 'tactical_advantage',
      evaluatorVersion: EVALUATOR_VERSION,
      estimatorVersion: EVALUATOR_VERSION,
      version: EVALUATOR_VERSION,
      calibrated: false,
      samples: 0,
      depth: 0,
      uncertainty: 1,
      bestAction: null,
      values: {},
    };
  }

  const { depth, lookahead, beamWidth, threatHorizon, opponentResponse } = resolveEvalConfig(budget);
  const aliveEnemies = view.tanks.filter((t) => t.alive && t.seat !== self.seat).length;
  const enemyChecks = Math.max(1, aliveEnemies);

  const firstPly = [];
  let samples = 0;

  for (let idx = 0; idx < legalIds.length; idx += 1) {
    const actionId = legalIds[idx];
    const proj = simulateSelfAction(view, self.seat, actionId);
    const raw = scoreProjectedPosition(
      view,
      self.seat,
      proj.simX,
      proj.simY,
      proj.simDir,
      proj.fired,
      actionId,
      depth,
      { threatHorizon, opponentResponse },
    );
    samples += threatHorizon + (depth >= 2 ? enemyChecks : 0);
    firstPly.push({ actionId, idx, proj, firstRaw: raw, raw, expanded: false });
  }

  if (lookahead >= 2 && beamWidth > 0) {
    const ranked = firstPly
      .slice()
      .sort((a, b) => b.firstRaw - a.firstRaw || a.idx - b.idx);
    const expandCount = Math.min(beamWidth, ranked.length);
    const followupDepth = opponentResponse ? 2 : Math.min(2, depth);
    let minExpandedFollowup = Infinity;

    for (let i = 0; i < expandCount; i += 1) {
      const cand = ranked[i];
      const { nextView, nextLegalIds } = buildNextTickProjection(view, self.seat, cand.proj);
      let bestFollowup = -Infinity;
      for (const nextActionId of nextLegalIds) {
        const nextProj = simulateSelfAction(nextView, self.seat, nextActionId);
        const fRaw = scoreProjectedPosition(
          nextView,
          self.seat,
          nextProj.simX,
          nextProj.simY,
          nextProj.simDir,
          nextProj.fired,
          nextActionId,
          followupDepth,
          { threatHorizon, opponentResponse },
        );
        samples += 1 + (opponentResponse ? enemyChecks : 0);
        if (fRaw > bestFollowup) {
          bestFollowup = fRaw;
        }
      }
      if (Number.isFinite(bestFollowup)) {
        cand.raw = cand.firstRaw + 0.45 * bestFollowup;
        cand.expanded = true;
        if (bestFollowup < minExpandedFollowup) {
          minExpandedFollowup = bestFollowup;
        }
      }
    }

    if (Number.isFinite(minExpandedFollowup)) {
      for (const item of firstPly) {
        if (!item.expanded) {
          item.raw = item.firstRaw + 0.45 * Math.min(item.firstRaw, minExpandedFollowup);
        }
      }
    }
  }

  const values = {};
  let bestAction = legalIds[0];
  let bestRaw = -Infinity;

  for (const item of firstPly) {
    const prob = Number((1 / (1 + Math.exp(-item.raw / 4.5))).toFixed(4));
    values[item.actionId] = prob;
    if (item.raw > bestRaw) {
      bestRaw = item.raw;
      bestAction = item.actionId;
    }
  }

  let uncertainty = 0.18;
  if (depth >= 3 && opponentResponse) {
    uncertainty = 0.07;
  } else if (depth >= 3) {
    uncertainty = 0.09;
  } else if (depth >= 2) {
    uncertainty = 0.12;
  }

  return {
    metric: 'tactical_advantage',
    evaluatorVersion: EVALUATOR_VERSION,
    estimatorVersion: EVALUATOR_VERSION,
    version: EVALUATOR_VERSION,
    calibrated: false,
    samples,
    depth,
    uncertainty,
    bestAction,
    values,
  };
}

// ---------------------------------------------------------------------------
// Bot Adapter
// ---------------------------------------------------------------------------

function runBuiltinBot(stateView, legalActions, level = 'normal') {
  const legalIds = extractActionIds(legalActions);
  const budget = resolveBotBudget(level);

  if (budget.mode === 'script' && budget.preset && TACTIC_PRESETS[budget.preset]) {
    return runTacticScript(TACTIC_PRESETS[budget.preset], stateView, legalActions).action;
  }

  const result = evaluate(stateView, legalActions, budget);
  if (result.bestAction && legalIds.includes(result.bestAction)) {
    return result.bestAction;
  }
  return pickFallbackAction(legalIds, 'wait');
}

/**
 * 根据当前座位可见视图与合法动作列表选择合法动作 ID。
 * level 支持 1–10 智能等级、历史难度标签 ('beginner'|'easy'|'normal'|'medium'|'hard'|'expert'|'master')、
 * 预设战术名、共享平台策略 JSON Profile 或自定义白名单战术脚本对象 ({ rules: [...] } / { script } / { preset })。
 */
export function bot(stateView, legalActions, level = 'normal') {
  const legalIds = extractActionIds(legalActions);
  if (legalIds.length === 0) {
    throw new Error('bot 收到空的合法动作列表');
  }

  // Custom tactical script object, shared platform profile, or level wrapper
  if (level && typeof level === 'object') {
    if (hasForbiddenKeys(level)) {
      return runTacticScript(level, stateView, legalActions).action;
    }
    if (typeof level.preset === 'string' && TACTIC_PRESETS[level.preset]) {
      return runTacticScript(TACTIC_PRESETS[level.preset], stateView, legalActions).action;
    }
    if (level.script !== undefined) {
      return runTacticScript(level.script, stateView, legalActions).action;
    }
    if (Array.isArray(level.rules)) {
      return runTacticScript(level, stateView, legalActions).action;
    }
    if (level.intelligence !== undefined || level.level !== undefined) {
      return runBuiltinBot(stateView, legalActions, level.intelligence ?? level.level);
    }
    return runTacticScript(level, stateView, legalActions).action;
  }

  // Named tactical preset
  if (typeof level === 'string' && Object.prototype.hasOwnProperty.call(TACTIC_PRESETS, level)) {
    return runTacticScript(TACTIC_PRESETS[level], stateView, legalActions).action;
  }

  return runBuiltinBot(stateView, legalActions, level);
}

// ---------------------------------------------------------------------------
// Default Plugin Export (CONTRACT.md v1)
// ---------------------------------------------------------------------------

export default {
  id: GAME_ID,
  title: GAME_TITLE,
  category: 'arcade',
  version: ENGINE_VERSION,
  minSeats: MIN_SEATS,
  maxSeats: MAX_SEATS,
  botContract,
  sampleProfile: SAMPLE_BOT_PROFILE,
  create,
  observe,
  actors,
  legal,
  apply,
  outcome,
  bot,
  signals,
  evaluate,
  resolveAction,
};
