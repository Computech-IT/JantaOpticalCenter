const jwt = require("jsonwebtoken");
const env = require("../config/env");
const sessionStore = require("../services/sessionStore");

function parseCustomerCookie(cookieHeader) {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";").map((c) => c.trim());
  for (const part of parts) {
    if (part.startsWith("joc_customer_token=")) {
      return decodeURIComponent(part.slice("joc_customer_token=".length));
    }
  }
  return null;
}

function extractCustomerToken(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    return { token: authHeader.slice(7).trim(), fromCookie: false };
  }
  const cookieTok = parseCustomerCookie(req.headers.cookie);
  return { token: cookieTok, fromCookie: Boolean(cookieTok) };
}

async function verifyCustomer(req, res, next) {
  res.setHeader("Cache-Control", "no-store, private");
  const { token, fromCookie } = extractCustomerToken(req);

  if (!token) {
    return res.status(401).json({ error: "Please sign in to your account" });
  }

  try {
    const decoded = jwt.verify(token, env.JWT_SECRET);
    if (decoded.role !== "customer" || !decoded.sid) {
      return res.status(403).json({ error: "Invalid customer session" });
    }

    const sessionCheck = await sessionStore.validateAndTouchSession({
      sid: decoded.sid,
      subjectType: "customer",
      subjectId: decoded.id,
    });

    if (!sessionCheck.valid) {
      res.clearCookie("joc_customer_token", {
        httpOnly: true,
        secure: env.IS_PROD,
        sameSite: "lax",
      });
      const isIdle = sessionCheck.reason === "SESSION_IDLE_TIMEOUT";
      return res.status(401).json({
        error: isIdle
          ? `Session expired after ${env.SESSION_IDLE_MINUTES} minutes of inactivity. Please sign in again.`
          : "Session expired. Please sign in again.",
        code: sessionCheck.reason,
      });
    }

    if (fromCookie || parseCustomerCookie(req.headers.cookie)) {
      res.cookie("joc_customer_token", token, {
        httpOnly: true,
        secure: env.IS_PROD,
        sameSite: "lax",
        maxAge: env.SESSION_IDLE_TIMEOUT_MS,
      });
    }

    res.setHeader("X-Session-Expires-At", String(sessionCheck.expiresAt));
    req.sessionExpiresAt = sessionCheck.expiresAt;
    req.customer = { id: decoded.id, email: decoded.email, name: decoded.name };
    req.customerSid = decoded.sid;
    next();
  } catch {
    return res.status(401).json({ error: "Session expired. Please sign in again." });
  }
}

async function optionalCustomer(req, _res, next) {
  const { token } = extractCustomerToken(req);
  if (token) {
    try {
      const decoded = jwt.verify(token, env.JWT_SECRET);
      if (decoded.role === "customer" && decoded.sid) {
        const sessionCheck = await sessionStore.validateAndTouchSession({
          sid: decoded.sid,
          subjectType: "customer",
          subjectId: decoded.id,
        });
        if (sessionCheck.valid) {
          req.customer = { id: decoded.id, email: decoded.email, name: decoded.name };
          req.customerSid = decoded.sid;
        }
      }
    } catch {}
  }
  next();
}

module.exports = { verifyCustomer, optionalCustomer, extractCustomerToken };
