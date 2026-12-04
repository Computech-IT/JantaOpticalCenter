document.addEventListener("DOMContentLoaded", async () => {
  const LENS_PACKAGES = {
    frame_only: { label: "Frame Only (Demo Lenses)", price: 0 },
    single_vision: { label: "Single Vision Anti-Glare", price: 600 },
    blue_cut: { label: "Blue-Cut Computer Protection", price: 1100 },
    progressive: { label: "Progressive Multifocal", price: 2400 },
  };

  const root = document.getElementById("pdpRoot");
  const breadcrumb = document.getElementById("pdpBreadcrumb");
  const params = new URLSearchParams(window.location.search);
  const slugOrId = params.get("slug") || params.get("id");

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showToast(msg) {
    const c = document.getElementById("toasts");
    if (!c) return;
    const t = document.createElement("div");
    t.className = "toast";
    t.textContent = msg;
    c.appendChild(t);
    setTimeout(() => t.remove(), 3000);
  }

  if (!slugOrId) {
    root.innerHTML = '<p>No product specified. <a href="/" class="btn btn-primary">Back to Shop</a></p>';
    return;
  }

  try {
    const res = await fetch(`/api/products/${encodeURIComponent(slugOrId)}`);
    if (!res.ok) throw new Error("Product not found");
    const product = await res.json();

    document.title = `${product.name} | Janta Optical Eye Care`;
    if (breadcrumb) breadcrumb.textContent = product.name;

    const resolveImg = (img) =>
      window.JocMedia
        ? window.JocMedia.resolveProductImg(img)
        : img
        ? `/images/products/${encodeURIComponent(img)}`
        : "";
    const imgs = Array.isArray(product.images) ? product.images : [];
    const firstImg = resolveImg(imgs[0] || "");
    const fallbackAvatar = window.JocMedia
      ? window.JocMedia.avatarHtml("lg")
      : '<div class="no-img-placeholder" style="height:360px;display:flex;align-items:center;justify-content:center;">👓</div>';
    let selectedLens = "frame_only";
    let wished = false;
    try {
      const wArr = JSON.parse(localStorage.getItem("jantaWishlist") || "[]");
      wished = Array.isArray(wArr) && wArr.map(Number).includes(Number(product.id));
    } catch {}

    root.innerHTML = `
      <div class="pdp-gallery">
        <div class="pdp-main-wrap ${firstImg ? "joc-is-loading" : "joc-has-fallback"}" data-joc-media="lg">
          ${
            firstImg
              ? `<img id="pdpMainImg" class="pdp-main-img" src="${escapeHtml(firstImg)}" alt="${escapeHtml(product.name)}" data-joc-img="lg" decoding="async">`
              : fallbackAvatar
          }
        </div>
        ${
          imgs.length > 1
            ? `<div class="pdp-thumbs">
                ${imgs
                  .map(
                    (img, i) =>
                      `<img src="${escapeHtml(resolveImg(img))}" class="pdp-thumb ${i === 0 ? "active" : ""}" data-joc-thumb data-src="${escapeHtml(resolveImg(img))}" alt="Angle ${i + 1}" decoding="async" loading="lazy">`
                  )
                  .join("")}
              </div>`
            : ""
        }
      </div>

      <div class="pdp-info">
        <div class="modal-meta-badges">
          <span class="meta-pill">${escapeHtml(product.category || "Eyeglasses")}</span>
          <span class="meta-pill">${escapeHtml(product.shape || "Wayfarer")}</span>
          <span class="meta-pill">${escapeHtml(product.gender || "Unisex")}</span>
        </div>
        <h1>${escapeHtml(product.name)}</h1>
        <p style="color:var(--text-muted);line-height:1.7;">${escapeHtml(product.description || "Precision-crafted optical frame designed for all-day comfort.")}</p>
        <div class="pdp-price" id="pdpPrice">₹${Number(product.price).toLocaleString("en-IN")}</div>

        <div class="pdp-fit-strip">
          <div><span>Frame Size</span><strong>${escapeHtml(product.frame_size || "Medium")}</strong></div>
          <div><span>Material</span><strong>${escapeHtml(product.frame_material || "Acetate")}</strong></div>
          <div><span>Dimensions</span><strong>52-18-140 mm</strong></div>
        </div>

        <h4 style="font-size:13px;text-transform:uppercase;letter-spacing:0.6px;">1. Choose Lens Package</h4>
        <div class="pdp-lens-cards" id="pdpLensCards">
          ${Object.entries(LENS_PACKAGES)
            .map(
              ([key, pkg]) => `
            <label class="lens-option ${key === "frame_only" ? "selected" : ""}" data-lens="${key}">
              <span><input type="radio" name="lensPkg" value="${key}" ${key === "frame_only" ? "checked" : ""}> ${escapeHtml(pkg.label)}</span>
              <strong>${pkg.price === 0 ? "Included" : `+₹${pkg.price.toLocaleString("en-IN")}`}</strong>
            </label>
          `
            )
            .join("")}
        </div>

        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <button type="button" id="pdpAddToCart" class="btn btn-primary" style="flex:1;" ${product.stock <= 0 ? "disabled" : ""}>
            ${product.stock <= 0 ? "Out of Stock" : "Add to Cart"}
          </button>
          <button type="button" id="pdpWishlistBtn" class="btn-wish-pdp ${wished ? "active" : ""}">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
            <span>${wished ? "Saved" : "Wishlist"}</span>
          </button>
        </div>

        <div class="pdp-trust-grid">
          <div class="pdp-trust-item">🛡️ <span>1-Year Frame Warranty</span></div>
          <div class="pdp-trust-item">🚚 <span>Free Shipping ₹999+</span></div>
          <div class="pdp-trust-item">👓 <span>Prescription Ready</span></div>
          <div class="pdp-trust-item">🔧 <span>Free Store Adjustments</span></div>
        </div>

        <table class="pdp-specs">
          <tr><td>SKU</td><td><strong>${escapeHtml(product.sku)}</strong></td></tr>
          <tr><td>Availability</td><td>${product.stock > 0 ? `In Stock (${product.stock} units)` : "Out of Stock"}</td></tr>
        </table>
      </div>
    `;
    window.JocMedia?.hydrate(root);

    document.getElementById("pdpWishlistBtn")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      let arr = [];
      try { arr = JSON.parse(localStorage.getItem("jantaWishlist") || "[]").map(Number); } catch {}
      const id = Number(product.id);
      const isAdding = !arr.includes(id);
      arr = isAdding ? [...arr, id] : arr.filter((x) => x !== id);
      localStorage.setItem("jantaWishlist", JSON.stringify(arr));
      btn.classList.toggle("active", isAdding);
      btn.querySelector("span").textContent = isAdding ? "Saved" : "Wishlist";
      showToast(isAdding ? "Saved to Wishlist" : "Removed from Wishlist");
      try {
        await fetch(`/api/customers/wishlist/${id}`, {
          method: isAdding ? "POST" : "DELETE",
          credentials: "same-origin",
        });
      } catch {}
    });

    root.querySelectorAll(".pdp-thumb").forEach((thumb) => {
      thumb.addEventListener("click", () => {
        const main = document.getElementById("pdpMainImg");
        if (main) {
          if (window.JocMedia) window.JocMedia.swapMainImg(main, thumb.dataset.src);
          else main.src = thumb.dataset.src;
        }
        root.querySelectorAll(".pdp-thumb").forEach((t) => t.classList.remove("active"));
        thumb.classList.add("active");
      });
    });

    root.querySelectorAll("input[name='lensPkg']").forEach((radio) => {
      radio.addEventListener("change", () => {
        selectedLens = radio.value;
        root.querySelectorAll(".lens-option").forEach((el) => {
          el.classList.toggle("selected", el.dataset.lens === selectedLens);
        });
        const total = Number(product.price) + (LENS_PACKAGES[selectedLens]?.price || 0);
        document.getElementById("pdpPrice").textContent = `₹${total.toLocaleString("en-IN")}`;
      });
    });

    document.getElementById("pdpAddToCart")?.addEventListener("click", () => {
      let cart = [];
      try {
        cart = JSON.parse(localStorage.getItem("jantaCart") || "[]");
      } catch {}
      const existing = cart.find(
        (i) => Number(i.id) === Number(product.id) && i.lensPackage === selectedLens
      );
      if (existing) {
        existing.qty += 1;
      } else {
        cart.push({
          id: Number(product.id),
          name: product.name,
          framePrice: Number(product.price),
          lensPackage: selectedLens,
          qty: 1,
          image: product.images?.[0] || "",
        });
      }
      localStorage.setItem("jantaCart", JSON.stringify(cart));
      showToast("Added to cart! Returning to cart...");
      setTimeout(() => {
        window.location.href = "/#collection";
      }, 900);
    });
  } catch {
    root.innerHTML = '<p>Eyewear not found. <a href="/" class="btn btn-primary">Return Home</a></p>';
  }
});
