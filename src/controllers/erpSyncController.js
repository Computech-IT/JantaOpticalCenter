const db = require("../db");

function slugify(name) {
  return (
    String(name || "optical-item")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "optical-item"
  );
}

function mapCategory(raw) {
  const c = String(raw || "").toLowerCase();
  if (["eyeglasses", "sunglasses", "blue-cut", "kids", "accessories"].includes(c)) return c;
  if (c.includes("sun")) return "sunglasses";
  if (c.includes("blue")) return "blue-cut";
  if (c.includes("kid")) return "kids";
  if (c.includes("access") || c.includes("solution")) return "accessories";
  return "eyeglasses";
}

function mapShape(raw) {
  const s = String(raw || "").toLowerCase();
  if (["aviator", "wayfarer", "round", "square", "cat-eye", "rimless", "geometric"].includes(s)) return s;
  return "wayfarer";
}

function mapGender(raw) {
  const g = String(raw || "").toLowerCase();
  if (["men", "women", "kids", "unisex"].includes(g)) return g;
  return "unisex";
}

function mapFrameSize(raw) {
  const f = String(raw || "").trim().toLowerCase();
  if (f === "small") return "Small";
  if (f === "large") return "Large";
  return "Medium";
}

async function checkAndRecordInbox(idempotencyKey) {
  if (!idempotencyKey) return false;
  const existing = await db.getOne(
    "SELECT idempotency_key FROM erp_sync_inbox WHERE idempotency_key = ?",
    [idempotencyKey]
  );
  if (existing) return true;

  await db.execute(
    "INSERT INTO erp_sync_inbox (idempotency_key, created_at) VALUES (?, ?)",
    [idempotencyKey, new Date().toISOString()]
  );
  return false;
}

async function health(_req, res) {
  res.json({
    ok: true,
    serverTimeUtc: new Date().toISOString(),
    version: "1.0",
  });
}

