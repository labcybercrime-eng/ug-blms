
(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const SUBCOUNTIES = [
    "Ainabkoi", "Kapseret", "Kesses",
    "Moiben", "Soy", "Turbo"
  ];

  let businesses = [];
  let payments = [];
  let inspections = [];
  let currentUser = null;
  let currentRole = null;

  const db = () => window.UG_SUPABASE;

  function money(value) {
    return "KES " + Number(value || 0).toLocaleString("en-KE");
  }

  function safe(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;",
      '"': "&quot;", "'": "&#39;"
    })[c]);
  }

  function setText(id, value) {
    if ($(id)) $(id).textContent = value;
  }

  function notice(message, error = false) {
    const el = $("databaseStatus");
    if (el) {
      el.textContent = message;
      el.style.background = error ? "#fde4e4" : "#e4f5ec";
      el.style.color = error ? "#a52e2e" : "#176b45";
    }
  }

  function verifiedPaid(businessId) {
    return payments
      .filter(p =>
        p.business_id === businessId &&
        p.verification_status === "verified"
      )
      .reduce((sum, p) => sum + Number(p.amount), 0);
  }

  function statusOf(business) {
    if (business.record_status !== "verified") {
      return business.record_status === "disputed"
        ? "Disputed"
        : business.record_status === "inactive"
          ? "Inactive"
          : "Pending Verification";
    }

    const expiry = new Date(business.licence_expiry + "T00:00:00");
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    if (expiry < today) return "Expired";
    if (verifiedPaid(business.id) < Number(business.annual_fee)) {
      return "Unpaid";
    }
    return "Active";
  }

  function badge(status) {
    return `<span class="status">${safe(status)}</span>`;
  }

  async function audit(action, tableName, recordId, details = {}) {
    try {
      const { error } = await db().from("audit_logs").insert({
        user_id: currentUser.id,
        action,
        table_name: tableName,
        record_id: recordId,
        details
      });
      if (error) console.warn("Audit log:", error.message);
    } catch (error) {
      console.warn("Audit log:", error.message);
    }
  }

  async function loadUGData() {
    if (!db() || !currentUser) return;

    notice("Loading secure county records...");

    const results = await Promise.all([
      db().from("businesses").select("*").order("created_at", { ascending: false }),
      db().from("payments").select("*").order("created_at", { ascending: false }),
      db().from("inspections").select("*").order("inspection_date", { ascending: false })
    ]);

    const failed = results.find(result => result.error);

    if (failed) {
      notice("Database loading failed: " + failed.error.message, true);
      return;
    }

    businesses = results[0].data || [];
    payments = results[1].data || [];
    inspections = results[2].data || [];

    render();
    notice("Connected to Supabase. Live database records loaded.");
  }

  function render() {
    const active = businesses.filter(b => statusOf(b) === "Active");
    const expired = businesses.filter(b => statusOf(b) === "Expired");
    const unpaid = businesses.filter(b =>
      ["Unpaid", "Pending Verification"].includes(statusOf(b))
    );

    const totalFees = businesses
      .filter(b => b.record_status === "verified")
      .reduce((sum, b) => sum + Number(b.annual_fee), 0);

    const collected = payments
      .filter(p => p.verification_status === "verified")
      .reduce((sum, p) => sum + Number(p.amount), 0);

    const outstanding = Math.max(0, totalFees - collected);

    setText("totalBusinesses", businesses.length);
    setText("activeLicences", active.length);
    setText("expiredLicences", expired.length);
    setText("unpaidLicences", unpaid.length);

    if ($("dashboardBusinessTable")) {
      $("dashboardBusinessTable").innerHTML = businesses.slice(0, 10).map(b => `
        <tr>
          <td>${safe(b.business_name)}</td>
          <td>${safe(b.licence_number)}</td>
          <td>${safe(b.sub_county)}</td>
          <td>${badge(statusOf(b))}</td>
        </tr>
      `).join("") || "<tr><td colspan='4'>No business records found.</td></tr>";
    }

    if ($("businessTable")) {
      $("businessTable").innerHTML = businesses.map(b => `
        <tr>
          <td>${safe(b.business_name)}</td>
          <td>${safe(b.licence_number)}</td>
          <td>${safe(b.owner_name)}</td>
          <td>${safe(b.sub_county)}</td>
          <td>${money(b.annual_fee)}</td>
          <td>${safe(b.licence_expiry)}</td>
          <td>${badge(statusOf(b))}</td>
        </tr>
      `).join("") || "<tr><td colspan='7'>No registered businesses.</td></tr>";
    }

    if ($("licenceTable")) {
      $("licenceTable").innerHTML = businesses.map(b => `
        <tr>
          <td>${safe(b.business_name)}</td>
          <td>${safe(b.licence_number)}</td>
          <td>${safe(b.licence_expiry)}</td>
          <td>${money(b.annual_fee)}</td>
          <td>${money(verifiedPaid(b.id))}</td>
          <td>${badge(statusOf(b))}</td>
        </tr>
      `).join("") || "<tr><td colspan='6'>No licence records.</td></tr>";
    }

    if ($("paymentTable")) {
      const canVerify = ["super_admin", "revenue_officer"].includes(currentRole);

      $("paymentTable").innerHTML = payments.map(p => {
        const business = businesses.find(b => b.id === p.business_id);
        const action = canVerify && p.verification_status === "pending"
          ? `<button type="button" data-verify="${safe(p.id)}">Verify</button>`
          : "";

        return `
          <tr>
            <td>${safe(business?.business_name || "Unknown business")}</td>
            <td>${safe(p.payment_reference)}</td>
            <td>${money(p.amount)}</td>
            <td>${safe(p.payment_method)}</td>
            <td>${safe(p.payment_date)}</td>
            <td>${safe(p.verification_status)} ${action}</td>
          </tr>
        `;
      }).join("") || "<tr><td colspan='6'>No payment records.</td></tr>";
    }

    if ($("complianceOverview")) {
      const denominator = businesses.length || 1;
      $("complianceOverview").innerHTML = `
        <p>Active licences: ${active.length}</p>
        <div class="progress"><div style="width:${active.length / denominator * 100}%"></div></div>
        <p>Expired licences: ${expired.length}</p>
        <div class="progress"><div style="width:${expired.length / denominator * 100}%;background:#d64d4d"></div></div>
        <p>Unpaid or pending: ${unpaid.length}</p>
        <div class="progress"><div style="width:${unpaid.length / denominator * 100}%;background:#d88a28"></div></div>
      `;
    }

    const locationHTML = SUBCOUNTIES.map(name => {
      const count = businesses.filter(b => b.sub_county === name).length;
      return `<div class="record"><strong>${name}</strong><p>${count} registered businesses</p></div>`;
    }).join("");

    if ($("locationOverview")) $("locationOverview").innerHTML = locationHTML;
    if ($("allLocations")) $("allLocations").innerHTML = locationHTML;

    setText("reportFees", money(totalFees));
    setText("reportPayments", money(collected));
    setText("reportBalance", money(outstanding));

    renderInspections();
  }

  function renderInspections() {
    if (!$("inspectionList")) return;

    $("inspectionList").innerHTML = inspections.map(i => {
      const business = businesses.find(b => b.id === i.business_id);
      return `
        <div class="record">
          <strong>${safe(business?.business_name || "Unknown business")}</strong>
          <p>${safe(i.inspection_date)} — ${safe(i.compliance_status)}</p>
          <p>${safe(i.findings)}</p>
          <p>${safe(i.location_description || "")}</p>
        </div>
      `;
    }).join("") || "<p>No inspection records yet.</p>";
  }

  /* NAVIGATION */

  window.navigate = function(page) {
    document.querySelectorAll(".page").forEach(section => {
      section.classList.toggle("active", section.id === page);
    });

    document.querySelectorAll(".nav-link").forEach(link => {
      link.classList.toggle("active", link.dataset.page === page);
    });

    const titles = {
      dashboard: "County Dashboard",
      businesses: "Business Register",
      licences: "Licence Management",
      payments: "Payment Management",
      inspections: "Field Inspections",
      locations: "County Locations",
      reports: "Reports and Analytics",
      users: "County Officers",
      settings: "System Settings"
    };

    setText("pageTitle", titles[page] || "UG-BLMS");
    if ($("sidebar")) $("sidebar").classList.remove("open");
  };

  document.querySelectorAll(".nav-link").forEach(link => {
    link.addEventListener("click", event => {
      event.preventDefault();
      window.navigate(link.dataset.page);
    });
  });

  document.querySelectorAll("[data-go]").forEach(button => {
    button.addEventListener("click", () => window.navigate(button.dataset.go));
  });

  if ($("menuBtn")) {
    $("menuBtn").addEventListener("click", () => {
      $("sidebar").classList.toggle("open");
    });
  }

  /* BUSINESS REGISTRATION */

  if ($("businessForm")) {
    $("businessForm").addEventListener("submit", async event => {
      event.preventDefault();
      if (!currentUser) return alert("Please sign in first.");

      const button = event.submitter;
      if (button) button.disabled = true;

      try {
        const record = {
          business_name: $("businessName").value.trim(),
          owner_name: $("businessOwner").value.trim(),
          phone: $("businessPhone").value.trim(),
          licence_number: $("licenceNumber").value.trim(),
          category: $("businessCategory").value,
          sub_county: $("businessSubcounty").value,
          ward: $("businessWard").value.trim(),
          physical_location: $("businessLocation").value.trim(),
          annual_fee: Number($("annualFee").value),
          licence_expiry: $("expiryDate").value,
          record_status: "pending_verification",
          created_by: currentUser.id
        };

        const { data, error } = await db()
          .from("businesses")
          .insert(record)
          .select()
          .single();

        if (error) throw error;

        await audit("business_registered", "businesses", data.id, {
          licence_number: data.licence_number
        });

        $("businessForm").reset();
        await loadUGData();
        alert("Business record saved. It is pending verification.");
      } catch (error) {
        alert("Could not save business: " + error.message);
      } finally {
        if (button) button.disabled = false;
      }
    });
  }

  /* PAYMENT RECORDING */

  if ($("paymentForm")) {
    $("paymentForm").addEventListener("submit", async event => {
      event.preventDefault();
      if (!currentUser) return alert("Please sign in first.");

      const button = event.submitter;
      if (button) button.disabled = true;

      try {
        const licence = $("paymentLicence").value.trim().toLowerCase();
        const business = businesses.find(
          b => b.licence_number.toLowerCase() === licence
        );

        if (!business) throw new Error("Licence number was not found.");

        const record = {
          business_id: business.id,
          amount: Number($("paymentAmount").value),
          payment_reference: $("paymentReference").value.trim(),
          payment_method: $("paymentMethod").value,
          payment_date: new Date().toISOString(),
          verification_status: "pending"
        };

        const { data, error } = await db()
          .from("payments")
          .insert(record)
          .select()
          .single();

        if (error) throw error;

        await audit("payment_recorded_pending_verification", "payments", data.id, {
          payment_reference: data.payment_reference,
          amount: data.amount
        });

        $("paymentForm").reset();
        await loadUGData();
        alert("Payment record saved as PENDING. No revenue has been verified.");
      } catch (error) {
        alert("Could not save payment: " + error.message);
      } finally {
        if (button) button.disabled = false;
      }
    });
  }

  /* PAYMENT VERIFICATION */

  if ($("paymentTable")) {
    $("paymentTable").addEventListener("click", async event => {
      const button = event.target.closest("[data-verify]");
      if (!button) return;

      if (!["super_admin", "revenue_officer"].includes(currentRole)) {
        return alert("Your role cannot verify payments.");
      }

      if (!confirm("Confirm that the payment has been verified against an authorized revenue source?")) {
        return;
      }

      button.disabled = true;

      const paymentId = button.dataset.verify;

      const { data, error } = await db()
        .from("payments")
        .update({
          verification_status: "verified",
          verified_by: currentUser.id
        })
        .eq("id", paymentId)
        .eq("verification_status", "pending")
        .select()
        .maybeSingle();

      if (error || !data) {
        alert("Verification failed: " + (error?.message || "Record was not updated. Check permissions."));
        button.disabled = false;
        return;
      }

      await audit("payment_verified", "payments", paymentId, {});
      await loadUGData();
      alert("Payment marked verified.");
    });
  }

  /* INSPECTION RECORDING */

  if ($("inspectionForm")) {
    $("inspectionForm").addEventListener("submit", async event => {
      event.preventDefault();
      if (!currentUser) return alert("Please sign in first.");

      const button = event.submitter;
      if (button) button.disabled = true;

      try {
        const licence = $("inspectionLicence").value.trim().toLowerCase();
        const business = businesses.find(
          b => b.licence_number.toLowerCase() === licence
        );

        if (!business) throw new Error("Licence number was not found.");

        const status = $("inspectionStatus").value
          .trim().toLowerCase()
          .replace(/\s+/g, "_");

        const record = {
          business_id: business.id,
          officer_id: currentUser.id,
          inspection_date: new Date(
            $("inspectionDate").value + "T12:00:00"
          ).toISOString(),
          findings: $("inspectionFindings").value.trim(),
          compliance_status: status,
          location_description: $("inspectionLocation").value.trim()
        };

        const { data, error } = await db()
          .from("inspections")
          .insert(record)
          .select()
          .single();

        if (error) throw error;

        await audit("inspection_recorded", "inspections", data.id, {});
        $("inspectionForm").reset();
        await loadUGData();
        alert("Inspection saved to the database.");
      } catch (error) {
        alert("Could not save inspection: " + error.message);
      } finally {
        if (button) button.disabled = false;
      }
    });
  }

  /* CSV EXPORT */

  function exportCSV() {
    const headers = [
      "Business", "Owner", "Phone", "Licence", "Category",
      "Subcounty", "Ward", "Location", "Annual Fee",
      "Verified Paid", "Expiry", "Record Status", "Calculated Status"
    ];

    const rows = businesses.map(b => [
      b.business_name, b.owner_name, b.phone, b.licence_number,
      b.category, b.sub_county, b.ward, b.physical_location,
      b.annual_fee, verifiedPaid(b.id), b.licence_expiry,
      b.record_status, statusOf(b)
    ]);

    const csv = [headers, ...rows].map(row =>
      row.map(value =>
        '"' + String(value ?? "").replace(/"/g, '""') + '"'
      ).join(",")
    ).join("\n");

    const blob = new Blob(["\uFEFF" + csv], {
      type: "text/csv;charset=utf-8"
    });

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "UG-BLMS-business-register.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  if ($("exportBusinesses")) {
    $("exportBusinesses").addEventListener("click", exportCSV);
  }
  if ($("exportReport")) {
    $("exportReport").addEventListener("click", exportCSV);
  }

  // Called by the authentication module after officer access is approved.
  window.loadUGData = async function(profile, user) {
    currentUser = user;
    currentRole = profile.role;
    await loadUGData();
  };

  // No demo records are created or displayed.
  notice("Waiting for authorized officer sign-in.");
})();

