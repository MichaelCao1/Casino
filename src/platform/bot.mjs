const maxBytes = 32 * 1024;
const maxBytesV2 = 64 * 1024;
const maxRules = 64;
const maxRulesV2 = 128;
const operators = new Map([
  ["lt", (a, b) => a < b],
  ["lte", (a, b) => a <= b],
  ["eq", (a, b) => a === b],
  ["gte", (a, b) => a >= b],
  ["gt", (a, b) => a > b],
]);

function checkFields(record, names) {
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    throw new TypeError("Expected a JSON object.");
  }
  for (const name of Object.keys(record)) {
    if (!names.includes(name)) throw new TypeError("Unknown field: " + name);
  }
}

function readInput(input, limit = maxBytes) {
  if (typeof input !== "string" && !(input instanceof Uint8Array)) {
    throw new TypeError("A Bot upload must be a UTF-8 JSON file.");
  }
  const size = typeof input === "string" ? Buffer.byteLength(input) : input.byteLength;
  if (!size || size > limit) throw new RangeError(`A Bot upload must be between 1 byte and ${limit / 1024} KiB.`);
  return typeof input === "string" ? input : new TextDecoder("utf-8", { fatal: true }).decode(input);
}

// The game adapter owns the finite catalogue of visible numeric signals and
// action IDs. It must supply only signals visible to this seat during play.
export function parseBotProfile(input, { game, signals, actions, allowV2 = false }) {
  const source = readInput(input, allowV2 ? maxBytesV2 : maxBytes);
  const rawSize = typeof input === "string" ? Buffer.byteLength(input) : input.byteLength;
  if (!allowV2 && rawSize > maxBytes) {
    throw new RangeError("A Bot upload must be between 1 byte and 32 KiB.");
  }
  const profile = JSON.parse(source.charCodeAt(0) === 0xfeff ? source.slice(1) : source);
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) {
    throw new TypeError("Expected a JSON object.");
  }
  const version = profile.version;
  if (version !== 1 && !(allowV2 && version === 2)) throw new Error("Unsupported Bot profile version.");
  if (version === 1) {
    const size = typeof input === "string" ? Buffer.byteLength(input) : input.byteLength;
    if (size > maxBytes) throw new RangeError("A Bot upload must be between 1 byte and 32 KiB.");
  }
  checkFields(profile, version === 2
    ? ["version", "name", "game", "intelligence", "fallback", "rules", "description"]
    : ["version", "name", "game", "intelligence", "fallback", "rules"]);
  if (typeof game !== "string" || !game || profile.game !== game) throw new Error("Mismatched game.");
  if (typeof profile.name !== "string" || !profile.name.trim() || profile.name.length > 64) {
    throw new Error("A Bot name of up to 64 characters is required.");
  }
  const intelligence = version === 2 && profile.intelligence === undefined ? 10 : profile.intelligence;
  if (!Number.isInteger(intelligence) || intelligence < 1 || intelligence > 10) {
    throw new RangeError("Bot intelligence must be an integer from 1 to 10.");
  }
  const ruleCap = version === 2 ? maxRulesV2 : maxRules;
  if (!Array.isArray(profile.rules) || profile.rules.length > ruleCap) {
    throw new RangeError(`A Bot may declare up to ${ruleCap} rules.`);
  }
  const allowedSignals = new Set(signals);
  const allowedActions = new Set(actions);
  function checkAction(action) {
    if (typeof action !== "string" || !allowedActions.has(action)) throw new Error("Unsupported Bot action.");
    return action;
  }
  function checkLeafCondition(condition) {
    checkFields(condition, ["signal", "op", "value"]);
    const { signal, op, value } = condition;
    if (typeof signal !== "string" || !allowedSignals.has(signal)) throw new Error("Unknown Bot signal.");
    if (!operators.has(op) || !Number.isFinite(value)) throw new Error("Invalid Bot comparison.");
    return Object.freeze({ signal, op, value });
  }
  function checkConditionTree(node, depth = 0) {
    if (!node || typeof node !== "object" || Array.isArray(node)) {
      throw new TypeError("Expected a JSON object.");
    }
    if (version === 1) {
      if (Object.hasOwn(node, "all")) {
        checkFields(node, ["all"]);
        if (!Array.isArray(node.all) || !node.all.length || node.all.length > 4) {
          throw new RangeError("A Bot rule may combine 1 to 4 conditions.");
        }
        return Object.freeze({ all: Object.freeze(node.all.map(checkLeafCondition)) });
      }
      return checkLeafCondition(node);
    }
    if (depth > 4) throw new RangeError("Condition nesting depth cannot exceed 4.");
    if (Object.hasOwn(node, "all")) {
      checkFields(node, ["all"]);
      if (!Array.isArray(node.all) || !node.all.length || node.all.length > 8) {
        throw new RangeError("A v2 'all' group may combine 1 to 8 conditions.");
      }
      return Object.freeze({ all: Object.freeze(node.all.map((c) => checkConditionTree(c, depth + 1))) });
    }
    if (Object.hasOwn(node, "any")) {
      checkFields(node, ["any"]);
      if (!Array.isArray(node.any) || !node.any.length || node.any.length > 8) {
        throw new RangeError("A v2 'any' group may combine 1 to 8 conditions.");
      }
      return Object.freeze({ any: Object.freeze(node.any.map((c) => checkConditionTree(c, depth + 1))) });
    }
    if (Object.hasOwn(node, "not")) {
      checkFields(node, ["not"]);
      return Object.freeze({ not: checkConditionTree(node.not, depth + 1) });
    }
    return checkLeafCondition(node);
  }
  const fallback = checkAction(profile.fallback);
  const rules = profile.rules.map(rule => {
    checkFields(rule, version === 2 ? ["when", "action", "note"] : ["when", "action"]);
    const when = checkConditionTree(rule.when, 0);
    return Object.freeze({ when, action: checkAction(rule.action) });
  });
  return Object.freeze({
    version, name: profile.name.trim(), game, intelligence,
    fallback, rules: Object.freeze(rules),
  });
}

