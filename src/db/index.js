const path = require("path");
const fs = require("fs");
const env = require("../config/env");

const isMysql = Boolean(env.DB.HOST);

let pool = null;
let sqliteDb = null;

function initDb() {
  if (isMysql) {
    const mysql = require("mysql2/promise");
    pool = mysql.createPool({
      host: env.DB.HOST,
      port: env.DB.PORT,
      user: env.DB.USER,
      password: env.DB.PASSWORD,
      database: env.DB.NAME,
      waitForConnections: true,
      connectionLimit: parseInt(process.env.DB_POOL_SIZE || "15", 10),
      maxIdle: 10,
      idleTimeout: 60000,
      queueLimit: 0,
      connectTimeout: 10000,
      enableKeepAlive: true,
      keepAliveInitialDelay: 10000,
      charset: "utf8mb4",
    });
    console.log("[DB] MySQL connection pool initialized");
  } else {
    const sqlite3 = require("sqlite3").verbose();
    const dbPath = env.DB.SQLITE_PATH || path.join(process.cwd(), "data", "products.db");
    const dataDir = path.dirname(dbPath);
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
    sqliteDb = new sqlite3.Database(dbPath, (err) => {
      if (err) {
        console.error("[DB] SQLite connection error:", err);
      } else {
        sqliteDb.configure("busyTimeout", 5000);
        sqliteDb.run("PRAGMA journal_mode = WAL;");
        sqliteDb.run("PRAGMA synchronous = NORMAL;");
        sqliteDb.run("PRAGMA foreign_keys = ON;");
        console.log("[DB] Connected to SQLite (WAL mode)");
      }
    });
  }
}

initDb();

function runOnConn(conn, isExec = false) {
  return async (sql, params = []) => {
    if (isMysql) {
      const [res] = params.length === 0 ? await conn.query(sql) : await conn.execute(sql, params);
      if (isExec) {
        return { insertId: res.insertId, affectedRows: res.affectedRows };
      }
      return res;
    }
    if (isExec) {
      return new Promise((resolve, reject) => {
        sqliteDb.run(sql, params, function (err) {
          if (err) reject(err);
          else resolve({ insertId: this.lastID, affectedRows: this.changes });
        });
      });
    }
    return new Promise((resolve, reject) => {
      sqliteDb.all(sql, params, (err, rows) => {
        if (err) reject(err);
        else resolve(rows || []);
      });
    });
  };
}

async function query(sql, params = []) {
  return runOnConn(pool, false)(sql, params);
}

async function getOne(sql, params = []) {
  const rows = await query(sql, params);
  return rows[0] || null;
}

async function execute(sql, params = []) {
  return runOnConn(pool, true)(sql, params);
}

// Serialize SQLite transactions cleanly to avoid interleaved BEGIN/COMMIT conflicts
let sqliteTxChain = Promise.resolve();

async function withTransaction(fn) {
  if (isMysql) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const tx = {
        query: runOnConn(conn, false),
        getOne: async (sql, params = []) => {
          const rows = await runOnConn(conn, false)(sql, params);
          return rows[0] || null;
        },
        execute: runOnConn(conn, true),
      };
      const result = await fn(tx);
      await conn.commit();
      return result;
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      conn.release();
    }
  }

  const runTx = async () => {
    await execute("BEGIN IMMEDIATE");
    try {
      const tx = { query, getOne, execute };
      const result = await fn(tx);
      await execute("COMMIT");
      return result;
    } catch (err) {
      await execute("ROLLBACK").catch(() => {});
      throw err;
    }
  };

  const p = sqliteTxChain.then(runTx, runTx);
  sqliteTxChain = p.catch(() => {});
  return p;
}

async function healthCheck() {
  try {
    await query("SELECT 1 AS ok");
    return { status: "up", engine: isMysql ? "mysql" : "sqlite" };
  } catch (err) {
    return { status: "down", engine: isMysql ? "mysql" : "sqlite", error: err.message };
  }
}

async function close() {
  if (isMysql && pool) {
    await pool.end();
  } else if (sqliteDb) {
    await new Promise((resolve) => sqliteDb.close(resolve));
  }
}

module.exports = {
  isMysql,
  query,
  getOne,
  execute,
  withTransaction,
  healthCheck,
  close,
};
