import { parseBotProfile } from '../platform/bot.mjs';

const comparisons = new Map([
  ['小于等于', 'lte'], ['不高于', 'lte'], ['不超过', 'lte'], ['<=', 'lte'], ['≤', 'lte'],
  ['大于等于', 'gte'], ['不低于', 'gte'], ['至少', 'gte'], ['>=', 'gte'], ['≥', 'gte'],
  ['小于', 'lt'], ['低于', 'lt'], ['<', 'lt'], ['大于', 'gt'], ['高于', 'gt'], ['>', 'gt'],
  ['等于', 'eq'], ['==', 'eq'], ['=', 'eq'],
]);
const comparisonPattern = new RegExp('^(.+?)\\s*(' + [...comparisons.keys()].join('|') + ')\\s*(-?\\d+(?:\\.\\d+)?)$');

function resolveTerm(term, ids, labels = {}, aliases = {}) {
  const clean = term.trim();
  if (ids.includes(clean)) return clean;
  const matches = ids.filter(id => Object.hasOwn(labels, id) && labels[id] === clean);
  if (Object.hasOwn(aliases,clean) && ids.includes(aliases[clean]) && !matches.includes(aliases[clean])) {
    matches.push(aliases[clean]);
  }
  return matches.length === 1 ? matches[0] : undefined;
}

/** Compile a reviewable draft. Only confirmed drafts enter a match. */
export function compileStrategy(input, contract) {
  const diagnostics = [];
  const reject = (line, message) => diagnostics.push({ line, message });
  if (typeof input?.text !== 'string' || !input.text.trim() || Buffer.byteLength(input.text) > 32768) {
    return { ready: false, profile: null, diagnostics: [{ line: 0, message: '请输入不超过 32 KiB 的策略文本。' }] };
  }
  if (!Array.isArray(contract?.signals) || !Array.isArray(contract?.actions) || !contract.actions.length) {
    return { ready: false, profile: null, diagnostics: [{ line: 0, message: '该玩法暂未提供策略动作表。' }] };
  }
  if (contract.game !== undefined && contract.game !== input.game) {
    return { ready: false, profile: null, diagnostics: [{ line: 0, message: '策略的游戏与当前玩法不匹配。' }] };
  }
  const rules = [];
  const action = term => resolveTerm(term, contract.actions, contract.actionLabels, contract.actionAliases);
  let fallback = typeof input.fallback === 'string' ? action(input.fallback) : undefined;
  let writtenFallback = false;
  for (const [i, line] of input.text.split(/\r?\n/u).entries()) {
    const clauses = line
      .replace(/(^|[；;。,，])\s*(否则|默认|else\b|default\b)\s*[,，]\s*/giu,'$1$2 ')
      .replace(/[,，]\s*(?=则|就|then\b)/giu,' ')
      .split(/[,，；;。]/u);
    for (const clause of clauses) {
      const part = clause.trim();
      if (!part) continue;
      const other = /^(?:否则|默认|else\b|default\b)\s*[,，:：]?\s*(.+)$/iu.exec(part);
      if (other) {
        if (writtenFallback) reject(i + 1, '默认动作只能写一次。');
        writtenFallback = true;
        fallback = action(other[1]);
        if (!fallback) reject(i + 1, '默认动作未在该玩法的动作表中找到。');
        continue;
      }
      const separator = /则|就|\bthen\b/iu.exec(part);
      if (!separator) {
        reject(i + 1, '可写“如果 信号 大于 数值，则 动作”或“否则 动作”。');
        continue;
      }
      const left = part.slice(0,separator.index).trim().replace(/^(?:如果|当|若|if\s+)/iu,'').replace(/时\s*$/u,'');
      const expressions = left.split(/\s*(?:并且|且|&&|\band\b)\s*/iu);
      if (expressions.length > 4) {
        reject(i+1,'每条规则最多组合四个条件。');
        continue;
      }
      const predicates = [];
      for (const expression of expressions) {
        const expr = expression.trim();
        const explicit = comparisonPattern.exec(expr);
        const signal = resolveTerm(explicit ? explicit[1] : expr, contract.signals, contract.signalLabels, contract.signalAliases);
        if (!signal) reject(i+1,'条件中有未声明的可见信号。');
        else predicates.push({ signal,op:explicit ? comparisons.get(explicit[2]) : 'eq',value:explicit ? Number(explicit[3]) : 1 });
      }
      const target = action(part.slice(separator.index+separator[0].length));
      if (!target) reject(i + 1, '该动作未在玩法的动作表中找到。');
      if (predicates.length === expressions.length && target) {
        rules.push({when:predicates.length === 1 ? predicates[0] : {all:predicates},action:target});
      }
    }
  }
  if (!fallback && !writtenFallback) reject(0, '请选择默认动作或写一行“否则 动作”。');
  const draft = { version: 1, game: input.game, name: input.name ?? '我的策略', intelligence: input.intelligence ?? 5, fallback, rules };
  if (diagnostics.length) return { ready: false, profile: null, diagnostics };
  try {
    const profile = parseBotProfile(JSON.stringify(draft), { ...contract, game: input.game });
    return { ready: true, profile, diagnostics };
  } catch (error) {
    return { ready: false, profile: null, diagnostics: [{ line: 0, message: error.message }] };
  }
}