export function parseBotProfileV2(input, contract) {
  return parseBotProfile(input, { ...contract, allowV2: true });
}

// v1 intelligence allocates 10% to 100% of the 64-check budget, rounded up.
// v2 profiles never silently truncate user-declared rules.
export function botRuleBudget(profile) {
  if (profile && profile.version >= 2) return profile.rules.length;
  return Math.min(profile.rules.length, Math.ceil(profile.intelligence * maxRules / 10));
}

export function chooseBotAction(profile, observations, legalActions) {
  if (!legalActions.length) return null;
  const ids = legalActions.map(action => typeof action === "string" ? action : action?.id);
  if (ids.some(id => typeof id !== "string" || !id)) throw new TypeError("Invalid legal action ID.");
  // Some games expose a stable tactic (e.g. middle_heavy) whose executable
  // action encodes the current hand. Bind aliases only to actions legal now.
  const available = new Map(ids.map(id => [id,id]));
  for (const action of legalActions) {
    if (typeof action !== "object") continue;
    const labels = [action.type,action.action,action.tag,...(Array.isArray(action.tags) ? action.tags : [])];
    for (const label of labels) {
      if (typeof label === "string" && label && !available.has(label)) available.set(label,action.id);
    }
  }
  const budget = botRuleBudget(profile);
  function matches(node) {
    if (node.all) return node.all.every(matches);
    if (node.any) return node.any.some(matches);
    if (node.not) return !matches(node.not);
    const value = Object.hasOwn(observations, node.signal) ? observations[node.signal] : undefined;
    return Number.isFinite(value) && operators.get(node.op)(value, node.value);
  }
  for (let i = 0; i < budget; i++) {
    const { when, action } = profile.rules[i];
    if (available.has(action) && matches(when)) {
      return available.get(action);
    }
  }
  return available.get(profile.fallback) ?? ids[0];
}
