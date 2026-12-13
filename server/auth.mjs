// Passwords: scrypt with a per-user salt. Sessions: random 256-bit tokens, stored only as SHA-256 hashes.
import crypto from "node:crypto";
import { one, run } from "./db.mjs";

const N = 32768, R = 8, P = 1, KEYLEN = 64;
const MAXMEM = 64 * 1024 * 1024;
export const SESSION_HOURS = 12;

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, KEYLEN, { N, r: R, p: P, maxmem: MAXMEM });
  return `scrypt$${N}$${R}$${P}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export function verifyPassword(password, stored) {
  try {
    const [algo, n, r, p, s, h] = String(stored).split("$");
    if (algo !== "scrypt") return false;
    const want = Buffer.from(h, "base64");
    const got = crypto.scryptSync(password, Buffer.from(s, "base64"), want.length, { N: +n, r: +r, p: +p, maxmem: MAXMEM });
    return crypto.timingSafeEqual(got, want);
  } catch { return false; }
}

// A fixed hash to verify against when the email is unknown, so timing does not reveal which emails exist.
const DUMMY = hashPassword(crypto.randomBytes(18).toString("base64"));
export const burnTime = pw => verifyPassword(pw, DUMMY);

export function passwordProblem(pw, { email = "", name = "" } = {}) {
  if (typeof pw !== "string" || pw.length < 12) return "Use at least 12 characters.";
  if (pw.length > 200) return "Use 200 characters or fewer.";
  const low = pw.toLowerCase();
  if (email && low.includes(email.split("@")[0].toLowerCase())) return "Don't include your email name in the password.";
  if (name && name.split(/\s+/).some(w => w.length > 3 && low.includes(w.toLowerCase()))) return "Don't include your name in the password.";
  if (/^(.)\1+$/.test(pw) || ["password", "nobbl", "123456", "qwerty"].some(w => low.includes(w))) return "That password is too easy to guess.";
  return "";
}

const sha = t => crypto.createHash("sha256").update(t).digest("hex");

export function createSession(userId, ip, agent) {
  const token = crypto.randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_HOURS * 3600e3).toISOString();
  run("INSERT INTO sessions (token_hash, user_id, expires_at, ip, agent) VALUES (?, ?, ?, ?, ?)",
    sha(token), userId, expires, ip || "", String(agent || "").slice(0, 200));
  run("DELETE FROM sessions WHERE expires_at < ?", new Date().toISOString());
  return { token, expires };
}

export function sessionUser(token) {
  if (!token || token.length > 100) return null;
  const row = one(`SELECT u.id, u.email, u.name, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id
                   WHERE s.token_hash = ?`, sha(token));
  if (!row) return null;
  if (row.expires_at < new Date().toISOString()) { run("DELETE FROM sessions WHERE token_hash = ?", sha(token)); return null; }
  return { id: row.id, email: row.email, name: row.name };
}

export const endSession = token => token && run("DELETE FROM sessions WHERE token_hash = ?", sha(token));
export const endAllSessions = (userId, keepToken) =>
  run("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?", userId, keepToken ? sha(keepToken) : "");

// Sliding-window limiter kept in memory: enough for one small server.
const hits = new Map();
export function limited(key, max, windowMs) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter(t => now - t < windowMs);
  if (list.length >= max) { hits.set(key, list); return Math.ceil((windowMs - (now - list[0])) / 1000); }
  list.push(now); hits.set(key, list);
  return 0;
}
export const clearLimit = key => hits.delete(key);
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (!v.some(t => now - t < 3600e3)) hits.delete(k); }, 600e3).unref();
