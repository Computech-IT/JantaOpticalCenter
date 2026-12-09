const crypto = require("crypto");

/**
 * HMAC-SHA256 request verification middleware for Janta Optical Offline ERP Sync (/api/erp-sync/v1/*).
 * Requires express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } }) in app.js.
 */
function verifyErpSyncSignature(req, res, next) {
  const expectedClientId = (process.env.ERP_SYNC_CLIENT_ID || "").trim();
  const sharedSecret = (process.env.ERP_SYNC_SHARED_SECRET || "").trim();

  if (!expectedClientId || !sharedSecret) {
    return res.status(503).json({
      error: "ERP sync is not configured on server (ERP_SYNC_CLIENT_ID / ERP_SYNC_SHARED_SECRET missing).",
    });
  }

  const clientId = String(req.get("X-ERP-Client-Id") || "").trim();
  const tsHeader = String(req.get("X-ERP-Timestamp") || "").trim();
  const sigHeader = String(req.get("X-ERP-Signature") || "").trim().toLowerCase();

  if (!clientId || !tsHeader || !sigHeader) {
    return res.status(401).json({ error: "Missing required X-ERP authentication headers." });
  }

  if (clientId !== expectedClientId) {
    return res.status(403).json({ error: "Unknown ERP Client ID." });
  }

  const tsSeconds = Number(tsHeader);
  if (!Number.isFinite(tsSeconds)) {
    return res.status(401).json({ error: "Invalid X-ERP-Timestamp." });
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSeconds - tsSeconds) > 300) {
    return res.status(401).json({ error: "Request timestamp outside allowed 300s clock window." });
  }

  const rawBuffer = Buffer.isBuffer(req.rawBody)
    ? req.rawBody
    : Buffer.from(
        req.method === "GET" || !req.body || Object.keys(req.body).length === 0
          ? ""
          : JSON.stringify(req.body),
        "utf8"
      );

  const bodySha256Hex = crypto.createHash("sha256").update(rawBuffer).digest("hex").toLowerCase();
  const canonical = `${req.method.toUpperCase()}\n${req.originalUrl}\n${tsHeader}\n${bodySha256Hex}`;
  const expectedSigHex = crypto
    .createHmac("sha256", sharedSecret)
    .update(canonical, "utf8")
    .digest("hex")
    .toLowerCase();

  const providedBuf = Buffer.from(sigHeader, "utf8");
  const expectedBuf = Buffer.from(expectedSigHex, "utf8");
  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return res.status(401).json({ error: "Invalid X-ERP-Signature." });
  }

  next();
}

module.exports = { verifyErpSyncSignature };
