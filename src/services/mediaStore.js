const fs = require("fs");
const path = require("path");
const db = require("../db");
const { uploadDir, prescriptionDir, parseImageField } = require("../middleware/upload");

const MIME_BY_EXT = {
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".pdf": "application/pdf",
};

const PRODUCT_IMAGE_RE = /\.(webp|jpe?g|png)$/i;
const PRESCRIPTION_FILE_RE = /\.(jpe?g|png|pdf)$/i;

/**
 * Strip path segments and reject invalid filenames.
 * @param {string} filename
 * @returns {string}
 */
function sanitizeFilename(filename) {
  const base = path.basename(String(filename || "").trim());
  if (!base || base === "." || base === "..") return "";
  return base;
}

/**
 * Normalize media category to one of the two supported buckets.
 * @param {string} category
 * @returns {"product"|"prescription"}
 */
function normalizeCategory(category) {
  return category === "prescription" ? "prescription" : "product";
}

/**
 * Resolve storage directory for a media category.
 * @param {"product"|"prescription"} category
 * @returns {string}
 */
function getCategoryDir(category) {
  return normalizeCategory(category) === "prescription" ? prescriptionDir : uploadDir;
}

/**
 * Infer MIME type from file extension.
 * @param {string} filename
 * @param {string} [fallback]
 * @returns {string}
 */
function inferMimeType(filename, fallback = "application/octet-stream") {
  const ext = path.extname(sanitizeFilename(filename)).toLowerCase();
  return MIME_BY_EXT[ext] || fallback;
}

/**
 * Persist a binary buffer or disk file into the media_files table.
 * Survives ephemeral filesystem resets (e.g., PaaS / Hostinger Git redeploys).
 * @param {string} filename
 * @param {"product"|"prescription"} category
 * @param {Buffer|string} bufferOrPath
 * @param {string} [mimeType]
 * @returns {Promise<boolean>}
 */
async function saveMediaFile(filename, category, bufferOrPath, mimeType) {
  const safeName = sanitizeFilename(filename);
  if (!safeName) return false;

  let dataBuffer = null;
  if (Buffer.isBuffer(bufferOrPath)) {
    dataBuffer = bufferOrPath;
  } else if (typeof bufferOrPath === "string" && fs.existsSync(bufferOrPath)) {
    dataBuffer = await fs.promises.readFile(bufferOrPath);
  }
  if (!dataBuffer || dataBuffer.length === 0) return false;

  const resolvedCategory = normalizeCategory(category);
  const resolvedMime = mimeType || inferMimeType(safeName);
  const now = new Date().toISOString();

  if (db.isMysql) {
    await db.execute(
      `INSERT INTO media_files (category, filename, mime_type, data, size_bytes, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         mime_type = VALUES(mime_type),
         data = VALUES(data),
         size_bytes = VALUES(size_bytes),
         created_at = VALUES(created_at)`,
      [resolvedCategory, safeName, resolvedMime, dataBuffer, dataBuffer.length, now]
    );
  } else {
    await db.execute(
      `INSERT INTO media_files (category, filename, mime_type, data, size_bytes, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(category, filename) DO UPDATE SET
         mime_type = excluded.mime_type,
         data = excluded.data,
         size_bytes = excluded.size_bytes,
         created_at = excluded.created_at`,
      [resolvedCategory, safeName, resolvedMime, dataBuffer, dataBuffer.length, now]
    );
  }

  return true;
}

/**
 * Persist multer uploaded files into media_files.
 * @param {Array|object|null} files
 * @param {"product"|"prescription"} [category="product"]
 * @returns {Promise<number>}
 */
async function saveUploadedFiles(files, category = "product") {
  const list = Array.isArray(files) ? files : files ? [files] : [];
  let saved = 0;
  for (const file of list) {
    if (!file || !file.path) continue;
    const ok = await saveMediaFile(
      file.filename || path.basename(file.path),
      category,
      file.path,
      file.mimetype
    );
    if (ok) saved += 1;
  }
  return saved;
}

/**
 * Best-effort atomic restore of a DB-backed media file back onto local disk
 * so subsequent requests hit express.static / sendFile directly.
 * @param {"product"|"prescription"} category
 * @param {string} safeName
 * @param {Buffer} dataBuffer
 */
async function restoreFileToDisk(category, safeName, dataBuffer) {
  try {
    const dir = getCategoryDir(category);
    await fs.promises.mkdir(dir, { recursive: true });
    const targetPath = path.join(dir, safeName);
    if (fs.existsSync(targetPath)) return;

    const tmpPath = path.join(dir, `.restore-${process.pid}-${Date.now()}-${safeName}`);
    await fs.promises.writeFile(tmpPath, dataBuffer);
    await fs.promises.rename(tmpPath, targetPath);
  } catch (err) {
    console.warn(`[Media] Lazy disk restore skipped for ${safeName}:`, err.message);
  }
}

/**
 * Fetch a media asset from media_files and lazily rehydrate it onto local disk.
 * @param {string} filename
 * @param {"product"|"prescription"} [category="product"]
 * @returns {Promise<{filename: string, mimeType: string, data: Buffer, sizeBytes: number}|null>}
 */
