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

  function getFilteredPosProducts() {
    return allProducts.filter((p) => {
      const catOk = posCategory === "all" || p.category === posCategory;
      if (!catOk) return false;
      if (!posSearchTerm) return true;
      return (
        p.name.toLowerCase().includes(posSearchTerm) ||
        String(p.sku || "").toLowerCase().includes(posSearchTerm) ||
        String(p.barcode || "").toLowerCase().includes(posSearchTerm) ||
        String(p.category || "").toLowerCase().includes(posSearchTerm) ||
        String(p.shape || "").toLowerCase().includes(posSearchTerm)
      );
    });
  }

  function renderPosGrid() {
    const container = document.getElementById("pos-product-grid");
    const countBadge = document.getElementById("pos-catalog-count");
    if (!container) return;

    const filtered = getFilteredPosProducts();
    if (countBadge) {
      countBadge.textContent = `${filtered.length} frame${filtered.length === 1 ? "" : "s"}`;
    }

    if (filtered.length === 0) {
      container.innerHTML =
        '<p style="padding:1.25rem;color:var(--text-muted);font-size:0.85rem;text-align:center;">No frames match your search or barcode.</p>';
      return;
    }

    container.innerHTML = `
      <table class="pos-catalog-table">
        <thead>
          <tr>
            <th>Frame / SKU / Barcode</th>
            <th>Stock</th>
            <th>GST</th>
            <th class="num">MRP</th>
            <th class="num">Action</th>
          </tr>
        </thead>
        <tbody>
          ${filtered
            .map((p) => {
              const stock = Number(p.stock ?? 0);
              const stockClass = stock <= 0 ? "out" : stock <= 5 ? "low" : "in";
              const stockText = stock > 0 ? `${stock} in stock` : "Out";
              const gstText =
                p.gst_rate !== null && p.gst_rate !== undefined && p.gst_rate !== ""
                  ? `${Number(p.gst_rate)}%`
                  : "Opt.";
              const subParts = [escapeHtml(p.sku || "")];
              if (p.barcode) subParts.push(`<i class="fa-solid fa-barcode"></i> ${escapeHtml(p.barcode)}`);
              if (p.category) subParts.push(escapeHtml(p.category));

              return `
                <tr class="pos-row ${stock <= 0 ? "pos-row-out" : ""}" data-pos-row="${Number(p.id)}">
                  <td class="pos-td-item">
                    <span class="pos-row-name">${escapeHtml(p.name)}</span>
                    <span class="pos-row-sub">${subParts.filter(Boolean).join(" • ")}</span>
                  </td>
                  <td class="pos-td-meta">
                    <span class="pos-stock-pill ${stockClass}">${stockText}</span>
                    <span class="pos-gst-pill pos-mobile-only-gst">GST ${gstText}</span>
                  </td>
                  <td class="pos-td-gst-col">
                    <span class="pos-gst-pill">${gstText}</span>
                  </td>
                  <td class="num pos-td-mrp">
                    <span class="pos-mrp-val">₹${Number(p.price).toLocaleString("en-IN")}</span>
                  </td>
                  <td class="num pos-td-action">
                    <button type="button" class="pos-row-add-btn" data-pos-add="${Number(p.id)}" ${stock <= 0 ? "disabled" : ""}>
                      <i class="fa-solid fa-plus"></i> Add
                    </button>
                  </td>
                </tr>
              `;
            })
            .join("")}
        </tbody>
      </table>
    `;
  }

  document.getElementById("pos-product-grid")?.addEventListener("click", (e) => {
    const addBtn = e.target.closest("[data-pos-add]");
    if (addBtn) {
      e.stopPropagation();
      addProductToPosBill(Number(addBtn.dataset.posAdd));
      return;
    }
    const row = e.target.closest("[data-pos-row]");
    if (row && !row.classList.contains("pos-row-out")) {
      addProductToPosBill(Number(row.dataset.posRow));
    }
  });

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
        gstRate:
          prod.gst_rate !== null && prod.gst_rate !== undefined && prod.gst_rate !== ""
            ? Number(prod.gst_rate)
            : null,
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
    const chargeGst = document.getElementById("pos-charge-gst")?.value !== "0";
    const fallbackGstRate = Number(document.getElementById("pos-gst-fallback-rate")?.value || 12);
    const fallbackSelect = document.getElementById("pos-gst-fallback-rate");
    if (fallbackSelect) fallbackSelect.disabled = !chargeGst;

    let subtotal = 0;
    let totalItems = 0;
    let hasUnconfiguredGst = false;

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
          if (item.gstRate === null || item.gstRate === undefined) hasUnconfiguredGst = true;
          const effectiveRate = item.gstRate !== null && item.gstRate !== undefined ? item.gstRate : chargeGst ? fallbackGstRate : 0;
          return `
            <div class="pos-item-row">
              <div style="flex:1;min-width:0;">
                <strong style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(item.name)} <small style="font-weight:500;color:var(--text-muted);">(${effectiveRate}% GST)</small></strong>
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
    const netBase = Math.max(0, subtotal - safeDisc);
    const ratio = subtotal > 0 ? netBase / subtotal : 1;

    let gstSum = 0;
    const distinctRates = new Set();
    for (const item of posCart) {
      const lens = LENS_PRICES[item.lensPackage] || LENS_PRICES.frame_only;
      const lineTotal = (item.framePrice + lens.price) * item.qty;
      const netLine = lineTotal * ratio;
      const rate =
        item.gstRate !== null && item.gstRate !== undefined
          ? Number(item.gstRate)
          : chargeGst
          ? fallbackGstRate
          : 0;
      if (rate > 0) {
        distinctRates.add(rate);
        gstSum += netLine * (rate / 100);
      }
    }

    const taxableValue = Math.round(netBase * 100) / 100;
    const totalGst = Math.round(gstSum * 100) / 100;
    const halfGst = Math.round((totalGst / 2) * 100) / 100;
    const total = Math.round((taxableValue + totalGst) * 100) / 100;

    let displayRate = 0;
    if (totalGst > 0) {
      displayRate =
        distinctRates.size === 1
          ? [...distinctRates][0]
          : taxableValue > 0
          ? Math.round((totalGst / taxableValue) * 100 * 10) / 10
          : fallbackGstRate;
    }

    const gstHint = document.getElementById("pos-gst-hint");
    if (gstHint) {
      gstHint.textContent =
        posCart.length > 0 && !hasUnconfiguredGst
          ? "(items use product GST)"
          : "(for items without GST)";
    }

    if (countEl) countEl.textContent = `${totalItems} item${totalItems === 1 ? "" : "s"}`;
    if (mobileTabCount) mobileTabCount.textContent = String(totalItems);
    if (stickyCount) stickyCount.textContent = `${totalItems} item${totalItems === 1 ? "" : "s"} in bill`;
    if (stickyTotal) stickyTotal.textContent = `₹${total.toLocaleString("en-IN")}`;
    const headerPayable = document.getElementById("pos-header-payable");
    if (headerPayable) headerPayable.textContent = `Payable: ₹${total.toLocaleString("en-IN")}`;

    document.getElementById("pos-subtotal").textContent = `₹${subtotal.toLocaleString("en-IN")}`;
    document.getElementById("pos-discount-display").textContent = `-₹${safeDisc.toLocaleString("en-IN")}`;
    document.getElementById("pos-taxable-label").textContent =
      displayRate > 0 ? "Taxable Value" : "Net Subtotal";
    document.getElementById("pos-cgst-label").textContent =
      displayRate > 0 ? `CGST (${displayRate / 2}%)` : "CGST (0%)";
    document.getElementById("pos-sgst-label").textContent =
      displayRate > 0 ? `SGST (${displayRate / 2}%)` : "SGST (0%)";
    document.getElementById("pos-grand-label").textContent =
      displayRate > 0 ? `Payable (Incl. ${displayRate}% GST)` : "Payable (No GST)";

    document.getElementById("pos-taxable").textContent = `₹${taxableValue.toLocaleString("en-IN")}`;
    document.getElementById("pos-cgst").textContent = `₹${halfGst.toLocaleString("en-IN")}`;
    document.getElementById("pos-sgst").textContent = `₹${halfGst.toLocaleString("en-IN")}`;
    document.getElementById("pos-total").textContent = `₹${total.toLocaleString("en-IN")}`;

    updateStickyBar();
  }

  const posSearchInput = document.getElementById("pos-search-input");
  posSearchInput?.addEventListener("input", (e) => {
    posSearchTerm = e.target.value.trim().toLowerCase();
    renderPosGrid();
  });

  // Barcode scanner sends characters + Enter: match exact barcode/SKU (or single filtered match) and add cleanly
  posSearchInput?.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const raw = posSearchInput.value.trim();
    const code = raw.toLowerCase();
    if (!code) return;

    const exactMatch = allProducts.find(
      (p) =>
        (p.barcode && String(p.barcode).trim().toLowerCase() === code) ||
        (p.sku && String(p.sku).trim().toLowerCase() === code)
    );

    if (exactMatch) {
      if (Number(exactMatch.stock ?? 0) <= 0) {
        showToast(`${exactMatch.name} is out of stock`, "error");
      } else {
        addProductToPosBill(Number(exactMatch.id));
        showToast(`Scanned: ${exactMatch.name}`);
      }
      posSearchInput.value = "";
      posSearchTerm = "";
      renderPosGrid();
      posSearchInput.focus();
      return;
    }

    const matches = getFilteredPosProducts();
    if (matches.length === 1) {
      const only = matches[0];
      if (Number(only.stock ?? 0) <= 0) {
        showToast(`${only.name} is out of stock`, "error");
      } else {
        addProductToPosBill(Number(only.id));
        showToast(`Added: ${only.name}`);
      }
      posSearchInput.value = "";
      posSearchTerm = "";
      renderPosGrid();
      posSearchInput.focus();
    } else if (matches.length === 0) {
      showToast(`No frame found for "${raw}"`, "error");
      posSearchInput.select();
    } else {
      showToast(`${matches.length} frames match — tap + Add or scan exact barcode`, "error");
    }
  });

  if (window.innerWidth > 768) {
    posSearchInput?.focus();
  }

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

  document.getElementById("pos-gst-pills")?.addEventListener("click", (e) => {
    const pill = e.target.closest("[data-pos-gst]");
    if (!pill) return;
    document.getElementById("pos-charge-gst").value = pill.dataset.posGst;
    document.querySelectorAll("[data-pos-gst]").forEach((p) => p.classList.toggle("active", p === pill));
    renderPosCart();
  });

  document.getElementById("pos-gst-fallback-rate")?.addEventListener("change", renderPosCart);

  document.getElementById("pos-rx-toggle")?.addEventListener("click", () => {
    document.getElementById("pos-rx-panel")?.classList.toggle("hidden");
  });

  function resetBillControls() {
    document.getElementById("pos-payment").value = "cash";
    document.querySelectorAll("[data-pos-pay]").forEach((p) => p.classList.toggle("active", p.dataset.posPay === "cash"));
    document.getElementById("pos-charge-gst").value = "1";
    document.querySelectorAll("[data-pos-gst]").forEach((p) => p.classList.toggle("active", p.dataset.posGst === "1"));
    const fb = document.getElementById("pos-gst-fallback-rate");
    if (fb) fb.value = "12";
  }

  document.getElementById("pos-clear-bill")?.addEventListener("click", () => {
    posCart = [];
    document.getElementById("pos-billing-form")?.reset();
    resetBillControls();
    renderPosCart();
  });

  document.getElementById("pos-discount")?.addEventListener("input", renderPosCart);

  document.getElementById("pos-billing-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (posCart.length === 0) {
      showToast("Add at least one frame to the bill", "error");
      return;
    }

    const rxOd = document.getElementById("pos-od")?.value.trim() || "";
    const rxOs = document.getElementById("pos-os")?.value.trim() || "";
    const rxNotes = document.getElementById("pos-rx-notes")?.value.trim() || "";
    const hasRx = Boolean(rxOd || rxOs || rxNotes);

    const payload = {
      customerName: document.getElementById("pos-cust-name").value.trim(),
      customerPhone: document.getElementById("pos-cust-phone").value.trim(),
      paymentMethod: document.getElementById("pos-payment").value,
      chargeGst: document.getElementById("pos-charge-gst")?.value !== "0",
      fallbackGstRate: Number(document.getElementById("pos-gst-fallback-rate")?.value || 12),
      discount: Number(document.getElementById("pos-discount").value || 0),
      notes: document.getElementById("pos-notes").value.trim(),
      ...(hasRx
        ? {
            prescription: {
              od_sph: rxOd,
              os_sph: rxOs,
              ...(rxNotes ? { notes: rxNotes } : {}),
            },
          }
        : {}),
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

      showToast(`Invoice ${data.invoiceNumber} created!`);
      posCart = [];
      e.target.reset();
      resetBillControls();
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
