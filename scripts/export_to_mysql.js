const sqlite3 = require("sqlite3").verbose();
const path = require("path");
const fs = require("fs");

const dbPath = path.join(__dirname, "..", "data", "products.db");
const outputPath = path.join(__dirname, "..", "mysql_dump.sql");

if (!fs.existsSync(dbPath)) {
  console.error("❌ SQLite database not found at:", dbPath);
  process.exit(1);
}

console.log("🚀 Starting full enterprise database export...\n");

const db = new sqlite3.Database(dbPath);

let sqlOutput = `-- Janta Optical Eye Care MySQL Database Dump
-- Generated on ${new Date().toISOString()}
-- Compatible with Hostinger MySQL / MariaDB (phpMyAdmin)

SET NAMES utf8mb4;
SET CHARACTER SET utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

DROP TABLE IF EXISTS \`products\`;
CREATE TABLE \`products\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`name\` varchar(255) NOT NULL,
  \`price\` int(11) NOT NULL,
  \`description\` longtext,
  \`img\` longtext,
  \`sku\` varchar(64) DEFAULT NULL,
  \`barcode\` varchar(64) DEFAULT NULL,
  \`slug\` varchar(255) DEFAULT NULL,
  \`category\` varchar(64) DEFAULT 'eyeglasses',
  \`shape\` varchar(64) DEFAULT 'wayfarer',
  \`gender\` varchar(32) DEFAULT 'unisex',
  \`frame_material\` varchar(64) DEFAULT 'Acetate',
  \`frame_size\` varchar(32) DEFAULT 'Medium',
  \`stock\` int(11) DEFAULT 25,
  \`gst_rate\` decimal(5,2) DEFAULT NULL,
  \`is_active\` int(11) DEFAULT 1,
  \`created_at\` text,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

DROP TABLE IF EXISTS \`orders\`;
CREATE TABLE \`orders\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`order_number\` varchar(64) DEFAULT NULL,
  \`customer_id\` int(11) DEFAULT NULL,
  \`customer_name\` varchar(255) NOT NULL,
  \`customer_email\` varchar(255) DEFAULT NULL,
  \`phone\` varchar(20) DEFAULT NULL,
  \`address\` longtext,
  \`notes\` longtext,
  \`items_json\` longtext,
  \`prescription_json\` text,
  \`prescription_file\` varchar(255) DEFAULT NULL,
  \`subtotal\` int(11) DEFAULT 0,
  \`shipping_fee\` int(11) DEFAULT 0,
  \`total\` int(11) DEFAULT 0,
  \`status\` varchar(32) DEFAULT 'pending',
  \`payment_method\` varchar(32) DEFAULT 'cod',
  \`payment_status\` varchar(32) DEFAULT 'unpaid',
  \`razorpay_order_id\` varchar(128) DEFAULT NULL,
  \`razorpay_payment_id\` varchar(128) DEFAULT NULL,
  \`created_at\` text,
  \`updated_at\` text,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

DROP TABLE IF EXISTS \`admins\`;
CREATE TABLE \`admins\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`username\` varchar(50) NOT NULL UNIQUE,
  \`full_name\` varchar(120) DEFAULT NULL,
  \`email\` varchar(255) DEFAULT NULL,
  \`role\` varchar(32) DEFAULT 'super_admin',
  \`is_active\` int(11) DEFAULT 1,
  \`password_hash\` varchar(255) NOT NULL,
  \`last_login_at\` text,
  \`created_at\` text,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

DROP TABLE IF EXISTS \`customers\`;
CREATE TABLE \`customers\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`name\` varchar(120) NOT NULL,
  \`email\` varchar(255) NOT NULL UNIQUE,
  \`phone\` varchar(20) DEFAULT NULL,
  \`password_hash\` varchar(255) NOT NULL,
  \`created_at\` text,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

DROP TABLE IF EXISTS \`prescriptions\`;
CREATE TABLE \`prescriptions\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`customer_id\` int(11) NOT NULL,
  \`label\` varchar(100) DEFAULT 'My Prescription',
  \`od_sph\` varchar(16) DEFAULT NULL,
  \`od_cyl\` varchar(16) DEFAULT NULL,
  \`od_axis\` varchar(16) DEFAULT NULL,
  \`os_sph\` varchar(16) DEFAULT NULL,
  \`os_cyl\` varchar(16) DEFAULT NULL,
  \`os_axis\` varchar(16) DEFAULT NULL,
  \`pd\` varchar(16) DEFAULT NULL,
  \`notes\` text,
  \`file_path\` varchar(255) DEFAULT NULL,
  \`created_at\` text,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

DROP TABLE IF EXISTS \`wishlists\`;
CREATE TABLE \`wishlists\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`customer_id\` int(11) NOT NULL,
  \`product_id\` int(11) NOT NULL,
  \`created_at\` text,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uniq_cust_prod\` (\`customer_id\`, \`product_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

DROP TABLE IF EXISTS \`sales\`;
CREATE TABLE \`sales\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`invoice_number\` varchar(64) NOT NULL UNIQUE,
  \`customer_name\` varchar(120) NOT NULL,
  \`customer_phone\` varchar(20) DEFAULT NULL,
  \`items_json\` longtext NOT NULL,
  \`prescription_json\` text,
  \`subtotal\` decimal(10,2) NOT NULL DEFAULT 0,
  \`discount\` decimal(10,2) NOT NULL DEFAULT 0,
  \`total\` decimal(10,2) NOT NULL DEFAULT 0,
  \`charge_gst\` int(11) DEFAULT 1,
  \`gst_rate\` decimal(5,2) DEFAULT NULL,
  \`gst_amount\` decimal(10,2) DEFAULT 0,
  \`payment_method\` varchar(32) DEFAULT 'cash',
  \`notes\` text,
  \`created_by\` varchar(50) DEFAULT NULL,
  \`created_at\` text,
  \`updated_at\` text,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

function escapeSQL(str) {
  if (!str) return "";
  return String(str).replace(/[\0\x08\x09\x1a\n\r"'\\\%]/g, (char) => {
    switch (char) {
      case "\0": return "\\0";
      case "\x08": return "\\b";
      case "\x09": return "\\t";
      case "\x1a": return "\\z";
      case "\n": return "\\n";
      case "\r": return "\\r";
      case '"': return '\\"';
      case "'": return "\\'";
      case "\\": return "\\\\";
      case "%": return "\\%";
      default: return char;
    }
  });
}

function isTestRow(tableName, row) {
  if (tableName === "admins") {
    return /^(mgr_|test_super_|sess_admin_|gst_admin_)/.test(String(row.username || ""));
  }
  if (tableName === "customers") {
    return /^(cust_|order_|val_|inv_|rxchk_|priv_|sess_cust_)/.test(String(row.email || ""));
  }
  if (tableName === "orders") {
    return ["Test Customer", "Invoice Tester", "Val Tester", "Rx Checkout Customer"].includes(row.customer_name);
  }
  if (tableName === "sales") {
    return ["Walk-In POS Buyer", "Non-GST Buyer", "GST 12 Buyer", "Tax 18 Buyer"].includes(row.customer_name);
  }
  return false;
}

const exportTables = ["products", "admins", "customers", "orders", "prescriptions", "wishlists", "sales"];

(async () => {
  for (const tableName of exportTables) {
    const columns = await new Promise((resolve, reject) => {
      db.all(`PRAGMA table_info(${tableName})`, (err, cols) => (err ? reject(err) : resolve(cols || [])));
    });
    if (columns.length === 0) continue;

    const allRows = await new Promise((resolve, reject) => {
      db.all(`SELECT * FROM ${tableName}`, (err, rows) => (err ? reject(err) : resolve(rows || [])));
    });

    const rows = allRows.filter((r) => !isTestRow(tableName, r));
    console.log(`✅ ${tableName}: exported ${rows.length} rows (filtered ${allRows.length - rows.length} test rows)`);

    if (rows.length > 0) {
      sqlOutput += `\n-- Data for \`${tableName}\`\n`;
      const colNames = columns.map((c) => `\`${c.name}\``).join(", ");
      const valuesSql = rows
        .map((row) => {
          const vals = columns
            .map((col) => {
              const val = row[col.name];
              if (val === null || val === undefined) return "NULL";
              const upperType = String(col.type || "").toUpperCase();
              if (upperType.includes("INT") || upperType.includes("DECIMAL") || upperType.includes("REAL")) {
                return Number.isNaN(Number(val)) ? "NULL" : String(val);
              }
              return `'${escapeSQL(val)}'`;
            })
            .join(", ");
          return `(${vals})`;
        })
        .join(",\n");
      sqlOutput += `INSERT INTO \`${tableName}\` (${colNames}) VALUES\n${valuesSql};\n`;
    }
  }

  sqlOutput += `\nSET FOREIGN_KEY_CHECKS = 1;\n`;
  fs.writeFileSync(outputPath, sqlOutput, "utf8");
  console.log(`\n🎉 Exported complete MySQL dump to: ${outputPath} (${(sqlOutput.length / 1024).toFixed(2)} KB)`);
  db.close();
})();
