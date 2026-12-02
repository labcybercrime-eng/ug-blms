
(() => {
  const app = document.querySelector(".app");

  if (!window.supabase || !window.SUPABASE_URL || !window.SUPABASE_KEY) {
    alert("Supabase configuration is missing. Check config.js.");
    return;
  }

  const db = window.supabase.createClient(
    window.SUPABASE_URL,
    window.SUPABASE_KEY
  );

  window.UG_SUPABASE = db;

  // Hide dashboard until an authorized officer signs in.
  app.style.display = "none";

  const login = document.createElement("div");
  login.id = "ugLogin";
  login.innerHTML = `
    <div class="ug-login-card">
      <div class="ug-login-logo">UG</div>
      <h1>UG-BLMS</h1>
      <p>Uasin Gishu County<br>Business Licence Management System</p>

      <form id="ugLoginForm">
        <label>Email Address</label>
        <input id="ugEmail" type="email" required
          placeholder="Officer email address">

        <label>Password</label>
        <input id="ugPassword" type="password" required
          placeholder="Enter password">

        <button id="ugLoginButton" type="submit">
          Sign In Securely
        </button>
      </form>

      <p id="ugLoginMessage" role="status">
        Authorized county officers only.
      </p>
      <small>UG-BLMS • Secure Officer Access</small>
    </div>
  `;

  document.body.appendChild(login);

  const style = document.createElement("style");
  style.textContent = `
    #ugLogin {
      min-height:100vh;
      display:flex;
      align-items:center;
      justify-content:center;
      padding:20px;
      background:#edf2f7;
      font-family:Arial,sans-serif;
    }
    .ug-login-card {
      background:white;
      width:100%;
      max-width:410px;
      padding:30px;
      border-radius:15px;
      box-shadow:0 10px 35px rgba(0,0,0,.09);
      text-align:center;
    }
    .ug-login-logo {
      background:#15966b;
      color:white;
      display:inline-block;
      padding:17px;
      border-radius:12px;
      font-size:23px;
      font-weight:bold;
    }
    .ug-login-card h1 {
      color:#10243a;
      margin:17px 0 5px;
    }
    .ug-login-card p {
      line-height:1.6;
      color:#78899b;
      font-size:13px;
    }
    .ug-login-card label {
      display:block;
      text-align:left;
      font-size:12px;
      margin:15px 0 6px;
      font-weight:bold;
    }
    .ug-login-card input {
      width:100%;
      padding:13px;
      border:1px solid #dce4ec;
      border-radius:7px;
      margin-bottom:5px;
      box-sizing:border-box;
    }
    #ugLoginButton {
      width:100%;
      padding:14px;
      border:0;
      border-radius:7px;
      background:#1765a3;
      color:white;
      font-weight:bold;
      margin-top:18px;
      cursor:pointer;
    }
    #ugLoginMessage {
      min-height:35px;
      margin-top:15px;
    }
    .ug-login-card small {
      color:#78899b;
    }
    #ugLogoutButton {
      border:0;
      border-radius:6px;
      padding:9px 12px;
      background:#fde4e4;
      color:#a52e2e;
      cursor:pointer;
    }
  `;
  document.head.appendChild(style);

  const form = document.getElementById("ugLoginForm");
  const message = document.getElementById("ugLoginMessage");
  const button = document.getElementById("ugLoginButton");

  const permissions = {
    super_admin: [
      "dashboard", "businesses", "licences", "payments",
      "inspections", "locations", "reports", "users", "settings"
    ],
    revenue_officer: [
      "dashboard", "payments", "reports"
    ],
    licensing_officer: [
      "dashboard", "businesses", "licences",
      "inspections", "locations", "reports"
    ],
    field_inspector: [
      "dashboard", "inspections", "locations"
    ],
    auditor: [
      "dashboard", "businesses", "licences",
      "payments", "inspections", "reports"
    ]
  };

  function showMessage(text, error = false) {
    message.textContent = text;
    message.style.color = error ? "#b42318" : "#16734d";
  }

  function showLogin() {
    app.style.display = "none";
    login.style.display = "flex";
  }

  function showDashboard(profile, user) {
    const allowed = permissions[profile.role];

    if (!profile.active || !allowed) {
      showLogin();
      showMessage(
        "This account has no authorized system role. Contact the system administrator.",
        true
      );
      return;
    }

    login.style.display = "none";
    app.style.display = "flex";

    // Restrict navigation according to assigned officer role.
    document.querySelectorAll(".nav-link").forEach(link => {
      const permitted = allowed.includes(link.dataset.page);
      link.style.display = permitted ? "" : "none";
    });

    document.querySelectorAll("[data-go]").forEach(element => {
      element.style.display =
        allowed.includes(element.dataset.go) ? "" : "none";
    });

    // Add authenticated officer details and logout control.
    const topbar = document.querySelector(".topbar-right");
    topbar.innerHTML = `
      <span class="demo-tag">${profile.role.replaceAll("_", " ").toUpperCase()}</span>
      <span class="officer-email">${user.email || ""}</span>
      <button id="ugLogoutButton">Sign Out</button>
    `;

    document.getElementById("ugLogoutButton").onclick = async () => {
      const { error } = await db.auth.signOut();
      if (error) {
        alert("Sign out failed: " + error.message);
      } else {
        showLogin();
      }
    };

    // Open an allowed page.
    const firstPage = allowed.includes("dashboard")
      ? "dashboard"
      : allowed[0];

    if (typeof navigate === "function") {
  navigate(firstPage);
}

if (typeof window.loadUGData === "function") {
  window.loadUGData(profile, user);
}
  async function verifyUser(user) {
    showMessage("Checking officer permissions...");

    const { data: profile, error } = await db
      .from("profiles")
      .select("id, full_name, role, active")
      .eq("id", user.id)
      .maybeSingle();

    if (error) {
      showLogin();
      showMessage(
        "Could not verify your officer profile: " + error.message,
        true
      );
      return;
    }

    if (!profile) {
      showLogin();
      showMessage(
        "Officer profile not found. Contact the system administrator.",
        true
      );
      return;
    }

    showDashboard(profile, user);
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();

    button.disabled = true;
    button.textContent = "Signing in...";
    showMessage("Authenticating your account...");

    try {
      const { data, error } = await db.auth.signInWithPassword({
        email: document.getElementById("ugEmail").value.trim(),
        password: document.getElementById("ugPassword").value
      });

      if (error) {
        showMessage(error.message, true);
        return;
      }

      await verifyUser(data.user);
    } catch (error) {
      showMessage("Login error: " + error.message, true);
    } finally {
      button.disabled = false;
      button.textContent = "Sign In Securely";
    }
  });

  // Restore a previously authenticated session.
  db.auth.getSession().then(({ data, error }) => {
    if (error) {
      showMessage("Could not check session: " + error.message, true);
      return;
    }

    if (data.session) {
      verifyUser(data.session.user);
    } else {
      showLogin();
    }
  });

  // Handle session expiry or sign-out in another tab.
  db.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT" || !session) {
      showLogin();
    }
  });

})();

