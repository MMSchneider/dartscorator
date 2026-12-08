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

// Operating-system update panel. The host service performs the privileged apt work.
(function () {
  "use strict";

  const NO_ANSWER_MS = 60000;
  const FRESH_MESSAGE_MS = 10 * 60000;
  const root = document.getElementById("os-update-controls");
  let state = null;
  let waitingSince = null;
  let waitingStarted = 0;
  let pollTimer = null;
  let localError = "";

  const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );

  async function request(action) {
    const options = {};
    if (action) {
      const data = new FormData();
      data.append("target", "os");
      data.append("action", action);
      options.method = "POST";
      options.body = data;
    }
    const response = await window.DartScoratorApi.request(`update${action ? "" : "?target=os&action=status"}`, options);
    const text = await response.text();
    let json;
    try { json = JSON.parse(text); } catch (e) {
      throw new Error(`Unexpected answer from the server (${response.status})`);
    }
    if (!response.ok || json.error) throw new Error(json.error || `Server error ${response.status}`);
    return json;
  }

  const busy = () => waitingSince !== null || (state && ["checking", "updating", "rebooting"].includes(state.state));
  const isFresh = (time) => time && Date.now() - new Date(time).getTime() < FRESH_MESSAGE_MS;

  function render() {
    if (!state) return;
    if (!state.available) {
      root.innerHTML = `<p class="panel-hint mb-0">Operating-system updates are available on a configured Linux installation.</p>`;
      window.DartScoratorLanguage?.localizeMarkup(root);
      return;
    }
    const isBusy = busy();
    let status = localError ? `<div class="alert alert-danger">${escapeHtml(localError)}</div>` : "";
    if (isBusy) {
      status += `<div class="alert alert-info"><span class="spinner-border spinner-border-sm me-2"></span>${escapeHtml(
        state.message || (state.state === "rebooting" ? "Rebooting..." : "Updating operating system...")
      )}</div>`;
    } else if (state.state === "error") {
      status += `<div class="alert alert-danger">${escapeHtml(state.message)}${state.log_tail ? `<pre class="small mb-0 mt-2">${escapeHtml(state.log_tail)}</pre>` : ""}</div>`;
    } else if (state.state === "idle") {
      if (state.message && isFresh(state.time)) status += `<div class="alert alert-success">${escapeHtml(state.message)}</div>`;
      if (state.available_updates > 0) {
        status += `<div class="alert alert-warning"><strong>${state.available_updates} package update${state.available_updates > 1 ? "s" : ""}</strong> available.</div>`;
      } else if (!state.message || !isFresh(state.time)) {
        status += `<div class="alert alert-success">No package updates available${state.time ? ` (checked ${escapeHtml(new Date(state.time).toLocaleString())})` : ""}.</div>`;
      }
      if (state.reboot_required > 0) {
        status += `<div class="alert alert-warning">A reboot is required to finish applying operating-system updates.</div>`;
      }
    } else {
      status += `<p class="panel-hint">Not checked yet.</p>`;
    }

    const install = state.state === "idle" && state.available_updates > 0 && !isBusy
      ? `<button type="button" class="btn btn-primary ms-2" id="os-update-install"><i class="fas fa-download me-2"></i>Install security updates</button>` : "";
    const reboot = state.state === "idle" && state.reboot_required > 0 && !isBusy
      ? `<button type="button" class="btn btn-warning ms-2" id="os-update-reboot"><i class="fas fa-power-off me-2"></i>Reboot system</button>` : "";
    root.innerHTML = `${status}<button type="button" class="btn btn-outline-primary" id="os-update-check" ${isBusy ? "disabled" : ""}><i class="fas fa-rotate me-2"></i>Check OS updates</button>${install}${reboot}`;
    window.DartScoratorLanguage?.localizeMarkup(root);
  }

  function schedulePoll() { clearTimeout(pollTimer); pollTimer = setTimeout(poll, 3000); }

  async function poll() {
    try {
      const fresh = await request();
      if (waitingSince === null || fresh.time !== waitingSince) {
        waitingSince = null;
        state = fresh;
      } else if (Date.now() - waitingStarted > NO_ANSWER_MS) {
        waitingSince = null;
        localError = "The host did not respond to the operating-system update request.";
        state = fresh;
      }
    } catch (error) {
      if (!busy()) { root.innerHTML = `<div class="alert alert-danger mb-0">${escapeHtml(error.message)}</div>`; return; }
    }
    render();
    if (busy()) schedulePoll();
  }

  async function start(action) {
    localError = "";
    try {
      await request(action);
      waitingSince = state ? state.time : "";
      waitingStarted = Date.now();
      render();
      schedulePoll();
    } catch (error) { localError = error.message; render(); }
  }

  root.addEventListener("click", async (event) => {
    if (event.target.closest("#os-update-check")) start("check");
    else if (event.target.closest("#os-update-install") && await window.DartScoratorMessages.confirm("Install security updates now? The app may briefly lose access to system services, and the host will stay powered on.", "Install")) start("install");
    else if (event.target.closest("#os-update-reboot") && await window.DartScoratorMessages.confirm("Restart the host now? Finish any current game first.", "Restart")) start("reboot");
  });

  poll();
})();
