import { createHash, createHmac, randomBytes } from "node:crypto";

const protocol = "arena-shuffle-v1";
const uint32Range = 2 ** 32;
const hexDigest = /^[0-9a-f]{64}$/;

// Inputs and outputs are public identifiers for this ruleset's canonical deck.
// Indistinguishable faces still need distinct IDs for each physical copy.
function deckHash(deck) {
  if (!Array.isArray(deck) || deck.length < 1 || deck.length > 4096) {
    throw new RangeError("A deck must contain 1 to 4096 entries.");
  }
  for (const card of deck) {
    if (typeof card !== "string" || card.length < 1 || card.length > 128) {
      throw new TypeError("Each deck entry must be a nonempty string of up to 128 characters.");
    }
  }
  if (new Set(deck).size !== deck.length) throw new TypeError("Physical card IDs must be unique.");
  return createHash("sha256").update(JSON.stringify(deck)).digest("hex");
}

function roundContext(roundId, digest) {
  if (typeof roundId !== "string" || !roundId.trim() || roundId.length > 128) {
    throw new TypeError("A round ID of up to 128 characters is required.");
  }
  return JSON.stringify([protocol, roundId, digest]);
}

function commitment(seed, context) {
  return createHmac("sha256", seed).update("commit\0").update(context).digest("hex");
}

function makeWordSource(seed, context) {
  let counter = 0;
  let words = Buffer.alloc(0);
  let offset = 0;
  return () => {
    if (offset === words.length) {
      const block = Buffer.alloc(4);
      block.writeUInt32BE(counter++);
      words = createHmac("sha256", seed).update("draw\0").update(context).update(block).digest();
      offset = 0;
    }
    const word = words.readUInt32BE(offset);
    offset += 4;
    return word;
  };
}

export function sampleIndex(bound, nextWord) {
  if (!Number.isInteger(bound) || bound < 1 || bound > uint32Range) {
    throw new RangeError("The sample bound must be between 1 and 2^32.");
  }
  const limit = uint32Range - (uint32Range % bound);
  let word;
  do {
    word = nextWord();
    if (!Number.isInteger(word) || word < 0 || word >= uint32Range) {
      throw new RangeError("The word source must return an unsigned 32-bit integer.");
    }
  } while (word >= limit);
  return word % bound;
}

function shuffledCopy(deck, seed, context) {
  const result = [...deck];
  const nextWord = makeWordSource(seed, context);
  for (let i = result.length - 1; i > 0; i--) {
    const j = sampleIndex(i + 1, nextWord);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

// Keep this handle on the server. Only receipt belongs in the live public event.
// finish() closes even a partially dealt round and releases its audit reveal.
export function createShuffleRound(roundId, canonicalDeck) {
  const digest = deckHash(canonicalDeck);
  const context = roundContext(roundId, digest);
  const seed = randomBytes(32);
  const receipt = Object.freeze({ protocol, roundId, deckHash: digest, commitment: commitment(seed, context) });
  const deck = shuffledCopy(canonicalDeck, seed, context);
  let dealt = 0;
  let closed = false;
  return Object.freeze({
    receipt,
    draw() {
      if (closed || dealt === deck.length) throw new Error("This round cannot deal another card.");
      return deck[dealt++];
    },
    finish() {
      closed = true;
      return Object.freeze({ seedHex: seed.toString("hex") });
    },
  });
}

// The first item of the verified deck is the first card dealt.
export function verifyAndReplay(receipt, reveal, canonicalDeck) {
  const digest = deckHash(canonicalDeck);
  if (receipt?.protocol !== protocol || receipt.deckHash !== digest) {
    throw new Error("The shuffle protocol or canonical deck differs from the receipt.");
  }
  if (typeof reveal?.seedHex !== "string" || !hexDigest.test(reveal.seedHex)) {
    throw new Error("Invalid seed reveal.");
  }
  const context = roundContext(receipt.roundId, digest);
  const seed = Buffer.from(reveal.seedHex, "hex");
  if (commitment(seed, context) !== receipt.commitment) {
    throw new Error("The revealed seed does not match the published commitment.");
  }
  return shuffledCopy(canonicalDeck, seed, context);
}
