document.addEventListener("DOMContentLoaded", async () => {
  const { initPage, apiFetch, escapeHtml, showToast, showAdminConfirm } = window.AdminShell;
  const user = await initPage({ activePage: "inventory" });
  if (!user) return;

  let allProducts = [];
  let selectedFiles = [];
  let activeBatchPromise = null;
  let batchHadError = false;
  let isSavingProduct = false;
  let modalGeneration = 0;

  const productGrid = document.getElementById("products-grid");
  const productModal = document.getElementById("product-modal");
  const productForm = document.getElementById("product-form");
  const openAddBtn = document.getElementById("open-add-modal-btn");
  const closeModalBtns = document.querySelectorAll(".close-modal");
  const saveProductBtn = document.getElementById("save-product-btn");

  const productId = document.getElementById("product-id");
  const productName = document.getElementById("product-name");
  const productPrice = document.getElementById("product-price");
  const productDesc = document.getElementById("product-desc");
  const productCategory = document.getElementById("product-category");
  const productShape = document.getElementById("product-shape");
  const productGender = document.getElementById("product-gender");
  const productStock = document.getElementById("product-stock");
  const productGstRate = document.getElementById("product-gst-rate");
  const productBarcode = document.getElementById("product-barcode");

  const uploadZone = document.getElementById("upload-zone");
  const imageInput = document.getElementById("product-images-input");
  const imagePreview = document.getElementById("image-preview-container");

  const searchInput = document.getElementById("inv-search-input");
  const categoryFilter = document.getElementById("inv-category-filter");
  const stockFilter = document.getElementById("inv-stock-filter");

  // Support deep link ?stock=low
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get("stock") && stockFilter) {
    stockFilter.value = urlParams.get("stock");
  }

  function updateInventoryKpis(products) {
    const totalSkus = products.length;
    let totalUnits = 0;
    let lowCount = 0;
    let outCount = 0;
    let totalValue = 0;

    for (const p of products) {
      const stk = Number(p.stock ?? 0);
      totalUnits += stk;
      totalValue += stk * Number(p.price || 0);
      if (stk <= 0) outCount += 1;
      else if (stk <= 5) lowCount += 1;
    }

    document.getElementById("inv-kpi-skus").textContent = String(totalSkus);
    document.getElementById("inv-kpi-units").textContent = totalUnits.toLocaleString("en-IN");
    document.getElementById("inv-kpi-low").textContent = String(lowCount);
    document.getElementById("inv-kpi-out").textContent = String(outCount);
    document.getElementById("inv-kpi-value").textContent = `₹${totalValue.toLocaleString("en-IN")}`;
  }

  function getFilteredProducts() {
    const q = (searchInput?.value || "").trim().toLowerCase();
    const cat = categoryFilter?.value || "all";
    const stkMode = stockFilter?.value || "all";

    return allProducts.filter((p) => {
      const matchQ =
        !q ||
        p.name.toLowerCase().includes(q) ||
        String(p.sku || "").toLowerCase().includes(q) ||
        String(p.barcode || "").toLowerCase().includes(q) ||
        String(p.category || "").toLowerCase().includes(q);
      const matchCat = cat === "all" || p.category === cat;
      const stk = Number(p.stock ?? 0);
      const matchStk =
        stkMode === "all" ||
        (stkMode === "in" && stk > 5) ||
        (stkMode === "low" && stk > 0 && stk <= 5) ||
        (stkMode === "out" && stk <= 0);
      return matchQ && matchCat && matchStk;
    });
  }

  async function loadProducts() {
    if (!productGrid) return;
    productGrid.innerHTML = "<p style='color:var(--text-muted);'>Loading inventory...</p>";
    try {
      const res = await fetch("/api/products");
      const data = await res.json();
      allProducts = Array.isArray(data) ? data : [];
      updateInventoryKpis(allProducts);
      renderProducts(getFilteredProducts());
    } catch {
      showToast("Failed to load inventory", "error");
    }
  }

  function renderProducts(products) {
    if (!products.length) {
      productGrid.innerHTML = "<p style='color:var(--text-muted);grid-column:1/-1;'>No products match your filter.</p>";
      return;
    }

    productGrid.innerHTML = products
      .map((p) => {
        const imageUrl = window.JocMedia
          ? window.JocMedia.resolveProductImg(p.images?.[0])
          : p.images?.[0]
          ? `/images/products/${encodeURIComponent(p.images[0])}`
          : "";
        const avatar = window.JocMedia
          ? window.JocMedia.avatarHtml("md")
          : '<i class="fa-solid fa-glasses" style="font-size: 2.2rem; color: #6366f1;"></i>';
        const stk = Number(p.stock ?? 0);
        const badgeClass = stk <= 0 ? "out-stock" : stk <= 5 ? "low-stock" : "in-stock";
        const badgeText = stk <= 0 ? "Out of Stock" : stk <= 5 ? `Low: ${stk}` : `In Stock: ${stk}`;
        const gstLabel =
          p.gst_rate !== null && p.gst_rate !== undefined && p.gst_rate !== ""
            ? `GST ${Number(p.gst_rate)}%`
            : "GST: Billing Opt.";
        const barcodeTag = p.barcode ? ` • <i class="fa-solid fa-barcode"></i> ${escapeHtml(p.barcode)}` : "";

        return `
          <div class="inv-card">
            <div class="inv-card-img ${imageUrl ? "joc-is-loading" : "joc-has-fallback"}" data-joc-media="md">
              ${imageUrl ? `<img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(p.name)}" data-joc-img="md" decoding="async" loading="lazy" />` : avatar}
            </div>
            <div class="inv-card-body">
              <div class="inv-card-top">
                <span>${escapeHtml(p.sku || "")}${barcodeTag} • ${escapeHtml(p.category || "eyeglasses")} • <strong style="color:var(--primary-color);">${gstLabel}</strong></span>
                <span class="stock-badge ${badgeClass}">${badgeText}</span>
              </div>
              <h4 class="inv-card-title">${escapeHtml(p.name)}</h4>
              <div class="inv-card-price-row">
                <span class="inv-card-price">₹${Number(p.price).toLocaleString("en-IN")}</span>
                <div class="stock-stepper" title="Quick Stock Adjust">
                  <button type="button" class="stock-step-btn" data-stock-id="${Number(p.id)}" data-delta="-1">−</button>
                  <span style="font-size:0.78rem;font-weight:700;min-width:18px;text-align:center;">${stk}</span>
                  <button type="button" class="stock-step-btn" data-stock-id="${Number(p.id)}" data-delta="1">+</button>
                </div>
              </div>
              <div class="inv-card-actions">
                <button type="button" class="inv-btn-edit" data-edit-id="${Number(p.id)}"><i class="fa-solid fa-pen"></i> Edit</button>
                <button type="button" class="inv-btn-del" data-delete-id="${Number(p.id)}"><i class="fa-solid fa-trash"></i></button>
              </div>
            </div>
          </div>
        `;
      })
      .join("");
  }

  async function quickAdjustStock(id, delta) {
    const p = allProducts.find((item) => Number(item.id) === id);
    if (!p) return;
    const nextStock = Math.max(0, Number(p.stock ?? 0) + delta);
    if (nextStock === Number(p.stock ?? 0)) return;

    const formData = new FormData();
    formData.append("name", p.name);
    formData.append("price", String(p.price));
    formData.append("description", p.description || "");
    formData.append("category", p.category || "eyeglasses");
    formData.append("shape", p.shape || "wayfarer");
    formData.append("gender", p.gender || "unisex");
    formData.append("stock", String(nextStock));
    formData.append("barcode", p.barcode || "");
    if (p.gst_rate !== null && p.gst_rate !== undefined && p.gst_rate !== "") {
      formData.append("gst_rate", String(p.gst_rate));
    }

    try {
      const res = await apiFetch(`/api/admin/products/${id}`, {
        method: "PUT",
        body: formData,
      });
      if (res.ok) {
        p.stock = nextStock;
        updateInventoryKpis(allProducts);
        renderProducts(getFilteredProducts());
        showToast(`${p.name}: Stock updated to ${nextStock}`);
      } else {
        const d = await res.json();
        showToast(d.error || "Stock update failed", "error");
      }
    } catch {
      showToast("Error updating stock", "error");
    }
  }

  productGrid?.addEventListener("click", (e) => {
    const stepBtn = e.target.closest("[data-stock-id]");
    if (stepBtn) return quickAdjustStock(Number(stepBtn.dataset.stockId), Number(stepBtn.dataset.delta));
    const editBtn = e.target.closest("[data-edit-id]");
    if (editBtn) return editProduct(Number(editBtn.dataset.editId));
    const delBtn = e.target.closest("[data-delete-id]");
    if (delBtn) return deleteProduct(Number(delBtn.dataset.deleteId));
  });

  [searchInput, categoryFilter, stockFilter].forEach((el) => {
    el?.addEventListener("input", () => renderProducts(getFilteredProducts()));
    el?.addEventListener("change", () => renderProducts(getFilteredProducts()));
  });

  function setUploadLocked(locked, label = "Save Product") {
    if (saveProductBtn) {
      saveProductBtn.disabled = locked;
      saveProductBtn.textContent = label;
    }
    if (uploadZone) {
      uploadZone.style.pointerEvents = locked ? "none" : "";
      uploadZone.style.opacity = locked ? "0.65" : "";
    }
  }

  // Modal Controls
  openAddBtn?.addEventListener("click", () => {
    modalGeneration += 1;
    activeBatchPromise = null;
    batchHadError = false;
    isSavingProduct = false;
    setUploadLocked(false, "Save Product");
    productForm.reset();
    productId.value = "";
    if (productStock) productStock.value = "25";
    if (productGstRate) productGstRate.value = "";
    if (productBarcode) productBarcode.value = "";
    selectedFiles = [];
    imageInput.value = "";
    renderPreview([]);
    document.getElementById("modal-title").textContent = "Add New Product";
    productModal.classList.remove("hidden");
    productModal.classList.add("active");
  });

  closeModalBtns.forEach((btn) =>
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      if (isSavingProduct) return;
      modalGeneration += 1;
      activeBatchPromise = null;
      batchHadError = false;
      setUploadLocked(false, "Save Product");
      productModal.classList.remove("active");
      productModal.classList.add("hidden");
    })
  );

  uploadZone?.addEventListener("click", (e) => {
    e.preventDefault();
    if (activeBatchPromise || isSavingProduct) return;
    imageInput.click();
  });

  productBarcode?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") e.preventDefault();
  });

  imageInput?.addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    imageInput.value = "";
    if (files.length === 0) return;

    const currentGen = modalGeneration;
    batchHadError = false;
    setUploadLocked(true, `Optimizing 1/${files.length}...`);

    activeBatchPromise = (async () => {
      try {
        const batch = await window.JocMedia.processImageBatch(files, {
          existingCount: selectedFiles.length,
          maxTotal: 4,
          maxDim: 1000,
          targetMaxBytes: 120 * 1024,
          onProgress: (idx, total) => {
            if (currentGen === modalGeneration && saveProductBtn) {
              saveProductBtn.textContent = `Optimizing ${idx}/${total}...`;
            }
          },
        });
        if (currentGen !== modalGeneration) return;
        selectedFiles.push(...batch);
        renderPreview();
        showToast(`${batch.length} image${batch.length === 1 ? "" : "s"} ready for upload`);
      } catch (err) {
        if (currentGen !== modalGeneration) return;
        batchHadError = true;
        showToast(err.message || "Failed to optimize images. Batch not added.", "error");
      } finally {
        if (currentGen === modalGeneration) {
          activeBatchPromise = null;
          setUploadLocked(false, "Save Product");
        }
      }
    })();

    await activeBatchPromise;
  });

  function renderPreview(existingImages = null) {
    imagePreview.innerHTML = "";
    if (selectedFiles.length === 0 && Array.isArray(existingImages) && existingImages.length > 0) {
      const note = document.createElement("p");
      note.style.cssText = "grid-column:1/-1;font-size:0.74rem;color:var(--text-muted);margin:0 0 6px;";
      note.textContent = `Keeping ${existingImages.length} saved image(s) unless you upload replacements:`;
      imagePreview.appendChild(note);
      existingImages.forEach((imgFile) => {
        const div = document.createElement("div");
        div.className = "preview-item";
        div.style.cssText = "display:flex;flex-direction:column;align-items:center;justify-content:center;background:var(--surface-elevated);border-radius:8px;padding:6px;";
        const thumb = document.createElement("img");
        thumb.src = window.JocMedia.resolveProductImg(imgFile);
        thumb.alt = "";
        thumb.style.cssText = "width:100%;height:56px;object-fit:contain;border-radius:6px;";
        div.appendChild(thumb);
        imagePreview.appendChild(div);
      });
      return;
    }
    selectedFiles.forEach((file, index) => {
      const div = document.createElement("div");
      div.className = "preview-item";
      div.style.cssText = "display:flex;flex-direction:column;align-items:center;justify-content:center;background:var(--surface-elevated);border-radius:8px;position:relative;padding:6px;gap:4px;";
      const thumbUrl = URL.createObjectURL(file);
      const thumb = document.createElement("img");
      thumb.src = thumbUrl;
      thumb.alt = "";
      thumb.style.cssText = "width:100%;height:54px;object-fit:contain;border-radius:6px;";
      thumb.onload = () => URL.revokeObjectURL(thumbUrl);
      const sizeEl = document.createElement("span");
      sizeEl.textContent = `${Math.max(1, Math.round(file.size / 1024))} KB`;
      sizeEl.style.cssText = "font-size:0.68rem;color:var(--text-muted);";
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "remove-img";
      removeBtn.textContent = "×";
      removeBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        selectedFiles.splice(index, 1);
        renderPreview();
      });
      div.appendChild(thumb);
      div.appendChild(sizeEl);
      div.appendChild(removeBtn);
      imagePreview.appendChild(div);
    });
  }

  productForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (isSavingProduct) return;

    if (activeBatchPromise) {
      await activeBatchPromise;
      if (batchHadError) {
        showToast("Please fix or re-select the failed image(s) before saving.", "error");
        return;
      }
    }

    isSavingProduct = true;
    setUploadLocked(
      true,
      selectedFiles.length > 0 ? `Uploading ${selectedFiles.length} image${selectedFiles.length === 1 ? "" : "s"}...` : "Saving..."
    );

    const formData = new FormData();
    formData.append("name", productName.value.trim());
    formData.append("price", productPrice.value);
    formData.append("description", productDesc.value.trim());
    formData.append("category", productCategory?.value || "eyeglasses");
    formData.append("shape", productShape?.value || "wayfarer");
    formData.append("gender", productGender?.value || "unisex");
    formData.append("stock", productStock?.value || "25");
    formData.append("barcode", productBarcode?.value.trim() || "");
    formData.append("gst_rate", productGstRate?.value ?? "");
    formData.append("expectedImageCount", String(selectedFiles.length));
    selectedFiles.forEach((file) => formData.append("images", file));

    const id = productId.value;
    const url = id ? `/api/admin/products/${id}` : "/api/admin/products";
    const method = id ? "PUT" : "POST";

    try {
      const res = await apiFetch(url, { method, body: formData });
      const data = await res.json();
      if (res.ok) {
        showToast(id ? "Product updated!" : "Product added!");
        productModal.classList.remove("active");
        productModal.classList.add("hidden");
        loadProducts();
      } else {
        showToast(data.error || "Error saving product", "error");
      }
    } catch {
      showToast("Upload failed. Product was not saved so no images were left out.", "error");
    } finally {
      isSavingProduct = false;
      setUploadLocked(false, "Save Product");
    }
  });

  function editProduct(id) {
    const p = allProducts.find((item) => Number(item.id) === id);
    if (!p) return;

    modalGeneration += 1;
    activeBatchPromise = null;
    batchHadError = false;
    isSavingProduct = false;
    setUploadLocked(false, "Save Product");

    productId.value = p.id;
    productName.value = p.name;
    productPrice.value = p.price;
    productDesc.value = p.description || "";
    if (productCategory) productCategory.value = p.category || "eyeglasses";
    if (productShape) productShape.value = p.shape || "wayfarer";
    if (productGender) productGender.value = p.gender || "unisex";
    if (productStock) productStock.value = p.stock ?? 25;
    if (productGstRate) {
      productGstRate.value =
        p.gst_rate !== null && p.gst_rate !== undefined && p.gst_rate !== "" ? String(p.gst_rate) : "";
    }
    if (productBarcode) productBarcode.value = p.barcode || "";

    selectedFiles = [];
    imageInput.value = "";
    renderPreview(Array.isArray(p.images) ? p.images : []);

    document.getElementById("modal-title").textContent = "Edit Product";
    productModal.classList.remove("hidden");
    productModal.classList.add("active");
  }

  async function deleteProduct(id) {
    const ok = await showAdminConfirm({
      title: "Delete Product",
      message: "Are you sure you want to permanently remove this eyewear product?",
      confirmText: "Delete",
    });
    if (!ok) return;

    try {
      const res = await apiFetch(`/api/admin/products/${id}`, { method: "DELETE" });
      if (res.ok) {
        showToast("Product deleted");
        loadProducts();
      } else {
        const data = await res.json();
        showToast(data.error || "Delete failed", "error");
      }
    } catch {
      showToast("Error deleting product", "error");
    }
  }

  loadProducts();
});
