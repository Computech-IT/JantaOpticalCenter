document.addEventListener("DOMContentLoaded", async () => {
  const { apiFetch, escapeHtml, showToast, renderNavigation, getToken, clearSession } = window.AdminShell;

  const loginSection = document.getElementById("login-section");
  const dashboardSection = document.getElementById("dashboard-section");
  const loginForm = document.getElementById("login-form");

  document.getElementById("login-theme-btn")?.addEventListener("click", () => {
    const current = document.body.getAttribute("data-theme") || "dark";
    window.AdminShell.applyAdminTheme(current === "dark" ? "light" : "dark");
  });

  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get("reason") === "idle") {
    showToast("Signed out automatically after 15 minutes of inactivity.", "error");
  }

  function showLogin() {
    loginSection?.classList.remove("hidden");
    dashboardSection?.classList.add("hidden");
    document.getElementById("mobile-bottom-nav")?.remove();
  }

  function getSafeNextUrl() {
    const params = new URLSearchParams(window.location.search);
    const next = params.get("next");
    if (next && next.startsWith("/admin") && !next.startsWith("//")) {
      return next;
    }
    return null;
  }

  async function enterDashboard() {
    const token = getToken();
    if (!token) {
      showLogin();
      return;
    }

    let user = {
      username: localStorage.getItem("admin_username") || "Admin",
      fullName: localStorage.getItem("admin_username") || "Admin",
      role: localStorage.getItem("admin_role") || "super_admin",
    };

    try {
      const meRes = await apiFetch("/api/admin/me");
      if (meRes.status === 401 || meRes.status === 403) {
        clearSession();
        showLogin();
        return;
      }
      if (meRes.ok) {
        const me = await meRes.json();
        user = {
          username: me.username,
          fullName: me.fullName || me.username,
          role: me.role || "super_admin",
        };
        localStorage.setItem("admin_username", user.fullName);
        localStorage.setItem("admin_role", user.role);
      }
    } catch {}

    const nextUrl = getSafeNextUrl();
    if (nextUrl) {
      window.location.replace(nextUrl);
      return;
    }

    if (user.role !== "super_admin") {
      window.location.replace("/admin-pos.html");
      return;
    }

    loginSection?.classList.add("hidden");
    dashboardSection?.classList.remove("hidden");
    renderNavigation("dashboard", user);
    window.AdminShell.startIdleMonitor();
    loadAnalytics();
  }

  loginForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const usernameInput = document.getElementById("username").value.trim();
    const passwordInput = document.getElementById("password").value;

    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: usernameInput, password: passwordInput }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || "Login failed", "error");
        return;
      }

      localStorage.setItem("admin_token", data.token);
      localStorage.setItem("admin_username", data.fullName || data.username);
      localStorage.setItem("admin_role", data.role || "super_admin");
      showToast("Login successful");
      enterDashboard();
    } catch {
      showToast("Server error", "error");
    }
  });

  async function loadAnalytics() {
    try {
      const [res, execRes] = await Promise.all([
        apiFetch("/api/admin/analytics"),
        apiFetch("/api/admin/executive-summary"),
      ]);

      if (execRes.ok) {
        const exec = await execRes.json();
        const fmt = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;
        document.getElementById("stat-today-rev").textContent = fmt(exec.sales?.today?.revenue);
        document.getElementById("stat-today-cnt").textContent = `${exec.sales?.today?.count || 0} bills/orders`;
        document.getElementById("stat-mtd-rev").textContent = fmt(exec.sales?.mtd?.revenue);
        document.getElementById("stat-mtd-cnt").textContent = `${exec.sales?.mtd?.count || 0} this month`;
        document.getElementById("stat-ytd-rev").textContent = fmt(exec.sales?.ytd?.revenue);
        document.getElementById("stat-ytd-cnt").textContent = `${exec.sales?.ytd?.count || 0} this year`;
        document.getElementById("stat-stock-units").textContent = exec.inventory?.totalUnits ?? 0;
        document.getElementById("stat-stock-skus").textContent = `${exec.inventory?.totalSkus || 0} SKUs`;

        const lowPanel = document.getElementById("low-stock-panel");
        const lowList = document.getElementById("low-stock-list");
        const lowItems = exec.inventory?.lowStockItems || [];
        if (lowPanel && lowList) {
          if (lowItems.length > 0) {
            lowPanel.classList.remove("hidden");
            lowList.innerHTML = lowItems
              .map(
                (item) => `
                  <div class="low-stock-card">
                    <div>
                      <strong>${escapeHtml(item.name)}</strong>
                      <small>${escapeHtml(item.sku || "")} • ₹${Number(item.price).toLocaleString("en-IN")}</small>
                    </div>
                    <span class="low-stock-qty">${Number(item.stock)} left</span>
                  </div>
                `
              )
              .join("");
          } else {
            lowPanel.classList.add("hidden");
          }
        }
      }

      if (!res.ok) return;
      const data = await res.json();
      document.getElementById("stat-orders").textContent = data.totalOrders ?? 0;
      document.getElementById("stat-revenue").textContent = `₹${Number(data.totalRevenue || 0).toLocaleString("en-IN")}`;
      document.getElementById("stat-products").textContent = data.totalProducts ?? 0;
      document.getElementById("stat-pending").textContent = data.pendingOrders ?? 0;

      const orders = data.recentOrders || data.orders || [];
      const tbody = document.getElementById("orders-list");
      const mobileList = document.getElementById("orders-mobile-list");

      if (orders.length === 0) {
        if (tbody) tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--text-muted)">No orders recorded yet.</td></tr>';
        if (mobileList) mobileList.innerHTML = '<p style="text-align:center;color:var(--text-muted);padding:1rem;">No orders recorded yet.</p>';
        return;
      }

      const statusOptions = (status) =>
        ["pending", "confirmed", "dispatched", "delivered", "cancelled"]
          .map((s) => `<option value="${s}" ${status === s ? "selected" : ""}>${s.toUpperCase()}</option>`)
          .join("");

      const renderItemsHtml = (o) => {
        const itemsText = (o.items || []).map((i) => `${i.name} (${i.lensLabel || "Frame Only"}) x${i.qty}`).join(", ");
        const rxHtml = o.prescription
          ? `<div style="margin-top:4px;font-size:0.75rem;color:#a5b4fc;">Rx OD: ${escapeHtml(o.prescription.od_sph || "-")} | OS: ${escapeHtml(o.prescription.os_sph || "-")}</div>`
          : "";
        return { itemsText, rxHtml };
      };

      if (tbody) {
        tbody.innerHTML = orders
          .map((o) => {
            const { itemsText, rxHtml } = renderItemsHtml(o);
            return `
              <tr>
                <td><strong>${escapeHtml(o.orderNumber)}</strong></td>
                <td>${escapeHtml(o.customerName)}<br><small style="color:var(--text-muted)">${escapeHtml(o.phone)}</small></td>
                <td><strong>₹${Number(o.total).toLocaleString("en-IN")}</strong></td>
                <td>
                  <select class="order-status-select" data-order-id="${Number(o.id)}">
                    ${statusOptions(o.status)}
                  </select>
                </td>
                <td>${escapeHtml(new Date(o.createdAt).toLocaleDateString("en-IN"))}</td>
                <td style="font-size:0.82rem;max-width:260px;">${escapeHtml(itemsText)}${rxHtml}</td>
                <td>
                  <a class="btn-invoice-link" href="/invoice.html?orderNumber=${encodeURIComponent(o.orderNumber)}&phone=${encodeURIComponent(o.phone)}" target="_blank">
                    <i class="fa-solid fa-file-invoice"></i> Invoice
                  </a>
                </td>
              </tr>
            `;
          })
          .join("");
      }

      if (mobileList) {
        mobileList.innerHTML = orders
          .map((o) => {
            const { itemsText, rxHtml } = renderItemsHtml(o);
            return `
              <div class="mobile-data-card glass-panel">
                <div class="mobile-data-card-head">
                  <div>
                    <strong>${escapeHtml(o.orderNumber)}</strong>
                    <div style="font-size:0.82rem;color:var(--text-muted);">${escapeHtml(o.customerName)} • ${escapeHtml(o.phone)}</div>
                  </div>
                  <strong style="color:#34d399;">₹${Number(o.total).toLocaleString("en-IN")}</strong>
                </div>
                <div style="font-size:0.8rem;">${escapeHtml(itemsText)}${rxHtml}</div>
                <div class="mobile-data-card-actions" style="justify-content:space-between;align-items:center;">
                  <select class="order-status-select" data-order-id="${Number(o.id)}">
                    ${statusOptions(o.status)}
                  </select>
                  <a class="btn-invoice-link" href="/invoice.html?orderNumber=${encodeURIComponent(o.orderNumber)}&phone=${encodeURIComponent(o.phone)}" target="_blank">
                    <i class="fa-solid fa-file-invoice"></i> GST Invoice
                  </a>
                </div>
              </div>
            `;
          })
          .join("");
      }

      document.querySelectorAll(".order-status-select").forEach((sel) => {
        sel.addEventListener("change", async (e) => {
          const orderId = e.target.dataset.orderId;
          const status = e.target.value;
          const r = await apiFetch(`/api/admin/orders/${orderId}/status`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status }),
          });
          if (r.ok) {
            showToast(`Order updated to ${status}`);
            loadAnalytics();
          } else {
            showToast("Failed to update order status", "error");
          }
        });
      });
    } catch {
      showToast("Failed to load executive dashboard", "error");
    }
  }

  enterDashboard();
});
