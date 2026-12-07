const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const JavaScriptObfuscator = require("javascript-obfuscator");
const postcss = require("postcss");
const cssnano = require("cssnano");

const rootDir = path.join(__dirname, "..");
const srcDir = path.join(rootDir, "client-src");
const pubDir = path.join(rootDir, "public");

if (!fs.existsSync(srcDir)) {
  console.error("❌ client-src/ directory not found. Cannot build assets cleanly.");
  process.exit(1);
}

// Lean, CSP-safe, zero-eval, cross-file-safe obfuscation options (keeps output unreadable without 3x AST bloat)
const OBFUSCATOR_OPTIONS = {
  compact: true,
  controlFlowFlattening: false,
  deadCodeInjection: false,
  debugProtection: false,
  disableConsoleOutput: false,
  identifierNamesGenerator: "hexadecimal",
  log: false,
  numbersToExpressions: false,
  renameGlobals: false,
  renameProperties: false,
  selfDefending: false,
  simplify: true,
  splitStrings: false,
  stringArray: true,
  stringArrayCallsTransform: false,
  stringArrayEncoding: ["base64"],
  stringArrayIndexShift: true,
  stringArrayRotate: true,
  stringArrayShuffle: true,
  stringArrayWrappersCount: 1,
  stringArrayWrappersChainedCalls: false,
  stringArrayThreshold: 0.75,
  target: "browser",
  transformObjectKeys: false,
  unicodeEscapeSequence: false,
};

const cssProcessor = postcss([
  cssnano({
    preset: [
      "default",
      {
        discardComments: { removeAll: true },
        reduceIdents: false,
        mergeIdents: false,
        zindex: false,
        calc: false,
      },
    ],
  }),
]);

function contentHash(str) {
  return crypto.createHash("md5").update(str).digest("hex").slice(0, 8);
}

