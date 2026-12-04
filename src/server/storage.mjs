import { randomBytes, createHmac, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function check(condition, status, message) {
  if (!condition) throw new HttpError(status, message);
}

export function equalTokens(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function openStorage(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(directory, "arena.sqlite"));
  db.exec(`PRAGMA busy_timeout=5000;
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS matches (id TEXT PRIMARY KEY, game TEXT NOT NULL, doc TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS events (
      match TEXT NOT NULL REFERENCES matches(id), sequence INTEGER NOT NULL, retryKey TEXT NOT NULL,
      body TEXT NOT NULL, PRIMARY KEY(match, sequence), UNIQUE(match, retryKey));
    CREATE TABLE IF NOT EXISTS results (
      match TEXT NOT NULL REFERENCES matches(id), seat INTEGER NOT NULL, game TEXT NOT NULL,
      entry TEXT NOT NULL, PRIMARY KEY(match, seat));`);
  db.prepare("INSERT OR IGNORE INTO settings VALUES ('local-secret', ?)").run(randomBytes(32).toString("hex"));
  const secret = Buffer.from(db.prepare("SELECT value FROM settings WHERE key='local-secret'").get().value, "hex");
  const derive = (domain, value) => createHmac("sha256", secret).update(domain + "\0" + value).digest("hex");
  const query = text => db.prepare(text);
  return {
    derive,
    close: () => db.close(),
    transaction(fn) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const out = fn();
        db.exec("COMMIT");
        return out;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    read(id) {
      const row = query("SELECT doc FROM matches WHERE id=?").get(id);
      return row ? JSON.parse(row.doc) : null;
    },
    insert(doc) {
      query("INSERT INTO matches VALUES (?,?,?)").run(doc.id, doc.game, JSON.stringify(doc));
    },
    update(doc) {
      query("UPDATE matches SET doc=? WHERE id=?").run(JSON.stringify(doc), doc.id);
    },
    append(id, event) {
      query("INSERT INTO events VALUES (?,?,?,?)").run(id, event.sequence, event.key, JSON.stringify(event));
    },
    truncateEvents(id, upToSequence) {
      query("DELETE FROM events WHERE match=? AND sequence>?").run(id, upToSequence);
    },
    byKey(id, key) {
      const row = query("SELECT body FROM events WHERE match=? AND retryKey=?").get(id, key);
      return row ? JSON.parse(row.body) : null;
    },
    events(id, from = 1, to = Number.MAX_SAFE_INTEGER) {
      return query("SELECT body FROM events WHERE match=? AND sequence BETWEEN ? AND ? ORDER BY sequence")
        .all(id, from, to).map(row => JSON.parse(row.body));
    },
    result(entry) {
      query("INSERT INTO results VALUES (?,?,?,?)").run(entry.matchId, entry.seat, entry.game, JSON.stringify(entry));
    },
    resultWindow(game, since) {
      return query("SELECT entry FROM results WHERE game=? AND json_extract(entry,'$.at')>=? ORDER BY rowid DESC LIMIT 7000")
        .all(game, since).map(row => JSON.parse(row.entry));
    },
  };
}
