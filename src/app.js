const express = require("express");
const path = require("path");
const env = require("./config/env");
const {
  helmetMiddleware,
  corsMiddleware,
  compressionMiddleware,
  apiLimiter,
} = require("./middleware/security");
const apiRoutes = require("./routes/api");
const { notFoundHandler, errorHandler } = require("./middleware/errorHandler");
const { requestLogger } = require("./middleware/logger");
const db = require("./db");

const app = express();

// Trust reverse proxy (Hostinger / Nginx / Cloudflare) for accurate rate-limiting IP & secure cookies
app.set("trust proxy", 1);
app.disable("x-powered-by");

// Global security, logging & performance middleware
app.use(requestLogger);
app.use(helmetMiddleware);
app.use(corsMiddleware);
app.use(compressionMiddleware);
app.use(express.json({
  limit: "1mb",
  verify: (req, _res, buf) => {
    req.rawBody = buf;
  },
}));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

// Dynamic SEO Sitemap for live products
app.get("/sitemap-products.xml", async (req, res) => {
  try {
    const products = await db.query(
      "SELECT id, slug, created_at FROM products WHERE is_active IS NULL OR is_active = 1 ORDER BY id DESC"
    );
    const baseUrl = `${req.protocol}://${req.get("host")}`;
    const urls = products
      .map((p) => {
        const loc = `${baseUrl}/product.html?slug=${encodeURIComponent(p.slug || p.id)}`;
        const lastmod = p.created_at ? String(p.created_at).slice(0, 10) : new Date().toISOString().slice(0, 10);
        return `  <url>\n    <loc>${loc}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.8</priority>\n  </url>`;
      })
      .join("\n");

    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>`);
  } catch (err) {
    res.status(500).send("Unable to generate sitemap");
  }
});

// Healthz probe outside rate limit
app.get("/healthz", async (req, res) => {
  const dbStatus = await db.healthCheck();
  res.status(dbStatus.status === "up" ? 200 : 503).json({ status: dbStatus.status });
});

// Static assets with smart caching
if (env.UPLOAD_DIR) {
  app.use(
    "/images/products",
    express.static(env.UPLOAD_DIR, {
      maxAge: "30d",
      immutable: true,
      etag: true,
    })
  );
}
app.use(
  express.static(path.join(process.cwd(), "public"), {
    maxAge: "1d",
    etag: true,
    setHeaders: (res, filePath) => {
      if (filePath.endsWith(".html")) {
        res.setHeader("Cache-Control", "no-cache");
      } else if (
        /[/\\]images[/\\]products[/\\][0-9a-f-]{36}\.(webp|jpe?g|png)$/i.test(filePath) ||
        (res.req?.query?.v && /\.(css|js|webp|jpe?g|png|svg|ico)$/i.test(filePath))
      ) {
        res.setHeader("Cache-Control", "public, max-age=2592000, immutable");
      } else if (/\.(webp|jpe?g|png|svg|ico)$/i.test(filePath)) {
        res.setHeader("Cache-Control", "public, max-age=604800");
      }
    },
  })
);

// DB-backed product media fallback (survives ephemeral filesystem resets on PaaS)
const mediaStore = require("./services/mediaStore");
app.get("/images/products/:filename", async (req, res, next) => {
  try {
    const media = await mediaStore.getMediaFile(req.params.filename, "product");
    if (!media) return next();
    mediaStore.sendMediaResponse(res, media, "public, max-age=2592000, immutable");
  } catch (err) {
    next(err);
  }
});

// API Routes
app.use("/api", apiLimiter, apiRoutes);

// Error Handling
app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
