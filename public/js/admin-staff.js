document.addEventListener("DOMContentLoaded", async () => {
  const { initPage, apiFetch, escapeHtml, showToast } = window.AdminShell;
  const user = await initPage({ activePage: "staff", requireSuperAdmin: true });
  if (!user) return;

  const tbody = document.getElementById("staff-list");
  const mobileList = document.getElementById("staff-mobile-list");
  const staffModal = document.getElementById("staff-modal");

  async function loadStaff() {
    try {
      const res = await apiFetch("/api/admin/staff");
      if (!res.ok) return;
      const list = await res.json();

      document.getElementById("staff-kpi-total").textContent = list.length;
      document.getElementById("staff-kpi-active").textContent = list.filter((s) => s.is_active === 1 || s.is_active === true).length;
      document.getElementById("staff-kpi-admins").textContent = list.filter((s) => s.role === "super_admin").length;

      if (tbody) {
        tbody.innerHTML = list
          .map((s) => {
            const active = s.is_active === 1 || s.is_active === true;
            const initials = (s.full_name || s.username || "ST")
              .split(" ")
              .map((w) => w[0])
              .join("")
              .slice(0, 2)
              .toUpperCase();
            return `
              <tr>
                <td>
                  <div class="staff-user-cell">
                    <div class="staff-avatar-badge">${escapeHtml(initials)}</div>
                    <div>
                      <strong>${escapeHtml(s.full_name || s.username)}</strong><br>
                      <small style="color:var(--text-muted)">@${escapeHtml(s.username)}</small>
                    </div>
                  </div>
                </td>
                <td style="font-size:0.84rem;color:var(--text-muted);">${escapeHtml(s.email || "—")}</td>
                <td><span class="role-pill">${escapeHtml((s.role || "manager").replace("_", " "))}</span></td>
                <td><span class="${active ? "status-pill-active" : "status-pill-inactive"}">${active ? "Active" : "Disabled"}</span></td>
                <td style="font-size:0.82rem;color:var(--text-muted);">${s.last_login_at ? escapeHtml(new Date(s.last_login_at).toLocaleString("en-IN")) : "Never"}</td>
                <td>
                  <button type="button" class="toggle-staff-btn btn-invoice-link" data-staff-id="${Number(s.id)}" data-active="${active ? "1" : "0"}">
                    ${active ? "Deactivate" : "Activate"}
                  </button>
                </td>
              </tr>
            `;
          })
          .join("");
      }

      if (mobileList) {
        mobileList.innerHTML = list
          .map((s) => {
            const active = s.is_active === 1 || s.is_active === true;
            return `
              <div class="mobile-data-card glass-panel">
                <div class="mobile-data-card-head">
                  <div>
                    <strong>${escapeHtml(s.full_name || s.username)}</strong>
                    <div style="font-size:0.8rem;color:var(--text-muted);">@${escapeHtml(s.username)} • ${escapeHtml(s.email || "No email")}</div>
                  </div>
                  <span class="role-pill">${escapeHtml((s.role || "manager").replace("_", " "))}</span>
                </div>
                <div class="mobile-data-card-actions" style="justify-content:space-between;align-items:center;">
                  <span class="${active ? "status-pill-active" : "status-pill-inactive"}">${active ? "Active" : "Disabled"}</span>
                  <button type="button" class="toggle-staff-btn btn-invoice-link" data-staff-id="${Number(s.id)}" data-active="${active ? "1" : "0"}">
                    ${active ? "Deactivate" : "Activate"}
                  </button>
                </div>
              </div>
            `;
          })
          .join("");
      }

      document.querySelectorAll(".toggle-staff-btn").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const id = btn.dataset.staffId;
          const nextActive = btn.dataset.active !== "1";
          const r = await apiFetch(`/api/admin/staff/${id}/status`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ isActive: nextActive }),
          });
          if (r.ok) {
            showToast(`Staff account ${nextActive ? "activated" : "disabled"}`);
            loadStaff();
          } else {
            const err = await r.json();
            showToast(err.error || "Unable to update staff status", "error");
          }
        });
      });
    } catch {
      showToast("Failed to load staff accounts", "error");
    }
  }

  document.getElementById("open-staff-modal-btn")?.addEventListener("click", () => {
    staffModal?.classList.remove("hidden");
    staffModal?.classList.add("active");
  });

  document.querySelectorAll(".close-staff-modal").forEach((btn) => {
    btn.addEventListener("click", () => {
      staffModal?.classList.remove("active");
      staffModal?.classList.add("hidden");
    });
  });

  document.getElementById("create-staff-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      fullName: document.getElementById("staff-fullname").value.trim(),
      username: document.getElementById("staff-username").value.trim(),
      role: document.getElementById("staff-role").value,
      email: document.getElementById("staff-email").value.trim(),
      password: document.getElementById("staff-password").value,
    };

    try {
      const res = await apiFetch("/api/admin/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok) {
        showToast("Staff account created");
        e.target.reset();
        staffModal?.classList.remove("active");
        staffModal?.classList.add("hidden");
        loadStaff();
      } else {
        showToast(data.error || "Failed to create staff", "error");
      }
    } catch {
      showToast("Error creating staff account", "error");
    }
  });

  loadStaff();
});
