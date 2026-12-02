document.addEventListener("DOMContentLoaded", async () => {
  const { initPage, apiFetch, escapeHtml, showToast } = window.AdminShell;
  const user = await initPage({ activePage: "pos" });
  if (!user) return;

  const LENS_PRICES = {
    frame_only: { label: "Frame Only", price: 0 },
    zero_power: { label: "Zero Power / Anti-Glare", price: 399 },
    single_vision: { label: "Single Vision", price: 699 },
    blue_cut: { label: "Blue-Cut Digital", price: 999 },
    progressive: { label: "Bifocal / Progressive", price: 1899 },
  };

  let allProducts = [];
  let posCart = [];
  let posCategory = "all";
  let posSearchTerm = "";

  const enterpriseGrid = document.getElementById("pos-enterprise-grid");
  const mobileTabBtns = document.querySelectorAll(".pos-mobile-tab-btn");
  const stickyBar = document.getElementById("pos-mobile-sticky-bar");

  function switchMobilePosView(view) {
    if (!enterpriseGrid) return;
    enterpriseGrid.classList.toggle("mobile-view-catalog", view === "catalog");
    enterpriseGrid.classList.toggle("mobile-view-bill", view === "bill");
    mobileTabBtns.forEach((b) => b.classList.toggle("active", b.dataset.posView === view));
    updateStickyBar();
  }

  function updateStickyBar() {
    if (!stickyBar) return;
    const isBillView = enterpriseGrid?.classList.contains("mobile-view-bill");
    const totalItems = posCart.reduce((s, i) => s + i.qty, 0);
    if (isBillView || totalItems === 0) {
      stickyBar.classList.add("hidden");
    } else {
      stickyBar.classList.remove("hidden");
    }
  }

  mobileTabBtns.forEach((btn) => {
    btn.addEventListener("click", () => switchMobilePosView(btn.dataset.posView));
  });

  document.getElementById("pos-sticky-review-btn")?.addEventListener("click", () => {
    switchMobilePosView("bill");
  });

  async function loadProducts() {
    try {
      const res = await fetch("/api/products");
      const data = await res.json();
      allProducts = Array.isArray(data) ? data : [];
      renderPosGrid();
    } catch {
      showToast("Failed to load frames catalog", "error");
    }
  }

  function renderPosGrid() {
    const grid = document.getElementById("pos-product-grid");
    if (!grid) return;

    const filtered = allProducts.filter((p) => {
      const catOk = posCategory === "all" || p.category === posCategory;
      const qOk =
        !posSearchTerm ||
        p.name.toLowerCase().includes(posSearchTerm) ||
        String(p.sku || "").toLowerCase().includes(posSearchTerm);
      return catOk && qOk;
    });

    if (filtered.length === 0) {
      grid.innerHTML = '<p style="grid-column:1/-1;color:var(--text-muted);font-size:0.85rem;">No frames match your search.</p>';
      return;
    }

    grid.innerHTML = filtered
      .map((p) => {
        const img = p.images?.[0] ? `/images/products/${encodeURIComponent(p.images[0])}` : "";
        const stock = Number(p.stock ?? 0);
        return `
          <button type="button" class="pos-card" data-pos-add="${Number(p.id)}" ${stock <= 0 ? "disabled" : ""}>
            <div class="pos-card-img">
              ${img ? `<img src="${img}" alt="${escapeHtml(p.name)}">` : '<i class="fa-solid fa-glasses" style="font-size:1.8rem;color:#94a3b8;"></i>'}
            </div>
            <div class="pos-card-body">
              <div class="pos-card-meta">
                <span>${escapeHtml(p.sku || "")}</span>
                <span style="color:${stock <= 5 ? "#f59e0b" : "#10b981"};font-weight:600;">${stock > 0 ? `${stock} left` : "Out"}</span>
              </div>
              <strong>${escapeHtml(p.name)}</strong>
              <span class="pos-card-price">₹${Number(p.price).toLocaleString("en-IN")}</span>
            </div>
          </button>
        `;
      })
      .join("");

    grid.querySelectorAll("[data-pos-add]").forEach((card) => {
      card.addEventListener("click", () => addProductToPosBill(Number(card.dataset.posAdd)));
    });
  }

  function addProductToPosBill(prodId) {
    const prod = allProducts.find((p) => Number(p.id) === prodId);
    if (!prod || Number(prod.stock ?? 0) <= 0) return;

    const existing = posCart.find((i) => Number(i.productId) === prodId && i.lensPackage === "frame_only");
    if (existing) {
      existing.qty += 1;
    } else {
      posCart.push({
        productId: prod.id,
        name: prod.name,
        framePrice: Number(prod.price),
        lensPackage: "frame_only",
        qty: 1,
      });
    }
    showToast(`Added ${prod.name}`);
    renderPosCart();
  }

  function renderPosCart() {
    const listEl = document.getElementById("pos-items-list");
    const countEl = document.getElementById("pos-bill-count");
    const mobileTabCount = document.getElementById("pos-mobile-tab-count");
    const stickyCount = document.getElementById("pos-sticky-count");
    const stickyTotal = document.getElementById("pos-sticky-total");

    const discount = Math.max(0, Number(document.getElementById("pos-discount")?.value || 0));
    let subtotal = 0;
    let totalItems = 0;

    if (posCart.length === 0) {
      if (listEl) listEl.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem;text-align:center;padding:1.25rem 0;">Tap any frame to add it to the bill.</p>';
    } else if (listEl) {
      listEl.innerHTML = posCart
        .map((item, idx) => {
          const lens = LENS_PRICES[item.lensPackage] || LENS_PRICES.frame_only;
          const unit = item.framePrice + lens.price;
          const line = unit * item.qty;
          subtotal += line;
          totalItems += item.qty;
          return `
            <div class="pos-item-row">
              <div style="flex:1;min-width:0;">
                <strong style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(item.name)}</strong>
                <div class="pos-item-controls">
                  <button type="button" class="pos-qty-btn" data-pos-qty="${idx}" data-delta="-1">−</button>
                  <span style="font-weight:700;min-width:16px;text-align:center;">${item.qty}</span>
                  <button type="button" class="pos-qty-btn" data-pos-qty="${idx}" data-delta="1">+</button>
                  <select class="pos-item-lens" data-pos-lens="${idx}">
                    ${Object.entries(LENS_PRICES)
                      .map(([k, v]) => `<option value="${k}" ${item.lensPackage === k ? "selected" : ""}>${escapeHtml(v.label)}</option>`)
                      .join("")}
                  </select>
                </div>
              </div>
              <div style="display:flex;align-items:center;gap:8px;">
                <strong>₹${line.toLocaleString("en-IN")}</strong>
                <button type="button" data-pos-remove="${idx}" style="color:#f87171;background:none;border:none;cursor:pointer;font-weight:700;">✕</button>
              </div>
            </div>
          `;
        })
        .join("");

      listEl.querySelectorAll("[data-pos-qty]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = Number(btn.dataset.posQty);
          const delta = Number(btn.dataset.delta);
          posCart[idx].qty += delta;
          if (posCart[idx].qty <= 0) posCart.splice(idx, 1);
          renderPosCart();
        });
      });

      listEl.querySelectorAll("[data-pos-lens]").forEach((sel) => {
        sel.addEventListener("change", (e) => {
          posCart[Number(sel.dataset.posLens)].lensPackage = e.target.value;
          renderPosCart();
        });
      });

      listEl.querySelectorAll("[data-pos-remove]").forEach((btn) => {
        btn.addEventListener("click", () => {
          posCart.splice(Number(btn.dataset.posRemove), 1);
          renderPosCart();
        });
      });
    }

    const safeDisc = Math.min(subtotal, discount);
    const total = Math.max(0, subtotal - safeDisc);
    const taxableValue = Math.round((total / 1.12) * 100) / 100;
    const totalGst = Math.round((total - taxableValue) * 100) / 100;
    const halfGst = Math.round((totalGst / 2) * 100) / 100;

    if (countEl) countEl.textContent = `${totalItems} item${totalItems === 1 ? "" : "s"}`;
    if (mobileTabCount) mobileTabCount.textContent = String(totalItems);
    if (stickyCount) stickyCount.textContent = `${totalItems} item${totalItems === 1 ? "" : "s"} in bill`;
    if (stickyTotal) stickyTotal.textContent = `₹${total.toLocaleString("en-IN")}`;

    document.getElementById("pos-subtotal").textContent = `₹${subtotal.toLocaleString("en-IN")}`;
    document.getElementById("pos-discount-display").textContent = `-₹${safeDisc.toLocaleString("en-IN")}`;
    document.getElementById("pos-taxable").textContent = `₹${taxableValue.toLocaleString("en-IN")}`;
    document.getElementById("pos-cgst").textContent = `₹${halfGst.toLocaleString("en-IN")}`;
    document.getElementById("pos-sgst").textContent = `₹${halfGst.toLocaleString("en-IN")}`;
    document.getElementById("pos-total").textContent = `₹${total.toLocaleString("en-IN")}`;

    updateStickyBar();
  }

  document.getElementById("pos-search-input")?.addEventListener("input", (e) => {
    posSearchTerm = e.target.value.trim().toLowerCase();
    renderPosGrid();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && document.activeElement?.tagName !== "INPUT" && document.activeElement?.tagName !== "TEXTAREA") {
      e.preventDefault();
      document.getElementById("pos-search-input")?.focus();
    }
  });

  document.getElementById("pos-cat-pills")?.addEventListener("click", (e) => {
    const pill = e.target.closest("[data-pos-cat]");
    if (!pill) return;
    posCategory = pill.dataset.posCat;
    document.querySelectorAll(".pos-cat-pill").forEach((p) => p.classList.toggle("active", p === pill));
    renderPosGrid();
  });

  document.getElementById("pos-pay-pills")?.addEventListener("click", (e) => {
    const pill = e.target.closest("[data-pos-pay]");
    if (!pill) return;
    document.getElementById("pos-payment").value = pill.dataset.posPay;
    document.querySelectorAll(".pos-pay-pill").forEach((p) => p.classList.toggle("active", p === pill));
  });

  document.getElementById("pos-rx-toggle")?.addEventListener("click", () => {
    document.getElementById("pos-rx-panel")?.classList.toggle("hidden");
  });

  document.getElementById("pos-clear-bill")?.addEventListener("click", () => {
    posCart = [];
    document.getElementById("pos-billing-form")?.reset();
    document.getElementById("pos-payment").value = "cash";
    document.querySelectorAll(".pos-pay-pill").forEach((p) => p.classList.toggle("active", p.dataset.posPay === "cash"));
    renderPosCart();
  });

  document.getElementById("pos-discount")?.addEventListener("input", renderPosCart);

  document.getElementById("pos-billing-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (posCart.length === 0) {
      showToast("Add at least one frame to the bill", "error");
      return;
    }

    const payload = {
      customerName: document.getElementById("pos-cust-name").value.trim(),
      customerPhone: document.getElementById("pos-cust-phone").value.trim(),
      paymentMethod: document.getElementById("pos-payment").value,
      discount: Number(document.getElementById("pos-discount").value || 0),
      notes: document.getElementById("pos-notes").value.trim(),
      prescription: {
        od_sph: document.getElementById("pos-od").value.trim(),
        os_sph: document.getElementById("pos-os").value.trim(),
      },
      items: posCart.map((i) => ({
        productId: i.productId,
        name: i.name,
        unitPrice: i.framePrice,
        lensPackage: i.lensPackage,
        qty: i.qty,
      })),
    };

    const btn = document.getElementById("pos-charge-btn");
    btn.disabled = true;

    try {
      const res = await apiFetch("/api/admin/sales", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || "Failed to generate bill", "error");
        return;
      }

      showToast(`GST Invoice ${data.invoiceNumber} created!`);
      posCart = [];
      e.target.reset();
      document.getElementById("pos-payment").value = "cash";
      document.querySelectorAll(".pos-pay-pill").forEach((p) => p.classList.toggle("active", p.dataset.posPay === "cash"));
      renderPosCart();
      switchMobilePosView("catalog");
      await loadProducts();

      window.open(`/invoice.html?invoiceNumber=${encodeURIComponent(data.invoiceNumber)}`, "_blank");
    } catch {
      showToast("Server error generating GST bill", "error");
    } finally {
      btn.disabled = false;
    }
  });

  await loadProducts();
  renderPosCart();
});
