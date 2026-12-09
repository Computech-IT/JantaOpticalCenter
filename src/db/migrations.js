const db = require("./index");

async function ensureColumn(table, column, definition) {
  if (db.isMysql) {
    const cols = await db.query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      [table, column]
    );
    if (cols.length === 0) {
      await db.execute(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
    }
  } else {
    const cols = await db.query(`PRAGMA table_info(${table})`);
    if (!cols.some((c) => c.name === column)) {
      await db.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }
}

async function ensureIndex(table, indexName, mysqlCols, sqliteCols = mysqlCols) {
  try {
    if (db.isMysql) {
      const existing = await db.query(
        `SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?`,
        [table, indexName]
      );
      if (existing.length === 0) {
        await db.execute(`CREATE INDEX \`${indexName}\` ON \`${table}\` (${mysqlCols})`);
      }
    } else {
      await db.execute(`CREATE INDEX IF NOT EXISTS ${indexName} ON ${table} (${sqliteCols})`);
    }
  } catch (err) {
    console.warn(`[DB] Index ${indexName} skipped:`, err.message);
  }
}

async function runMigrations() {
  if (db.isMysql) {
    await db.execute(`CREATE TABLE IF NOT EXISTS products (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      price INT NOT NULL,
      description TEXT,
      img LONGTEXT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    await db.execute(`CREATE TABLE IF NOT EXISTS orders (
      id INT AUTO_INCREMENT PRIMARY KEY,
      customer_name VARCHAR(255),
      phone VARCHAR(20),
      address TEXT,
      notes TEXT,
      items_json LONGTEXT,
      total INT DEFAULT 0,
      created_at TEXT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    await db.execute(`CREATE TABLE IF NOT EXISTS admins (
      id INT AUTO_INCREMENT PRIMARY KEY,
      username VARCHAR(50) UNIQUE,
      password_hash VARCHAR(255),
      created_at TEXT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  } else {
    await db.execute(`CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      price INTEGER NOT NULL,
      description TEXT,
      img TEXT
    )`);

    await db.execute(`CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_name TEXT,
      phone TEXT,
      address TEXT,
      notes TEXT,
      items_json TEXT,
      total INTEGER,
      created_at TEXT
    )`);

    await db.execute(`CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE,
      password_hash TEXT,
      created_at TEXT
    )`);
  }

  // Evolve products table with enterprise optical catalog fields
  await ensureColumn("products", "sku", "VARCHAR(64)");
  await ensureColumn("products", "barcode", "VARCHAR(64)");
  await ensureColumn("products", "slug", "VARCHAR(255)");
  await ensureColumn("products", "category", "VARCHAR(64) DEFAULT 'eyeglasses'");
  await ensureColumn("products", "shape", "VARCHAR(64) DEFAULT 'wayfarer'");
  await ensureColumn("products", "gender", "VARCHAR(32) DEFAULT 'unisex'");
  await ensureColumn("products", "frame_material", "VARCHAR(64) DEFAULT ''");
  await ensureColumn("products", "frame_size", "VARCHAR(32) DEFAULT 'Medium'");
  await ensureColumn("products", "stock", "INTEGER DEFAULT 25");
  await ensureColumn("products", "gst_rate", "DECIMAL(5,2) NULL");
  await ensureColumn("products", "is_active", "INTEGER DEFAULT 1");
  await ensureColumn("products", "created_at", "TEXT");

  // Evolve orders table with OMS & Payment fields
  await ensureColumn("orders", "order_number", "VARCHAR(64)");
  await ensureColumn("orders", "customer_id", "INTEGER");
  await ensureColumn("orders", "customer_email", "VARCHAR(255)");
  await ensureColumn("orders", "status", "VARCHAR(32) DEFAULT 'pending'");
  await ensureColumn("orders", "payment_method", "VARCHAR(32) DEFAULT 'cod'");
  await ensureColumn("orders", "payment_status", "VARCHAR(32) DEFAULT 'unpaid'");
  await ensureColumn("orders", "razorpay_order_id", "VARCHAR(128)");
  await ensureColumn("orders", "razorpay_payment_id", "VARCHAR(128)");
  await ensureColumn("orders", "prescription_json", "TEXT");
  await ensureColumn("orders", "prescription_file", "VARCHAR(255)");
  await ensureColumn("orders", "subtotal", "INTEGER DEFAULT 0");
  await ensureColumn("orders", "shipping_fee", "INTEGER DEFAULT 0");
  await ensureColumn("orders", "updated_at", "TEXT");

  // Customers & Saved Prescriptions tables
  if (db.isMysql) {
    await db.execute(`CREATE TABLE IF NOT EXISTS customers (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(120) NOT NULL,
      email VARCHAR(255) NOT NULL UNIQUE,
      phone VARCHAR(20),
      password_hash VARCHAR(255) NOT NULL,
      created_at TEXT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

    await db.execute(`CREATE TABLE IF NOT EXISTS prescriptions (
      id INT AUTO_INCREMENT PRIMARY KEY,
      customer_id INT NOT NULL,
      label VARCHAR(100) DEFAULT 'My Prescription',
      od_sph VARCHAR(16),
      od_cyl VARCHAR(16),
      od_axis VARCHAR(16),
      os_sph VARCHAR(16),
      os_cyl VARCHAR(16),
      os_axis VARCHAR(16),
      pd VARCHAR(16),
      notes TEXT,
      file_path VARCHAR(255),
      created_at TEXT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  } else {
    await db.execute(`CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT,
      password_hash TEXT NOT NULL,
      created_at TEXT
    )`);

    await db.execute(`CREATE TABLE IF NOT EXISTS prescriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL,
      label TEXT DEFAULT 'My Prescription',
      od_sph TEXT,
      od_cyl TEXT,
      od_axis TEXT,
      os_sph TEXT,
      os_cyl TEXT,
      os_axis TEXT,
      pd TEXT,
      notes TEXT,
      file_path TEXT,
      created_at TEXT
    )`);
  }

  // POS Billing / Daily Sales table
  if (db.isMysql) {
    await db.execute(`CREATE TABLE IF NOT EXISTS sales (
      id INT AUTO_INCREMENT PRIMARY KEY,
      invoice_number VARCHAR(64) NOT NULL UNIQUE,
      customer_name VARCHAR(120) NOT NULL,
      customer_phone VARCHAR(20),
      items_json LONGTEXT NOT NULL,
      prescription_json TEXT,
      subtotal DECIMAL(10,2) NOT NULL DEFAULT 0,
      discount DECIMAL(10,2) NOT NULL DEFAULT 0,
      total DECIMAL(10,2) NOT NULL DEFAULT 0,
      payment_method VARCHAR(32) DEFAULT 'cash',
      notes TEXT,
      created_by VARCHAR(50),
      created_at TEXT,
      updated_at TEXT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  } else {
    await db.execute(`CREATE TABLE IF NOT EXISTS sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_number TEXT NOT NULL UNIQUE,
      customer_name TEXT NOT NULL,
      customer_phone TEXT,
      items_json TEXT NOT NULL,
      prescription_json TEXT,
      subtotal INTEGER NOT NULL DEFAULT 0,
      discount INTEGER NOT NULL DEFAULT 0,
      total INTEGER NOT NULL DEFAULT 0,
      payment_method TEXT DEFAULT 'cash',
      notes TEXT,
      created_by TEXT,
      created_at TEXT,
      updated_at TEXT
    )`);
  }

  // Evolve sales table with granular GST tracking & fractional currency precision
  await ensureColumn("sales", "charge_gst", "INTEGER DEFAULT 1");
  await ensureColumn("sales", "gst_rate", "DECIMAL(5,2) NULL");
  await ensureColumn("sales", "gst_amount", "DECIMAL(10,2) DEFAULT 0");
  if (db.isMysql) {
    const totalCol = await db.query(
      `SELECT DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sales' AND COLUMN_NAME = 'total'`
    );
    if (totalCol[0] && String(totalCol[0].DATA_TYPE || "").toLowerCase() === "int") {
      await db.execute(
        `ALTER TABLE \`sales\`
         MODIFY COLUMN \`subtotal\` DECIMAL(10,2) NOT NULL DEFAULT 0,
         MODIFY COLUMN \`discount\` DECIMAL(10,2) NOT NULL DEFAULT 0,
         MODIFY COLUMN \`total\` DECIMAL(10,2) NOT NULL DEFAULT 0`
      );
    }
  }

  // Customer Wishlist table
  if (db.isMysql) {
    await db.execute(`CREATE TABLE IF NOT EXISTS wishlists (
      id INT AUTO_INCREMENT PRIMARY KEY,
      customer_id INT NOT NULL,
      product_id INT NOT NULL,
      created_at TEXT,
      UNIQUE KEY uniq_cust_prod (customer_id, product_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  } else {
    await db.execute(`CREATE TABLE IF NOT EXISTS wishlists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      created_at TEXT,
      UNIQUE(customer_id, product_id)
    )`);
  }

  // Evolve admins table with RBAC & staff management fields
  await ensureColumn("admins", "full_name", "VARCHAR(120)");
  await ensureColumn("admins", "email", "VARCHAR(255)");
  await ensureColumn("admins", "role", "VARCHAR(32) DEFAULT 'super_admin'");
  await ensureColumn("admins", "is_active", "INTEGER DEFAULT 1");
  await ensureColumn("admins", "last_login_at", "TEXT");

  // Ensure default admin has super_admin role
  await db.execute("UPDATE admins SET role = 'super_admin', is_active = 1 WHERE role IS NULL");

  // Backfill slugs/categories for existing rows if missing
  const existingProducts = await db.query("SELECT id, name, slug, category, shape FROM products");
  for (const p of existingProducts) {
    if (!p.slug) {
      const baseSlug = String(p.name || "frame")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "");
      const slug = `${baseSlug}-${p.id}`;
      const lower = (p.name || "").toLowerCase();
      let shape = p.shape || "wayfarer";
      if (lower.includes("cat")) shape = "cat-eye";
      else if (lower.includes("aviator")) shape = "aviator";
      else if (lower.includes("round")) shape = "round";
      else if (lower.includes("square")) shape = "square";

      await db.execute(
        "UPDATE products SET slug = ?, sku = ?, shape = ? WHERE id = ?",
        [slug, `JOC-${String(p.id).padStart(4, "0")}`, shape, p.id]
      );
    }
  }

  // Server-side Sessions table (supports 15-minute idle expiration & instant revocation)
  if (db.isMysql) {
    await db.execute(`CREATE TABLE IF NOT EXISTS sessions (
      sid VARCHAR(64) PRIMARY KEY,
      subject_type VARCHAR(16) NOT NULL,
      subject_id INT NOT NULL,
      last_activity_at BIGINT NOT NULL,
      expires_at BIGINT NOT NULL,
      revoked TINYINT DEFAULT 0,
      ip VARCHAR(64),
      user_agent VARCHAR(255),
      created_at VARCHAR(40)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  } else {
    await db.execute(`CREATE TABLE IF NOT EXISTS sessions (
      sid TEXT PRIMARY KEY,
      subject_type TEXT NOT NULL,
      subject_id INTEGER NOT NULL,
      last_activity_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      revoked INTEGER DEFAULT 0,
      ip TEXT,
      user_agent TEXT,
      created_at TEXT
    )`);
  }

  // Production B-tree Indexes for fast queries at scale
  await ensureIndex("products", "idx_products_slug", "slug(191)", "slug");
  await ensureIndex("products", "idx_products_barcode", "barcode", "barcode");
  await ensureIndex("products", "idx_products_filter", "category, shape, is_active", "category, shape, is_active");
  await ensureIndex("orders", "idx_orders_number", "order_number", "order_number");
  await ensureIndex("orders", "idx_orders_customer", "customer_id, customer_email(191)", "customer_id, customer_email");
  await ensureIndex("orders", "idx_orders_status_date", "status, created_at(32)", "status, created_at");
  await ensureIndex("sales", "idx_sales_created_at", "created_at(32)", "created_at");
  await ensureIndex("prescriptions", "idx_rx_customer", "customer_id", "customer_id");
  await ensureIndex("sessions", "idx_sessions_subject", "subject_type, subject_id", "subject_type, subject_id");
  await ensureIndex("sessions", "idx_sessions_expires", "expires_at, revoked", "expires_at, revoked");

  if (db.isMysql) {
    await db.execute(`CREATE TABLE IF NOT EXISTS media_files (
      category VARCHAR(32) NOT NULL,
      filename VARCHAR(255) NOT NULL,
      mime_type VARCHAR(64) NOT NULL,
      data LONGBLOB NOT NULL,
      size_bytes INT UNSIGNED NOT NULL,
      created_at VARCHAR(40) NOT NULL,
      PRIMARY KEY (category, filename)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  } else {
    await db.execute(`CREATE TABLE IF NOT EXISTS media_files (
      category TEXT NOT NULL,
      filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      data BLOB NOT NULL,
      size_bytes INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (category, filename)
    )`);
  }

  if (db.isMysql) {
    const materialCol = await db.query(
      `SELECT COLUMN_DEFAULT FROM INFORMATION_SCHEMA.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'frame_material'`
    );
    const currentDefault = String(materialCol[0]?.COLUMN_DEFAULT || "")
      .replace(/^'+|'+$/g, "")
      .trim()
      .toLowerCase();
    if (currentDefault === "acetate") {
      await db.execute("ALTER TABLE products MODIFY COLUMN frame_material VARCHAR(64) DEFAULT ''");
    }
  }
  await db.execute(
    "UPDATE products SET frame_material = '' WHERE LOWER(TRIM(COALESCE(frame_material, ''))) = 'acetate'"
  );

  await ensureColumn("products", "erp_variant_id", "VARCHAR(64)");
  await ensureIndex("products", "idx_products_erp_variant_id", "erp_variant_id");

  if (db.isMysql) {
    await db.execute(`CREATE TABLE IF NOT EXISTS erp_sync_inbox (
      idempotency_key VARCHAR(160) PRIMARY KEY,
      created_at TEXT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  } else {
    await db.execute(`CREATE TABLE IF NOT EXISTS erp_sync_inbox (
      idempotency_key TEXT PRIMARY KEY,
      created_at TEXT
    )`);
  }

  console.log("[DB] Migrations verified");
}

module.exports = { runMigrations };