async function getMediaFile(filename, category = "product") {
  const safeName = sanitizeFilename(filename);
  if (!safeName) return null;

  const resolvedCategory = normalizeCategory(category);
  const row = await db.getOne(
    "SELECT mime_type, data, size_bytes FROM media_files WHERE category = ? AND filename = ?",
    [resolvedCategory, safeName]
  );
  if (!row || !row.data) return null;

  const dataBuffer = Buffer.isBuffer(row.data) ? row.data : Buffer.from(row.data);
  if (dataBuffer.length === 0) return null;

  await restoreFileToDisk(resolvedCategory, safeName, dataBuffer);

  return {
    filename: safeName,
    mimeType: row.mime_type || inferMimeType(safeName),
    data: dataBuffer,
    sizeBytes: Number(row.size_bytes) || dataBuffer.length,
  };
}

/**
 * Write consistent binary media HTTP headers and body.
 * @param {import("express").Response} res
 * @param {{mimeType: string, data: Buffer}} media
 * @param {string} [cacheControl]
 */
function sendMediaResponse(res, media, cacheControl) {
  res.setHeader("Content-Type", media.mimeType);
  res.setHeader("Content-Length", String(media.data.length));
  if (cacheControl) {
    res.setHeader("Cache-Control", cacheControl);
  }
  res.send(media.data);
}

/**
 * Remove media entries from media_files when a product or old image batch is deleted.
 * @param {string[]|string} filenames
 * @param {"product"|"prescription"} [category="product"]
 * @returns {Promise<number>}
 */
async function deleteMediaFiles(filenames, category = "product") {
  const rawList = Array.isArray(filenames) ? filenames : [filenames];
  const names = [...new Set(rawList.map(sanitizeFilename).filter(Boolean))];
  if (names.length === 0) return 0;

  const resolvedCategory = normalizeCategory(category);
  const placeholders = names.map(() => "?").join(", ");
  const result = await db.execute(
    `DELETE FROM media_files WHERE category = ? AND filename IN (${placeholders})`,
    [resolvedCategory, ...names]
  );
  return result.changes || 0;
}

/**
 * Collect filenames matching a pattern across one or more candidate directories.
 * @param {string[]} dirs
 * @param {RegExp} pattern
 * @param {Set<string>} [exclude]
 * @returns {Map<string, string>} filename -> fullPath
 */
function indexDiskFiles(dirs, pattern, exclude = new Set()) {
  const found = new Map();
  for (const dir of [...new Set(dirs)]) {
    if (!dir || !fs.existsSync(dir)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.startsWith(".") || exclude.has(entry) || !pattern.test(entry)) continue;
      if (!found.has(entry)) {
        found.set(entry, path.join(dir, entry));
      }
    }
  }
  return found;
}

/**
 * Synchronize missing disk assets for a single media category into media_files.
 * @returns {Promise<number>} count of newly persisted files
 */
async function syncCategoryMedia({
  category,
  dirs,
  pattern,
  exclude,
  existingKeys,
  referencedNames,
}) {
  const diskFiles = indexDiskFiles(dirs, pattern, exclude);
  const targetNames = new Set(diskFiles.keys());
  for (const name of referencedNames) {
    const safe = sanitizeFilename(name);
    if (safe) targetNames.add(safe);
  }

  let synced = 0;
  for (const name of targetNames) {
    if (existingKeys.has(`${category}:${name}`)) continue;
    const filePath = diskFiles.get(name);
    if (!filePath) continue;
    try {
      if (await saveMediaFile(name, category, filePath)) {
        synced += 1;
      }
    } catch (err) {
      console.warn(`[Media] Sync skipped for ${category} ${name}:`, err.message);
    }
  }
  return synced;
}

/**
 * Backfill any product images or prescription files present on disk
 * that are not yet backed up in media_files.
 * Safe to invoke after startup migrations without blocking server readiness.
 */
async function syncDiskMedia() {
  const summary = { syncedProducts: 0, syncedPrescriptions: 0 };

  try {
    const existingRows = await db.query("SELECT category, filename FROM media_files");
    const existingKeys = new Set(existingRows.map((r) => `${r.category}:${r.filename}`));

    const publicProductsDir = path.join(process.cwd(), "public", "images", "products");
    const productRows = await db.query("SELECT img FROM products");
    const productRefs = productRows.flatMap((row) => parseImageField(row.img));

    summary.syncedProducts = await syncCategoryMedia({
      category: "product",
      dirs: [uploadDir, publicProductsDir],
      pattern: PRODUCT_IMAGE_RE,
      exclude: new Set(["favicon.ico"]),
      existingKeys,
      referencedNames: productRefs,
    });

    const rxOrderRows = await db.query(
      "SELECT prescription_file FROM orders WHERE prescription_file IS NOT NULL AND prescription_file != ''"
    );
    const rxRefs = rxOrderRows.map((row) => row.prescription_file);

    summary.syncedPrescriptions = await syncCategoryMedia({
      category: "prescription",
      dirs: [prescriptionDir],
      pattern: PRESCRIPTION_FILE_RE,
      exclude: new Set(),
      existingKeys,
      referencedNames: rxRefs,
    });

    if (summary.syncedProducts > 0 || summary.syncedPrescriptions > 0) {
      console.log(
        `[Media] Backfilled ${summary.syncedProducts} product images and ${summary.syncedPrescriptions} prescriptions to DB`
      );
    }
  } catch (err) {
    console.warn("[Media] Disk media sync skipped:", err.message);
  }

  return summary;
}

module.exports = {
  inferMimeType,
  saveMediaFile,
  saveUploadedFiles,
  getMediaFile,
  sendMediaResponse,
  deleteMediaFiles,
  syncDiskMedia,
};
