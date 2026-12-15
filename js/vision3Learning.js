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

/** Show local, aggregate Vision 3 diagnostics without requesting raw samples. */
(() => {
  const panel = document.getElementById("v3-learning");
  const form = document.getElementById("v3-options");
  const status = document.getElementById("v3-worker");
  const saved = document.getElementById("v3-saved");
  const button = form.querySelector("button");
  const rollback = document.getElementById("v3-rollback");
  const endpoint = "/vision3/api/learning";
  const host = document.getElementById("v3-host");
  const device = document.getElementById("v3-device");
  const message = document.getElementById("v3-camera-status");
  const view = document.getElementById("v3-camera-view");
  const api = "/vision3/api/v1/";
  let cameraBusy = false;
  let pendingAction = "";
  let cameraMode = "";
  let initialized = false;

  /** Refresh only while visible. Use the worker's preview so remote HTTP clients need no camera permission. */
  async function cameraRefresh(action = "") {
    if (cameraBusy && action) pendingAction = action;
    if (cameraBusy || document.hidden || !panel.open || !panel.getClientRects().length) return;
    if (!window.DartScoratorVisionMode?.current().vision3) {
      host.disabled = view.hidden = true;
      cameraMode = "";
      message.textContent = "Enable Vision 3 to select a camera.";
      return;
    }
    cameraBusy = true;
    try {
      if (action) host.disabled = true;
      if (action && action !== "scan") {
        view.hidden = true;
        message.textContent = "Switching camera…";
        const response = await fetch(api + "cameras", {
          method: "POST", headers: {"Content-Type": "application/json"},
          body: JSON.stringify({mode: action, index: Number(device.value)}),
          signal: AbortSignal.timeout(12000),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        cameraMode = result.mode;
      }
      if (!cameraMode || action === "scan") {
        const response = await fetch(api + "cameras", {cache: "no-store", signal: AbortSignal.timeout(8000)});
        if (!response.ok) throw new Error("Camera list unavailable. Update and restart the Vision 3 worker.");
        const {devices, preferred, mode, configured} = await response.json();
        cameraMode = mode;
        device.replaceChildren();
        const indices = new Set([...Object.keys(devices).map(Number), preferred, 0, 1, 2, 3]);
        for (const index of indices) {
          device.add(new Option(devices[index] ? devices[index] + " (" + index + ")" :
            "Camera " + index + " (manual index)", String(index)));
        }
        device.value = String(preferred);
        host.querySelector('[data-camera="configured"]').hidden = !configured;
      }
      const response = await fetch(api + "preview", {cache: "no-store", signal: AbortSignal.timeout(4000)});
      if (!response.ok) throw new Error("Camera preview unavailable.");
      const data = await response.json();
      view.hidden = !data.cameraReady || !data.images.frame;
      if (!view.hidden) view.src = "data:image/jpeg;base64," + data.images.frame;
      message.textContent = data.cameraReady ?
        "Camera " + data.cameraId + " · " + (data.referenceReady ? "Reference ready" :
          "Open Vision 3 to capture an empty board.") :
        data.cameraConfigured ? "Waiting for frames. Check the camera index, permissions and other apps using it." :
        cameraMode === "off" ? "Stopped. Automatic start is off." : "Waiting for X01 gameplay.";
    } catch (error) {
      view.hidden = true;
      message.textContent = error.message || "Camera unavailable.";
    } finally {
      host.disabled = !window.DartScoratorVisionMode?.current().vision3;
      cameraBusy = false;
      if (pendingAction) {
        const next = pendingAction;
        pendingAction = "";
        cameraRefresh(next);
      }
    }
  }

  host.querySelectorAll("[data-camera]").forEach(control => {
    control.addEventListener("click", () => cameraRefresh(control.dataset.camera));
  });
  document.getElementById("v3-rescan").addEventListener("click", () => cameraRefresh("scan"));
  panel.addEventListener("toggle", () => cameraRefresh());
  window.addEventListener("dartscorator-vision-mode", () => cameraRefresh());
  setInterval(() => cameraRefresh(), 1500);
  let reading = false;

  /** Refresh telemetry without overwriting edits to the configuration form. */
  function render(data) {
    status.textContent = data.worker + " · collection " + (data.settings.collection ? "on" : "off") +
      " · training " + (data.settings.training ? "on" : "off");
    rollback.disabled = !data.active;
    const values = data.settings;
    if (!initialized) {
      for (const [key, value] of Object.entries(values)) {
        const input = form.elements.namedItem(key);
        if (!input) continue;
        if (input.type === "checkbox") input.checked = value;
        else input.value = value;
      }
      initialized = true;
      form.hidden = false;
      button.disabled = false;
    }
    const metric = data.validation?.candidate;
    const estimates = data.estimate;
    const metrics = [
      ["Storage", data.storageMiB.toFixed(1) + " / " + data.settings.storageMB + " MiB"],
      ["Archive", data.total + " images · " + data.manual + " manual · " + data.empty + " empty"],
      ["Training", data.waiting + " waiting · " + data.used + " used · " + data.quarantine + " quarantined"],
      ["Detector", data.base + " · " + (data.cameraReady ? "camera ready" : "waiting for camera")],
      ["Active learning model", data.active || "Frozen detector"],
      ["Latest candidate", data.candidate || "None"],
      ["Last training", data.last ? new Date(data.last * 1000).toLocaleString() : "No runs"],
      ["Validation", metric ? data.decision + " · " + (100 * metric.exact).toFixed(1) + "% exact · " +
        (100 * metric.empty).toFixed(1) + "% empty classification" : "Waiting for held-out games"],
      ["Resources", data.cpu.toFixed(1) + "% host CPU · " + data.memoryMB.toFixed(0) + " MiB worker · " +
        data.rate.toFixed(1) + " examples/s"],
      ["Latency", data.cameraMs.toFixed(1) + " ms camera · " + data.scoreMs.toFixed(1) + " ms last score"],
      ["Latest estimate", estimates ? (estimates.emptyProbability >= .5 ? "Empty" : estimates.scores.join(" · ")) +
        " · " + (100 * estimates.emptyProbability).toFixed(1) + "% empty probability" : "No active estimate"],
    ];
    document.getElementById("v3-summary").replaceChildren(...metrics.map(([title, value]) => {
      const row = document.createElement("div");
      row.className = "vision-choice text-break";
      const label = document.createElement("strong");
      label.textContent = title;
      row.append(label, document.createTextNode(value));
      return row;
    }));
    document.getElementById("v3-warning").textContent = data.limit ?
      "Image limit reached. Collection paused. Back up the archive or increase the limit." : data.error;
  }

  /** Only poll visible settings and keep a failed worker independent of the power switch. */
  async function refresh() {
    const state = window.DartScoratorVisionMode?.current().vision3;
    panel.parentElement.hidden = typeof state !== "boolean";
    if (reading || document.hidden || !panel.getClientRects().length) return;
    reading = true;
    try {
      const response = await fetch(endpoint, {cache: "no-store", signal: AbortSignal.timeout(4000)});
      if (!response.ok) throw new Error();
      render(await response.json());
    } catch {
      status.textContent = "Learning unavailable";
    } finally {
      reading = false;
    }
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    button.disabled = true;
    const body = {};
    for (const input of form.elements) {
      if (!input.name || input.disabled) continue;
      body[input.name] = input.type === "checkbox" ? input.checked :
        input.type === "number" ? input.valueAsNumber : input.value;
    }
    try {
      const response = await fetch(endpoint, {
        method: "PUT", headers: {"Content-Type": "application/json"},
        body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error();
      render(await response.json());
      saved.textContent = "Saved";
    } catch {
      saved.textContent = "Could not save settings.";
    } finally {
      button.disabled = false;
    }
  });
  rollback.addEventListener("click", async () => {
    rollback.disabled = true;
    try {
      const response = await fetch(endpoint, {method: "PUT", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({rollback: "previous"}), signal: AbortSignal.timeout(5000)});
      saved.textContent = response.ok ? "Rollback requested" : "Could not roll back";
    } catch {
      saved.textContent = "Worker unavailable";
    }
    setTimeout(refresh, 1000);
  });
  panel.addEventListener("toggle", refresh);
  window.addEventListener("dartscorator-vision-mode", refresh);
  setInterval(refresh, 5000);
  refresh();
})();
