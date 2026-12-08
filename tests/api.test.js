const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

// Isolate test database & uploads into a temporary folder so local/PROD DB files are never mutated
const testTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "joc-api-test-"));
const srcDb = path.join(__dirname, "..", "data", "products.db");
const testDbPath = path.join(testTmpDir, "products.db");
if (fs.existsSync(srcDb)) {
  fs.copyFileSync(srcDb, testDbPath);
}
process.env.DB_HOST = "";
process.env.SQLITE_DB_PATH = testDbPath;
process.env.UPLOAD_DIR = path.join(testTmpDir, "uploads");
process.env.PRESCRIPTION_DIR = path.join(testTmpDir, "prescriptions");

const app = require("../src/app");
const db = require("../src/db");
const { runMigrations } = require("../src/db/migrations");

let server;
let baseUrl;

function request(path, options = {}) {
  return fetch(`${baseUrl}${path}`, options);
}

describe("Janta Optical Eye Care Enterprise API", () => {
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

  it("GET /healthz returns 200 and security headers are present", async () => {
    const res = await request("/healthz");
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, "up");
    assert.ok(res.headers.get("x-content-type-options") === "nosniff");
    assert.ok(res.headers.get("x-frame-options") !== null);
  });

  it("GET /api/products returns seeded products with metadata", async () => {
    const res = await request("/api/products");
    assert.equal(res.status, 200);
    const products = await res.json();
    assert.ok(Array.isArray(products));
    assert.ok(products.length > 0);
    assert.ok(products[0].sku);
    assert.ok(Array.isArray(products[0].images));
    assert.equal(
      products.some((p) => /acetate/i.test(String(p.frame_material || ""))),
      false,
      "products should not expose Acetate default material"
    );
  });

  it("GET /api/products supports search and shape filtering", async () => {
    const res = await request("/api/products?q=wayfarer&sort=price_asc");
    assert.equal(res.status, 200);
    const products = await res.json();
    assert.ok(products.every((p) => p.name.toLowerCase().includes("wayfarer")));
  });

  it("POST /api/orders requires customer login, calculates authoritative totals & supports tracking", async () => {
    const prodRes = await request("/api/products");
    const products = await prodRes.json();
    const first = products[0];

    // Unauthenticated checkout must be rejected with 401
    const unauthOrder = await request("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Guest User",
        phone: "+91 9876543210",
        address: "123 MG Marg, Gangtok, Sikkim 737101",
        items: [{ id: first.id, qty: 1, lensPackage: "blue_cut" }],
      }),
    });
    assert.equal(unauthOrder.status, 401);

    // Register a customer and proceed to checkout
    const custReg = await request("/api/customers/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Test Customer",
        email: `order_${Date.now()}@example.com`,
        password: "StrongPassword123!",
      }),
    });
    const { token: custToken } = await custReg.json();

    const orderRes = await request("/api/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${custToken}`,
      },
      body: JSON.stringify({
        name: "Test Customer",
        phone: "+91 9876543210",
        address: "123 MG Marg, Gangtok, Sikkim 737101",
        paymentMethod: "cod",
        items: [{ id: first.id, qty: 1, lensPackage: "blue_cut" }],
      }),
    });
    assert.equal(orderRes.status, 201);
    const order = await orderRes.json();
    assert.equal(order.success, true);
    assert.ok(order.orderNumber.startsWith("JOC-"));
    // Blue-cut lens is +1100
    assert.equal(order.subtotal, first.price + 1100);

    // Track the newly created order
    const trackRes = await request(
      `/api/orders/track?orderNumber=${encodeURIComponent(order.orderNumber)}&phone=9876543210`
    );
    assert.equal(trackRes.status, 200);
    const tracked = await trackRes.json();
    assert.equal(tracked.orderNumber, order.orderNumber);
    assert.equal(tracked.status, "pending");

    // Customer can view ordered items in /api/customers/orders and cancel a pending order
    const myOrdersRes = await request("/api/customers/orders", {
      headers: { Authorization: `Bearer ${custToken}` },
    });
    assert.equal(myOrdersRes.status, 200);
    const myOrders = await myOrdersRes.json();
    assert.equal(myOrders.length, 1);
    assert.equal(myOrders[0].items[0].name, first.name);

    const cancelRes = await request(`/api/customers/orders/${order.orderNumber}/cancel`, {
      method: "POST",
      headers: { Authorization: `Bearer ${custToken}` },
    });
    assert.equal(cancelRes.status, 200);
    const cancelled = await cancelRes.json();
    assert.equal(cancelled.status, "cancelled");
  });

  it("POST /api/orders rejects invalid input via Zod validation", async () => {
    const custReg = await request("/api/customers/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Val Tester",
        email: `val_${Date.now()}@example.com`,
        password: "StrongPassword123!",
      }),
    });
    const { token: custToken } = await custReg.json();

    const res = await request("/api/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${custToken}`,
      },
      body: JSON.stringify({
        name: "A",
        phone: "123",
        address: "short",
        items: [],
      }),
    });
    assert.equal(res.status, 400);
  });

  it("Protected admin endpoints reject unauthenticated requests", async () => {
    const res = await request("/api/admin/analytics");
    assert.equal(res.status, 401);
  });

  it("Customer registration, login, prescription save, and Razorpay HMAC verification work", async () => {
    const email = `cust_${Date.now()}@example.com`;
    const regRes = await request("/api/customers/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Priya Rai",
        email,
        phone: "+91 9876543211",
        password: "StrongPassword123!",
      }),
    });
    assert.equal(regRes.status, 201);
    const { token } = await regRes.json();
    assert.ok(token);

    // Save prescription
    const rxRes = await request("/api/customers/prescriptions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        label: "Everyday Glasses",
        od_sph: "-1.25",
        os_sph: "-1.50",
        pd: "62",
      }),
    });
    assert.equal(rxRes.status, 201);

    const listRx = await request("/api/customers/prescriptions", {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(listRx.status, 200);
    const prescriptions = await listRx.json();
    assert.equal(prescriptions.length, 1);
    assert.equal(prescriptions[0].od_sph, "-1.25");

    // Wishlist add, list, remove
    const prods = await (await request("/api/products")).json();
    const wishAdd = await request(`/api/customers/wishlist/${prods[0].id}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(wishAdd.status, 201);

    const wishList = await request("/api/customers/wishlist", {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(wishList.status, 200);
    const wishedItems = await wishList.json();
    assert.equal(wishedItems.length, 1);
    assert.equal(wishedItems[0].id, prods[0].id);

    const wishDel = await request(`/api/customers/wishlist/${prods[0].id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(wishDel.status, 200);

    // Verify Razorpay HMAC signature helper
    const crypto = require("node:crypto");
    const { verifyRazorpaySignature } = require("../src/controllers/paymentController");
    const secret = "test_secret_123";
    const sig = crypto.createHmac("sha256", secret).update("order_1|pay_1").digest("hex");
    assert.equal(verifyRazorpaySignature("order_1", "pay_1", sig, secret), true);
    assert.equal(verifyRazorpaySignature("order_1", "pay_1", "tampered", secret), false);
  });

  it("Phase 3: X-Request-Id, X-Cache HIT/MISS, dynamic sitemap, and GST invoice work", async () => {
    // 1. Cache MISS then HIT on a fresh /api/products query
    const r1 = await request("/api/products?sort=name");
    assert.equal(r1.status, 200);
    assert.ok(r1.headers.get("x-request-id"));
    assert.equal(r1.headers.get("x-cache"), "MISS");

    const r2 = await request("/api/products?sort=name");
    assert.equal(r2.status, 200);
    assert.equal(r2.headers.get("x-cache"), "HIT");

    // 2. Dynamic sitemap
    const smRes = await request("/sitemap-products.xml");
    assert.equal(smRes.status, 200);
    assert.ok(smRes.headers.get("content-type").includes("application/xml"));
    const smXml = await smRes.text();
    assert.ok(smXml.includes("<urlset"));
    assert.ok(smXml.includes("/product.html?slug="));

    // 3. Create order & fetch GST invoice (authenticated as customer)
    const products = await r2.json();
    const custReg = await request("/api/customers/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Invoice Tester",
        email: `inv_${Date.now()}@example.com`,
        password: "StrongPassword123!",
      }),
    });
    const { token: custToken } = await custReg.json();

    const orderRes = await request("/api/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${custToken}`,
      },
      body: JSON.stringify({
        name: "Invoice Tester",
        phone: "+91 9988776655",
        address: "MG Marg, Gangtok, Sikkim 737101",
        items: [{ id: products[0].id, qty: 1, lensPackage: "frame_only" }],
      }),
    });
    const order = await orderRes.json();

    const invRes = await request(
      `/api/orders/${encodeURIComponent(order.orderNumber)}/invoice?phone=9988776655`
    );
    assert.equal(invRes.status, 200);
    const inv = await invRes.json();
    assert.equal(inv.gst.ratePercent, 12);
    assert.ok(inv.gst.cgst > 0);
    assert.equal(inv.gst.cgst, inv.gst.sgst);
  });

  it("Checkout supports multipart prescription file upload + eyesight measurements", async () => {
    const prodRes = await request("/api/products");
    const products = await prodRes.json();
    const custReg = await request("/api/customers/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Rx Checkout Customer",
        email: `rxchk_${Date.now()}@example.com`,
        password: "StrongPassword123!",
      }),
    });
    const { token: custToken } = await custReg.json();

    const fd = new FormData();
    fd.append("name", "Rx Checkout Customer");
    fd.append("phone", "+91 9812345678");
    fd.append("address", "Pakyong Bazaar, East Sikkim 737106");
    fd.append("items", JSON.stringify([{ id: products[0].id, qty: 1, lensPackage: "blue_cut" }]));
    fd.append("prescription", JSON.stringify({ od_sph: "-1.75", os_sph: "-2.00", pd: "63" }));
    // Valid minimal PDF header
    const pdfBlob = new Blob(["%PDF-1.4\n%Test Rx\n"], { type: "application/pdf" });
    fd.append("prescriptionFile", pdfBlob, "my-rx.pdf");

    const orderRes = await request("/api/orders", {
      method: "POST",
      headers: { Authorization: `Bearer ${custToken}` },
      body: fd,
    });
    assert.equal(orderRes.status, 201);
    const data = await orderRes.json();
    assert.equal(data.success, true);

    // Unauthenticated access to private prescription files must be blocked
    const rxAuthCheck = await request("/api/admin/prescriptions/rx-test.pdf");
    assert.equal(rxAuthCheck.status, 401);
  });

  it("Admin security, RBAC staff management, and customer token isolation work", async () => {
    // 1. Customer token must NOT access admin routes (403)
    const custRes = await request("/api/customers/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Privilege Test",
        email: `priv_${Date.now()}@example.com`,
        password: "StrongPassword123!",
      }),
    });
    const { token: custToken } = await custRes.json();
    const escalateRes = await request("/api/admin/analytics", {
      headers: { Authorization: `Bearer ${custToken}` },
    });
    assert.equal(escalateRes.status, 401);

    // 2. Super Admin login using an isolated test super_admin account
    const bcrypt = require("bcryptjs");
    const testAdminUser = `test_super_${Date.now()}`;
    const testAdminPass = "TestSuperPass123!";
    await db.execute(
      "INSERT INTO admins (username, full_name, role, is_active, password_hash, created_at) VALUES (?, ?, 'super_admin', 1, ?, ?)",
      [testAdminUser, "Test Super Admin", bcrypt.hashSync(testAdminPass, 10), new Date().toISOString()]
    );

    const loginRes = await request("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: testAdminUser, password: testAdminPass }),
    });
    assert.equal(loginRes.status, 200);
    const adminData = await loginRes.json();
    assert.equal(adminData.role, "super_admin");
    assert.ok(adminData.token);

    // 3. Super Admin registers a Store Manager staff account
    const staffUser = `mgr_${Date.now()}`;
    const createStaffRes = await request("/api/admin/staff", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminData.token}`,
      },
      body: JSON.stringify({
        username: staffUser,
        fullName: "Store Manager",
        role: "manager",
        password: "ManagerPass123!",
      }),
    });
    assert.equal(createStaffRes.status, 201);

    // 4. Manager logs in: can bill POS, view/edit/delete reports, blocked from executive summary & staff
    const mgrLogin = await request("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: staffUser, password: "ManagerPass123!" }),
    });
    assert.equal(mgrLogin.status, 200);
    const { token: mgrToken } = await mgrLogin.json();

    const mgrAnalytics = await request("/api/admin/analytics", {
      headers: { Authorization: `Bearer ${mgrToken}` },
    });
    assert.equal(mgrAnalytics.status, 403);

    const mgrExec = await request("/api/admin/executive-summary", {
      headers: { Authorization: `Bearer ${mgrToken}` },
    });
    assert.equal(mgrExec.status, 403);

    const mgrStaff = await request("/api/admin/staff", {
      headers: { Authorization: `Bearer ${mgrToken}` },
    });
    assert.equal(mgrStaff.status, 403);

    // 5. Manager creates a POS Bill, edits it, prints invoice, and deletes it
    const prods = await (await request("/api/products")).json();
    const saleRes = await request("/api/admin/sales", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${mgrToken}`,
      },
      body: JSON.stringify({
        customerName: "Walk-In POS Buyer",
        customerPhone: "9876500000",
        paymentMethod: "upi",
        discount: 200,
        items: [{ productId: prods[0].id, qty: 1, lensPackage: "single_vision" }],
      }),
    });
    assert.equal(saleRes.status, 201);
    const sale = await saleRes.json();
    assert.ok(sale.invoiceNumber.startsWith("INV-"));
    const expectedNet = prods[0].price + 600 - 200;
    const expectedRate =
      prods[0].gst_rate !== null && prods[0].gst_rate !== undefined && prods[0].gst_rate !== ""
        ? Number(prods[0].gst_rate)
        : 12;
    const expectedGst = Math.round(expectedNet * (expectedRate / 100) * 100) / 100;
    assert.equal(sale.total, Math.round((expectedNet + expectedGst) * 100) / 100);

    const invRes = await request(`/api/admin/sales/${sale.invoiceNumber}/invoice`, {
      headers: { Authorization: `Bearer ${mgrToken}` },
    });
    assert.equal(invRes.status, 200);

    const rptRes = await request("/api/admin/sales?days=30", {
      headers: { Authorization: `Bearer ${mgrToken}` },
    });
    assert.equal(rptRes.status, 200);
    const rpt = await rptRes.json();
    assert.ok(rpt.sales.some((s) => s.id === sale.id));

    const editRes = await request(`/api/admin/sales/${sale.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${mgrToken}`,
      },
      body: JSON.stringify({ discount: 100 }),
    });
    assert.equal(editRes.status, 200);

    // 6. Super Admin fetches Executive Summary (Today, MTD, YTD + Stock Inventory)
    const execRes = await request("/api/admin/executive-summary", {
      headers: { Authorization: `Bearer ${adminData.token}` },
    });
    assert.equal(execRes.status, 200);
    const exec = await execRes.json();
    assert.ok(exec.sales.mtd.revenue >= 0);
    assert.ok(exec.sales.ytd.revenue >= exec.sales.mtd.revenue);
    assert.ok(typeof exec.inventory.totalUnits === "number");

    const delRes = await request(`/api/admin/sales/${sale.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${mgrToken}` },
    });
    assert.equal(delRes.status, 200);

    // 7. CORS allows same-origin requests and blocks untrusted foreign origins
    const sameOriginRes = await request("/api/products", {
      headers: { Origin: baseUrl },
    });
    assert.equal(sameOriginRes.status, 200);

    const foreignOriginRes = await request("/api/products", {
      headers: { Origin: "https://evil.example.com" },
    });
    assert.equal(foreignOriginRes.status, 403);
  });

  it("Sessions enforce 15-min idle expiration, logout revocation, and staff deactivation", async () => {
    const jwt = require("jsonwebtoken");
    const bcrypt = require("bcryptjs");
    const env = require("../src/config/env");
    const sessionStore = require("../src/services/sessionStore");

    // 1. Admin session lifecycle + idle timeout
    const idleAdminUser = `idle_admin_${Date.now()}`;
    const idleAdminPass = "IdlePass123!";
    await db.execute(
      "INSERT INTO admins (username, full_name, role, is_active, password_hash, created_at) VALUES (?, ?, 'super_admin', 1, ?, ?)",
      [idleAdminUser, "Idle Test Admin", bcrypt.hashSync(idleAdminPass, 10), new Date().toISOString()]
    );

    const loginRes = await request("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: idleAdminUser, password: idleAdminPass }),
    });
    assert.equal(loginRes.status, 200);
    const loginBody = await loginRes.json();
    assert.equal(loginBody.idleTimeoutMinutes, 15);
    assert.ok(loginBody.expiresAt > Date.now());

    // Valid before idle timeout, and active session/ping extends sliding expiration
    const meOk = await request("/api/admin/me", {
      headers: { Authorization: `Bearer ${loginBody.token}` },
    });
    assert.equal(meOk.status, 200);
    assert.ok(meOk.headers.get("cache-control")?.includes("no-store"));

    const decoded = jwt.verify(loginBody.token, env.JWT_SECRET);
    await db.execute("UPDATE sessions SET expires_at = ? WHERE sid = ?", [
      Date.now() + 60_000,
      decoded.sid,
    ]);
    sessionStore.clearCacheForTest();

    const pingRes = await request("/api/admin/session/ping", {
      method: "POST",
      headers: { Authorization: `Bearer ${loginBody.token}` },
    });
    assert.equal(pingRes.status, 200);
    const pingBody = await pingRes.json();
    assert.equal(pingBody.ok, true);
    assert.ok(pingBody.token);
    assert.ok(pingBody.expiresAt > Date.now() + 10 * 60 * 1000);
    assert.equal(jwt.verify(pingBody.token, env.JWT_SECRET).sid, decoded.sid);

    // Simulate > 15 minutes of inactivity in DB + clear cache
    await db.execute("UPDATE sessions SET expires_at = ? WHERE sid = ?", [
      Date.now() - 1000,
      decoded.sid,
    ]);
    sessionStore.clearCacheForTest();

    const expiredRes = await request("/api/admin/me", {
      headers: { Authorization: `Bearer ${pingBody.token}` },
    });
    assert.equal(expiredRes.status, 401);
    const expiredBody = await expiredRes.json();
    assert.equal(expiredBody.code, "SESSION_IDLE_TIMEOUT");

    // 2. Logout immediately revokes bearer token
    const login2 = await request("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: idleAdminUser, password: idleAdminPass }),
    });
    const { token: freshToken } = await login2.json();

    const logoutRes = await request("/api/admin/logout", {
      method: "POST",
      headers: { Authorization: `Bearer ${freshToken}` },
    });
    assert.equal(logoutRes.status, 200);

    const postLogoutMe = await request("/api/admin/me", {
      headers: { Authorization: `Bearer ${freshToken}` },
    });
    assert.equal(postLogoutMe.status, 401);

    // 3. Deactivating staff immediately revokes active sessions
    const superLogin = await request("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: idleAdminUser, password: idleAdminPass }),
    });
    const { token: superTok } = await superLogin.json();

    const staffName = `staff_rev_${Date.now()}`;
    const staffCreate = await request("/api/admin/staff", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${superTok}` },
      body: JSON.stringify({
        username: staffName,
        fullName: "Revoke Test Staff",
        role: "manager",
        password: "StaffPass123!",
      }),
    });
    const { staff } = await staffCreate.json();

    const staffLogin = await request("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: staffName, password: "StaffPass123!" }),
    });
    const { token: staffTok } = await staffLogin.json();

    const deactivate = await request(`/api/admin/staff/${staff.id}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${superTok}` },
      body: JSON.stringify({ isActive: false }),
    });
    assert.equal(deactivate.status, 200);

    const staffAfterDisable = await request("/api/admin/me", {
      headers: { Authorization: `Bearer ${staffTok}` },
    });
    assert.equal(staffAfterDisable.status, 401);

    // 4. Customer idle timeout + logout revocation
    const custEmail = `idle_cust_${Date.now()}@example.com`;
    const custReg = await request("/api/customers/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Idle Cust",
        email: custEmail,
        password: "StrongPassword123!",
      }),
    });
    const { token: custTok } = await custReg.json();
    const custDec = jwt.verify(custTok, env.JWT_SECRET);
    await db.execute("UPDATE sessions SET expires_at = ? WHERE sid = ?", [
      Date.now() + 60_000,
      custDec.sid,
    ]);
    sessionStore.clearCacheForTest();

    const custPingRes = await request("/api/customers/session/ping", {
      method: "POST",
      headers: { Authorization: `Bearer ${custTok}` },
    });
    assert.equal(custPingRes.status, 200);
    const custPingBody = await custPingRes.json();
    assert.equal(custPingBody.ok, true);
    assert.ok(custPingBody.expiresAt > Date.now() + 10 * 60 * 1000);

    await db.execute("UPDATE sessions SET expires_at = ? WHERE sid = ?", [
      Date.now() - 1000,
      custDec.sid,
    ]);
    sessionStore.clearCacheForTest();

    const custIdleRes = await request("/api/customers/me", {
      headers: { Authorization: `Bearer ${custTok}` },
    });
    assert.equal(custIdleRes.status, 401);
    const custIdleBody = await custIdleRes.json();
    assert.equal(custIdleBody.code, "SESSION_IDLE_TIMEOUT");
  });

  it("Product GST rate & optional POS GST billing (chargeGst on/off) work accurately", async () => {
    const bcrypt = require("bcryptjs");
    const adminUser = `gst_admin_${Date.now()}`;
    const adminPass = "GstTestPass123!";
    await db.execute(
      "INSERT INTO admins (username, full_name, role, is_active, password_hash, created_at) VALUES (?, ?, 'super_admin', 1, ?, ?)",
      [adminUser, "GST Admin", bcrypt.hashSync(adminPass, 10), new Date().toISOString()]
    );

    const loginRes = await request("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: adminUser, password: adminPass }),
    });
    const { token } = await loginRes.json();

    // 1. Add product WITH 18% GST and one WITHOUT GST rate
    const fdWithGst = new FormData();
    fdWithGst.append("name", "Sunglass 18% GST");
    fdWithGst.append("price", "1000");
    fdWithGst.append("category", "sunglasses");
    fdWithGst.append("gst_rate", "18");

    const create18 = await request("/api/admin/products", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: fdWithGst,
    });
    assert.equal(create18.status, 201);
    const prod18 = (await create18.json()).product;
    assert.equal(prod18.gst_rate, 18);

    const fdNoGst = new FormData();
    fdNoGst.append("name", "Frame Opt GST");
    fdNoGst.append("price", "1000");
    fdNoGst.append("gst_rate", "");

    const createOpt = await request("/api/admin/products", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: fdNoGst,
    });
    assert.equal(createOpt.status, 201);
    const prodOpt = (await createOpt.json()).product;
    assert.equal(prodOpt.gst_rate, null);

    // 2. POS sale for item WITHOUT inventory GST with chargeGst: false -> 0% GST
    const nonGstSaleRes = await request("/api/admin/sales", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        customerName: "Non-GST Buyer",
        chargeGst: false,
        items: [{ productId: prodOpt.id, qty: 1, lensPackage: "frame_only" }],
      }),
    });
    assert.equal(nonGstSaleRes.status, 201);
    const nonGstSale = await nonGstSaleRes.json();
    assert.equal(nonGstSale.gst.charged, false);
    assert.equal(nonGstSale.gst.ratePercent, 0);
    assert.equal(nonGstSale.gst.cgst, 0);
    assert.equal(nonGstSale.gst.taxableValue, 1000);
    assert.equal(nonGstSale.total, 1000);

    const nonGstInv = await request(`/api/admin/sales/${nonGstSale.invoiceNumber}/invoice`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(nonGstInv.status, 200);
    const nonGstInvJson = await nonGstInv.json();
    assert.equal(nonGstInvJson.gst.ratePercent, 0);
    assert.equal(nonGstInvJson.gst.cgst, 0);
    assert.equal(nonGstInvJson.total, 1000);

    // 2b. POS sale for item WITHOUT inventory GST with chargeGst: true & 12% rate -> adds 12% GST to payable
    const gst12SaleRes = await request("/api/admin/sales", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        customerName: "GST 12 Buyer",
        chargeGst: true,
        fallbackGstRate: 12,
        items: [{ productId: prodOpt.id, qty: 1, lensPackage: "frame_only" }],
      }),
    });
    assert.equal(gst12SaleRes.status, 201);
    const gst12Sale = await gst12SaleRes.json();
    assert.equal(gst12Sale.gst.charged, true);
    assert.equal(gst12Sale.gst.ratePercent, 12);
    assert.equal(gst12Sale.gst.taxableValue, 1000);
    assert.equal(gst12Sale.gst.cgst, 60);
    assert.equal(gst12Sale.gst.sgst, 60);
    assert.equal(gst12Sale.total, 1120);

    // 3. POS sale for item WITH inventory 18% GST -> uses 18% even when chargeGst is false and adds 18% to payable
    const gst18SaleRes = await request("/api/admin/sales", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        customerName: "Tax 18 Buyer",
        chargeGst: false,
        items: [{ productId: prod18.id, qty: 1, lensPackage: "frame_only" }],
      }),
    });
    assert.equal(gst18SaleRes.status, 201);
    const gst18Sale = await gst18SaleRes.json();
    assert.equal(gst18Sale.gst.charged, true);
    assert.equal(gst18Sale.gst.ratePercent, 18);
    assert.equal(gst18Sale.gst.taxableValue, 1000);
    assert.equal(gst18Sale.gst.cgst, 90);
    assert.equal(gst18Sale.gst.sgst, 90);
    assert.equal(gst18Sale.total, 1180);

    // Clean up test records
    await request(`/api/admin/sales/${nonGstSale.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
    await request(`/api/admin/sales/${gst12Sale.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
    await request(`/api/admin/sales/${gst18Sale.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
    await request(`/api/admin/products/${prod18.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
    await request(`/api/admin/products/${prodOpt.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
  });

  it("Atomic product image upload rejects mismatched batches and cleans up orphaned files", async () => {
    const bcrypt = require("bcryptjs");
    const adminUser = `media_admin_${Date.now()}`;
    const adminPass = "MediaTestPass123!";
    await db.execute(
      "INSERT INTO admins (username, full_name, role, is_active, password_hash, created_at) VALUES (?, ?, 'super_admin', 1, ?, ?)",
      [adminUser, "Media Admin", bcrypt.hashSync(adminPass, 10), new Date().toISOString()]
    );

    const loginRes = await request("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: adminUser, password: adminPass }),
    });
    const { token } = await loginRes.json();

    const uploadFolder = process.env.UPLOAD_DIR;
    const validWebp = Buffer.from("5249464618000000574542505650382000000000", "hex");

    // 1. Upload 3 images atomically with matching expectedImageCount=3 -> saves all 3
    const okFd = new FormData();
    okFd.append("name", "Atomic Batch Frame");
    okFd.append("price", "2500");
    okFd.append("expectedImageCount", "3");
    okFd.append("images", new Blob([validWebp], { type: "image/webp" }), "a.webp");
    okFd.append("images", new Blob([validWebp], { type: "image/webp" }), "b.webp");
    okFd.append("images", new Blob([validWebp], { type: "image/webp" }), "c.webp");

    const okRes = await request("/api/admin/products", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: okFd,
    });
    assert.equal(okRes.status, 201);
    const created = (await okRes.json()).product;
    assert.equal(created.images.length, 3);
    assert.equal(fs.readdirSync(uploadFolder).length, 3);

    // 2. Partial upload (expectedImageCount=3 but only 1 sent) -> 400 and zero orphaned files added
    const partialFd = new FormData();
    partialFd.append("name", "Dropped Batch Frame");
    partialFd.append("price", "2500");
    partialFd.append("expectedImageCount", "3");
    partialFd.append("images", new Blob([validWebp], { type: "image/webp" }), "onlyone.webp");

    const partialRes = await request("/api/admin/products", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: partialFd,
    });
    assert.equal(partialRes.status, 400);
    assert.equal(fs.readdirSync(uploadFolder).length, 3);

    // 3. Invalid validation after image upload -> 400 and uploaded image cleaned up
    const badValFd = new FormData();
    badValFd.append("name", "Bad Price Frame");
    badValFd.append("price", "-10");
    badValFd.append("expectedImageCount", "1");
    badValFd.append("images", new Blob([validWebp], { type: "image/webp" }), "orphan.webp");

    const badValRes = await request("/api/admin/products", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: badValFd,
    });
    assert.equal(badValRes.status, 400);
    assert.equal(fs.readdirSync(uploadFolder).length, 3);

    // 3b. Missing disk file is served from media_files DB backup and lazily restored to disk
    const firstImgName = path.basename(created.images[0]);
    const firstImgPath = path.join(uploadFolder, firstImgName);
    assert.equal(fs.existsSync(firstImgPath), true);
    fs.unlinkSync(firstImgPath);
    assert.equal(fs.existsSync(firstImgPath), false);

    const dbFallbackRes = await request(`/images/products/${firstImgName}`);
    assert.equal(dbFallbackRes.status, 200);
    assert.equal(dbFallbackRes.headers.get("content-type"), "image/webp");
    const servedBytes = Buffer.from(await dbFallbackRes.arrayBuffer());
    assert.equal(servedBytes.equals(validWebp), true);
    assert.equal(fs.existsSync(firstImgPath), true);

    // Deleting the product removes all 3 files from disk AND clears media_files DB rows
    const delRes = await request(`/api/admin/products/${created.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(delRes.status, 200);
    assert.equal(fs.readdirSync(uploadFolder).length, 0);

    const deletedImgRes = await request(`/images/products/${firstImgName}`);
    assert.equal(deletedImgRes.status, 404);

    // 4. Product barcode storage, update, and search
    const bcFd = new FormData();
    bcFd.append("name", "Barcode Frame");
    bcFd.append("price", "1800");
    bcFd.append("barcode", "8901234567890");
    bcFd.append("gst_rate", "12");
    const bcCreate = await request("/api/admin/products", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: bcFd,
    });
    assert.equal(bcCreate.status, 201);
    const bcProd = (await bcCreate.json()).product;
    assert.equal(bcProd.barcode, "8901234567890");

    const bcSearch = await request("/api/products?q=8901234567890");
    assert.equal(bcSearch.status, 200);
    const bcList = await bcSearch.json();
    assert.ok(bcList.some((p) => p.id === bcProd.id && p.barcode === "8901234567890"));

    await request(`/api/admin/products/${bcProd.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
  });

  it("serves valid, CSP-safe built static assets and HTML pages", async () => {
    const jsPaths = [
      "/js/storefront.min.js",
      "/js/media-fallback.js",
      "/js/admin-media-upload.js",
      "/js/customer-session.js",
      "/js/main.js",
      "/js/account.js",
      "/js/checkout.js",
      "/js/admin-shell.js",
      "/js/admin-pos.js",
      "/js/admin-inventory.js",
    ];
    for (const p of jsPaths) {
      const res = await request(`${p}?v=test1234`);
      assert.equal(res.status, 200, `${p} should return 200`);
      assert.ok(res.headers.get("cache-control")?.includes("immutable"), `${p}?v= should be immutable cached`);
      const code = await res.text();
      assert.ok(code.length > 100, `${p} should be non-empty`);
      assert.equal(/\beval\s*\(/.test(code), false, `${p} must not contain eval(`);
      assert.equal(/\bnew\s+Function\s*\(/.test(code), false, `${p} must not contain new Function(`);
      new vm.Script(code, { filename: p });
    }

    const cssPaths = ["/css/home.min.css", "/css/style.css", "/css/home-enterprise.css", "/css/admin.css"];
    for (const p of cssPaths) {
      const res = await request(`${p}?v=test1234`);
      assert.equal(res.status, 200, `${p} should return 200`);
      assert.ok(res.headers.get("cache-control")?.includes("immutable"), `${p}?v= should be immutable cached`);
      const css = await res.text();
      assert.ok(css.trim().length > 500, `${p} should contain minified CSS`);
    }

    for (const imgPath of ["/images/hero-eyewear.webp", "/images/hero-eyewear-sm.webp"]) {
      const res = await request(imgPath);
      assert.equal(res.status, 200, `${imgPath} should return 200`);
    }

    for (const p of ["/index.html", "/about.html", "/invoice.html"]) {
      const res = await request(p);
      assert.equal(res.status, 200, `${p} should return 200`);
      const html = await res.text();
      assert.equal(/acetate/i.test(html), false, `${p} should not contain the word Acetate`);
      if (p === "/index.html") continue;
      const inlineScripts = [...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
      assert.ok(inlineScripts.length > 0, `${p} should have inline script`);
      for (const m of inlineScripts) {
        const scriptCode = m[1];
        if (!scriptCode.trim()) continue;
        assert.equal(/\beval\s*\(/.test(scriptCode), false, `${p} inline script must not contain eval(`);
        assert.equal(/\bnew\s+Function\s*\(/.test(scriptCode), false, `${p} inline script must not contain new Function(`);
        new vm.Script(scriptCode, { filename: p });
      }
    }
  });
});
