const env = require("./src/config/env");
const app = require("./src/app");
const db = require("./src/db");
const { runMigrations } = require("./src/db/migrations");

// Start listening immediately so PaaS/Passenger reverse proxies never return 503
const server = app.listen(env.PORT, () => {
  console.log(`[Server] Janta Optical Eye Care running on port ${env.PORT} (${env.NODE_ENV})`);
});

// Prevent upstream proxy 502s (Nginx/ALB/Cloudflare keep-alive race)
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

const mediaStore = require("./src/services/mediaStore");

// Run idempotent DB migrations in background without crashing the process
runMigrations()
  .then(() => mediaStore.syncDiskMedia())
  .catch((err) => {
    console.error("[DB] Startup migration warning (server still running):", err.message);
  });

process.on("unhandledRejection", (reason) => {
  console.error("[Process] Unhandled Rejection:", reason);
});

process.on("uncaughtException", (err) => {
  console.error("[Process] Uncaught Exception:", err);
  shutdown("uncaughtException");
});

async function shutdown(signal) {
  console.log(`[Server] Received ${signal}. Shutting down gracefully...`);
  server.close(async () => {
    await db.close();
    process.exit(0);
  });
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
