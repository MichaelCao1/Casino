// 坦克战术脚本：白名单 DSL → 结构化规则（纯函数）。
// 语法：每个子句“条件[且条件] 则 动作”，或“否则 动作”作为兜底；子句可用换行、逗号、分号分隔。
// 条件与动作只允许下表中的词，解释执行由权威服务端负责，前端只做编译预检与预览。

export const CONDITIONS = Object.freeze({
  前方阻挡: 'blocked_ahead', 前方有墙: 'blocked_ahead', 前方受阻: 'blocked_ahead',
  可见对手: 'enemy_visible', 看见对手: 'enemy_visible', 发现敌人: 'enemy_visible', 看到敌人: 'enemy_visible',
  路径通畅: 'path_clear', 射线通畅: 'path_clear', 火线通畅: 'path_clear',
  血量低: 'low_hp', 生命低: 'low_hp',
  被瞄准: 'under_fire', 处于火线: 'under_fire',
  可以开火: 'can_fire', 冷却完毕: 'can_fire',
  靠近边界: 'near_edge',
  blocked_ahead: 'blocked_ahead', enemy_visible: 'enemy_visible', path_clear: 'path_clear',
  low_hp: 'low_hp', under_fire: 'under_fire', can_fire: 'can_fire', near_edge: 'near_edge',
});

export const ACTIONS = Object.freeze({
  转向: 'turn', 掉头: 'turn_back', 左转: 'turn_left', 右转: 'turn_right',
  开火: 'fire', 发射: 'fire', 射击: 'fire',
  前进: 'forward', 后退: 'back', 巡逻: 'patrol', 待命: 'stay', 躲避: 'dodge', 追击: 'chase',
  turn: 'turn', turn_back: 'turn_back', turn_left: 'turn_left', turn_right: 'turn_right', fire: 'fire',
  forward: 'forward', back: 'back', patrol: 'patrol', stay: 'stay', dodge: 'dodge', chase: 'chase',
});

export const SIGNAL_LABELS = Object.freeze({
  blocked_ahead: '前方阻挡', enemy_visible: '可见对手', path_clear: '路径通畅', low_hp: '血量低',
  under_fire: '被瞄准', can_fire: '可以开火', near_edge: '靠近边界',
});

export const ACTION_LABELS = Object.freeze({
  turn: '转向', turn_back: '掉头', turn_left: '左转', turn_right: '右转', fire: '开火', forward: '前进',
  back: '后退', patrol: '巡逻', stay: '待命', dodge: '躲避', chase: '追击',
});

export const SCRIPT_LIMITS = Object.freeze({ chars: 4096, rules: 32, conditions: 6 });

export const SAMPLE_SCRIPTS = Object.freeze({
  patrol: '# 巡逻手：遇墙转向，见敌且火线通畅就开火\n前方阻挡则转向，可见对手且路径通畅则发射，否则巡逻',
  flanker: '# 绕行者：先离开火线，再侧向追击\n如果 被瞄准 则 躲避\n如果 可见对手 且 路径通畅 则 开火\n如果 可见对手 则 追击\n如果 前方阻挡 则 右转\n否则 前进',
});

function lookup(table, raw) {
  const t = String(raw).trim().replace(/[。.!！]+$/, '');
  return table[t] ?? table[t.toLowerCase()] ?? null;
}

export function compileTankScript(src) {
  const text = String(src ?? '');
  const errors = [];
  const rules = [];
  let fallback = null;
  if (text.length > SCRIPT_LIMITS.chars) {
    return { ok: false, errors: [{ line: 1, message: `脚本超过 ${SCRIPT_LIMITS.chars} 字符上限` }], program: null };
  }
  const lines = text.split(/\r?\n/);
  lines.forEach((rawLine, li) => {
    const lineNo = li + 1;
    const line = rawLine.replace(/(#|\/\/).*$/, '').trim();
    if (!line) return;
    const clauses = line.split(/[，,；;。]/).map((c) => c.trim()).filter(Boolean);
    for (const clause of clauses) {
      let m = clause.match(/^(否则|默认|其余|else|otherwise)\s*[:：]?\s*(.+)$/i);
      if (m) {
        const act = lookup(ACTIONS, m[2]);
        if (!act) errors.push({ line: lineNo, message: `未知动作“${m[2].trim()}”` });
        else if (fallback) errors.push({ line: lineNo, message: '只能有一条“否则”兜底动作' });
        else fallback = act;
        continue;
      }
      m = clause.match(/^(?:如果|若|当|if)?\s*(.+?)\s*(?:则|就|那么|then|->|=>)\s*(.+)$/i);
      if (!m) {
        errors.push({ line: lineNo, message: `无法解析“${clause}”，应写成“条件 则 动作”或“否则 动作”` });
        continue;
      }
      const parts = m[1].split(/\s*(?:并且|而且|且|and|&&|&)\s*/i).map((p) => p.trim()).filter(Boolean);
      if (parts.length > SCRIPT_LIMITS.conditions) {
        errors.push({ line: lineNo, message: `单条规则最多 ${SCRIPT_LIMITS.conditions} 个条件` });
        continue;
      }
      const when = [];
      let bad = false;
      for (const part of parts) {
        let p = part;
        let negate = false;
        const nm = p.match(/^(非|没有|not\s+|!)\s*(.+)$/i);
        if (nm) { negate = true; p = nm[2].trim(); }
        const sig = lookup(CONDITIONS, p);
        if (!sig) { errors.push({ line: lineNo, message: `未知条件“${p}”` }); bad = true; } else when.push({ signal: sig, negate });
      }
      const act = lookup(ACTIONS, m[2]);
      if (!act) { errors.push({ line: lineNo, message: `未知动作“${m[2].trim()}”` }); bad = true; }
      if (!bad) rules.push({ priority: 0, when, action: act, line: lineNo });
    }
  });
  if (rules.length > SCRIPT_LIMITS.rules) errors.push({ line: 1, message: `规则数超过 ${SCRIPT_LIMITS.rules} 条上限` });
  if (!rules.length && !fallback && !errors.length) errors.push({ line: 1, message: '脚本为空，至少写一条规则或“否则”兜底' });
  rules.forEach((r, i) => { r.priority = rules.length - i; });
  const ok = errors.length === 0;
  return { ok, errors, program: ok ? { kind: 'tank-script', version: 1, rules, fallback: fallback ?? 'stay' } : null };
}

/** 转为通用策略文件里的 rules 字段（条件 == 1 / 0）。 */
export function toStrategyRules(program) {
  if (!program) return [];
  return program.rules.map((r) => ({
    priority: r.priority,
    when: r.when.map((w) => ({ signal: w.signal, op: '==', value: w.negate ? 0 : 1 })),
    action: r.action,
  }));
}

export function describeRule(rule) {
  const conds = rule.when.map((w) => `${w.negate ? '非' : ''}${SIGNAL_LABELS[w.signal] ?? w.signal}`).join(' 且 ');
  return `${conds} → ${ACTION_LABELS[rule.action] ?? rule.action}`;
}
