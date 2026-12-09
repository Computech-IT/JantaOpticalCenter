const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const testTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "joc-erp-sync-test-"));
const testDbPath = path.join(testTmpDir, "products.db");
process.env.DB_HOST = "";
process.env.SQLITE_DB_PATH = testDbPath;
process.env.UPLOAD_DIR = path.join(testTmpDir, "uploads");
process.env.PRESCRIPTION_DIR = path.join(testTmpDir, "prescriptions");
process.env.ERP_SYNC_CLIENT_ID = "joc-test-store";
process.env.ERP_SYNC_SHARED_SECRET = "test-sync-shared-secret-2026";

const app = require("../src/app");
const db = require("../src/db");
const { runMigrations } = require("../src/db/migrations");

let server;
let baseUrl;

function signedFetch(pathAndQuery, method = "GET", bodyObj = null, idempotencyKey = "") {
  const bodyStr = bodyObj ? JSON.stringify(bodyObj) : "";
  const ts = String(Math.floor(Date.now() / 1000));
  const bodyHash = crypto.createHash("sha256").update(bodyStr, "utf8").digest("hex").toLowerCase();
  const canonical = `${method.toUpperCase()}\n${pathAndQuery}\n${ts}\n${bodyHash}`;
  const sig = crypto
    .createHmac("sha256", process.env.ERP_SYNC_SHARED_SECRET)
    .update(canonical, "utf8")
    .digest("hex")
    .toLowerCase();

  const headers = {
    "X-ERP-Client-Id": process.env.ERP_SYNC_CLIENT_ID,
    "X-ERP-Timestamp": ts,
    "X-ERP-Signature": sig,
  };
  if (idempotencyKey) headers["X-Idempotency-Key"] = idempotencyKey;
  if (bodyObj) headers["Content-Type"] = "application/json";

  return fetch(`${baseUrl}${pathAndQuery}`, {
    method,
    headers,
    body: bodyObj ? bodyStr : undefined,
  });
}

describe("ERP Companion Sync API (/api/erp-sync/v1)", () => {
  before(async () => {
    await runMigrations();
    await new Promise((resolve) => {
      server = http.createServer(app);
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await db.close();
    fs.rmSync(testTmpDir, { recursive: true, force: true });
  });

  it("rejects unsigned requests with 401 and accepts valid HMAC health check", async () => {
    const unauth = await fetch(`${baseUrl}/api/erp-sync/v1/health`);
    assert.equal(unauth.status, 401);

    const ok = await signedFetch("/api/erp-sync/v1/health", "GET");
    assert.equal(ok.status, 200);
    const json = await ok.json();
    assert.equal(json.ok, true);
  });

  it("upserts published variant preserving ERP SKU, syncs inventory idempotently, and pulls/updates orders", async () => {
    const variantId = "019a0000-0000-7000-8000-000000000001";
    const upsertRes = await signedFetch("/api/erp-sync/v1/products/upsert", "PUT", {
      erpVariantId: variantId,
      erpSku: "RB001-RED",
      barcode: "8901234567890",
      name: "Ray-Ban Optical Frame (Red / 52mm)",
      description: "Lightweight frame",
      category: "eyeglasses",
      shape: "wayfarer",
      gender: "unisex",
      frameMaterial: "Plastic",
      frameSize: "Medium",
      price: 1963.39,
      gstRate: 12,
      onlineAllocatedStock: 5,
    });
    assert.equal(upsertRes.status, 200);
    const upJson = await upsertRes.json();
    assert.equal(upJson.externalSku, "RB001-RED");
    assert.equal(upJson.stock, 5);

    const invKey = `stock:${variantId}:1`;
    const inv1 = await signedFetch(
      "/api/erp-sync/v1/inventory/sync",
      "POST",
      {
        eventId: "019a0000-0000-7000-8000-000000000002",
        items: [{ erpVariantId: variantId, externalProductId: upJson.externalProductId, erpSku: "RB001-RED", onlineStock: 3 }],
      },
      invKey
    );
    assert.equal(inv1.status, 200);

    const invDup = await signedFetch(
      "/api/erp-sync/v1/inventory/sync",
      "POST",
      {
        eventId: "019a0000-0000-7000-8000-000000000002",
        items: [{ erpVariantId: variantId, externalProductId: upJson.externalProductId, erpSku: "RB001-RED", onlineStock: 99 }],
      },
      invKey
    );
    const dupJson = await invDup.json();
    assert.equal(dupJson.deduplicated, true);

    const prodRow = await db.getOne("SELECT sku, stock FROM products WHERE id = ?", [Number(upJson.externalProductId)]);
    assert.equal(prodRow.sku, "RB001-RED");
    assert.equal(Number(prodRow.stock), 3);

    const saleRes = await signedFetch(
      "/api/erp-sync/v1/sales/record",
      "POST",
      {
        invoiceNumber: "INV-2627-0001",
        invoiceDateUtc: new Date().toISOString(),
        grandTotal: 2199.0,
        paymentMethod: "UPI",
        lineItems: [{ sku: "RB001-RED", quantity: 1, lineTotal: 2199.0 }],
      },
      "sale:0001"
    );
    assert.equal(saleRes.status, 200);

    const nowIso = new Date().toISOString();
    const ordIns = await db.execute(
      `INSERT INTO orders (order_number, customer_name, phone, customer_email, address, items_json, total, subtotal, status, payment_method, payment_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'razorpay', 'paid', ?, ?)`,
      [
        "JOC-20261209-TEST1",
        "Ananya Gupta",
        "9812345678",
        "ananya@example.com",
        "MG Marg, Pakyong",
        JSON.stringify([{ id: Number(upJson.externalProductId), sku: "RB001-RED", name: "Ray-Ban Optical Frame", qty: 1, price: 2199 }]),
        2199,
        2199,
        nowIso,
        nowIso,
      ]
    );

    const pullRes = await signedFetch("/api/erp-sync/v1/orders?limit=50", "GET");
    assert.equal(pullRes.status, 200);
    const pulled = await pullRes.json();
    assert.equal(pulled.orders.length, 1);
    assert.equal(pulled.orders[0].externalOrderNumber, "JOC-20261209-TEST1");
    assert.equal(pulled.orders[0].customerEmail, "ananya@example.com");

    const patchRes = await signedFetch(`/api/erp-sync/v1/orders/${ordIns.insertId}/status`, "PATCH", { status: "delivered" });
    assert.equal(patchRes.status, 200);
    const updatedOrd = await db.getOne("SELECT status FROM orders WHERE id = ?", [ordIns.insertId]);
    assert.equal(updatedOrd.status, "delivered");
  });
});
