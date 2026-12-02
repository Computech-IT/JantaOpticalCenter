document.addEventListener("DOMContentLoaded", async () => {
  const { initPage, apiFetch, showToast, applyAdminTheme, clearSession } = window.AdminShell;
  const user = await initPage({ activePage: "security" });
  if (!user) return;

  document.getElementById("sec-account-name").textContent = user.fullName || user.username || "Admin";
  document.getElementById("sec-account-role").textContent = (user.role || "super_admin").replace("_", " ").toUpperCase();

  document.getElementById("sec-theme-btn")?.addEventListener("click", () => {
    const current = document.body.getAttribute("data-theme") || "dark";
    applyAdminTheme(current === "dark" ? "light" : "dark");
  });

  document.getElementById("sec-logout-btn")?.addEventListener("click", async () => {
    try {
      await fetch("/api/admin/logout", { method: "POST", credentials: "same-origin" });
    } catch {}
    clearSession();
    window.location.replace("/admin.html");
  });

  document.getElementById("change-password-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const currentPassword = document.getElementById("current-password").value;
    const newPassword = document.getElementById("new-password").value;

    try {
      const res = await apiFetch("/api/admin/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json();
      if (res.ok) {
        if (data.token) localStorage.setItem("admin_token", data.token);
        showToast("Password updated successfully!");
        e.target.reset();
      } else {
        showToast(data.error || "Update failed", "error");
      }
    } catch {
      showToast("Error updating password", "error");
    }
  });
});
