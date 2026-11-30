document.addEventListener("DOMContentLoaded", async () => {
  const LENS_PACKAGES = {
    frame_only: { label: "Frame Only", price: 0 },
    single_vision: { label: "Single Vision Anti-Glare", price: 600 },
    blue_cut: { label: "Blue-Cut Computer Protection", price: 1100 },
    progressive: { label: "Progressive Multifocal", price: 2400 },
  };
  const FREE_SHIPPING_THRESHOLD = 999;
  const FLAT_SHIPPING_FEE = 79;

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatINR(n) {
    return `₹${Number(n || 0).toLocaleString("en-IN")}`;
  }

  function showToast(msg) {
    const c = document.getElementById("toasts");
    if (!c) return;
    const t = document.createElement("div");
    t.className = "toast";
    t.textContent = msg;
    c.appendChild(t);
    setTimeout(() => t.remove(), 3200);
  }

  let cart = [];
  try {
    cart = JSON.parse(localStorage.getItem("jantaCart") || "[]");
  } catch {}

  if (!Array.isArray(cart) || cart.length === 0) {
    window.location.href = "/";
    return;
  }

  // Verify customer session
  const meRes = await fetch("/api/customers/me", { credentials: "same-origin" });
  if (!meRes.ok) {
    document.getElementById("chkAuthGate")?.classList.remove("hidden");
    return;
  }
  const { customer } = await meRes.json();

  const formEl = document.getElementById("pageCheckoutForm");
  formEl?.classList.remove("hidden");

  if (customer) {
    document.getElementById("orderName").value = customer.name || "";
    document.getElementById("orderEmail").value = customer.email || "";
    if (customer.phone) document.getElementById("orderPhone").value = customer.phone;
  }

  // Load saved prescriptions from account
  let savedRxList = [];
  try {
    const rxRes = await fetch("/api/customers/prescriptions", { credentials: "same-origin" });
    if (rxRes.ok) {
      savedRxList = await rxRes.json();
      if (savedRxList.length > 0) {
        const bar = document.getElementById("savedRxBar");
        const sel = document.getElementById("savedRxSelect");
        bar?.classList.remove("hidden");
        savedRxList.forEach((rx) => {
          const opt = document.createElement("option");
          opt.value = rx.id;
          opt.textContent = `${rx.label} (OD: ${rx.od_sph || "-"} / OS: ${rx.os_sph || "-"})`;
          sel.appendChild(opt);
        });
        sel?.addEventListener("change", () => {
          const chosen = savedRxList.find((r) => String(r.id) === sel.value);
          if (!chosen) return;
          document.querySelector("[data-rx-tab='manual']")?.click();
          document.getElementById("chkOdSph").value = chosen.od_sph || "";
          document.getElementById("chkOdCyl").value = chosen.od_cyl || "";
          document.getElementById("chkOdAxis").value = chosen.od_axis || "";
          document.getElementById("chkOsSph").value = chosen.os_sph || "";
          document.getElementById("chkOsCyl").value = chosen.os_cyl || "";
          document.getElementById("chkOsAxis").value = chosen.os_axis || "";
          document.getElementById("chkPd").value = chosen.pd || "";
          showToast(`Loaded "${chosen.label}"`);
        });
      }
    }
  } catch {}

  // Render Order Summary Sidebar
  let subtotal = 0;
  const itemsContainer = document.getElementById("pageChkItems");
  itemsContainer.innerHTML = cart
    .map((item) => {
      const lens = LENS_PACKAGES[item.lensPackage] || LENS_PACKAGES.frame_only;
      const lineTotal = (Number(item.framePrice) + lens.price) * Number(item.qty || 1);
      subtotal += lineTotal;
      return `
        <div class="chk-item-row">
          <div>
            <strong>${escapeHtml(item.name)} × ${Number(item.qty || 1)}</strong>
            <small>${escapeHtml(lens.label)}</small>
          </div>
          <strong>${formatINR(lineTotal)}</strong>
        </div>
      `;
    })
    .join("");

  const shipping = subtotal >= FREE_SHIPPING_THRESHOLD ? 0 : FLAT_SHIPPING_FEE;
  const grandTotal = subtotal + shipping;
  document.getElementById("pageChkSubtotal").textContent = formatINR(subtotal);
  document.getElementById("pageChkShipping").textContent = shipping === 0 ? "FREE" : formatINR(shipping);
  document.getElementById("pageChkTotal").textContent = formatINR(grandTotal);
  document.getElementById("confirmOrderBtn").textContent = `Place Order • ${formatINR(grandTotal)}`;

  // Payment cards
  document.querySelectorAll("#paymentCards .pay-card").forEach((card) => {
    card.addEventListener("click", () => {
      document.querySelectorAll("#paymentCards .pay-card").forEach((c) => c.classList.remove("active"));
      card.classList.add("active");
      document.getElementById("orderPayment").value = card.dataset.pay || "cod";
    });
  });

  // Prescription tabs
  document.querySelectorAll(".rx-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".rx-tab").forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      const target = tab.dataset.rxTab;
      document.getElementById("rxPanelLater")?.classList.toggle("hidden", target !== "later");
      document.getElementById("rxPanelUpload")?.classList.toggle("hidden", target !== "upload");
      document.getElementById("rxPanelManual")?.classList.toggle("hidden", target !== "manual");
    });
  });

  // Prescription file upload
  let selectedRxFile = null;
  const rxFileInput = document.getElementById("rxFileInput");
  const rxFilePreview = document.getElementById("rxFilePreview");
  rxFileInput?.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      showToast("Prescription file must be under 5 MB");
      rxFileInput.value = "";
      return;
    }
    selectedRxFile = file;
    rxFilePreview.classList.remove("hidden");
    rxFilePreview.innerHTML = `<span>Attached: <strong>${escapeHtml(file.name)}</strong></span><button type="button" id="rmRxBtn" style="color:#dc2626;font-weight:700;">Remove</button>`;
    document.getElementById("rmRxBtn")?.addEventListener("click", () => {
      selectedRxFile = null;
      rxFileInput.value = "";
      rxFilePreview.classList.add("hidden");
      rxFilePreview.innerHTML = "";
    });
  });

  // Submit Order
  formEl?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("confirmOrderBtn");
    btn.disabled = true;
    btn.textContent = "Processing Order...";

    const rxData = {
      od_sph: document.getElementById("chkOdSph").value.trim(),
      od_cyl: document.getElementById("chkOdCyl").value.trim(),
      od_axis: document.getElementById("chkOdAxis").value.trim(),
      os_sph: document.getElementById("chkOsSph").value.trim(),
      os_cyl: document.getElementById("chkOsCyl").value.trim(),
      os_axis: document.getElementById("chkOsAxis").value.trim(),
      pd: document.getElementById("chkPd").value.trim(),
    };
    const hasRx = Object.values(rxData).some(Boolean);
    const phone = document.getElementById("orderPhone").value.trim();

    const fd = new FormData();
    fd.append("name", document.getElementById("orderName").value.trim());
    fd.append("phone", phone);
    const email = document.getElementById("orderEmail").value.trim();
    if (email) fd.append("email", email);
    fd.append("address", document.getElementById("orderAddress").value.trim());
    fd.append("paymentMethod", document.getElementById("orderPayment").value);
    fd.append("notes", document.getElementById("orderNotes").value.trim());
    fd.append(
      "items",
      JSON.stringify(cart.map((i) => ({ id: i.id, qty: i.qty, lensPackage: i.lensPackage })))
    );
    if (hasRx) fd.append("prescription", JSON.stringify(rxData));
    if (selectedRxFile) fd.append("prescriptionFile", selectedRxFile);

    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        credentials: "same-origin",
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || "Order failed. Please check your details.");
        btn.disabled = false;
        btn.textContent = `Place Order • ${formatINR(grandTotal)}`;
        return;
      }

      localStorage.removeItem("jantaCart");
      formEl.classList.add("hidden");
      document.getElementById("orderConfirmScreen")?.classList.remove("hidden");
      document.getElementById("confOrderNumber").textContent = data.orderNumber;
      document.getElementById("confInvoiceLink").href = `/invoice.html?orderNumber=${encodeURIComponent(
        data.orderNumber
      )}&phone=${encodeURIComponent(phone)}`;
    } catch {
      showToast("Network error. Please try again.");
      btn.disabled = false;
      btn.textContent = `Place Order • ${formatINR(grandTotal)}`;
    }
  });
});
