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

// CSP-safe, zero-eval, cross-file-safe obfuscation options
const OBFUSCATOR_OPTIONS = {
  compact: true,
  controlFlowFlattening: false,
  deadCodeInjection: false,
  debugProtection: false,
  disableConsoleOutput: false,
  identifierNamesGenerator: "hexadecimal",
  log: false,
  numbersToExpressions: true,
  renameGlobals: false,
  renameProperties: false,
  selfDefending: false,
  simplify: true,
  splitStrings: true,
  splitStringsChunkLength: 10,
  stringArray: true,
  stringArrayCallsTransform: true,
  stringArrayCallsTransformThreshold: 0.75,
  stringArrayEncoding: ["base64"],
  stringArrayIndexShift: true,
  stringArrayRotate: true,
  stringArrayShuffle: true,
  stringArrayWrappersCount: 1,
  stringArrayWrappersChainedCalls: true,
  stringArrayThreshold: 0.8,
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

async function run() {
  let totalSrcBytes = 0;
  let totalOutBytes = 0;

  // 1. Obfuscate public/js/*.js
  const jsSrcDir = path.join(srcDir, "js");
  for (const file of fs.readdirSync(jsSrcDir).filter((f) => f.endsWith(".js")).sort()) {
    const srcPath = path.join(jsSrcDir, file);
    const outPath = path.join(pubDir, "js", file);
    const raw = fs.readFileSync(srcPath, "utf8");
    const obf = obfuscateJsCode(raw, `public/js/${file}`);
    fs.writeFileSync(outPath, obf, "utf8");
    totalSrcBytes += raw.length;
    totalOutBytes += obf.length;
    console.log(`🔒 JS  public/js/${file}: ${(raw.length / 1024).toFixed(1)}KB -> ${(obf.length / 1024).toFixed(1)}KB`);
  }

  // 2. Minify public/css/*.css
  const cssSrcDir = path.join(srcDir, "css");
  for (const file of fs.readdirSync(cssSrcDir).filter((f) => f.endsWith(".css")).sort()) {
    const srcPath = path.join(cssSrcDir, file);
    const outPath = path.join(pubDir, "css", file);
    const raw = fs.readFileSync(srcPath, "utf8");
    const min = await minifyCssCode(raw, `public/css/${file}`);
    fs.writeFileSync(outPath, min, "utf8");
    totalSrcBytes += raw.length;
    totalOutBytes += min.length;
    console.log(`⚡ CSS public/css/${file}: ${(raw.length / 1024).toFixed(1)}KB -> ${(min.length / 1024).toFixed(1)}KB`);
  }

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

  // 4. Obfuscate inline <script> and minify inline <style> inside HTML files
  const htmlSrcDir = path.join(srcDir, "html");
  if (fs.existsSync(htmlSrcDir)) {
    for (const file of fs.readdirSync(htmlSrcDir).filter((f) => f.endsWith(".html")).sort()) {
      const rawHtml = fs.readFileSync(path.join(htmlSrcDir, file), "utf8");
      let outHtml = rawHtml;

      // Minify inline <style>...</style>
      const styleMatches = [...outHtml.matchAll(/<style>([\s\S]*?)<\/style>/gi)];
      for (const m of styleMatches) {
        const minStyle = await minifyCssCode(m[1], `${file}:style`);
        outHtml = outHtml.replace(m[0], `<style>${minStyle}</style>`);
      }

      // Obfuscate inline <script>...</script> (without attributes like src= or type="application/ld+json")
      const scriptMatches = [...outHtml.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
      for (const m of scriptMatches) {
        const obfInline = obfuscateJsCode(m[1], `${file}:inline-script`, true);
        outHtml = outHtml.replace(m[0], `<script>${obfInline}</script>`);
      }

      fs.writeFileSync(path.join(pubDir, file), outHtml, "utf8");
      console.log(`🛡️ HTML public/${file}: inline styles/scripts hardened`);
    }
  }

  console.log(
    `\n✅ Build complete: ${(totalSrcBytes / 1024).toFixed(1)}KB -> ${(totalOutBytes / 1024).toFixed(1)}KB across JS & CSS`
  );
}

run().catch((err) => {
  console.error("❌ Asset build failed:", err);
  process.exit(1);
});
