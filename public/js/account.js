document.addEventListener("DOMContentLoaded", () => {
  const authView = document.getElementById("authView");
  const dashboard = document.getElementById("accountDashboard");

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

  function showConfirmModal({ title, message, confirmText = "Confirm", cancelText = "Cancel" }) {
    return new Promise((resolve) => {
      const modal = document.getElementById("confirmDialogModal");
      const titleEl = document.getElementById("confirmDialogTitle");
      const msgEl = document.getElementById("confirmDialogMessage");
      const okBtn = document.getElementById("confirmDialogOk");
      const cancelBtn = document.getElementById("confirmDialogCancel");
      if (!modal) return resolve(false);

      titleEl.textContent = title;
      msgEl.textContent = message;
      okBtn.textContent = confirmText;
      cancelBtn.textContent = cancelText;
      modal.classList.add("active");

      const cleanup = (result) => {
        modal.classList.remove("active");
        okBtn.removeEventListener("click", onOk);
        cancelBtn.removeEventListener("click", onCancel);
        resolve(result);
      };
      const onOk = () => cleanup(true);
      const onCancel = () => cleanup(false);

      okBtn.addEventListener("click", onOk);
      cancelBtn.addEventListener("click", onCancel);
    });
  }

  // Auth tab switcher
  document.querySelectorAll(".auth-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".auth-tab").forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      const mode = tab.dataset.authTab;
      document.getElementById("customerLoginForm")?.classList.toggle("hidden", mode !== "login");
      document.getElementById("customerRegisterForm")?.classList.toggle("hidden", mode !== "register");
    });
  });

  // Password visibility toggles
  document.querySelectorAll("[data-toggle-pw]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const inp = document.getElementById(btn.dataset.togglePw);
      if (!inp) return;
      const isHidden = inp.type === "password";
      inp.type = isHidden ? "text" : "password";
      btn.textContent = isHidden ? "Hide" : "Show";
    });
  });

  // Dashboard tabs
  document.querySelectorAll(".acct-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".acct-tab").forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      const target = tab.dataset.acctTab;
      document.getElementById("acctPanelWishlist")?.classList.toggle("hidden", target !== "wishlist");
      document.getElementById("acctPanelRx")?.classList.toggle("hidden", target !== "rx");
      document.getElementById("acctPanelOrders")?.classList.toggle("hidden", target !== "orders");
    });
  });

  async function syncLocalWishlistToAccount() {
    try {
      const localIds = JSON.parse(localStorage.getItem("jantaWishlist") || "[]");
      if (Array.isArray(localIds)) {
        for (const id of localIds) {
          await fetch(`/api/customers/wishlist/${Number(id)}`, {
            method: "POST",
            credentials: "same-origin",
          });
        }
      }
    } catch {}
  }

  const CUST_IDLE_MS = 15 * 60 * 1000;
  const CUST_ACT_KEY = "cust_last_activity";
  let custSignedIn = false;
  let custLastPingAt = Date.now();

  function touchCustActivity() {
    if (!custSignedIn) return;
    const now = Date.now();
    try {
      const prev = Number(localStorage.getItem(CUST_ACT_KEY) || 0);
      if (now - prev > 4000) localStorage.setItem(CUST_ACT_KEY, String(now));
    } catch {}
  }
  ["mousemove", "mousedown", "keydown", "touchstart", "scroll", "click"].forEach((ev) => {
    window.addEventListener(ev, touchCustActivity, { passive: true });
  });
  setInterval(async () => {
    if (!custSignedIn) return;
    const now = Date.now();
    const last = Number(localStorage.getItem(CUST_ACT_KEY) || now);
    if (now - last >= CUST_IDLE_MS) {
      custSignedIn = false;
      await fetch("/api/customers/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
      showToast("Signed out after 15 minutes of inactivity.");
      checkSession();
    } else if (now - last < 90_000 && now - custLastPingAt >= 4 * 60 * 1000) {
      custLastPingAt = now;
      fetch("/api/customers/session/ping", { method: "POST", credentials: "same-origin" }).catch(() => {});
    }
  }, 15_000);

  async function checkSession() {
    try {
      const res = await fetch("/api/customers/me", { credentials: "same-origin" });
      if (!res.ok) {
        custSignedIn = false;
        authView.classList.remove("hidden");
        dashboard.classList.add("hidden");
        return;
      }
      const { customer } = await res.json();
      custSignedIn = true;
      try { localStorage.setItem(CUST_ACT_KEY, String(Date.now())); } catch {}
      document.getElementById("custName").textContent = customer.name;
      document.getElementById("custEmail").textContent = customer.email;
      const initials = String(customer.name || "C")
        .split(" ")
        .map((w) => w[0])
        .join("")
        .slice(0, 2)
        .toUpperCase();
      document.getElementById("custAvatar").textContent = initials;

      authView.classList.add("hidden");
      dashboard.classList.remove("hidden");

      await syncLocalWishlistToAccount();
      loadWishlist();
      loadPrescriptions();
      loadOrders();
    } catch {}
  }

  async function loadWishlist() {
    const grid = document.getElementById("wishlistGrid");
    if (!grid) return;
    const res = await fetch("/api/customers/wishlist", { credentials: "same-origin" });
    if (!res.ok) return;
    const items = await res.json();
    localStorage.setItem("jantaWishlist", JSON.stringify(items.map((i) => i.id)));

    if (items.length === 0) {
      grid.innerHTML = `<p style="color:var(--text-muted);font-size:14px;">Your wishlist is empty. <a href="/#collection" style="color:#009da8;font-weight:600;">Browse frames →</a></p>`;
      return;
    }

    grid.innerHTML = items
      .map((p) => {
        const img = window.JocMedia
          ? window.JocMedia.resolveProductImg(p.images?.[0])
          : p.images?.[0]
          ? `/images/products/${encodeURIComponent(p.images[0])}`
          : "";
        const avatar = window.JocMedia
          ? window.JocMedia.avatarHtml("md")
          : '<div style="height:150px;display:flex;align-items:center;justify-content:center;background:#f8fafc;">👓</div>';
        return `
        <div class="wish-card">
          <div class="wish-card-media ${img ? "joc-is-loading" : "joc-has-fallback"}" data-joc-media="md">
            ${img ? `<img src="${escapeHtml(img)}" alt="${escapeHtml(p.name)}" data-joc-img="md" decoding="async" loading="lazy">` : avatar}
          </div>
          <div class="wish-card-body">
            <small style="color:#009da8;font-weight:600;text-transform:uppercase;font-size:11px;">${escapeHtml(p.shape)}</small>
            <strong style="font-size:14px;">${escapeHtml(p.name)}</strong>
            <strong style="font-size:16px;">₹${Number(p.price).toLocaleString("en-IN")}</strong>
            <div style="display:flex;gap:8px;margin-top:auto;">
              <a href="/product.html?slug=${encodeURIComponent(p.slug || p.id)}" class="btn btn-primary" style="flex:1;padding:8px 10px;font-size:11px;border-radius:8px;">View &amp; Buy</a>
              <button type="button" data-unwish="${Number(p.id)}" style="padding:8px 10px;border-radius:8px;border:1px solid #fecaca;color:#dc2626;font-size:11px;font-weight:600;">Remove</button>
            </div>
          </div>
        </div>
      `;
      })
      .join("");

    grid.querySelectorAll("[data-unwish]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await fetch(`/api/customers/wishlist/${btn.dataset.unwish}`, {
          method: "DELETE",
          credentials: "same-origin",
        });
        showToast("Removed from Wishlist");
        loadWishlist();
      });
    });
  }

  async function loadPrescriptions() {
    const el = document.getElementById("rxList");
    const res = await fetch("/api/customers/prescriptions", { credentials: "same-origin" });
    if (!res.ok) return;
    const list = await res.json();
    if (list.length === 0) {
      el.innerHTML = "<p style='color:var(--text-muted);font-size:14px;'>No saved prescriptions yet.</p>";
      return;
    }
    el.innerHTML = list
      .map(
        (rx) => `
      <div class="item-box">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong>${escapeHtml(rx.label)}</strong>
          <button type="button" data-del-rx="${Number(rx.id)}" style="color:#dc2626;font-size:12px;font-weight:600;">Delete</button>
        </div>
        <p style="font-size:13px;margin-top:6px;">
          OD: SPH ${escapeHtml(rx.od_sph || "-")} | CYL ${escapeHtml(rx.od_cyl || "-")} | AXIS ${escapeHtml(rx.od_axis || "-")}<br>
          OS: SPH ${escapeHtml(rx.os_sph || "-")} | CYL ${escapeHtml(rx.os_cyl || "-")} | AXIS ${escapeHtml(rx.os_axis || "-")}<br>
          PD: ${escapeHtml(rx.pd || "-")} mm
        </p>
      </div>
    `
      )
      .join("");

    el.querySelectorAll("[data-del-rx]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await fetch(`/api/customers/prescriptions/${btn.dataset.delRx}`, {
          method: "DELETE",
          credentials: "same-origin",
        });
        showToast("Prescription removed");
        loadPrescriptions();
      });
    });
  }

  async function loadOrders() {
    const el = document.getElementById("ordersHistory");
    const res = await fetch("/api/customers/orders", { credentials: "same-origin" });
    if (!res.ok) return;
    const orders = await res.json();
    if (orders.length === 0) {
      el.innerHTML = "<p style='color:var(--text-muted);font-size:14px;'>No orders placed yet.</p>";
      return;
    }
    el.innerHTML = orders
      .map((o) => {
        const st = String(o.status || "pending").toLowerCase();
        const canCancel = ["pending", "confirmed"].includes(st);
        const badgeColor =
          st === "cancelled"
            ? "background:#fee2e2;color:#dc2626;"
            : st === "delivered"
            ? "background:#dcfce7;color:#15803d;"
            : "";
        const dateStr = o.created_at ? new Date(o.created_at).toLocaleDateString("en-IN") : "";
        const itemsHtml = (o.items || [])
          .map(
            (it) => `
            <div style="display:flex;justify-content:space-between;gap:8px;padding:6px 0;border-bottom:1px dashed #e2e8f0;font-size:13px;">
              <div>
                <strong>${escapeHtml(it.name)}</strong> × ${Number(it.qty || 1)}
                <div style="font-size:11.5px;color:#009da8;">${escapeHtml(it.lensLabel || "Frame Only")}</div>
              </div>
              <strong>₹${Number(it.lineTotal ?? it.unitPrice ?? 0).toLocaleString("en-IN")}</strong>
            </div>
          `
          )
          .join("");

        return `
          <div class="item-box">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;">
              <div>
                <strong>${escapeHtml(o.order_number || `#${o.id}`)}</strong>
                ${dateStr ? `<div style="font-size:11.5px;color:#64748b;">Placed on ${escapeHtml(dateStr)}</div>` : ""}
              </div>
              <span class="status-badge" style="${badgeColor}">${escapeHtml(st.toUpperCase())}</span>
            </div>

            <div style="margin:8px 0 10px;">
              ${itemsHtml || "<p style='font-size:12.5px;color:#64748b;'>Items summary unavailable</p>"}
            </div>

            <div style="display:flex;justify-content:space-between;align-items:center;font-size:13px;margin-bottom:10px;">
              <span style="color:#475569;">Payment: ${escapeHtml((o.payment_status || "unpaid").toUpperCase())}</span>
              <strong style="font-size:15px;">Total: ₹${Number(o.total || 0).toLocaleString("en-IN")}</strong>
            </div>

            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
              ${
                o.order_number && o.phone
                  ? `<a href="/invoice.html?orderNumber=${encodeURIComponent(o.order_number)}&phone=${encodeURIComponent(o.phone)}" target="_blank" rel="noopener" style="font-size:12.5px;font-weight:600;color:#009da8;">View Tax Invoice →</a>`
                  : "<span></span>"
              }
              ${
                canCancel
                  ? `<button type="button" data-cancel-order="${escapeHtml(o.order_number)}" style="padding:7px 14px;border-radius:8px;border:1px solid #fecaca;background:#fff;color:#dc2626;font-size:12px;font-weight:600;cursor:pointer;">Cancel Order</button>`
                  : `<span style="font-size:11.5px;color:#64748b;">${st === "cancelled" ? "Order cancelled" : "In processing / shipped (cannot cancel online)"}</span>`
              }
            </div>
          </div>
        `;
      })
      .join("");

    el.querySelectorAll("[data-cancel-order]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const orderNum = btn.dataset.cancelOrder;
        const confirmed = await showConfirmModal({
          title: `Cancel Order ${orderNum}?`,
          message: "Are you sure you want to cancel this order? Once cancelled, lens processing will not proceed.",
          confirmText: "Yes, Cancel Order",
          cancelText: "Keep Order",
        });
        if (!confirmed) return;
        btn.disabled = true;
        btn.textContent = "Cancelling...";
        const r = await fetch(`/api/customers/orders/${encodeURIComponent(orderNum)}/cancel`, {
          method: "POST",
          credentials: "same-origin",
        });
        const d = await r.json();
        if (!r.ok) {
          showToast(d.error || "Could not cancel order");
          btn.disabled = false;
          btn.textContent = "Cancel Order";
          return;
        }
        showToast(`Order ${orderNum} cancelled`);
        loadOrders();
      });
    });
  }

  document.getElementById("customerLoginForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const res = await fetch("/api/customers/login", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: document.getElementById("loginEmail").value.trim(),
        password: document.getElementById("loginPassword").value,
      }),
    });
    const data = await res.json();
    if (!res.ok) return showToast(data.error || "Sign in failed");
    showToast("Signed in!");
    checkSession();
  });

  document.getElementById("customerRegisterForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const res = await fetch("/api/customers/register", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: document.getElementById("regName").value.trim(),
        email: document.getElementById("regEmail").value.trim(),
        phone: document.getElementById("regPhone").value.trim(),
        password: document.getElementById("regPassword").value,
      }),
    });
    const data = await res.json();
    if (!res.ok) return showToast(data.error || "Registration failed");
    showToast("Account created!");
    checkSession();
  });

  document.getElementById("custLogoutBtn")?.addEventListener("click", async () => {
    await fetch("/api/customers/logout", { method: "POST", credentials: "same-origin" });
    showToast("Signed out");
    checkSession();
  });

  document.getElementById("rxForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const res = await fetch("/api/customers/prescriptions", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        label: document.getElementById("rxLabel").value.trim(),
        od_sph: document.getElementById("odSph").value.trim(),
        od_cyl: document.getElementById("odCyl").value.trim(),
        od_axis: document.getElementById("odAxis").value.trim(),
        os_sph: document.getElementById("osSph").value.trim(),
        os_cyl: document.getElementById("osCyl").value.trim(),
        os_axis: document.getElementById("osAxis").value.trim(),
        pd: document.getElementById("rxPd").value.trim(),
      }),
    });
    if (!res.ok) return showToast("Failed to save prescription");
    e.target.reset();
    showToast("Prescription saved!");
    loadPrescriptions();
  });

  checkSession();
});
