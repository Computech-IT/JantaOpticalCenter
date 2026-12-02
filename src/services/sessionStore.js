const crypto = require("crypto");
const db = require("../db");
const env = require("../config/env");

// Short-lived in-memory cache to minimize DB reads while keeping revocations instant
const sessionCache = new Map();
const CACHE_TTL_MS = 5000;
const TOUCH_THROTTLE_MS = 30_000;

function generateSid() {
  return crypto.randomBytes(24).toString("hex");
}

function cacheSet(sid, entry) {
  if (sessionCache.size > 5000) {
    const firstKey = sessionCache.keys().next().value;
    if (firstKey !== undefined) sessionCache.delete(firstKey);
  }
  sessionCache.set(sid, {
    ...entry,
    cachedAt: Date.now(),
  });
}

async function createSession({ subjectType, subjectId, ip = "", userAgent = "" }) {
  const sid = generateSid();
  const now = Date.now();
  const expiresAt = now + env.SESSION_IDLE_TIMEOUT_MS;
  const createdAt = new Date(now).toISOString();

  await db.execute(
    `INSERT INTO sessions (sid, subject_type, subject_id, last_activity_at, expires_at, revoked, ip, user_agent, created_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    [
      sid,
      subjectType,
      Number(subjectId),
      now,
      expiresAt,
      String(ip || "").slice(0, 64),
      String(userAgent || "").slice(0, 250),
      createdAt,
    ]
  );

  cacheSet(sid, {
    sid,
    subjectType,
    subjectId: Number(subjectId),
    lastActivityAt: now,
    expiresAt,
    revoked: 0,
    lastDbTouchAt: now,
  });

  return { sid, expiresAt };
}

async function validateAndTouchSession({ sid, subjectType, subjectId }) {
  if (!sid || !subjectType || !subjectId) {
    return { valid: false, reason: "SESSION_MISSING" };
  }

  const now = Date.now();
  let entry = sessionCache.get(sid);

  if (!entry || now - entry.cachedAt > CACHE_TTL_MS) {
    const row = await db.getOne(
      "SELECT sid, subject_type, subject_id, last_activity_at, expires_at, revoked FROM sessions WHERE sid = ?",
      [sid]
    );
    if (!row) {
      sessionCache.delete(sid);
      return { valid: false, reason: "SESSION_NOT_FOUND" };
    }
    entry = {
      sid: row.sid,
      subjectType: row.subject_type,
      subjectId: Number(row.subject_id),
      lastActivityAt: Number(row.last_activity_at),
      expiresAt: Number(row.expires_at),
      revoked: Number(row.revoked || 0),
      lastDbTouchAt: entry?.lastDbTouchAt || Number(row.last_activity_at),
    };
    cacheSet(sid, entry);
  }

  if (
    entry.revoked === 1 ||
    entry.subjectType !== subjectType ||
    Number(entry.subjectId) !== Number(subjectId)
  ) {
    sessionCache.delete(sid);
    return { valid: false, reason: "SESSION_REVOKED" };
  }

  if (now > entry.expiresAt) {
    sessionCache.delete(sid);
    db.execute("UPDATE sessions SET revoked = 1 WHERE sid = ?", [sid]).catch(() => {});
    return { valid: false, reason: "SESSION_IDLE_TIMEOUT" };
  }

  // Sliding expiration on activity (DB writes throttled to once per 30s per session)
  const newExpiresAt = now + env.SESSION_IDLE_TIMEOUT_MS;
  const shouldWriteDb = now - entry.lastDbTouchAt >= TOUCH_THROTTLE_MS;

  entry.lastActivityAt = now;
  entry.expiresAt = newExpiresAt;
  entry.cachedAt = now;
  if (shouldWriteDb) {
    entry.lastDbTouchAt = now;
    db.execute("UPDATE sessions SET last_activity_at = ?, expires_at = ? WHERE sid = ?", [
      now,
      newExpiresAt,
      sid,
    ]).catch(() => {});
  }

  return { valid: true, expiresAt: newExpiresAt };
}

async function revokeSession(sid) {
  if (!sid) return;
  sessionCache.delete(sid);
  await db.execute("UPDATE sessions SET revoked = 1 WHERE sid = ?", [sid]).catch(() => {});
}

async function revokeSubjectSessions(subjectType, subjectId) {
  for (const [key, val] of sessionCache.entries()) {
    if (val.subjectType === subjectType && Number(val.subjectId) === Number(subjectId)) {
      sessionCache.delete(key);
    }
  }
  await db
    .execute("UPDATE sessions SET revoked = 1 WHERE subject_type = ? AND subject_id = ?", [
      subjectType,
      Number(subjectId),
    ])
    .catch(() => {});
}

async function pruneExpiredSessions() {
  const now = Date.now();
  for (const [key, val] of sessionCache.entries()) {
    if (val.revoked === 1 || now > val.expiresAt) {
      sessionCache.delete(key);
    }
  }
  await db
    .execute("DELETE FROM sessions WHERE revoked = 1 OR expires_at < ?", [now - 60_000])
    .catch(() => {});
}

function clearCacheForTest() {
  sessionCache.clear();
}

// Background cleanup every 10 minutes (unref so process/tests exit cleanly)
const pruneTimer = setInterval(pruneExpiredSessions, 10 * 60 * 1000);
if (typeof pruneTimer.unref === "function") pruneTimer.unref();

module.exports = {
  createSession,
  validateAndTouchSession,
  revokeSession,
  revokeSubjectSessions,
  pruneExpiredSessions,
  clearCacheForTest,
};
