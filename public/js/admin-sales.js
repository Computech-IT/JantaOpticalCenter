document.addEventListener("DOMContentLoaded", async () => {
  const { initPage, apiFetch, escapeHtml, showToast, showAdminConfirm } = window.AdminShell;
  const user = await initPage({ activePage: "sales" });
  if (!user) return;

  if (user.role === "super_admin") {
    document.querySelectorAll(".super-only-opt").forEach((el) => el.classList.remove("hidden"));
  }

  let loadedSales = [];
  const daysSelect = document.getElementById("report-days-filter");
  const searchInput = document.getElementById("report-search-input");
  const tbody = document.getElementById("reports-list");
  const mobileList = document.getElementById("reports-mobile-list");

  async function loadReports() {
    const days = daysSelect?.value || "30";
    const q = searchInput?.value.trim() || "";
    try {
      const res = await apiFetch(`/api/admin/sales?days=${encodeURIComponent(days)}&q=${encodeURIComponent(q)}`);
      if (!res.ok) return;
      const data = await res.json();
      loadedSales = data.sales || [];

      const totalRevenue = Number(data.summary?.totalRevenue ?? data.totalRevenue ?? 0);
      const gstAmount = Number(
        data.summary?.totalGst ??
          loadedSales.reduce((sum, s) => sum + Number(s.gstAmount ?? 0), 0)
      );
      const taxableValue = Math.round((totalRevenue - gstAmount) * 100) / 100;

      document.getElementById("report-count").textContent = data.summary?.count ?? data.count ?? loadedSales.length ?? 0;
      document.getElementById("report-revenue").textContent = `₹${totalRevenue.toLocaleString("en-IN")}`;
      document.getElementById("report-taxable").textContent = `₹${taxableValue.toLocaleString("en-IN")}`;
      document.getElementById("report-gst").textContent = `₹${(Math.round(gstAmount * 100) / 100).toLocaleString("en-IN")}`;

      if (loadedSales.length === 0) {
        if (tbody) tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--text-muted)">No sales bills found in this date range.</td></tr>';
        if (mobileList) mobileList.innerHTML = '<p style="text-align:center;color:var(--text-muted);padding:1rem;">No sales bills found in this date range.</p>';
        return;
      }

      const formatMetaLine = (s) => {
        const parts = [];
        if (s.prescription?.od_sph || s.prescription?.os_sph) {
          parts.push(`Rx OD: ${s.prescription.od_sph || "-"} | OS: ${s.prescription.os_sph || "-"}`);
        }
        if (s.prescription?.notes) parts.push(`Rx Remark: ${s.prescription.notes}`);
        if (s.notes) parts.push(`Note: ${s.notes}`);
        return parts.length
          ? `<div style="margin-top:4px;font-size:0.75rem;color:var(--primary-color);">${escapeHtml(parts.join(" • "))}</div>`
          : "";
      };

      if (tbody) {
        tbody.innerHTML = loadedSales
          .map((s) => {
            const itemsText = (s.items || []).map((i) => `${i.name} (${i.lensLabel || "Frame Only"}) x${i.qty}`).join(", ");
            return `
              <tr>
                <td><strong>${escapeHtml(s.invoiceNumber)}</strong></td>
                <td>${escapeHtml(s.customerName)}<br><small style="color:var(--text-muted)">${escapeHtml(s.customerPhone || "Walk-in")}</small></td>
                <td style="font-size:0.82rem;max-width:260px;">${escapeHtml(itemsText)}${formatMetaLine(s)}</td>
                <td><span class="role-pill">${escapeHtml((s.paymentMethod || "cash").toUpperCase())}</span></td>
                <td><strong>₹${Number(s.total).toLocaleString("en-IN")}</strong></td>
                <td>${escapeHtml(new Date(s.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }))}</td>
                <td>
                  <div class="report-actions">
                    <button type="button" class="btn-invoice-link" data-edit-sale="${Number(s.id)}">Edit</button>
                    <a class="btn-invoice-link" href="/invoice.html?invoiceNumber=${encodeURIComponent(s.invoiceNumber)}" target="_blank">GST Invoice</a>
                    <button type="button" class="btn-invoice-link" style="background:rgba(239,68,68,0.16);color:#f87171;" data-del-sale="${Number(s.id)}">Delete</button>
                  </div>
                </td>
              </tr>
            `;
          })
          .join("");
      }

      if (mobileList) {
        mobileList.innerHTML = loadedSales
          .map((s) => {
            const itemsText = (s.items || []).map((i) => `${i.name} x${i.qty}`).join(", ");
            const dateStr = new Date(s.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
            return `
              <div class="mobile-data-card glass-panel">
                <div class="mobile-data-card-head">
                  <div>
                    <strong>${escapeHtml(s.invoiceNumber)}</strong>
                    <div style="font-size:0.82rem;color:var(--text-muted);">${escapeHtml(s.customerName)} • ${escapeHtml(s.customerPhone || "Walk-in")}</div>
                  </div>
                  <strong style="color:#34d399;font-size:1rem;">₹${Number(s.total).toLocaleString("en-IN")}</strong>
                </div>
                <div class="mobile-data-card-meta">
                  <span>Payment: <strong style="color:var(--text-active);">${escapeHtml((s.paymentMethod || "cash").toUpperCase())}</strong></span>
                  <span>${escapeHtml(dateStr)}</span>
                </div>
                <div style="font-size:0.8rem;color:var(--text-muted);">${escapeHtml(itemsText)}${formatMetaLine(s)}</div>
                <div class="mobile-data-card-actions">
                  <button type="button" class="btn-invoice-link" data-edit-sale="${Number(s.id)}"><i class="fa-solid fa-pen"></i> Edit</button>
                  <a class="btn-invoice-link" href="/invoice.html?invoiceNumber=${encodeURIComponent(s.invoiceNumber)}" target="_blank"><i class="fa-solid fa-file-invoice"></i> GST Invoice</a>
                  <button type="button" class="btn-invoice-link" style="background:rgba(239,68,68,0.16);color:#f87171;margin-left:auto;" data-del-sale="${Number(s.id)}"><i class="fa-solid fa-trash"></i></button>
                </div>
              </div>
            `;
          })
          .join("");
      }

      document.querySelectorAll("[data-edit-sale]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const sale = loadedSales.find((x) => Number(x.id) === Number(btn.dataset.editSale));
          if (!sale) return;
          document.getElementById("edit-sale-id").value = sale.id;
          document.getElementById("edit-sale-name").value = sale.customerName;
          document.getElementById("edit-sale-phone").value = sale.customerPhone || "";
          document.getElementById("edit-sale-payment").value = sale.paymentMethod || "cash";
          document.getElementById("edit-sale-discount").value = sale.discount || 0;
          document.getElementById("edit-sale-notes").value = sale.notes || "";
          const modal = document.getElementById("edit-sale-modal");
          modal.classList.remove("hidden");
          modal.classList.add("active");
        });
      });

      document.querySelectorAll("[data-del-sale]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const ok = await showAdminConfirm({
            title: "Delete Sales Record",
            message: "Delete this sales bill permanently from reports? This action cannot be undone.",
            confirmText: "Delete",
          });
          if (!ok) return;
          const r = await apiFetch(`/api/admin/sales/${btn.dataset.delSale}`, { method: "DELETE" });
          if (r.ok) {
            showToast("Sales record deleted");
            loadReports();
          } else {
            showToast("Failed to delete sales record", "error");
          }
        });
      });
    } catch {
      showToast("Failed to load sales reports", "error");
    }
  }

  document.getElementById("export-gst-csv-btn")?.addEventListener("click", () => {
    if (!loadedSales.length) {
      showToast("No sales records to export", "error");
      return;
    }
    const headers = [
      "Invoice Number",
      "Date",
      "Customer Name",
      "Phone",
      "Payment Method",
      "Subtotal",
      "Discount",
      "GST Rate (%)",
      "Taxable Value",
      "CGST",
      "SGST",
      "Grand Total",
    ];
    const escCsv = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = loadedSales.map((s) => {
      const total = Number(s.total || 0);
      const rate = Number(s.gst?.ratePercent ?? s.gstRate ?? 0);
      const taxable = Number(s.gst?.taxableValue ?? total);
      const cgst = Number(s.gst?.cgst ?? 0);
      const sgst = Number(s.gst?.sgst ?? 0);
      return [
        s.invoiceNumber,
        new Date(s.createdAt).toLocaleString("en-IN"),
        s.customerName,
        s.customerPhone || "Walk-in",
        (s.paymentMethod || "cash").toUpperCase(),
        Number(s.subtotal || total),
        Number(s.discount || 0),
        rate,
        taxable,
        cgst,
        sgst,
        total,
      ]
        .map(escCsv)
        .join(",");
    });
    const csv = [headers.map(escCsv).join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `joc-gst-sales-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("GST Sales CSV exported");
  });

  daysSelect?.addEventListener("change", loadReports);
  searchInput?.addEventListener("input", loadReports);

  document.querySelectorAll(".close-sale-modal").forEach((b) =>
    b.addEventListener("click", () => {
      const modal = document.getElementById("edit-sale-modal");
      modal.classList.remove("active");
      modal.classList.add("hidden");
    })
  );

  document.getElementById("edit-sale-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = document.getElementById("edit-sale-id").value;
    const payload = {
      customerName: document.getElementById("edit-sale-name").value.trim(),
      customerPhone: document.getElementById("edit-sale-phone").value.trim(),
      paymentMethod: document.getElementById("edit-sale-payment").value,
      discount: Number(document.getElementById("edit-sale-discount").value || 0),
      notes: document.getElementById("edit-sale-notes").value.trim(),
    };
    const r = await apiFetch(`/api/admin/sales/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (r.ok) {
      showToast("Sales record updated");
      const modal = document.getElementById("edit-sale-modal");
      modal.classList.remove("active");
      modal.classList.add("hidden");
      loadReports();
    } else {
      const d = await r.json();
      showToast(d.error || "Failed to update sale", "error");
    }
  });

  loadReports();
});
