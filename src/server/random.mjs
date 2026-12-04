import { createHash, createHmac, randomBytes } from "node:crypto";
import { sampleIndex } from "../platform/shuffle.mjs";

const legacy = "arena-match-rng-v1";
export const randomProtocol = "arena-match-rng-v2";
const domains = new Set(["game", "deal", "seats", "simulation", "bot"]);

export function newSeed() {
  return randomBytes(32).toString("hex");
}

export function stableJson(value) {
  return JSON.stringify(value, (_, item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return item;
    return Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]));
  });
}

export function digest(value) {
  return createHash("sha256").update(stableJson(value)).digest("hex");
}

export function openRandom(seedHex, context, protocol = randomProtocol) {
  if (protocol !== legacy && protocol !== randomProtocol) throw new Error("未知的随机协议");
  const seed = Buffer.from(seedHex, "hex");
  const prefix = stableJson([protocol, context]);
  const mac = label => createHmac("sha256", seed).update(prefix).update("\0" + label + "\0");
  const commitment = mac("commit").digest("hex");
  const streams = new Map();
  function forDomain(name) {
    if (!domains.has(name)) throw new Error("未知的随机用途");
    // v1 consumed one shared sequence. Its saved rounds retain that exact stream.
    const label = protocol === legacy ? "game" : name;
    if (streams.has(label)) return streams.get(label);
    let block = Buffer.alloc(0);
    let offset = 0;
    let counter = 0;
    const word = () => {
      if (offset === block.length) {
        const index = Buffer.alloc(4);
        index.writeUInt32BE(counter++);
        block = mac(label).update(index).digest();
        offset = 0;
      }
      const value = block.readUInt32BE(offset);
      offset += 4;
      return value;
    };
    const int = bound => sampleIndex(bound, word);
    const stream = {
      int,
      shuffle(array) {
        const copy = [...array];
        for (let i = copy.length - 1; i > 0; i--) {
          const j = int(i + 1);
          [copy[i], copy[j]] = [copy[j], copy[i]];
        }
        return copy;
      },
    };
    streams.set(label, stream);
    return stream;
  }
  return {
    receipt: { protocol, contextHash: digest(context), commitment },
    rng: { int: forDomain("game").int, shuffle: forDomain("deal").shuffle, forDomain },
  };
}
