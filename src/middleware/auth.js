const jwt = require("jsonwebtoken");
const env = require("../config/env");
const db = require("../db");
const sessionStore = require("../services/sessionStore");

function parseCookieToken(cookieHeader) {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";").map((c) => c.trim());
  for (const part of parts) {
    if (part.startsWith("joc_admin_token=")) {
      return decodeURIComponent(part.slice("joc_admin_token=".length));
    }
  }
  return null;
}

function extractAdminToken(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    return { token: authHeader.slice(7).trim(), fromCookie: false };
  }
  const cookieTok = parseCookieToken(req.headers.cookie);
  return { token: cookieTok, fromCookie: Boolean(cookieTok) };
}

async function verifyToken(req, res, next) {
  res.setHeader("Cache-Control", "no-store, private");
  const { token, fromCookie } = extractAdminToken(req);

  if (!token) {
    return res.status(401).json({ error: "Authentication required" });
  }

  try {
    const decoded = jwt.verify(token, env.JWT_SECRET);
    if (decoded.type !== "admin" || !decoded.sid) {
      return res.status(401).json({ error: "Session invalid or outdated. Please sign in again." });
    }

    const sessionCheck = await sessionStore.validateAndTouchSession({
      sid: decoded.sid,
      subjectType: "admin",
      subjectId: decoded.id,
    });

    if (!sessionCheck.valid) {
      res.clearCookie("joc_admin_token", {
        httpOnly: true,
        secure: env.IS_PROD,
        sameSite: "strict",
      });
      const isIdle = sessionCheck.reason === "SESSION_IDLE_TIMEOUT";
      return res.status(401).json({
        error: isIdle
          ? `Session expired after ${env.SESSION_IDLE_MINUTES} minutes of inactivity. Please sign in again.`
          : "Unauthorized: Session invalid or expired",
        code: sessionCheck.reason,
      });
    }

    // Verify account remains active
    const adminRow = await db.getOne("SELECT is_active, role FROM admins WHERE id = ?", [decoded.id]);
    if (!adminRow || adminRow.is_active === 0) {
      await sessionStore.revokeSession(decoded.sid);
      res.clearCookie("joc_admin_token", {
        httpOnly: true,
        secure: env.IS_PROD,
        sameSite: "strict",
      });
      return res.status(401).json({ error: "Account disabled or unavailable" });
    }

    if (fromCookie || parseCookieToken(req.headers.cookie)) {
      res.cookie("joc_admin_token", token, {
        httpOnly: true,
        secure: env.IS_PROD,
        sameSite: "strict",
        maxAge: env.SESSION_IDLE_TIMEOUT_MS,
      });
    }

    res.setHeader("X-Session-Expires-At", String(sessionCheck.expiresAt));
    req.sessionExpiresAt = sessionCheck.expiresAt;

    req.user = {
      id: decoded.id,
      username: decoded.username,
      role: adminRow.role || decoded.role || "super_admin",
    };
    req.userId = decoded.id;
    req.sessionSid = decoded.sid;
    next();
  } catch (err) {
    return res.status(401).json({ error: "Unauthorized: Token invalid or expired" });
  }
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: "Forbidden: Insufficient permissions" });
    }
    next();
  };
}

module.exports = { verifyToken, requireRole, extractAdminToken };
