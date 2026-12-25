// Shared sessions so the patient and staff can use separate devices.
// A session is a short code (for example "K7PQ2M9X") that both sides type or scan.
// Codes expire after two hours of inactivity. Messages are kept only in memory.
import { randomBytes } from "node:crypto";

// Unambiguous characters only (no 0/O, 1/I/L).
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function createSessionStore({
  now = Date.now,
  ttlMs = 2 * 60 * 60 * 1000,
  maxMessages = 100,
  maxSessions = 500,
} = {}) {
  const sessions = new Map();

  function prune() {
    for (const [code, s] of sessions) {
      if (now() - s.updatedAt > ttlMs) sessions.delete(code);
    }
  }

  function newCode() {
    let code;
    do {
      code = Array.from(randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join("");
    } while (sessions.has(code));
    return code;
  }

  return {
    create() {
      prune();
      if (sessions.size >= maxSessions) return null;
      const code = newCode();
      sessions.set(code, { code, createdAt: now(), updatedAt: now(), nextSeq: 1, messages: [] });
      return code;
    },
    get(code) {
      prune();
      return sessions.get(code) ?? null;
    },
    post(code, fields) {
      const s = this.get(code);
      if (!s) return null;
      const message = { seq: s.nextSeq++, ...fields, at: now() };
      s.messages.push(message);
      if (s.messages.length > maxMessages) s.messages.shift();
      s.updatedAt = now();
      return message;
    },
    list(code, afterSeq = 0) {
      const s = this.get(code);
      if (!s) return null;
      return s.messages.filter((m) => m.seq > afterSeq);
    },
  };
}
