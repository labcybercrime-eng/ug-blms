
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
  let qrScanner = null;
  let qrScannerRunning = false;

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
      const visibleBusinesses = businesses.filter(b => {
        const search = ($("businessSearch")?.value || "").trim().toLowerCase();
        const subcounty = $("businessSubcountyFilter")?.value || "";
        const status = $("businessStatusFilter")?.value || "";

        const matchesSearch = !search || [
          b.business_name, b.owner_name, b.licence_number
        ].some(value => String(value || "").toLowerCase().includes(search));

        const matchesSubcounty = !subcounty || b.sub_county === subcounty;
        const matchesStatus = !status || statusOf(b) === status;

        return matchesSearch && matchesSubcounty && matchesStatus;
      });

      setText(
        "businessResultCount",
        `Showing ${visibleBusinesses.length} of ${businesses.length} businesses`
      );

      $("businessTable").innerHTML = visibleBusinesses.map(b => `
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
          <td>${statusOf(b) === "Active"
            ? `<button type="button" class="secondary-btn" data-print-licence="${safe(b.id)}">Generate / Print</button>`
            : `<span class="muted">Not eligible</span>`}</td>
        </tr>
      `).join("") || "<tr><td colspan='7'>No licence records.</td></tr>";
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
    if (page !== "qrscanner") stopQrScanner();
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
      qrscanner: "QR Licence Scanner",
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


  /* QR LICENCE SCANNER */

  function showQrResult(message) {
    const result = $("qrScanResult");
    if (result) result.innerHTML = message;
  }

  async function verifyScannedLicence(decodedText) {
    let reference;

    try {
      reference = JSON.parse(decodedText);
    } catch {
      showQrResult("<h3>Invalid QR reference</h3><p>This is not a recognized UG-BLMS licence QR code.</p>");
      return;
    }

    if (!reference || reference.type !== "UG-BLMS-LICENCE-REFERENCE" || !reference.licence_number) {
      showQrResult("<h3>Unrecognized QR code</h3><p>This QR code does not contain a supported UG-BLMS licence reference.</p>");
      return;
    }

    const licenceNumber = String(reference.licence_number).trim();

    if (!licenceNumber || licenceNumber.length > 100) {
      showQrResult("<h3>Invalid licence number</h3>");
      return;
    }

    showQrResult("<h3>Checking online database...</h3><p>Please wait...</p>");

    try {
      if (!db() || !currentUser) {
        throw new Error("You must be signed in to verify licences.");
      }

      const { data: business, error: businessError } = await db()
        .from("businesses")
        .select("*")
        .eq("licence_number", licenceNumber)
        .maybeSingle();

      if (businessError) throw businessError;

      if (!business) {
        showQrResult(`
          <h3>Licence not found</h3>
          <p>No matching licence was found in the online database.</p>
          <p><strong>Scanned licence:</strong> ${safe(licenceNumber)}</p>
        `);
        return;
      }

      const mismatches = [];

      if (String(reference.business_name || "").trim().toLowerCase() !==
          String(business.business_name || "").trim().toLowerCase()) {
        mismatches.push("Business name");
      }

      if (String(reference.expiry_date || "") !== String(business.licence_expiry || "")) {
        mismatches.push("Expiry date");
      }

      if (String(reference.sub_county || "").trim().toLowerCase() !==
          String(business.sub_county || "").trim().toLowerCase()) {
        mismatches.push("Sub-county");
      }

      if (reference.annual_fee !== undefined &&
          Number(reference.annual_fee) !== Number(business.annual_fee)) {
        mismatches.push("Annual fee");
      }

      if (mismatches.length) {
        showQrResult(`
          <h3>QR REFERENCE MISMATCH</h3>
          <p><strong>Different details:</strong> ${safe(mismatches.join(", "))}</p>
          <p><strong>Database business:</strong> ${safe(business.business_name)}</p>
          <p><strong>Database licence:</strong> ${safe(business.licence_number)}</p>
          <p>Do not rely on the printed QR details.</p>
        `);
        return;
      }

      const { data: paymentRows, error: paymentError } = await db()
        .from("payments")
        .select("amount")
        .eq("business_id", business.id)
        .eq("verification_status", "verified");

      const paymentStatusAvailable = !paymentError;
      const paymentTotal = paymentStatusAvailable
        ? (paymentRows || []).reduce((total, p) => total + Number(p.amount || 0), 0)
        : 0;

      let status = "Unconfirmed";

      if (business.record_status !== "verified") {
        status = business.record_status === "disputed"
          ? "Disputed"
          : business.record_status === "inactive"
            ? "Inactive"
            : "Pending Verification";
      } else if (!business.licence_expiry ||
          new Date(business.licence_expiry + "T23:59:59") < new Date()) {
        status = "Expired";
      } else if (!paymentStatusAvailable) {
        status = "Payment status unavailable";
      } else if (paymentTotal < Number(business.annual_fee || 0)) {
        status = "Unpaid";
      } else {
        status = "Active";
      }

      try {
        await audit("online_qr_verification", "businesses", business.id, {
          licence_number: business.licence_number,
          result: status,
          payment_lookup_successful: paymentStatusAvailable
        });
      } catch (auditError) {
        console.warn("QR audit could not be recorded:", auditError);
      }

      showQrResult(`
        <h3>ONLINE DATABASE RECORD FOUND</h3>
        <p><strong>Business:</strong> ${safe(business.business_name)}</p>
        <p><strong>Owner:</strong> ${safe(business.owner_name)}</p>
        <p><strong>Licence:</strong> ${safe(business.licence_number)}</p>
        <p><strong>Sub-county:</strong> ${safe(business.sub_county)}</p>
        <p><strong>Expiry:</strong> ${safe(business.licence_expiry)}</p>
        <p><strong>Annual fee:</strong> ${safe(money(business.annual_fee))}</p>
        <p><strong>Verified payments:</strong> ${
          paymentStatusAvailable ? safe(money(paymentTotal)) : "Could not be retrieved"
        }</p>
        <p><strong>Online database status:</strong> ${safe(status)}</p>
        <p class="qr-warning">
          ${paymentStatusAvailable
            ? "Details checked against the online database."
            : "Payment verification could not be completed. Do not treat this licence as confirmed active."
          }
          A database match alone is not cryptographic proof of document authenticity.
        </p>
      `);

    } catch (error) {
      console.error("Online QR verification error:", error);
      showQrResult(`
        <h3>Online verification failed</h3>
        <p>The database could not complete this verification.</p>
        <p><strong>Reason:</strong> ${safe(error.message || error)}</p>
        <p>Check your internet connection and account permissions.</p>
      `);
    }
  }

  async function stopQrScanner() {
    if (!qrScanner || !qrScannerRunning) return;

    try {
      await qrScanner.stop();
      qrScannerRunning = false;
      if ($("qrScannerStatus")) {
        $("qrScannerStatus").textContent = "Scanner stopped.";
      }
    } catch (error) {
      console.warn("QR scanner stop:", error);
    }
  }

  async function startQrScanner() {
    if (qrScannerRunning) return;

    if (!window.Html5Qrcode) {
      setText("qrScannerStatus", "Scanner library could not load. Check your internet connection and reload.");
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setText("qrScannerStatus", "Camera access requires HTTPS or localhost and a supported browser.");
      return;
    }

    try {
      setText("qrScannerStatus", "Requesting camera access...");
      showQrResult("<p>Point your camera at a UG-BLMS licence QR code.</p>");

      if (!qrScanner) {
        qrScanner = new Html5Qrcode("qrReader");
      }

      const cameras = await Html5Qrcode.getCameras();

      if (!cameras || !cameras.length) {
        setText("qrScannerStatus", "No camera was found on this device.");
        return;
      }

      const backCamera = cameras.find(camera =>
        /back|rear|environment/i.test(camera.label)
      );
      const cameraId = (backCamera || cameras[0]).id;

      await qrScanner.start(
        cameraId,
        { fps: 10, qrbox: { width: 240, height: 240 } },
        async decodedText => {
          await stopQrScanner();
          setText("qrScannerStatus", "QR code scanned.");
          verifyScannedLicence(decodedText);
        },
        () => {}
      );

      qrScannerRunning = true;
      setText("qrScannerStatus", "Camera active. Point it at the licence QR code.");
    } catch (error) {
      qrScannerRunning = false;
      setText("qrScannerStatus", "Could not start camera: " + safe(error.message || error));
    }
  }

  if ($("startQrScanner")) {
    $("startQrScanner").addEventListener("click", startQrScanner);
  }

  if ($("stopQrScanner")) {
    $("stopQrScanner").addEventListener("click", stopQrScanner);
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

  /* DIGITAL LICENCE GENERATION */

  function printDigitalLicence(businessId) {
    const business = businesses.find(b => String(b.id) === String(businessId));

    if (!business) {
      alert("Business record not found.");
      return;
    }

    if (statusOf(business) !== "Active") {
      alert("Only active, verified and fully paid businesses qualify.");
      return;
    }

    if (typeof window.QRCode !== "function") {
      alert("QR library is unavailable. Check your internet connection and reload the page.");
      return;
    }

    const reference = {
      type: "UG-BLMS-LICENCE-REFERENCE",
      version: 1,
      licence_number: business.licence_number,
      business_name: business.business_name,
      sub_county: business.sub_county,
      expiry_date: business.licence_expiry,
      annual_fee: Number(business.annual_fee),
      status: "Active"
    };

    const qrHolder = document.createElement("div");
    qrHolder.style.position = "fixed";
    qrHolder.style.left = "-10000px";
    document.body.appendChild(qrHolder);

    try {
      new QRCode(qrHolder, {
        text: JSON.stringify(reference),
        width: 180,
        height: 180,
        correctLevel: QRCode.CorrectLevel.M
      });
    } catch (error) {
      qrHolder.remove();
      alert("Could not generate QR code: " + error.message);
      return;
    }

    const canvas = qrHolder.querySelector("canvas");
    const image = qrHolder.querySelector("img");
    const qrImage = canvas ? canvas.toDataURL("image/png") : image?.src;

    qrHolder.remove();

    if (!qrImage) {
      alert("QR code image could not be created.");
      return;
    }

    const w = window.open("", "_blank");

    if (!w) {
      alert("Allow pop-ups in Chrome to print the licence.");
      return;
    }

    const escapeHTML = value => safe(value);

    w.document.write(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Business Licence - ${escapeHTML(business.licence_number)}</title>
<style>
* { box-sizing: border-box; }
body {
  font-family: Arial, sans-serif;
  color: #172033;
  margin: 0;
  padding: 28px;
  background: #fff;
}
.licence {
  max-width: 800px;
  margin: auto;
  border: 3px solid #183b65;
  padding: 28px;
  position: relative;
}
.header {
  text-align: center;
  border-bottom: 2px solid #183b65;
  padding-bottom: 18px;
}
.header h1 { margin: 5px 0; font-size: 24px; }
.header p { margin: 5px; }
.prototype {
  text-align: center;
  color: #a52a2a;
  border: 2px solid #a52a2a;
  padding: 9px;
  font-weight: bold;
  margin: 20px 0;
}
h2 { text-align: center; margin: 22px 0; }
.details {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 18px;
}
.field {
  border-bottom: 1px solid #ccd3df;
  padding: 10px 0;
}
.field strong { display: block; font-size: 12px; color: #586579; }
.field span { display: block; margin-top: 6px; font-weight: bold; }
.qr-area {
  text-align: center;
  margin: 25px auto;
}
.qr-area img { width: 180px; height: 180px; }
.notice {
  font-size: 12px;
  line-height: 1.6;
  text-align: center;
  color: #596579;
}
.footer {
  text-align: center;
  border-top: 1px solid #ccd3df;
  margin-top: 22px;
  padding-top: 14px;
  font-size: 12px;
}
@media print {
  body { padding: 0; }
  .licence { border: 3px solid #183b65; }
  @page { size: A4; margin: 12mm; }
}
</style>
</head>
<body>
<main class="licence">
  <header class="header">
    <h1>UASIN GISHU COUNTY</h1>
    <p>Business Licence Management System</p>
    <p>County-wide prototype document</p>
  </header>

  <div class="prototype">PROTOTYPE / SAMPLE — NOT AN OFFICIAL COUNTY PERMIT</div>

  <h2>BUSINESS LICENCE RECORD</h2>

  <div class="details">
    <div class="field"><strong>BUSINESS NAME</strong><span>${escapeHTML(business.business_name)}</span></div>
    <div class="field"><strong>BUSINESS OWNER</strong><span>${escapeHTML(business.owner_name)}</span></div>
    <div class="field"><strong>LICENCE NUMBER</strong><span>${escapeHTML(business.licence_number)}</span></div>
    <div class="field"><strong>SUB-COUNTY</strong><span>${escapeHTML(business.sub_county)}</span></div>
    <div class="field"><strong>ANNUAL LICENCE FEE</strong><span>${escapeHTML(money(business.annual_fee))}</span></div>
    <div class="field"><strong>VERIFIED PAYMENT</strong><span>${escapeHTML(money(verifiedPaid(business.id)))}</span></div>
    <div class="field"><strong>EXPIRY DATE</strong><span>${escapeHTML(business.licence_expiry)}</span></div>
    <div class="field"><strong>RECORD STATUS</strong><span>ACTIVE</span></div>
  </div>

  <div class="qr-area">
    <img src="${qrImage}" alt="Licence reference QR code">
    <p><strong>LICENCE REFERENCE QR CODE</strong></p>
  </div>

  <p class="notice">
    This QR code contains a reference to the licence details printed above.
    It does not independently authenticate this document or provide live
    online verification. Confirm the record through an authorized UG-BLMS
    officer before relying on it.
  </p>

  <footer class="footer">
    UG-BLMS Prototype | Uasin Gishu County, Kenya
  </footer>
</main>
<script>
window.onload = () => setTimeout(() => window.print(), 500);
</script>
</body>
</html>`);

    w.document.close();
    w.focus();
  }

  if ($("licenceTable")) {
    $("licenceTable").addEventListener("click", event => {
      const button = event.target.closest("[data-print-licence]");
      if (!button) return;
      printDigitalLicence(button.dataset.printLicence);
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

  ["businessSearch", "businessSubcountyFilter", "businessStatusFilter"].forEach(id => {
    if ($(id)) {
      $(id).addEventListener(
        id === "businessSearch" ? "input" : "change",
        render
      );
    }
  });

  if ($("resetBusinessFilters")) {
    $("resetBusinessFilters").addEventListener("click", () => {
      if ($("businessSearch")) $("businessSearch").value = "";
      if ($("businessSubcountyFilter")) $("businessSubcountyFilter").value = "";
      if ($("businessStatusFilter")) $("businessStatusFilter").value = "";
      render();
    });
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

