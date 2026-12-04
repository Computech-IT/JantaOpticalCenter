/**
 * Shared Enterprise Admin Shell for Janta Optical Eye Care
 * Handles Auth Session, Theme, Redesigned Enterprise Navbar, Mobile Drawer & Dock, Toasts & Confirm Modals.
 */
(function () {
  const NAV_ITEMS = [
    {
      id: "dashboard",
      href: "/admin.html",
      icon: "fa-chart-line",
      label: "Dashboard",
      mobileLabel: "Home",
      desc: "Today, MTD & YTD overview",
      superOnly: true,
    },
    {
      id: "pos",
      href: "/admin-pos.html",
      icon: "fa-cash-register",
      label: "POS / Billing",
      mobileLabel: "POS",
      desc: "Create bills & GST invoices",
      superOnly: false,
    },
    {
      id: "sales",
      href: "/admin-sales.html",
      icon: "fa-receipt",
      label: "Sales Ledger",
      mobileLabel: "Sales",
      desc: "Reports, GST CSV & receipts",
      superOnly: false,
    },
    {
      id: "inventory",
      href: "/admin-inventory.html",
      icon: "fa-boxes-stacked",
      label: "Inventory",
      mobileLabel: "Stock",
      desc: "Frames, stock levels & SKUs",
      superOnly: false,
    },
    {
      id: "staff",
      href: "/admin-staff.html",
      icon: "fa-users-gear",
      label: "Staff",
      mobileLabel: "Staff",
      desc: "Team accounts & roles",
      superOnly: true,
    },
    {
      id: "security",
      href: "/admin-security.html",
      icon: "fa-shield-halved",
      label: "Security",
      mobileLabel: "Security",
      desc: "Password & session settings",
      superOnly: false,
    },
  ];

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function applyAdminTheme(theme) {
    const safeTheme = theme === "light" ? "light" : "dark";
    document.body.setAttribute("data-theme", safeTheme);
    localStorage.setItem("admin_theme", safeTheme);
    const icon = document.getElementById("theme-toggle-icon");
    if (icon) {
      icon.className = safeTheme === "light" ? "fa-solid fa-moon" : "fa-solid fa-sun";
    }
    const drawerThemeLabel = document.getElementById("drawer-theme-label");
    if (drawerThemeLabel) {
      drawerThemeLabel.textContent = safeTheme === "light" ? "Dark Mode" : "Light Mode";
    }
  }

  function ensureGlobalUI() {
    if (!document.getElementById("toast-container")) {
      const tc = document.createElement("div");
      tc.id = "toast-container";
      tc.className = "toast-container";
      document.body.appendChild(tc);
    }

    if (!document.getElementById("admin-confirm-modal")) {
      const modal = document.createElement("div");
      modal.id = "admin-confirm-modal";
      modal.className = "modal-overlay hidden";
      modal.innerHTML = `
        <div class="modal-content glass-panel" style="max-width: 400px; text-align: center; padding: 1.75rem;">
          <div style="width:48px;height:48px;border-radius:50%;background:rgba(239,68,68,0.18);color:#f87171;display:flex;align-items:center;justify-content:center;margin:0 auto 1rem;font-size:1.25rem;">
            <i class="fa-solid fa-triangle-exclamation"></i>
          </div>
          <h3 id="admin-confirm-title" style="margin-bottom:0.5rem;">Confirm Action</h3>
          <p id="admin-confirm-msg" style="color:var(--text-muted);font-size:0.88rem;line-height:1.5;margin-bottom:1.5rem;"></p>
          <div style="display:flex;gap:0.75rem;">
            <button type="button" id="admin-confirm-cancel" class="btn-secondary" style="flex:1;">Cancel</button>
            <button type="button" id="admin-confirm-ok" class="btn-primary" style="flex:1;background:#ef4444;">Delete</button>
          </div>
        </div>
      `;
      document.body.appendChild(modal);
    }
  }

  function showToast(message, type = "success") {
    ensureGlobalUI();
    const container = document.getElementById("toast-container");
    if (!container) return;
    const toast = document.createElement("div");
    toast.className = `toast ${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3200);
  }

  function showAdminConfirm({ title = "Confirm Action", message = "", confirmText = "Delete" }) {
    ensureGlobalUI();
    return new Promise((resolve) => {
      const modal = document.getElementById("admin-confirm-modal");
      const titleEl = document.getElementById("admin-confirm-title");
      const msgEl = document.getElementById("admin-confirm-msg");
      const okBtn = document.getElementById("admin-confirm-ok");
      const cancelBtn = document.getElementById("admin-confirm-cancel");
      if (!modal) return resolve(false);

      titleEl.textContent = title;
      msgEl.textContent = message;
      okBtn.textContent = confirmText;
      modal.classList.remove("hidden");
      modal.classList.add("active");

      const done = (val) => {
        modal.classList.remove("active");
        modal.classList.add("hidden");
        okBtn.removeEventListener("click", onOk);
        cancelBtn.removeEventListener("click", onCancel);
        resolve(val);
      };
      const onOk = () => done(true);
      const onCancel = () => done(false);
      okBtn.addEventListener("click", onOk);
      cancelBtn.addEventListener("click", onCancel);
    });
  }

  function getToken() {
    return localStorage.getItem("admin_token");
  }

  const IDLE_TIMEOUT_MS = 15 * 60 * 1000;
  const IDLE_WARN_MS = 14 * 60 * 1000;
  const ACTIVITY_KEY = "admin_last_activity";
  let idleMonitorStarted = false;
  let lastApiActivityAt = Date.now();
  let lastDomActivityAt = Date.now();
  let idleWarnShown = false;

  function recordDomActivity() {
    const now = Date.now();
    lastDomActivityAt = now;
    idleWarnShown = false;
    try {
      const prev = Number(localStorage.getItem(ACTIVITY_KEY) || 0);
      if (now - prev > 4000) {
        localStorage.setItem(ACTIVITY_KEY, String(now));
      }
    } catch {}
  }

  function clearSession() {
    localStorage.removeItem("admin_token");
    localStorage.removeItem("admin_username");
    localStorage.removeItem("admin_role");
    localStorage.removeItem(ACTIVITY_KEY);
  }

  function redirectToLogin(reason) {
    const current = window.location.pathname + window.location.search;
    if (window.location.pathname === "/admin.html" || window.location.pathname === "/admin") {
      return;
    }
    const qs = reason ? `?reason=${encodeURIComponent(reason)}&next=${encodeURIComponent(current)}` : `?next=${encodeURIComponent(current)}`;
    window.location.replace(`/admin.html${qs}`);
  }

  async function performLogout(reason) {
    const token = getToken();
    try {
      await fetch("/api/admin/logout", {
        method: "POST",
        credentials: "same-origin",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
    } catch {}
    clearSession();
    const target = reason ? `/admin.html?reason=${encodeURIComponent(reason)}` : "/admin.html";
    window.location.replace(target);
  }

  function startIdleMonitor() {
    if (idleMonitorStarted || !getToken()) return;
    idleMonitorStarted = true;
    const now = Date.now();
    lastDomActivityAt = now;
    lastApiActivityAt = now;
    try {
      localStorage.setItem(ACTIVITY_KEY, String(now));
    } catch {}

    ["mousemove", "mousedown", "keydown", "touchstart", "scroll", "click"].forEach((ev) => {
      window.addEventListener(ev, recordDomActivity, { passive: true });
    });

    window.addEventListener("storage", (e) => {
      if (e.key === ACTIVITY_KEY && e.newValue) {
        idleWarnShown = false;
      }
      if (e.key === "admin_token" && !e.newValue) {
        window.location.replace("/admin.html");
      }
    });

    setInterval(async () => {
      if (!getToken()) return;
      const cur = Date.now();
      const storedActivity = Number(localStorage.getItem(ACTIVITY_KEY) || lastDomActivityAt);
      const latestActivity = Math.max(storedActivity, lastDomActivityAt, lastApiActivityAt);
      const elapsed = cur - latestActivity;

      if (elapsed >= IDLE_TIMEOUT_MS) {
        await performLogout("idle");
        return;
      }

      if (elapsed >= IDLE_WARN_MS && !idleWarnShown) {
        idleWarnShown = true;
        showToast("No activity detected: signing out in 1 minute for security.", "error");
      }

      // If operator has DOM activity while filling forms without API traffic, gently keep server session alive
      if (cur - lastDomActivityAt < 90_000 && cur - lastApiActivityAt >= 4 * 60 * 1000) {
        try {
          await apiFetch("/api/admin/session/ping", { method: "POST" });
        } catch {}
      }
    }, 15_000);
  }

  async function apiFetch(url, options = {}) {
    const token = getToken();
    const headers = token ? { Authorization: `Bearer ${token}`, ...(options.headers || {}) } : { ...(options.headers || {}) };
    const res = await fetch(url, {
      credentials: "same-origin",
      ...options,
      headers,
    });
    if (res.ok) {
      lastApiActivityAt = Date.now();
      try {
        localStorage.setItem(ACTIVITY_KEY, String(lastApiActivityAt));
      } catch {}
      idleWarnShown = false;
    }
    if (res.status === 401) {
      let reason = "";
      try {
        const clone = res.clone();
        const data = await clone.json();
        if (data?.code === "SESSION_IDLE_TIMEOUT") reason = "idle";
      } catch {}
      clearSession();
      showToast(
        reason === "idle" ? "Logged out after 15 minutes of inactivity." : "Session expired. Please login again.",
        "error"
      );
      if (window.location.pathname !== "/admin.html") {
        setTimeout(() => redirectToLogin(reason), 700);
      }
    }
    return res;
  }

  function renderNavigation(activePage, user) {
    const isSuperAdmin = user.role === "super_admin";
    const visibleItems = NAV_ITEMS.filter((item) => !item.superOnly || isSuperAdmin);
    const activeItem = visibleItems.find((i) => i.id === activePage) || visibleItems[0];
    const displayName = user.fullName || user.username || "Admin";
    const roleLabel = (user.role || "super_admin").replace("_", " ").toUpperCase();
    const initials = displayName
      .split(" ")
      .filter(Boolean)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "JO";

    const headerHost = document.getElementById("admin-topbar-host");
    if (headerHost) {
      headerHost.innerHTML = `
        <header class="ent-topbar glass-panel">
          <div class="ent-topbar-inner">
            <!-- Left: Mobile Menu Trigger + Brand / Active Page -->
            <div class="ent-left">
              <button type="button" id="ent-drawer-open" class="ent-menu-btn" aria-label="Open Navigation Menu">
                <i class="fa-solid fa-bars"></i>
              </button>
              <a href="${isSuperAdmin ? "/admin.html" : "/admin-pos.html"}" class="ent-brand">
                <div class="ent-brand-icon"><i class="fa-solid fa-glasses"></i></div>
                <div class="ent-brand-text">
                  <div class="ent-brand-title-row">
                    <strong>Janta Optical Eye Care</strong>
                    <span class="ent-env-pill">POS</span>
                  </div>
                  <span class="ent-mobile-page-label">${escapeHtml(activeItem?.label || "Portal")}</span>
                </div>
              </a>
            </div>

            <!-- Center: Desktop Navigation Rail -->
            <nav class="ent-nav" aria-label="Primary Admin Navigation">
              ${visibleItems
                .map(
                  (item) => `
                  <a href="${item.href}" class="ent-nav-link ${item.id === activePage ? "active" : ""}">
                    <i class="fa-solid ${item.icon}"></i>
                    <span>${escapeHtml(item.label)}</span>
                  </a>
                `
                )
                .join("")}
            </nav>

            <!-- Right: Quick POS (Mobile) + Theme Toggle + Operator Chip + Logout -->
            <div class="ent-right">
              ${
                activePage !== "pos"
                  ? `<a href="/admin-pos.html" class="ent-quick-pos-btn" title="Quick POS Billing" aria-label="Quick POS Billing">
                      <i class="fa-solid fa-cash-register"></i>
                      <span>POS</span>
                    </a>`
                  : ""
              }
              <button type="button" id="theme-toggle-btn" class="ent-icon-btn" title="Switch Light / Dark Theme" aria-label="Toggle theme">
                <i class="fa-solid fa-sun" id="theme-toggle-icon"></i>
              </button>
              <a href="/admin-security.html" class="ent-user-chip" title="Account & Security Settings" style="text-decoration:none;color:inherit;">
                <div class="ent-avatar">${escapeHtml(initials)}</div>
                <div class="ent-user-meta">
                  <span class="ent-user-name" id="display-username">${escapeHtml(displayName)}</span>
                  <span class="ent-user-role" id="display-role">${escapeHtml(roleLabel)}</span>
                </div>
              </a>
              <button type="button" id="logout-btn" class="ent-logout-btn" title="Sign Out" aria-label="Sign Out">
                <i class="fa-solid fa-right-from-bracket"></i>
              </button>
            </div>
          </div>
        </header>
      `;
    }

    // Slide-Out Mobile App Drawer
    let drawerWrap = document.getElementById("ent-drawer-wrap");
    if (!drawerWrap) {
      drawerWrap = document.createElement("div");
      drawerWrap.id = "ent-drawer-wrap";
      document.body.appendChild(drawerWrap);
    }
    drawerWrap.innerHTML = `
      <div id="ent-drawer-backdrop" class="ent-drawer-backdrop hidden"></div>
      <aside id="ent-drawer" class="ent-drawer" aria-label="Mobile Menu Drawer">
        <div class="ent-drawer-header">
          <div class="ent-brand">
            <div class="ent-brand-icon"><i class="fa-solid fa-glasses"></i></div>
            <div>
              <strong style="font-size:1rem;">Janta Optical Eye Care</strong>
              <div style="font-size:0.72rem;color:var(--text-muted);">Enterprise Portal</div>
            </div>
          </div>
          <button type="button" id="ent-drawer-close" class="ent-icon-btn" aria-label="Close Menu">
            <i class="fa-solid fa-xmark"></i>
          </button>
        </div>

        <div class="ent-drawer-profile">
          <div class="ent-avatar lg">${escapeHtml(initials)}</div>
          <div style="min-width:0;">
            <strong style="display:block;font-size:0.92rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(displayName)}</strong>
            <span class="role-pill" style="margin-top:3px;">${escapeHtml(roleLabel)}</span>
          </div>
        </div>

        <nav class="ent-drawer-links">
          ${visibleItems
            .map(
              (item) => `
              <a href="${item.href}" class="ent-drawer-link ${item.id === activePage ? "active" : ""}">
                <div class="ent-drawer-link-icon"><i class="fa-solid ${item.icon}"></i></div>
                <div>
                  <strong>${escapeHtml(item.label)}</strong>
                  <small>${escapeHtml(item.desc)}</small>
                </div>
                ${item.id === activePage ? '<i class="fa-solid fa-chevron-right ent-drawer-arrow"></i>' : ""}
              </a>
            `
            )
            .join("")}
        </nav>

        <div class="ent-drawer-footer">
          <button type="button" id="drawer-theme-btn" class="ent-drawer-action">
            <i class="fa-solid fa-circle-half-stroke"></i>
            <span id="drawer-theme-label">Light Mode</span>
          </button>
          <button type="button" id="drawer-logout-btn" class="ent-drawer-action danger">
            <i class="fa-solid fa-right-from-bracket"></i>
            <span>Sign Out</span>
          </button>
        </div>
      </aside>
    `;

    // Mobile Bottom Dock (max 5 thumb-friendly items)
    let mobileNav = document.getElementById("mobile-bottom-nav");
    if (!mobileNav) {
      mobileNav = document.createElement("nav");
      mobileNav.id = "mobile-bottom-nav";
      mobileNav.className = "ent-bottom-dock";
      mobileNav.setAttribute("aria-label", "Mobile Bottom Navigation");
      document.body.appendChild(mobileNav);
    }

    const dockItems = isSuperAdmin
      ? visibleItems.filter((i) => ["dashboard", "pos", "sales", "inventory"].includes(i.id))
      : visibleItems.filter((i) => ["pos", "sales", "inventory", "security"].includes(i.id));

    const moreActive = isSuperAdmin && (activePage === "staff" || activePage === "security");

    mobileNav.innerHTML = `
      ${dockItems
        .map(
          (item) => `
          <a href="${item.href}" class="ent-dock-item ${item.id === activePage ? "active" : ""}">
            <span class="ent-dock-pill"><i class="fa-solid ${item.icon}"></i></span>
            <span class="ent-dock-label">${escapeHtml(item.mobileLabel)}</span>
          </a>
        `
        )
        .join("")}
      ${
        isSuperAdmin
          ? `<button type="button" id="ent-dock-more" class="ent-dock-item ${moreActive ? "active" : ""}">
              <span class="ent-dock-pill"><i class="fa-solid fa-table-cells"></i></span>
              <span class="ent-dock-label">More</span>
            </button>`
          : ""
      }
    `;

    // Wire Drawer Open / Close
    const drawer = document.getElementById("ent-drawer");
    const backdrop = document.getElementById("ent-drawer-backdrop");
    const openDrawer = () => {
      drawer?.classList.add("open");
      backdrop?.classList.remove("hidden");
    };
    const closeDrawer = () => {
      drawer?.classList.remove("open");
      backdrop?.classList.add("hidden");
    };

    document.getElementById("ent-drawer-open")?.addEventListener("click", openDrawer);
    document.getElementById("ent-dock-more")?.addEventListener("click", openDrawer);
    document.getElementById("ent-drawer-close")?.addEventListener("click", closeDrawer);
    backdrop?.addEventListener("click", closeDrawer);

    // Theme & Logout
    applyAdminTheme(localStorage.getItem("admin_theme") || "dark");
    const toggleTheme = () => {
      const current = document.body.getAttribute("data-theme") || "dark";
      applyAdminTheme(current === "dark" ? "light" : "dark");
    };
    document.getElementById("theme-toggle-btn")?.addEventListener("click", toggleTheme);
    document.getElementById("drawer-theme-btn")?.addEventListener("click", toggleTheme);
    document.getElementById("logout-btn")?.addEventListener("click", () => performLogout());
    document.getElementById("drawer-logout-btn")?.addEventListener("click", () => performLogout());
  }

  async function initPage({ activePage, requireSuperAdmin = false } = {}) {
    ensureGlobalUI();
    applyAdminTheme(localStorage.getItem("admin_theme") || "dark");

    const token = getToken();
    if (!token) {
      redirectToLogin();
      return null;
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
        redirectToLogin();
        return null;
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

    if (requireSuperAdmin && user.role !== "super_admin") {
      window.location.replace("/admin-pos.html");
      return null;
    }

    renderNavigation(activePage, user);
    startIdleMonitor();
    return user;
  }

  document.addEventListener("DOMContentLoaded", () => {
    applyAdminTheme(localStorage.getItem("admin_theme") || "dark");
  });

  window.AdminShell = {
    initPage,
    renderNavigation,
    startIdleMonitor,
    apiFetch,
    escapeHtml,
    showToast,
    showAdminConfirm,
    applyAdminTheme,
    getToken,
    clearSession,
  };
})();
