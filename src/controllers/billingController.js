const crypto = require("crypto");
const db = require("../db");
const { LENS_PACKAGES } = require("../schemas/validation");
const { productCache } = require("../utils/cache");

function generateInvoiceNumber() {
  const d = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const rand = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `INV-${d}-${rand}`;
}

function computeBillGstSummary(items, discount = 0, fallbackRate = 0, isLegacyInclusive = false) {
  const subtotal = items.reduce((s, i) => s + Number(i.lineTotal || 0), 0);
  const safeDiscount = Math.min(subtotal, Math.max(0, Number(discount || 0)));
  const netBase = Math.max(0, subtotal - safeDiscount);
  const ratio = subtotal > 0 ? netBase / subtotal : 1;

  if (isLegacyInclusive) {
    const taxableValue = Math.round((netBase / (1 + fallbackRate / 100)) * 100) / 100;
    const totalGst = Math.round((netBase - taxableValue) * 100) / 100;
    const halfGst = Math.round((totalGst / 2) * 100) / 100;
    return {
      charged: totalGst > 0,
      ratePercent: totalGst > 0 ? fallbackRate : 0,
      taxableValue,
      cgst: halfGst,
      sgst: halfGst,
      totalGst,
      payableTotal: Math.round(netBase * 100) / 100,
    };
  }

  let gstSum = 0;
  const distinctNonZeroRates = new Set();

  for (const item of items) {
    const netTaxableLine = Number(item.lineTotal || 0) * ratio;
    const rawRate = item.gstRate !== undefined && item.gstRate !== null ? Number(item.gstRate) : fallbackRate;
    const rate = Math.max(0, rawRate);
    if (rate > 0) {
      distinctNonZeroRates.add(rate);
      gstSum += netTaxableLine * (rate / 100);
    }
  }

  const taxableValue = Math.round(netBase * 100) / 100;
  const totalGst = Math.round(gstSum * 100) / 100;
  const halfGst = Math.round((totalGst / 2) * 100) / 100;
  const payableTotal = Math.round((taxableValue + totalGst) * 100) / 100;

  let ratePercent = 0;
  if (totalGst > 0) {
    if (distinctNonZeroRates.size === 1) {
      ratePercent = [...distinctNonZeroRates][0];
    } else if (taxableValue > 0) {
      ratePercent = Math.round((totalGst / taxableValue) * 100 * 10) / 10;
    }
  }

  return {
    charged: totalGst > 0,
    ratePercent,
    taxableValue,
    cgst: halfGst,
    sgst: halfGst,
    totalGst,
    payableTotal,
  };
}