async function upsertProduct(req, res, next) {
  try {
    const p = req.body || {};
    const erpVariantId = String(p.erpVariantId || "").trim();
    const erpSku = String(p.erpSku || "").trim();
    const name = String(p.name || "").trim();

    if (!erpVariantId || !erpSku || !name) {
      return res.status(400).json({ error: "erpVariantId, erpSku, and name are required." });
    }

    const price = Math.max(1, Math.round(Number(p.price || 1)));
    const stock = Math.max(0, Math.floor(Number(p.onlineAllocatedStock || 0)));
    const gstRate = p.gstRate !== undefined && p.gstRate !== null ? Number(p.gstRate) : null;
    const category = mapCategory(p.category);
    const shape = mapShape(p.shape);
    const gender = mapGender(p.gender);
    const frameMaterial = String(p.frameMaterial || "").trim();
    const frameSize = mapFrameSize(p.frameSize);
    const description = String(p.description || "").trim();
    const barcode = String(p.barcode || "").trim();

    let existing = null;
    if (p.externalProductId) {
      existing = await db.getOne("SELECT * FROM products WHERE id = ?", [Number(p.externalProductId)]);
    }
    if (!existing) {
      existing = await db.getOne("SELECT * FROM products WHERE erp_variant_id = ? OR sku = ?", [erpVariantId, erpSku]);
    }

    if (existing) {
      const slug = existing.slug || `${slugify(name)}-${existing.id}`;
      await db.execute(
        `UPDATE products
         SET name = ?, price = ?, description = ?, category = ?, shape = ?, gender = ?,
             frame_material = ?, frame_size = ?, stock = ?, barcode = ?, gst_rate = ?,
             sku = ?, erp_variant_id = ?, is_active = 1
         WHERE id = ?`,
        [
          name,
          price,
          description,
          category,
          shape,
          gender,
          frameMaterial,
          frameSize,
          stock,
          barcode,
          gstRate,
          erpSku,
          erpVariantId,
          existing.id,
        ]
      );
      return res.json({
        externalProductId: String(existing.id),
        externalSku: erpSku,
        slug,
        stock,
      });
    }

    const now = new Date().toISOString();
    const insertRes = await db.execute(
      `INSERT INTO products
       (name, price, description, img, sku, barcode, slug, category, shape, gender, frame_material, frame_size, stock, gst_rate, is_active, created_at, erp_variant_id)
       VALUES (?, ?, ?, '', ?, ?, '', ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      [
        name,
        price,
        description,
        erpSku,
        barcode,
        category,
        shape,
        gender,
        frameMaterial,
        frameSize,
        stock,
        gstRate,
        now,
        erpVariantId,
      ]
    );
    const newId = insertRes.insertId;
    const slug = `${slugify(name)}-${newId}`;
    await db.execute("UPDATE products SET slug = ? WHERE id = ?", [slug, newId]);

    res.json({
      externalProductId: String(newId),
      externalSku: erpSku,
      slug,
      stock,
    });
  } catch (err) {
    next(err);
  }
}

async function syncInventory(req, res, next) {
  try {
    const idempotencyKey = String(req.get("X-Idempotency-Key") || "").trim();
    if (idempotencyKey && (await checkAndRecordInbox(idempotencyKey))) {
      return res.json({ ok: true, deduplicated: true });
    }

    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    for (const item of items) {
      const onlineStock = Math.max(0, Math.floor(Number(item.onlineStock || 0)));
      if (item.externalProductId) {
        await db.execute("UPDATE products SET stock = ? WHERE id = ?", [onlineStock, Number(item.externalProductId)]);
      } else if (item.erpVariantId || item.erpSku) {
        await db.execute(
          "UPDATE products SET stock = ? WHERE erp_variant_id = ? OR sku = ?",
          [onlineStock, String(item.erpVariantId || ""), String(item.erpSku || "")]
        );
      }
    }

    res.json({ ok: true, updatedCount: items.length });
  } catch (err) {
    next(err);
  }
}

async function recordOfflineSale(req, res, next) {
  try {
    const idempotencyKey = String(req.get("X-Idempotency-Key") || "").trim();
    if (idempotencyKey && (await checkAndRecordInbox(idempotencyKey))) {
      return res.json({ ok: true, deduplicated: true });
    }

    const s = req.body || {};
    const invoiceNo = String(s.invoiceNumber || "").trim();
    if (!invoiceNo) {
      return res.status(400).json({ error: "invoiceNumber is required." });
    }

    const existing = await db.getOne("SELECT id FROM sales WHERE invoice_number = ?", [invoiceNo]);
    if (!existing) {
      const grandTotal = Number(s.grandTotal || 0);
      const now = s.invoiceDateUtc || new Date().toISOString();
      await db.execute(
        `INSERT INTO sales (invoice_number, customer_name, customer_phone, items_json, subtotal, discount, total, payment_method, notes, created_by, created_at, updated_at)
         VALUES (?, 'Walk-in POS Sale', '', ?, ?, 0, ?, ?, 'Synced from Offline ERP', 'erp-sync', ?, ?)`,
        [
          invoiceNo,
          JSON.stringify(s.lineItems || []),
          grandTotal,
          grandTotal,
          String(s.paymentMethod || "cash").toLowerCase(),
          now,
          now,
        ]
      );
    }

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

async function pullOrders(req, res, next) {
  try {
    const sinceRaw = req.query.sinceUtc ? String(req.query.sinceUtc).trim() : null;
    const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || "100"), 10) || 100));

    let rows;
    if (sinceRaw) {
      rows = await db.query(
        `SELECT * FROM orders
         WHERE COALESCE(updated_at, created_at) > ?
         ORDER BY COALESCE(updated_at, created_at) ASC, id ASC
         LIMIT ?`,
        [sinceRaw, limit]
      );
    } else {
      rows = await db.query(
        `SELECT * FROM orders
         ORDER BY COALESCE(updated_at, created_at) ASC, id ASC
         LIMIT ?`,
        [limit]
      );
    }

    const orders = rows.map((o) => {
      let rawItems = [];
      let rawRx = null;
      try {
        rawItems = JSON.parse(o.items_json || "[]");
      } catch {}
      try {
        rawRx = o.prescription_json ? JSON.parse(o.prescription_json) : null;
      } catch {}

      const createdAtUtc = o.created_at || new Date().toISOString();
      const updatedAtUtc = o.updated_at || createdAtUtc;

      return {
        externalOrderId: String(o.id),
        externalOrderNumber: o.order_number || `#${o.id}`,
        customerName: o.customer_name || "Online Customer",
        customerPhone: o.phone || "",
        customerEmail: o.customer_email || null,
        shippingAddress: o.address || "",
        notes: o.notes || null,
        status: o.status || "pending",
        paymentMethod: o.payment_method || "cod",
        paymentStatus: o.payment_status || "unpaid",
        subtotal: Number(o.subtotal || o.total || 0),
        shippingFee: Number(o.shipping_fee || 0),
        totalAmount: Number(o.total || 0),
        createdAtUtc,
        updatedAtUtc,
        prescription: rawRx
          ? {
              odSph: rawRx.od_sph || null,
              odCyl: rawRx.od_cyl || null,
              odAxis: rawRx.od_axis || null,
              osSph: rawRx.os_sph || null,
              osCyl: rawRx.os_cyl || null,
              osAxis: rawRx.os_axis || null,
              pd: rawRx.pd || null,
              notes: rawRx.notes || null,
            }
          : null,
        items: rawItems.map((it) => {
          const qty = Number(it.qty || 1);
          const unitPrice = Number(it.unit_price || it.price || 0);
          return {
            externalProductId: String(it.id || ""),
            externalSku: it.sku || null,
            productName: it.name || "Optical Item",
            lensPackage: it.lensPackage || "frame_only",
            quantity: qty,
            unitPrice,
            lineTotal: Math.round(qty * unitPrice * 100) / 100,
          };
        }),
      };
    });

    const nextCursorUtc =
      orders.length > 0 ? orders[orders.length - 1].updatedAtUtc : sinceRaw || new Date().toISOString();

    res.json({ nextCursorUtc, orders });
  } catch (err) {
    next(err);
  }
}

async function updateOrderStatus(req, res, next) {
  try {
    const externalOrderId = Number(req.params.externalOrderId);
    const status = String(req.body?.status || "").trim().toLowerCase();
    const allowed = ["pending", "confirmed", "processing", "shipped", "delivered", "cancelled"];
    if (!externalOrderId || !allowed.includes(status)) {
      return res.status(400).json({ error: "Valid externalOrderId and status are required." });
    }

    await db.execute("UPDATE orders SET status = ?, updated_at = ? WHERE id = ?", [
      status,
      new Date().toISOString(),
      externalOrderId,
    ]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  health,
  upsertProduct,
  syncInventory,
  recordOfflineSale,
  pullOrders,
  updateOrderStatus,
};
