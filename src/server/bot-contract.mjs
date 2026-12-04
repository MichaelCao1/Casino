// The public vocabulary is shared by the authoring UI, compiler, validator and
// match service. Trusted game adapters can keep executable helpers alongside it.
import { types } from "node:util";

const excluded = new Set(["__proto__", "prototype", "constructor", "tojson", "token", "seed", "seedhex", "rng", "deck",
  "deckorder", "fixeddeck", "shoe", "fixedshoe", "wall", "wallspec", "fixedwall", "dice", "hand", "hands", "state", "privatestate"]);
const metadata = ["id", "schemaVersion", "version", "source", "title", "description", "notes", "evaluatorVersion",
  "operators", "ops", "limits", "maxRules", "intelligenceRange", "levels", "styles", "fallback", "defaultFallback",
  "fallbacks", "fallbackActions", "allowAnyLegalSlot", "template", "example", "sample", "sampleProfile"];
const own = (object, key) => object == null ? undefined : Object.getOwnPropertyDescriptor(object, key)?.value;
const isId = s => typeof s === "string" && s.length > 0 && s.length <= 256 && !excluded.has(s.toLowerCase());

// Copy bounded data fields without invoking getters, functions or toJSON.
function staticValue(source) {
  let count = 0;
  function copy(value, depth) {
    if (++count > 24000 || depth > 7) throw new Error("策略描述过大");
    if (value === null || typeof value === "boolean" || Number.isFinite(value)) return value;
    if (typeof value === "string") return value.length <= 4096 ? value : undefined;
    if (!value || typeof value !== "object") return undefined;
    if (Array.isArray(value)) {
      if (value.length > 4096) throw new Error("策略描述列表过长");
      return Array.from({ length: value.length }, (_, i) => copy(own(value, i), depth + 1)).filter(v => v !== undefined);
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return undefined;
    const fields = Object.keys(value);
    if (fields.length > 4096) throw new Error("策略描述字段过多");
    const result = [];
    for (const key of fields) {
      if (excluded.has(key.toLowerCase()) || key.length > 256) continue;
      const v = copy(own(value, key), depth + 1);
      if (v !== undefined) result.push([key, v]);
    }
    return Object.fromEntries(result);
  }
  try { return copy(source, 0); } catch { return undefined; }
}

function vocabulary(source, singular) {
  const plural = singular + "s";
  const entries = staticValue(own(source, plural));
  if (!Array.isArray(entries)) return null;
  const ids = new Set(), descriptors = new Map();
  const identifier = e => typeof e === "string" ? e : e?.id ?? e?.[singular] ?? e?.name ?? e?.key;
  for (const entry of entries) {
    const id = identifier(entry);
    if (!isId(id)) continue;
    ids.add(id);
    if (typeof entry === "object") descriptors.set(id, entry);
  }
  const separate = staticValue(own(source, singular + "Descriptors"));
  if (Array.isArray(separate)) for (const entry of separate) {
    const id = identifier(entry);
    if (ids.has(id) && entry && typeof entry === "object") descriptors.set(id, entry);
  }
  const labels = new Map(), aliases = new Map(), ambiguous = new Set();
  for (const [id, description] of descriptors) {
    const label = description.label ?? description.title;
    if (typeof label === "string") labels.set(id, label);
    if (Array.isArray(description.aliases)) for (const term of description.aliases) {
      if (!isId(term)) continue;
      if (aliases.has(term) && aliases.get(term) !== id) ambiguous.add(term);
      aliases.set(term, id);
    }
  }
  for (const term of ambiguous) aliases.delete(term);
  for (const [id, label] of Object.entries(staticValue(own(source, singular + "Labels")) ?? {})) {
    if (ids.has(id) && typeof label === "string") labels.set(id, label);
  }
  const explicit = own(source, singular + "Aliases") ?? own(own(source, "aliases"), plural);
  for (const [term, id] of Object.entries(staticValue(explicit) ?? {})) {
    if (isId(term) && ids.has(id)) aliases.set(term, id);
  }
  const descriptionsKey = singular + "Descriptions";
  const dictionary = own(source, descriptionsKey);
  const descriptions = [];
  if (dictionary && typeof dictionary === "object" && !types.isProxy(dictionary) &&
      [null, Object.prototype].includes(Object.getPrototypeOf(dictionary))) {
    let remainingBytes = 65536;
    for (const id of ids) {
      const property = Object.getOwnPropertyDescriptor(dictionary, id);
      const value = property?.value;
      if (!property?.enumerable || typeof value !== "string" || !value.length || value.length > 4096) continue;
      const bytes = Buffer.byteLength(id) + Buffer.byteLength(value);
      if (bytes > remainingBytes) continue;
      remainingBytes -= bytes;
      descriptions.push([id, value]);
    }
  }
  return { [plural]: [...ids],
    ...(descriptors.size ? { [singular + "Descriptors"]: [...descriptors.values()] } : {}),
    ...(descriptions.length ? { [descriptionsKey]: Object.fromEntries(descriptions) } : {}),
    ...(labels.size ? { [singular + "Labels"]: Object.fromEntries(labels) } : {}),
    ...(aliases.size ? { [singular + "Aliases"]: Object.fromEntries(aliases) } : {}) };
}

export function publicBotContract(adapter) {
  const source = own(adapter, "botContract");
  if (!source || typeof source !== "object") return;
  const actions = vocabulary(source, "action"), signals = vocabulary(source, "signal");
  if (!actions?.actions.length || !signals) return;
  const result = { game: adapter.id, ...actions, ...signals };
  for (const key of metadata) {
    const value = staticValue(own(source, key));
    if (value !== undefined) result[key] = value;
  }
  return result;
}