async function createSale(req, res, next) {
  try {
    const {
      customerName,
      customerPhone,
      items,
      discount,
      paymentMethod,
      chargeGst = true,
      fallbackGstRate = 12,
      prescription,
      notes,
    } = req.body;

    const saleOutcome = await db.withTransaction(async (tx) => {
      let subtotal = 0;
      const billedItems = [];

      for (const item of items) {
        let unitFramePrice = Number(item.unitPrice || 0);
        let productName = item.name || "Custom Eyewear";
        let prodGstRate = null;

        if (item.productId) {
          const prod = await tx.getOne(
            "SELECT id, name, price, stock, gst_rate FROM products WHERE id = ?",
            [item.productId]
          );
          if (!prod) {
            const err = new Error(`Product ID ${item.productId} not found.`);
            err.statusCode = 400;
            throw err;
          }
          unitFramePrice = Number(prod.price);
          productName = prod.name;
          if (prod.gst_rate !== null && prod.gst_rate !== undefined && prod.gst_rate !== "") {
            prodGstRate = Number(prod.gst_rate);
          }

          // Atomic stock decrement safe under concurrent POS requests
          const stockSql = db.isMysql
            ? "UPDATE products SET stock = GREATEST(0, COALESCE(stock, 0) - ?) WHERE id = ?"
            : "UPDATE products SET stock = MAX(0, COALESCE(stock, 0) - ?) WHERE id = ?";
          await tx.execute(stockSql, [item.qty, prod.id]);
        } else if (item.gstRate !== null && item.gstRate !== undefined) {
          prodGstRate = Number(item.gstRate);
        }

        // If GST is provided on inventory item, always honor it; otherwise use billing toggle
        const effectiveGstRate =
          prodGstRate !== null ? prodGstRate : chargeGst ? Number(fallbackGstRate || 0) : 0;

        const lens = LENS_PACKAGES[item.lensPackage || "frame_only"] || LENS_PACKAGES.frame_only;
        const unitPrice = unitFramePrice + lens.price;
        const lineTotal = unitPrice * item.qty;
        subtotal += lineTotal;

        billedItems.push({
          productId: item.productId || null,
          name: productName,
          framePrice: unitFramePrice,
          lensPackage: item.lensPackage || "frame_only",
          lensLabel: lens.label,
          lensPrice: lens.price,
          gstRate: effectiveGstRate,
          hasInventoryGst: prodGstRate !== null,
          unitPrice,
          qty: item.qty,
          lineTotal,
        });
      }

      const safeDiscount = Math.min(subtotal, Math.max(0, Number(discount || 0)));
      const gst = computeBillGstSummary(billedItems, safeDiscount, 0, false);
      const total = gst.payableTotal;
      const invoiceNumber = generateInvoiceNumber();
      const now = new Date().toISOString();

      const result = await tx.execute(
        `INSERT INTO sales (invoice_number, customer_name, customer_phone, items_json, prescription_json, subtotal, discount, total, charge_gst, gst_rate, gst_amount, payment_method, notes, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          invoiceNumber,
          customerName,
          customerPhone || "",
          JSON.stringify(billedItems),
          prescription ? JSON.stringify(prescription) : null,
          subtotal,
          safeDiscount,
          total,
          gst.charged ? 1 : 0,
          gst.ratePercent,
          gst.totalGst,
          paymentMethod || "cash",
          notes || "",
          req.user?.username || "staff",
          now,
          now,
        ]
      );

      return {
        success: true,
        id: result.insertId,
        invoiceNumber,
        customerName,
        customerPhone: customerPhone || "",
        items: billedItems,
        subtotal,
        discount: safeDiscount,
        total,
        gst,
        paymentMethod: paymentMethod || "cash",
        createdAt: now,
      };
    });

    // Invalidate catalog cache immediately after stock change
    productCache.clear();
    res.status(201).json(saleOutcome);
  } catch (err) {
    next(err);
  }
}

async function listSales(req, res, next) {
  try {
    const rawDays = parseInt(req.query.days || "30", 10);
    // Staff can filter up to 30 days; super_admin can query up to 365 days
    const maxDays = req.user?.role === "super_admin" ? 365 : 30;
    const days = Math.min(maxDays, Math.max(1, isNaN(rawDays) ? 30 : rawDays));
    const sinceIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    const q = String(req.query.q || "").trim().toLowerCase();

    let sql = "SELECT * FROM sales WHERE created_at >= ?";
    const params = [sinceIso];

    if (q) {
      sql += " AND (LOWER(invoice_number) LIKE ? OR LOWER(customer_name) LIKE ? OR LOWER(COALESCE(customer_phone, '')) LIKE ?)";
      const term = `%${q}%`;
      params.push(term, term, term);
    }

    sql += " ORDER BY id DESC LIMIT 250";
    const rows = await db.query(sql, params);

    const sales = rows.map((r) => {
      let items = [];
      let prescription = null;
      try {
        items = JSON.parse(r.items_json || "[]");
      } catch {}
      try {
        prescription = r.prescription_json ? JSON.parse(r.prescription_json) : null;
      } catch {}

      const total = Number(r.total || 0);
      const isLegacy = (r.gst_amount === null || r.gst_amount === undefined) && items.every((i) => i.gstRate === undefined);
      const gst = computeBillGstSummary(items, r.discount || 0, isLegacy ? 12 : Number(r.gst_rate ?? 0), isLegacy);

      return {
        id: r.id,
        invoiceNumber: r.invoice_number,
        customerName: r.customer_name,
        customerPhone: r.customer_phone || "",
        items,
        prescription,
        subtotal: Number(r.subtotal || 0),
        discount: Number(r.discount || 0),
        total,
        chargeGst: r.charge_gst !== 0,
        gstRate: r.gst_rate !== null && r.gst_rate !== undefined ? Number(r.gst_rate) : gst.ratePercent,
        gstAmount: r.gst_amount !== null && r.gst_amount !== undefined ? Number(r.gst_amount) : gst.totalGst,
        gst,
        paymentMethod: r.payment_method || "cash",
        notes: r.notes || "",
        createdBy: r.created_by || "staff",
        createdAt: r.created_at,
      };
    });

    const summary = {
      count: sales.length,
      totalRevenue: sales.reduce((sum, s) => sum + s.total, 0),
      totalGst: Math.round(sales.reduce((sum, s) => sum + (s.gstAmount || 0), 0) * 100) / 100,
      days,
    };

    res.json({ summary, sales });
  } catch (err) {
    next(err);
  }
}

async function updateSale(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ error: "Invalid sale ID" });

    const existing = await db.getOne("SELECT * FROM sales WHERE id = ?", [id]);
    if (!existing) return res.status(404).json({ error: "Sales record not found" });

    const { customerName, customerPhone, discount, paymentMethod, notes } = req.body;
    const subtotal = Number(existing.subtotal || 0);
    const safeDiscount =
      discount !== undefined
        ? Math.min(subtotal, Math.max(0, Number(discount)))
        : Number(existing.discount || 0);
    const now = new Date().toISOString();

    let items = [];
    try {
      items = JSON.parse(existing.items_json || "[]");
    } catch {}
    const isLegacy =
      (existing.gst_amount === null || existing.gst_amount === undefined) &&
      items.every((i) => i.gstRate === undefined);
    const gst = computeBillGstSummary(
      items,
      safeDiscount,
      isLegacy ? 12 : Number(existing.gst_rate ?? 0),
      isLegacy
    );
    const total = gst.payableTotal;

    await db.execute(
      `UPDATE sales
       SET customer_name = ?, customer_phone = ?, discount = ?, total = ?, gst_amount = ?, payment_method = ?, notes = ?, updated_at = ?
       WHERE id = ?`,
      [
        customerName ?? existing.customer_name,
        customerPhone ?? existing.customer_phone,
        safeDiscount,
        total,
        gst.totalGst,
        paymentMethod ?? existing.payment_method,
        notes ?? existing.notes,
        now,
        id,
      ]
    );

    res.json({ success: true, total, discount: safeDiscount, gst });
  } catch (err) {
    next(err);
  }
}

async function deleteSale(req, res, next) {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ error: "Invalid sale ID" });

    const existing = await db.getOne("SELECT id FROM sales WHERE id = ?", [id]);
    if (!existing) return res.status(404).json({ error: "Sales record not found" });

    await db.execute("DELETE FROM sales WHERE id = ?", [id]);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

async function getSaleInvoice(req, res, next) {
  try {
    const invoiceNumber = String(req.params.invoiceNumber || "").trim().toUpperCase();
    const sale = await db.getOne("SELECT * FROM sales WHERE invoice_number = ?", [invoiceNumber]);
    if (!sale) return res.status(404).json({ error: "Invoice not found" });

    let items = [];
    try {
      items = JSON.parse(sale.items_json || "[]");
    } catch {}

    const total = Number(sale.total || 0);
    const isLegacy =
      (sale.gst_amount === null || sale.gst_amount === undefined) &&
      items.every((i) => i.gstRate === undefined);
    const gst = computeBillGstSummary(
      items,
      sale.discount || 0,
      isLegacy ? 12 : Number(sale.gst_rate ?? 0),
      isLegacy
    );

    res.json({
      orderNumber: sale.invoice_number,
      customerName: sale.customer_name,
      phone: sale.customer_phone || "Walk-in",
      address: "In-Store POS Billing — Pakyong, East Sikkim",
      status: "completed",
      paymentMethod: sale.payment_method || "cash",
      paymentStatus: "paid",
      items,
      subtotal: Number(sale.subtotal || total),
      discount: Number(sale.discount || 0),
      shippingFee: 0,
      total,
      gst,
      notes: sale.notes || "",
      createdAt: sale.created_at,
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  createSale,
  listSales,
  updateSale,
  deleteSale,
  getSaleInvoice,
};
