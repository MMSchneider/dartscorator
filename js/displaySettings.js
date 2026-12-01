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

// Display tab of the settings page: resolution and rotation of the monitor on the Raspberry Pi kiosk.
// The backend is php/display.php; the Pi applies the choice with xrandr and restarts the kiosk browser.
(function () {
  const root = document.getElementById("display-controls");
  const messageBox = document.getElementById("display-message");
  let state = null;
  let messageTimer = null;
  const t = (source) => window.DartScoratorLanguage?.text(source) ?? source;

  const escapeHtml = (text) =>
    String(text).replace(
      /[&<>"']/g,
      (c) =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[
          c
        ])
    );

  function showMessage(text, type = "success") {
    messageBox.className = `alert alert-${type}`;
    messageBox.textContent = t(text);
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => messageBox.classList.add("d-none"), 8000);
  }

  async function request(data) {
    const options = data ? { method: "POST", body: data } : {};
    const response = await window.DartScoratorApi.request(`display${data ? "" : "?action=get"}`, options);
    const text = await response.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      throw new Error(`Unexpected answer from the server (${response.status})`);
    }
    if (!response.ok || json.error) {
      throw new Error(json.error || `Server error ${response.status}`);
    }
    return json;
  }

  const selectedOutput = () => {
    const name = root.querySelector("#display-output")?.value || state.settings.output;
    return state.outputs.find((o) => o.name === name) || state.outputs[0];
  };

  function modeOptions(output, selected) {
    const current = output ? output.current_mode : "";
    const preferred = output ? output.preferred_mode : "";
    const modes = output ? output.modes : [];
    const label = (mode) =>
      mode + (mode === preferred ? ` (${t("recommended")})` : "") + (mode === current ? ` (${t("current")})` : "");
    return (
      `<option value="auto" ${selected === "auto" ? "selected" : ""}>${t("Automatic")}${
        preferred ? ` (${preferred})` : ""
      }</option>` +
      modes
        .map((m) => `<option value="${m}" ${selected === m ? "selected" : ""}>${label(m)}</option>`)
        .join("")
    );
  }

  function render() {
    if (!state.available) {
      root.innerHTML = `<div class="alert alert-secondary mb-0">
        Display control is available on installations with a managed kiosk.</div>`;
      window.DartScoratorLanguage?.localizeMarkup(root);
      return;
    }
    if (!state.detected) {
      root.innerHTML = `<div class="alert alert-warning mb-0">
        Monitor information appears when the kiosk browser starts. On the host, run
        <code>sudo systemctl restart dartscorator-kiosk</code> and reload this page.</div>`;
      window.DartScoratorLanguage?.localizeMarkup(root);
      return;
    }

    const s = state.settings;
    const output = state.outputs.find((o) => o.name === s.output) || state.outputs[0];
    const outputPicker =
      state.outputs.length > 1
        ? `<label class="form-label mt-3" for="display-output">Monitor connection</label>
           <select class="form-select" id="display-output">
             <option value="auto" ${s.output === "auto" ? "selected" : ""}>Automatic</option>
             ${state.outputs
               .map((o) => `<option value="${escapeHtml(o.name)}" ${s.output === o.name ? "selected" : ""}>${escapeHtml(o.name)}</option>`)
               .join("")}
           </select>`
        : "";

    const rotations = Object.entries(state.rotations)
      .map(
        ([value, label]) => `
      <label class="sound-option ${s.rotation === value ? "selected" : ""}">
        <input type="radio" name="display-rotation" value="${value}" ${s.rotation === value ? "checked" : ""} />
        <span class="sound-option-label">${escapeHtml(label)}</span>
      </label>`
      )
      .join("");

    const pointers = Object.entries(state.pointers || {})
      .map(
        ([value, label]) => `
      <label class="sound-option ${s.pointer === value ? "selected" : ""}">
        <input type="radio" name="display-pointer" value="${value}" ${s.pointer === value ? "checked" : ""} />
        <span class="sound-option-label">${escapeHtml(label)}</span>
      </label>`
      )
      .join("");

    root.innerHTML = `
      <section class="panel">
        <div class="panel-head"><h2 class="panel-title">Screen size</h2></div>
        <p class="panel-hint">
          Detected: <strong>${escapeHtml(output.name)}</strong>, now
          <strong>${escapeHtml(output.current_mode || "unknown")}</strong>,
          rotation <strong>${escapeHtml(output.rotation)}</strong>.
          Choose Automatic unless the picture is not sharp or too small on this monitor.
        </p>
        ${outputPicker}
        <label class="form-label mt-3" for="display-mode">Resolution</label>
        <select class="form-select" id="display-mode">${modeOptions(output, s.mode)}</select>
      </section>

      <section class="panel">
        <div class="panel-head"><h2 class="panel-title">Rotation</h2></div>
        <p class="panel-hint">
          For a monitor that is turned to portrait. If the picture is the wrong way round, choose the other
          portrait option.
        </p>
        <div class="sound-options" id="display-rotation">${rotations}</div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2 class="panel-title">Mouse pointer</h2></div>
        <p class="panel-hint">
          Hiding it when idle suits a touchscreen; a mouse brings it back as soon as it moves.
        </p>
        <div class="sound-options" id="display-pointer">${pointers}</div>
      </section>

      <button type="button" class="btn btn-primary" id="display-apply">
        <i class="fas fa-rotate me-2"></i>Apply and restart display
      </button>
      <span class="panel-hint ms-3">The screen goes black for about 10-20 seconds.</span>`;
    window.DartScoratorLanguage?.localizeMarkup(root);
  }

  async function load() {
    try {
      state = await request();
      render();
    } catch (error) {
      root.innerHTML = `<div class="alert alert-danger mb-0">${escapeHtml(error.message)}</div>`;
    }
  }

  root.addEventListener("change", (event) => {
    if (event.target.id === "display-output") {
      // The resolutions belong to the monitor connection
      root.querySelector("#display-mode").innerHTML = modeOptions(selectedOutput(), "auto");
    }
    if (event.target.name === "display-rotation" || event.target.name === "display-pointer") {
      event.target
        .closest(".sound-options")
        .querySelectorAll(".sound-option")
        .forEach((label) => label.classList.toggle("selected", label.contains(event.target) && event.target.checked));
    }
  });

  root.addEventListener("click", async (event) => {
    if (!event.target.closest("#display-apply")) return;
    if (!await window.DartScoratorMessages.confirm("Apply the display settings now? The kiosk display will restart and may go black briefly.", "Apply")) {
      return;
    }
    const data = new FormData();
    data.append("action", "save");
    data.append("output", root.querySelector("#display-output")?.value || state.settings.output);
    data.append("mode", root.querySelector("#display-mode").value);
    data.append("rotation", root.querySelector('input[name="display-rotation"]:checked')?.value || "normal");
    data.append("pointer", root.querySelector('input[name="display-pointer"]:checked')?.value || "show");
    try {
      const result = await request(data);
      showMessage(
        result.changed
          ? "Saved. The display restarts now; this page reloads the new state in a moment."
          : "Nothing changed."
      );
      if (result.changed) setTimeout(load, 20000);
    } catch (error) {
      showMessage(error.message, "danger");
    }
  });

  const tabButton = document.getElementById("tab-display");
  tabButton.addEventListener("shown.bs.tab", load);
  // Opened directly with #display in the address: the tab is already active
  if (tabButton.classList.contains("active")) load();
})();
