const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const db = require("../db");
const env = require("../config/env");
const { extractCustomerToken } = require("../middleware/customerAuth");
const sessionStore = require("../services/sessionStore");
const { normalizeFrameMaterial } = require("../schemas/validation");

const DUMMY_BCRYPT_HASH = "$2b$10$CwTycUXWue0Thq9StjUM0uJ8lM7A8e2t3p8sR6m5eF0g2y1z9K8xS";

function setCustomerCookie(res, token) {
  res.cookie("joc_customer_token", token, {
    httpOnly: true,
    secure: env.IS_PROD,
    sameSite: "lax",
    maxAge: env.SESSION_IDLE_TIMEOUT_MS,
  });
}

async function register(req, res, next) {
  try {
    const { name, email, phone, password } = req.body;
    const normalizedEmail = email.toLowerCase();

    const existing = await db.getOne("SELECT id FROM customers WHERE email = ?", [normalizedEmail]);
    if (existing) {
      return res.status(409).json({ error: "An account with this email already exists." });
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const now = new Date().toISOString();
    const result = await db.execute(
      "INSERT INTO customers (name, email, phone, password_hash, created_at) VALUES (?, ?, ?, ?, ?)",
      [name, normalizedEmail, phone || null, passwordHash, now]
    );

    const customer = { id: result.insertId, name, email: normalizedEmail, phone: phone || "" };
    const { sid, expiresAt } = await sessionStore.createSession({
      subjectType: "customer",
      subjectId: customer.id,
      ip: req.ip,
      userAgent: req.get("user-agent") || "",
    });
    const token = jwt.sign(
      { id: customer.id, email: customer.email, name: customer.name, role: "customer", sid },
      env.JWT_SECRET,
      { expiresIn: env.JWT_EXPIRES_IN }
    );

    setCustomerCookie(res, token);
    res.status(201).json({
      customer,
      token,
      expiresAt,
      idleTimeoutMinutes: env.SESSION_IDLE_MINUTES,
    });
  } catch (err) {
    next(err);
  }
}

async function login(req, res, next) {
  try {
    const { email, password } = req.body;
    const normalizedEmail = email.toLowerCase();
    const customer = await db.getOne("SELECT * FROM customers WHERE email = ?", [normalizedEmail]);
    if (!customer) {
      await bcrypt.compare(password, DUMMY_BCRYPT_HASH);
      return res.status(401).json({ error: "Invalid email or password" });
    }

    const isMatch = await bcrypt.compare(password, customer.password_hash);
    if (!isMatch) {
      return res.status(401).json({ error: "Invalid email or password" });
    }

    const { sid, expiresAt } = await sessionStore.createSession({
      subjectType: "customer",
      subjectId: customer.id,
      ip: req.ip,
      userAgent: req.get("user-agent") || "",
    });
    const token = jwt.sign(
      { id: customer.id, email: customer.email, name: customer.name, role: "customer", sid },
      env.JWT_SECRET,
      { expiresIn: env.JWT_EXPIRES_IN }
    );

    setCustomerCookie(res, token);
    res.json({
      customer: {
        id: customer.id,
        name: customer.name,
        email: customer.email,
        phone: customer.phone || "",
      },
      token,
      expiresAt,
      idleTimeoutMinutes: env.SESSION_IDLE_MINUTES,
    });
  } catch (err) {
    next(err);
  }
}

async function logout(req, res) {
  try {
    const { token } = extractCustomerToken(req);
    if (token) {
      const decoded = jwt.verify(token, env.JWT_SECRET);
      if (decoded?.sid) await sessionStore.revokeSession(decoded.sid);
    }
  } catch {}
  res.clearCookie("joc_customer_token", {
    httpOnly: true,
    secure: env.IS_PROD,
    sameSite: "lax",
  });
  res.json({ success: true });
}

async function getProfile(req, res, next) {
  try {
    const customer = await db.getOne(
      "SELECT id, name, email, phone, created_at FROM customers WHERE id = ?",
      [req.customer.id]
    );
    if (!customer) return res.status(404).json({ error: "Customer not found" });
    res.json({ customer });
  } catch (err) {
    next(err);
  }
}

async function getMyOrders(req, res, next) {
  try {
    const rows = await db.query(
      `SELECT id, order_number, phone, address, subtotal, shipping_fee, total, status, payment_method, payment_status, items_json, prescription_json, created_at
       FROM orders
       WHERE customer_id = ? OR LOWER(customer_email) = ?
       ORDER BY id DESC LIMIT 50`,
      [req.customer.id, req.customer.email.toLowerCase()]
    );
    res.json(
      rows.map((r) => {
        let items = [];
        let prescription = null;
        try {
          items = JSON.parse(r.items_json || "[]");
        } catch {}
        try {
          prescription = r.prescription_json ? JSON.parse(r.prescription_json) : null;
        } catch {}
        return { ...r, items, prescription };
      })
    );
  } catch (err) {
    next(err);
  }
}

async function cancelMyOrder(req, res, next) {
  try {
    const orderNumber = String(req.params.orderNumber || "").trim().toUpperCase();
    const order = await db.getOne(
      "SELECT id, order_number, status, customer_id, customer_email FROM orders WHERE order_number = ?",
      [orderNumber]
    );

    if (
      !order ||
      (Number(order.customer_id) !== Number(req.customer.id) &&
        String(order.customer_email || "").toLowerCase() !== req.customer.email.toLowerCase())
    ) {
      return res.status(404).json({ error: "Order not found" });
    }

    const currentStatus = String(order.status || "pending").toLowerCase();
    if (!["pending", "confirmed"].includes(currentStatus)) {
      return res.status(400).json({
        error: `Order cannot be cancelled because it is already ${currentStatus}. Please contact our store.`,
      });
    }

    await db.execute("UPDATE orders SET status = 'cancelled', updated_at = ? WHERE id = ?", [
      new Date().toISOString(),
      order.id,
    ]);

    res.json({ success: true, orderNumber: order.order_number, status: "cancelled" });
  } catch (err) {
    next(err);
  }
}

async function listPrescriptions(req, res, next) {
  try {
    const rows = await db.query(
      "SELECT id, label, od_sph, od_cyl, od_axis, os_sph, os_cyl, os_axis, pd, notes, file_path, created_at FROM prescriptions WHERE customer_id = ? ORDER BY id DESC",
      [req.customer.id]
    );
    res.json(rows);
  } catch (err) {
    next(err);
  }
}

async function savePrescription(req, res, next) {
  try {
    const { label, od_sph, od_cyl, od_axis, os_sph, os_cyl, os_axis, pd, notes } = req.body;
    const now = new Date().toISOString();
    const result = await db.execute(
      `INSERT INTO prescriptions (customer_id, label, od_sph, od_cyl, od_axis, os_sph, os_cyl, os_axis, pd, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.customer.id,
        label || "My Prescription",
        od_sph || "",
        od_cyl || "",
        od_axis || "",
        os_sph || "",
        os_cyl || "",
        os_axis || "",
        pd || "",
        notes || "",
        now,
      ]
    );
    const created = await db.getOne("SELECT * FROM prescriptions WHERE id = ?", [result.insertId]);
    res.status(201).json({ success: true, prescription: created });
  } catch (err) {
    next(err);
  }
}

async function deletePrescription(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ error: "Invalid prescription ID" });
    await db.execute("DELETE FROM prescriptions WHERE id = ? AND customer_id = ?", [
      id,
      req.customer.id,
    ]);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

async function listWishlist(req, res, next) {
  try {
    const { parseImageField } = require("../middleware/upload");
    const rows = await db.query(
      `SELECT p.id, p.sku, p.slug, p.name, p.price, p.shape, p.frame_material, p.img
       FROM wishlists w
       JOIN products p ON p.id = w.product_id
       WHERE w.customer_id = ?
       ORDER BY w.id DESC`,
      [req.customer.id]
    );
    res.json(
      rows.map((p) => ({
        id: p.id,
        sku: p.sku,
        slug: p.slug || `product-${p.id}`,
        name: p.name,
        price: Number(p.price),
        shape: p.shape || "wayfarer",
        frame_material: normalizeFrameMaterial(p.frame_material),
        images: parseImageField(p.img),
      }))
    );
  } catch (err) {
    next(err);
  }
}

async function addWishlist(req, res, next) {
  try {
    const productId = parseInt(req.params.productId, 10);
    if (isNaN(productId)) return res.status(400).json({ error: "Invalid product ID" });
    const prod = await db.getOne("SELECT id FROM products WHERE id = ?", [productId]);
    if (!prod) return res.status(404).json({ error: "Product not found" });

    const existing = await db.getOne(
      "SELECT id FROM wishlists WHERE customer_id = ? AND product_id = ?",
      [req.customer.id, productId]
    );
    if (!existing) {
      await db.execute(
        "INSERT INTO wishlists (customer_id, product_id, created_at) VALUES (?, ?, ?)",
        [req.customer.id, productId, new Date().toISOString()]
      );
    }
    res.status(201).json({ success: true, productId });
  } catch (err) {
    next(err);
  }
}

async function removeWishlist(req, res, next) {
  try {
    const productId = parseInt(req.params.productId, 10);
    if (isNaN(productId)) return res.status(400).json({ error: "Invalid product ID" });
    await db.execute("DELETE FROM wishlists WHERE customer_id = ? AND product_id = ?", [
      req.customer.id,
      productId,
    ]);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

function pingSession(req, res) {
  const token = jwt.sign(
    {
      id: req.customer.id,
      email: req.customer.email,
      name: req.customer.name,
      role: "customer",
      sid: req.customerSid,
    },
    env.JWT_SECRET,
    { expiresIn: env.JWT_EXPIRES_IN }
  );
  setCustomerCookie(res, token);
  res.json({
    ok: true,
    expiresAt: req.sessionExpiresAt,
    idleTimeoutMinutes: env.SESSION_IDLE_MINUTES,
  });
}

module.exports = {
  register,
  login,
  logout,
  pingSession,
  getProfile,
  getMyOrders,
  cancelMyOrder,
  listPrescriptions,
  savePrescription,
  deletePrescription,
  listWishlist,
  addWishlist,
  removeWishlist,
};
