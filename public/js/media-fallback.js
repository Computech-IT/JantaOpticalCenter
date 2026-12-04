/**
 * Shared Product Image Loader, Shimmer Skeleton & Eyewear Avatar Fallback
 * Replaces missing or 404 product images with a refined optical silhouette instead of broken image icons.
 */
(function (global) {
  function resolveProductImg(img) {
    if (!img || typeof img !== "string") return "";
    const trimmed = img.trim();
    if (!trimmed) return "";
    if (
      trimmed.startsWith("http://") ||
      trimmed.startsWith("https://") ||
      trimmed.startsWith("data:") ||
      trimmed.startsWith("blob:")
    ) {
      return trimmed;
    }
    if (trimmed.startsWith("/images/")) return trimmed;
    if (trimmed.startsWith("images/")) return `/${trimmed}`;
    return `/images/products/${encodeURIComponent(trimmed)}`;
  }

  function escapeAttr(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/'/g, "&#39;");
  }

  function avatarHtml(size = "md") {
    const safeSize = ["sm", "md", "lg"].includes(size) ? size : "md";
    return `
      <div class="joc-media-avatar joc-avatar-${safeSize}" aria-hidden="true">
        <svg class="joc-avatar-svg" viewBox="0 0 88 38" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M5 17H13.5M74.5 17H83" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" opacity="0.55"/>
          <rect x="13.5" y="7.5" width="25.5" height="21" rx="8.5" stroke="currentColor" stroke-width="2.2"/>
          <rect x="49" y="7.5" width="25.5" height="21" rx="8.5" stroke="currentColor" stroke-width="2.2"/>
          <path d="M39 15.5C41 12.2 47 12.2 49 15.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
          <path d="M19 13L24 18M54.5 13L59.5 18" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity="0.45"/>
        </svg>
      </div>
    `;
  }

  function renderImgHtml(rawImg, options = {}) {
    const src = resolveProductImg(rawImg);
    const size = options.size || "md";
    if (!src) return avatarHtml(size);

    const idAttr = options.id ? ` id="${escapeAttr(options.id)}"` : "";
    const clsAttr = options.imgClass ? ` class="${escapeAttr(options.imgClass)}"` : "";
    const altAttr = ` alt="${escapeAttr(options.alt || "")}"`;
    const loadAttr = options.eager ? "" : ' loading="lazy"';
    const extraAttrs = options.attrs ? ` ${options.attrs}` : "";

    return `<img${idAttr}${clsAttr} src="${escapeAttr(src)}"${altAttr} data-joc-img="${escapeAttr(size)}" decoding="async"${loadAttr}${extraAttrs}>`;
  }

  function markLoaded(img) {
    if (!(img instanceof HTMLImageElement)) return;
    if (img.hasAttribute("data-joc-thumb")) {
      img.style.display = "";
      img.classList.add("joc-img-ready");
      return;
    }
    const wrap = img.closest("[data-joc-media]");
    if (wrap) {
      wrap.classList.remove("joc-is-loading", "joc-has-fallback");
      wrap.querySelectorAll(":scope > .joc-media-avatar").forEach((el) => el.remove());
    }
    img.classList.remove("joc-img-hidden");
    img.classList.add("joc-img-ready");
  }

  function markFailed(img) {
    if (!(img instanceof HTMLImageElement)) return;
    if (img.hasAttribute("data-joc-thumb")) {
      img.style.display = "none";
      const strip = img.closest(".product-thumbnails, .pdp-thumbs, .slideshow-indicators");
      if (strip) {
        const visibleThumbs = Array.from(strip.querySelectorAll("img[data-joc-thumb]")).filter(
          (t) => t.style.display !== "none"
        );
        if (visibleThumbs.length === 0) strip.style.display = "none";
      }
      return;
    }

    const size = img.getAttribute("data-joc-img") || "md";
    const wrap = img.closest("[data-joc-media]");
    img.classList.add("joc-img-hidden");
    img.classList.remove("joc-img-ready");

    if (wrap) {
      wrap.classList.remove("joc-is-loading");
      wrap.classList.add("joc-has-fallback");
      if (!wrap.querySelector(":scope > .joc-media-avatar")) {
        wrap.insertAdjacentHTML("beforeend", avatarHtml(wrap.getAttribute("data-joc-media") || size));
      }
    }
  }

  function checkImgState(img) {
    if (!(img instanceof HTMLImageElement)) return;
    const rawSrc = img.getAttribute("src");
    if (!rawSrc || !rawSrc.trim()) {
      markFailed(img);
      return;
    }
    if (img.complete) {
      if (img.naturalWidth > 0) markLoaded(img);
      else markFailed(img);
    }
  }

  function hydrate(root = document) {
    if (!root || typeof root.querySelectorAll !== "function") return;
    root.querySelectorAll("img[data-joc-img], img[data-joc-thumb]").forEach(checkImgState);
  }

  function swapMainImg(mainImg, nextSrc) {
    if (!(mainImg instanceof HTMLImageElement) || !nextSrc) return;
    const wrap = mainImg.closest("[data-joc-media]");
    if (wrap) {
      wrap.classList.remove("joc-has-fallback");
      wrap.classList.add("joc-is-loading");
      wrap.querySelectorAll(":scope > .joc-media-avatar").forEach((el) => el.remove());
    }
    mainImg.classList.remove("joc-img-hidden", "joc-img-ready");
    mainImg.src = nextSrc;
    checkImgState(mainImg);
  }

  document.addEventListener(
    "load",
    (e) => {
      const target = e.target;
      if (target instanceof HTMLImageElement && (target.hasAttribute("data-joc-img") || target.hasAttribute("data-joc-thumb"))) {
        markLoaded(target);
      }
    },
    true
  );

  document.addEventListener(
    "error",
    (e) => {
      const target = e.target;
      if (target instanceof HTMLImageElement && (target.hasAttribute("data-joc-img") || target.hasAttribute("data-joc-thumb"))) {
        markFailed(target);
      }
    },
    true
  );

  let rafScheduled = false;
  function scheduleHydrate() {
    if (rafScheduled) return;
    rafScheduled = true;
    global.requestAnimationFrame(() => {
      rafScheduled = false;
      hydrate(document);
    });
  }

  if (document.body) {
    new MutationObserver(scheduleHydrate).observe(document.body, { childList: true, subtree: true });
    hydrate(document);
  } else {
    document.addEventListener("DOMContentLoaded", () => {
      if (document.body) {
        new MutationObserver(scheduleHydrate).observe(document.body, { childList: true, subtree: true });
      }
      hydrate(document);
    });
  }

  function canvasToBlob(canvas, mime, quality) {
    return new Promise((resolve) => {
      try {
        canvas.toBlob((blob) => resolve(blob || null), mime, quality);
      } catch {
        resolve(null);
      }
    });
  }

  async function decodeSourceImage(file) {
    if (typeof global.createImageBitmap === "function") {
      try {
        const bitmap = await global.createImageBitmap(file);
        return {
          width: bitmap.width,
          height: bitmap.height,
          draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
          cleanup: () => {
            if (typeof bitmap.close === "function") bitmap.close();
          },
        };
      } catch {
        // Fallback to ObjectURL Image decoding
      }
    }
    return new Promise((resolve, reject) => {
      const objUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        resolve({
          width: img.naturalWidth || img.width,
          height: img.naturalHeight || img.height,
          draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
          cleanup: () => URL.revokeObjectURL(objUrl),
        });
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        reject(new Error(`Unable to read "${file.name || "image"}". Try JPG, PNG, or WebP.`));
      };
      img.src = objUrl;
    });
  }

  async function compressImage(file, options = {}) {
    const maxDim = options.maxDim || 1000;
    const targetMaxBytes = options.targetMaxBytes || 120 * 1024;
    const preferWebp = options.preferWebp !== false;

    const src = await decodeSourceImage(file);
    try {
      let width = src.width || maxDim;
      let height = src.height || maxDim;
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.max(1, Math.round((height * maxDim) / width));
          width = maxDim;
        } else {
          width = Math.max(1, Math.round((width * maxDim) / height));
          height = maxDim;
        }
      }

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      src.draw(ctx, width, height);

      let outMime = preferWebp ? "image/webp" : "image/jpeg";
      let blob = await canvasToBlob(canvas, outMime, 0.82);
      if (outMime === "image/webp" && (!blob || blob.type !== "image/webp")) {
        outMime = "image/jpeg";
        ctx.globalCompositeOperation = "destination-over";
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
        ctx.globalCompositeOperation = "source-over";
        blob = await canvasToBlob(canvas, outMime, 0.82);
      }

      for (const q of [0.72, 0.62, 0.52]) {
        if (!blob || blob.size <= targetMaxBytes) break;
        const nextBlob = await canvasToBlob(canvas, outMime, q);
        if (nextBlob && (nextBlob.type === outMime || outMime === "image/jpeg")) {
          blob = nextBlob;
        }
      }

      if (!blob) {
        throw new Error(`Compression failed for "${file.name || "image"}".`);
      }

      const ext = outMime === "image/webp" ? ".webp" : ".jpg";
      const baseName = String(file.name || "frame").replace(/\.[^/.]+$/, "");
      return new File([blob], `${baseName}${ext}`, {
        type: outMime,
        lastModified: Date.now(),
      });
    } finally {
      src.cleanup();
    }
  }

  async function processImageBatch(files, options = {}) {
    const maxTotal = options.maxTotal || 4;
    const existingCount = options.existingCount || 0;
    const onProgress = typeof options.onProgress === "function" ? options.onProgress : null;
    const list = Array.from(files || []);

    if (list.length === 0) return [];
    if (existingCount + list.length > maxTotal) {
      throw new Error(`Maximum ${maxTotal} images allowed per product.`);
    }

    const validImageExts = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;
    for (const f of list) {
      const hasImageMime = f.type && f.type.startsWith("image/");
      const hasImageExt = validImageExts.test(f.name || "");
      if (!hasImageMime && !hasImageExt) {
        throw new Error(`"${f.name || "File"}" is not a supported image (use JPG, PNG, or WebP).`);
      }
    }

    const compressedBatch = [];
    for (let i = 0; i < list.length; i++) {
      if (onProgress) onProgress(i + 1, list.length);
      const compressed = await compressImage(list[i], {
        maxDim: options.maxDim || 1000,
        targetMaxBytes: options.targetMaxBytes || 120 * 1024,
      });
      compressedBatch.push(compressed);
    }
    return compressedBatch;
  }

  global.JocMedia = {
    resolveProductImg,
    avatarHtml,
    renderImgHtml,
    hydrate,
    swapMainImg,
    compressImage,
    processImageBatch,
  };
})(window);