function obfuscateJsCode(source, label, isInlineHtml = false) {
  const result = JavaScriptObfuscator.obfuscate(source, OBFUSCATOR_OPTIONS).getObfuscatedCode();
  if (/\beval\s*\(|new\s+Function\s*\(/.test(result)) {
    throw new Error(`Unsafe eval/Function generated in ${label}`);
  }
  if (isInlineHtml && /<\/script/i.test(result)) {
    throw new Error(`Unsafe </script sequence in inline script for ${label}`);
  }
  new vm.Script(result, { filename: label });
  return result;
}

async function minifyCssCode(source, label) {
  const out = await cssProcessor.process(source, { from: label, to: label });
  return out.css;
}

function stampAssetVersions(html, assetHashes) {
  return html.replace(
    /((?:href|src)=["'])\/?((?:css|js)\/[a-zA-Z0-9_.-]+)(?:\?v=[a-f0-9]+)?(["'])/g,
    (full, prefix, relPath, suffix) => {
      const hash = assetHashes[relPath];
      if (!hash) return full;
      const leadingSlash = full.includes(`="/${relPath}`) || full.includes(`='/${relPath}`) ? "/" : "";
      return `${prefix}${leadingSlash}${relPath}?v=${hash}${suffix}`;
    }
  );
}

async function run() {
  let totalSrcBytes = 0;
  let totalOutBytes = 0;
  const assetHashes = {};

  // 1. Obfuscate individual public/js/*.js
  const jsSrcDir = path.join(srcDir, "js");
  for (const file of fs.readdirSync(jsSrcDir).filter((f) => f.endsWith(".js")).sort()) {
    const srcPath = path.join(jsSrcDir, file);
    const outPath = path.join(pubDir, "js", file);
    const raw = fs.readFileSync(srcPath, "utf8");
    const obf = obfuscateJsCode(raw, `public/js/${file}`);
    fs.writeFileSync(outPath, obf, "utf8");
    assetHashes[`js/${file}`] = contentHash(obf);
    totalSrcBytes += raw.length;
    totalOutBytes += obf.length;
    console.log(`🔒 JS  public/js/${file}: ${(raw.length / 1024).toFixed(1)}KB -> ${(obf.length / 1024).toFixed(1)}KB`);
  }

  // 1b. Single bundled Storefront JS (media-fallback + customer-session + main) -> 1 deferred HTTP request
  const storefrontJsRaw = ["media-fallback.js", "customer-session.js", "main.js"]
    .map((f) => fs.readFileSync(path.join(jsSrcDir, f), "utf8"))
    .join("\n;\n");
  const storefrontJsObf = obfuscateJsCode(storefrontJsRaw, "public/js/storefront.min.js");
  fs.writeFileSync(path.join(pubDir, "js", "storefront.min.js"), storefrontJsObf, "utf8");
  assetHashes["js/storefront.min.js"] = contentHash(storefrontJsObf);
  console.log(
    `📦 JS  public/js/storefront.min.js: ${(storefrontJsRaw.length / 1024).toFixed(1)}KB -> ${(storefrontJsObf.length / 1024).toFixed(1)}KB`
  );

  // 2. Minify individual public/css/*.css
  const cssSrcDir = path.join(srcDir, "css");
  for (const file of fs.readdirSync(cssSrcDir).filter((f) => f.endsWith(".css")).sort()) {
    const srcPath = path.join(cssSrcDir, file);
    const outPath = path.join(pubDir, "css", file);
    const raw = fs.readFileSync(srcPath, "utf8");
    const min = await minifyCssCode(raw, `public/css/${file}`);
    fs.writeFileSync(outPath, min, "utf8");
    assetHashes[`css/${file}`] = contentHash(min);
    totalSrcBytes += raw.length;
    totalOutBytes += min.length;
    console.log(`⚡ CSS public/css/${file}: ${(raw.length / 1024).toFixed(1)}KB -> ${(min.length / 1024).toFixed(1)}KB`);
  }

  // 2b. Single combined Storefront CSS (style.css + home-enterprise.css) -> 1 HTTP request
  const homeCssRaw = ["style.css", "home-enterprise.css"]
    .map((f) => fs.readFileSync(path.join(cssSrcDir, f), "utf8"))
    .join("\n");
  const homeCssMin = await minifyCssCode(homeCssRaw, "public/css/home.min.css");
  fs.writeFileSync(path.join(pubDir, "css", "home.min.css"), homeCssMin, "utf8");
  assetHashes["css/home.min.css"] = contentHash(homeCssMin);
  console.log(
    `📦 CSS public/css/home.min.css: ${(homeCssRaw.length / 1024).toFixed(1)}KB -> ${(homeCssMin.length / 1024).toFixed(1)}KB`
  );

  // 3. Obfuscate & minify public/backup/v1-before-redesign assets so no readable backup leaks in public/
  const bkpSrcDir = path.join(srcDir, "backup", "v1-before-redesign");
  if (fs.existsSync(bkpSrcDir)) {
    const bkpJsRaw = fs.readFileSync(path.join(bkpSrcDir, "main.js"), "utf8");
    const bkpJsObf = obfuscateJsCode(bkpJsRaw, "public/backup/v1-before-redesign/main.js");
    fs.writeFileSync(path.join(pubDir, "backup", "v1-before-redesign", "main.js"), bkpJsObf, "utf8");

    const bkpCssRaw = fs.readFileSync(path.join(bkpSrcDir, "style.css"), "utf8");
    const bkpCssMin = await minifyCssCode(bkpCssRaw, "public/backup/v1-before-redesign/style.css");
    fs.writeFileSync(path.join(pubDir, "backup", "v1-before-redesign", "style.css"), bkpCssMin, "utf8");
    console.log("🔒 Backup assets obfuscated & minified");
  }

  // 4. Obfuscate inline <script>, minify inline <style>, and stamp cache-bust versions in client-src/html -> public/
  const htmlSrcDir = path.join(srcDir, "html");
  if (fs.existsSync(htmlSrcDir)) {
    for (const file of fs.readdirSync(htmlSrcDir).filter((f) => f.endsWith(".html")).sort()) {
      const rawHtml = fs.readFileSync(path.join(htmlSrcDir, file), "utf8");
      let outHtml = rawHtml;

      const styleMatches = [...outHtml.matchAll(/<style>([\s\S]*?)<\/style>/gi)];
      for (const m of styleMatches) {
        const minStyle = await minifyCssCode(m[1], `${file}:style`);
        outHtml = outHtml.replace(m[0], `<style>${minStyle}</style>`);
      }

      const scriptMatches = [...outHtml.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
      for (const m of scriptMatches) {
        const obfInline = obfuscateJsCode(m[1], `${file}:inline-script`, true);
        outHtml = outHtml.replace(m[0], `<script>${obfInline}</script>`);
      }

      outHtml = stampAssetVersions(outHtml, assetHashes);
      fs.writeFileSync(path.join(pubDir, file), outHtml, "utf8");
      console.log(`🛡️ HTML public/${file}: inline styles/scripts hardened & versioned`);
    }
  }

  // 4b. Also stamp ?v=<hash> cleanly on public/index.html & public/admin*.html CSS/JS tags
  for (const htmlFile of ["index.html", "admin.html", "admin-inventory.html", "admin-pos.html", "admin-sales.html", "admin-staff.html", "admin-security.html"]) {
    const p = path.join(pubDir, htmlFile);
    if (!fs.existsSync(p)) continue;
    const raw = fs.readFileSync(p, "utf8");
    const next = stampAssetVersions(raw, assetHashes);
    if (next !== raw) {
      fs.writeFileSync(p, next, "utf8");
      console.log(`🏷️ HTML public/${htmlFile}: asset cache-bust versions updated`);
    }
  }

  console.log(
    `\n✅ Build complete: ${(totalSrcBytes / 1024).toFixed(1)}KB -> ${(totalOutBytes / 1024).toFixed(1)}KB across individual JS & CSS`
  );
}

run().catch((err) => {
  console.error("❌ Asset build failed:", err);
  process.exit(1);
});
