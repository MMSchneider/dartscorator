/*
 * Dart Scorator - Your darts night, on the big screen.
 * Copyright (C) 2026 Mike Schneider
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

// Mail tab of the settings page: the SMTP server the app uses to send statistics mails.
// The backend is php/mail_settings.php. The password is write-only: the server never sends it back, an empty
// password field keeps the stored one.
(function () {
  const API = "./php/mail_settings.php";
  const root = document.getElementById("mail-controls");
  const messageBox = document.getElementById("mail-message");
  let state = null;
  let messageTimer = null;
  let busy = false;

  const PRESETS = {
    gmail: ["Gmail", "smtp.gmail.com", 587, "tls", "Gmail needs an app password (Google account, 2-step verification), not the normal password."],
    outlook: ["Outlook / Microsoft 365", "smtp.office365.com", 587, "tls", ""],
    icloud: ["iCloud Mail", "smtp.mail.me.com", 587, "tls", "iCloud needs an app-specific password."],
    gmx: ["GMX", "mail.gmx.net", 587, "tls", ""],
    web: ["WEB.DE", "smtp.web.de", 587, "tls", ""],
    strato: ["Strato", "smtp.strato.de", 587, "tls", ""],
    ionos: ["IONOS", "smtp.ionos.de", 587, "tls", ""],
  };
  const SECURE = {
    tls: ["STARTTLS (port 587, recommended)", 587],
    ssl: ["SSL/TLS (port 465)", 465],
    none: ["None (port 25, not encrypted)", 25],
  };
  const SOURCES = {
    saved: ["success", "Saved here"],
    default: ["secondary", "Server default"],
    none: ["warning", "Not set up"],
  };

  const escapeHtml = (text) =>
    String(text).replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
    );

  function showMessage(text, type = "success", duration = 8000) {
    messageBox.className = `alert alert-${type}`;
    messageBox.textContent = text;
    clearTimeout(messageTimer);
    if (duration) messageTimer = setTimeout(() => messageBox.classList.add("d-none"), duration);
  }

  async function request(action, form) {
    const data = form ? new FormData(form) : new FormData();
    data.set("action", action);
    const response = await fetch(API, { method: "POST", body: data });
    const text = await response.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      throw new Error(`Unexpected answer from the server (${response.status})`);
    }
    if (!response.ok || json.error) throw new Error(json.error || `Server error ${response.status}`);
    return json;
  }

  async function load() {
    try {
      const response = await fetch(`${API}?action=get`, { cache: "no-store" });
      state = await response.json();
      if (!response.ok || state.error) throw new Error(state.error || response.status);
      render();
    } catch (error) {
      root.innerHTML = `<div class="alert alert-danger mb-0">${escapeHtml(error.message)}</div>`;
    }
  }

  function render() {
    busy = false; // a fresh form has fresh buttons
    const s = state.settings;
    const [sourceClass, sourceText] = SOURCES[state.source] || SOURCES.none;
    const presetOptions = Object.entries(PRESETS)
      .map(([id, p]) => `<option value="${id}">${escapeHtml(p[0])}</option>`)
      .join("");
    const secureOptions = Object.entries(SECURE)
      .map(([id, [label]]) => `<option value="${id}" ${s.secure === id ? "selected" : ""}>${label}</option>`)
      .join("");
    const testTo = s.admin_email || s.from_email || (s.username.includes("@") ? s.username : "");

    root.innerHTML = `
      <form id="mail-form" autocomplete="off" novalidate>
        <section class="panel">
          <div class="panel-head">
            <h2 class="panel-title">Mail server</h2>
            <span class="badge text-bg-${sourceClass}">${sourceText}</span>
          </div>
          <p class="panel-hint">
            The server (SMTP) that sends the statistics e-mails. Use the data of your e-mail provider.
            ${state.source === "default" ? "Right now the default of this installation is used; saving here replaces it." : ""}
          </p>
          <div class="row g-3">
            <div class="col-12">
              <label class="form-label" for="mail-preset">Quick fill</label>
              <select class="form-select" id="mail-preset">
                <option value="">Choose a provider...</option>${presetOptions}
              </select>
              <div class="form-text" id="mail-preset-hint"></div>
            </div>
            <div class="col-12 col-md-8">
              <label class="form-label" for="mail-host">Server</label>
              <input class="form-control" id="mail-host" name="host" value="${escapeHtml(s.host)}"
                placeholder="smtp.example.com" inputmode="url" autocapitalize="none" spellcheck="false" />
            </div>
            <div class="col-6 col-md-4">
              <label class="form-label" for="mail-port">Port</label>
              <input class="form-control" id="mail-port" name="port" type="number" min="1" max="65535" value="${s.port}" />
            </div>
            <div class="col-12 col-md-6">
              <label class="form-label" for="mail-secure">Encryption</label>
              <select class="form-select" id="mail-secure" name="secure">${secureOptions}</select>
            </div>
            <div class="col-12 col-md-6">
              <label class="form-label" for="mail-username">User name</label>
              <input class="form-control" id="mail-username" name="username" value="${escapeHtml(s.username)}"
                placeholder="usually your e-mail address" autocomplete="off" autocapitalize="none" spellcheck="false" />
            </div>
            <div class="col-12 col-md-6">
              <label class="form-label" for="mail-password">Password</label>
              <div class="input-group">
                <input class="form-control" id="mail-password" name="password" type="password"
                  autocomplete="new-password" placeholder="${s.password_set ? "Saved - leave empty to keep" : "Password of the mail account"}" />
                <button class="btn btn-outline-secondary" type="button" id="mail-password-toggle" title="Show / hide" aria-label="Show or hide the password">
                  <i class="fas fa-eye"></i>
                </button>
              </div>
              <div class="form-text">${s.password_set ? "A password is stored. It is never shown again." : "Leave the user name empty if the server needs no login."}</div>
            </div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2 class="panel-title">Sender and recipient</h2></div>
          <div class="row g-3">
            <div class="col-12 col-md-6">
              <label class="form-label" for="mail-from">Sender address</label>
              <input class="form-control" id="mail-from" name="from_email" type="email" value="${escapeHtml(s.from_email)}"
                placeholder="dartscorator@example.com" autocapitalize="none" />
            </div>
            <div class="col-12 col-md-6">
              <label class="form-label" for="mail-from-name">Sender name</label>
              <input class="form-control" id="mail-from-name" name="from_name" value="${escapeHtml(s.from_name)}" />
            </div>
            <div class="col-12">
              <label class="form-label" for="mail-admin">Administrator address</label>
              <input class="form-control" id="mail-admin" name="admin_email" type="email" value="${escapeHtml(s.admin_email)}"
                placeholder="you@example.com" autocapitalize="none" />
              <div class="form-text">Receives every game statistics e-mail. The players are added as a blind copy, nobody sees the other addresses.</div>
            </div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2 class="panel-title">Test</h2></div>
          <p class="panel-hint">Sends a test e-mail with the values entered above. Nothing is saved by this.</p>
          <div class="input-group">
            <input class="form-control" id="mail-test-to" type="email" placeholder="Send the test to..."
              value="${escapeHtml(testTo)}" autocapitalize="none" />
            <button class="btn btn-outline-primary" type="button" id="mail-test">
              <i class="fas fa-paper-plane me-2"></i>Send test e-mail
            </button>
          </div>
          <div id="mail-test-result" class="mt-3"></div>
        </section>

        <div class="d-flex flex-wrap gap-2">
          <button class="btn btn-primary" type="submit" id="mail-save"><i class="fas fa-floppy-disk me-2"></i>Save</button>
          ${
            state.saved
              ? `<button class="btn btn-outline-secondary" type="button" id="mail-reset">
                   <i class="fas fa-rotate-left me-2"></i>Use the server default</button>`
              : ""
          }
        </div>
      </form>`;
  }

  function setBusy(value) {
    busy = value;
    root.querySelectorAll("button").forEach((b) => (b.disabled = value));
  }

  root.addEventListener("change", (event) => {
    if (event.target.id === "mail-preset") {
      const preset = PRESETS[event.target.value];
      if (!preset) return;
      root.querySelector("#mail-host").value = preset[1];
      root.querySelector("#mail-port").value = preset[2];
      root.querySelector("#mail-secure").value = preset[3];
      root.querySelector("#mail-preset-hint").textContent = preset[4];
    }
    if (event.target.id === "mail-secure") {
      const port = root.querySelector("#mail-port");
      if (["25", "465", "587"].includes(port.value)) port.value = SECURE[event.target.value][1];
    }
  });

  root.addEventListener("input", (event) => {
    // Most providers use the e-mail address as user name and sender
    if (event.target.id === "mail-username") {
      const from = root.querySelector("#mail-from");
      if (!from.value || from.dataset.auto === "1") {
        from.value = event.target.value.includes("@") ? event.target.value : "";
        from.dataset.auto = "1";
      }
    }
    if (event.target.id === "mail-from") event.target.dataset.auto = "0";
  });

  root.addEventListener("click", async (event) => {
    const form = root.querySelector("#mail-form");
    if (busy || !form) return;

    if (event.target.closest("#mail-password-toggle")) {
      const field = root.querySelector("#mail-password");
      const show = field.type === "password";
      field.type = show ? "text" : "password";
      event.target.closest("button").innerHTML = `<i class="fas fa-eye${show ? "-slash" : ""}"></i>`;
    }

    if (event.target.closest("#mail-test")) {
      const result = root.querySelector("#mail-test-result");
      const data = new FormData(form);
      data.set("to", root.querySelector("#mail-test-to").value.trim());
      data.set("action", "test");
      setBusy(true);
      result.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Sending... (up to 20 seconds)';
      try {
        const response = await fetch(API, { method: "POST", body: data });
        const json = await response.json();
        if (!response.ok || json.error) throw new Error(json.error || response.status);
        result.innerHTML = '<div class="alert alert-success mb-0">Sent. Check the inbox (and the spam folder).</div>';
      } catch (error) {
        result.innerHTML = `<div class="alert alert-danger mb-0"><strong>Not sent:</strong> ${escapeHtml(error.message)}</div>`;
      } finally {
        setBusy(false);
      }
    }

    if (event.target.closest("#mail-reset")) {
      if (!await window.DartScoratorMessages.confirm("Delete the settings saved here and use the default of this installation again?", "Reset")) return;
      setBusy(true);
      try {
        state = await request("reset");
        render();
        showMessage("The server default is used again.");
      } catch (error) {
        showMessage(error.message, "danger");
        setBusy(false);
      }
    }
  });

  root.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    messageBox.classList.add("d-none");
    setBusy(true);
    try {
      state = await request("save", event.target);
      render();
      showMessage("Saved. The new mail server is used from now on.");
    } catch (error) {
      showMessage(error.message, "danger");
      setBusy(false);
    }
  });

  const tabButton = document.getElementById("tab-mail");
  tabButton.addEventListener("shown.bs.tab", load);
  // Opened directly with #mail in the address: the tab is already active
  if (tabButton.classList.contains("active")) load();
})();
