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
  const button = form.querySelector('button[type="submit"]');
  const rollback = document.getElementById("v3-rollback");
  const endpoint = "/vision3/api/learning";
  const host = document.getElementById("v3-host");
  const device = document.getElementById("v3-device");
  const message = document.getElementById("v3-camera-status");
  const view = document.getElementById("v3-camera-view");
  const policy = document.getElementById("v3-policy");
  let collectionEnabled = true;

  const boardStatus = document.createElement("p");
  boardStatus.id = "v3-board-status";
  boardStatus.hidden = true;
  message.after(boardStatus);

  /** Distinguish current landmarks from the reference that Live throw and learning can reuse. */
  function showBoard(data) {
    boardStatus.hidden = !data?.cameraReady;
    if (boardStatus.hidden) return;
    const savedBoard = data.boardSource === "reference";
    const detected = data.landmarksDetected;
    boardStatus.dataset.state = savedBoard ? "ready" : detected ? "detected" : "missing";
    const label = savedBoard ? (detected ? "Board detected · saved calibration active" :
      "Using saved calibration · landmarks not visible") :
      detected ? "Board detected · capture an empty reference in Live throw" :
      "Board not detected · check the crop or set landmarks in Live throw";
    boardStatus.textContent = label + (savedBoard ? " · " + data.state : "");
  }

  /** Explain the control next to its label, including the units of fractional thresholds. */
  const help = {
    collection: "Save full camera images with confirmed three-dart X01 scores and verified empty boards locally. Turning this off keeps existing images.",
    training: "Train on saved examples when enough data and CPU time are available. You can keep collecting images while training is off.",
    gpu: "This learning model runs on the CPU. GPU training is unavailable.",
    minimum: "Number of new or corrected training samples needed to start a run. At least five scored visits and three empty boards from separate validation games are also required.",
    batch: "How many examples are processed together. Smaller batches let the trainer pause sooner when the scorer needs resources.",
    interval: "Seconds between checks for enough new examples. A check may skip training if the computer is busy.",
    cpu: "Pause training above this percentage of total computer CPU usage. Lower it if scoring feels slow.",
    storageMB: "Maximum space for original JPEG images in MiB. New images stop at the limit. Database metadata and models use additional space.",
    retention: "All keeps uncertain images for review. Accepted only skips those images. Neither choice deletes existing examples.",
    minGain: "Required improvement on held-out examples before switching models. 0.01 means one percentage point. Other quality and speed checks must also pass.",
    rollback: "Return to the previous model if performance on fresh examples drops by this much. 0.10 means ten percentage points.",
    maxHeadMs: "Maximum evaluation time in milliseconds for the additional score model. This excludes the camera and original detector.",
  };
  const metricHelp = {
    "Board status": "Live throw and learning share the same calibration. When fresh landmarks are missing, the saved reference can still locate the board. The capture stage shows what the X01 collector is waiting for.",
    Storage: "Space used by saved camera images compared with your image limit.",
    Archive: "Manual images have X01 scores. Empty images show a verified cleared board. Totals include quarantined images.",
    Training: "Waiting examples have new labels. Used examples have been through training. Quarantined examples are excluded.",
    Detector: "The original detector locates board landmarks and dart tips. Camera ready means frames are arriving.",
    "Active learning model": "The extra score model used for predictions. Frozen detector means no locally trained model has been activated yet.",
    "Latest candidate": "The most recent model evaluated, including candidates that did not pass the checks.",
    "Last training": "When the most recent candidate was evaluated on separate games.",
    Validation: "Exact measures complete three-score matches. Empty classification measures whether the board was correctly identified as empty or occupied.",
    Resources: "Total CPU usage, memory used by Vision 3 and training speed in examples per second.",
    Latency: "Camera processing and game score entry times are measured separately in milliseconds.",
    "Latest estimate": "The additional model predicts three scores or an empty board. This never changes the match score.",
  };

  /** Keep each disclosure outside its label so opening help cannot change a setting. */
  function addHelp(container, name, description, id) {
    const info = document.createElement("button");
    info.type = "button";
    info.className = "v3-info";
    info.textContent = "i";
    info.setAttribute("aria-label", "About " + name);
    info.setAttribute("aria-controls", id);
    info.setAttribute("aria-expanded", "false");
    const explanation = document.createElement("span");
    explanation.id = id;
    explanation.className = "v3-explanation";
    explanation.hidden = true;
    explanation.textContent = description;
    info.addEventListener("click", () => {
      explanation.hidden = !explanation.hidden;
      info.setAttribute("aria-expanded", String(!explanation.hidden));
    });
    container.append(info, explanation);
  }

  for (const [name, description] of Object.entries(help)) {
    const input = form.elements.namedItem(name);
    const label = input.closest("label");
    const wrapper = document.createElement("div");
    wrapper.className = "v3-field";
    label.before(wrapper);
    wrapper.append(label);
    addHelp(wrapper, label.textContent.trim(), description, "v3-help-" + name);
  }

  /** An automatic camera stays selected while waiting, streaming and between games. */
  function showPolicy() {
    for (const control of host.querySelectorAll("[data-camera]")) {
      control.setAttribute("aria-pressed", String(control.dataset.camera === cameraMode));
    }
    policy.textContent = cameraMode === "auto" ? (collectionEnabled ?
      "Auto during games is on. The camera starts with X01 and stops after the game." :
      "Auto during games is on. Enable Save visit images to collect X01 frames.") :
      cameraMode === "off" ? "Camera stopped. Automatic start is off." :
      cameraMode ? "Camera stays on until you stop it or switch to Auto during games." : "";
  }
  const api = "/vision3/api/v1/";
  let updateSetup;
  let cameraBusy = false;
  let pendingAction = "";
  let cameraMode = "";
  let previousCamera;
  let initialized = false;

  const framing = document.getElementById("v3-framing");
  const canvas = document.getElementById("v3-board-view");
  const zoom = document.getElementById("v3-zoom");
  const crop = document.getElementById("v3-crop");
  const manual = document.getElementById("v3-manual");
  const feedback = document.getElementById("v3-frame-result");
  const saveFrame = document.getElementById("v3-save-frame");
  let frameKey, cameraId, drag;
  let center = [0.5, 0.5];

  /** Keep edits across preview refreshes, but follow changes saved in Live throw. */
  function syncFrame(data) {
    const key = JSON.stringify([data.cameraId, data.region, data.zoom]);
    if (frameKey === key) return;
    if (cameraId !== data.cameraId) feedback.textContent = "";
    frameKey = key;
    cameraId = data.cameraId;
    drag = null;
    center = data.region?.slice(0, 2) ?? [0.5, 0.5];
    manual.checked = Boolean(data.region);
    crop.value = data.region ? 1 / data.region[2] : 1;
    zoom.value = data.zoom ?? 1;
  }

  /** Render the centered viewport and bound the square in full-frame coordinates. */
  function paintFrame() {
    const w = view.naturalWidth, h = view.naturalHeight;
    if (!w || !h) return;
    const z = Number(zoom.value);
    const side = Math.min(w, h) / Number(crop.value);
    center = center.map((v, i) => {
      const margin = side / (2 * (i ? h : w));
      return Math.max(margin, Math.min(1 - margin, v));
    });
    document.getElementById("v3-zoom-value").value = zoom.value + "×";
    document.getElementById("v3-crop-value").value = crop.value + "×";
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.translate(w / 2, h / 2);
    ctx.scale(z, z);
    ctx.translate(-w / 2, -h / 2);
    ctx.drawImage(view, 0, 0);
    if (!manual.checked) return;
    const x = center[0] * w - side / 2, y = center[1] * h - side / 2;
    ctx.fillStyle = "rgba(0,0,0,.55)";
    ctx.rect(0, 0, w, h);
    ctx.rect(x, y, side, side);
    ctx.fill("evenodd");
    ctx.lineWidth = 3 / z;
    ctx.strokeStyle = "#56f3c6";
    ctx.strokeRect(x, y, side, side);
  }

  /** Mark a draft without sending intermediate positions to the worker. */
  function editFrame() {
    feedback.textContent = "Unsaved changes";
    paintFrame();
  }

  view.addEventListener("load", paintFrame);
  manual.addEventListener("change", editFrame);
  zoom.addEventListener("input", editFrame);
  crop.addEventListener("input", () => { manual.checked = true; editFrame(); });
  canvas.addEventListener("pointerdown", event => {
    if (event.button !== 0 || drag) return;
    manual.checked = true;
    canvas.setPointerCapture(event.pointerId);
    drag = {id: event.pointerId, x: event.clientX, y: event.clientY, center};
    editFrame();
  });
  canvas.addEventListener("pointermove", event => {
    if (drag?.id !== event.pointerId) return;
    center = [drag.center[0] + (event.clientX - drag.x) / canvas.clientWidth / zoom.value,
              drag.center[1] + (event.clientY - drag.y) / canvas.clientHeight / zoom.value];
    editFrame();
  });
  canvas.addEventListener("lostpointercapture", () => { drag = null; });
  canvas.addEventListener("keydown", event => {
    const step = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]}[event.key];
    if (!step) return;
    event.preventDefault();
    manual.checked = true;
    center = center.map((v, i) => v + step[i] * 0.01 / zoom.value);
    editFrame();
  });
  document.getElementById("v3-reset-frame").addEventListener("click", () => {
    zoom.value = crop.value = 1;
    manual.checked = false;
    center = [0.5, 0.5];
    editFrame();
  });
  saveFrame.addEventListener("click", async () => {
    saveFrame.disabled = true;
    const region = manual.checked ? [...center, 1 / crop.value] : null;
    try {
      const response = await fetch(api + "framing", {
        method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({cameraId, region, zoom: Number(zoom.value)}),
        signal: AbortSignal.timeout(6000),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      feedback.textContent = result.referenceReady ? "Framing saved." :
        "Saved. Capture an empty board in Live throw.";
    } catch (error) {
      feedback.textContent = error.message || "Could not save framing.";
    } finally {
      saveFrame.disabled = false;
    }
  });

  /** Refresh only while visible. Use the worker's preview so remote HTTP clients need no camera permission. */
  async function cameraRefresh(action = "") {
    if (cameraBusy && action) pendingAction = action;
    if (cameraBusy || document.hidden || !panel.getClientRects().length) return;
    if (!window.DartScoratorVisionMode?.current().vision3) {
      showBoard(null);
      host.disabled = framing.hidden = true;
      cameraMode = "";
      showPolicy();
      message.textContent = "Enable Vision 3 to select a camera.";
      return;
    }
    cameraBusy = true;
    try {
      if (action) host.disabled = true;
      if (action && action !== "scan") {
        framing.hidden = true;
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
      // Mirror a device selected in Live throw without discarding a pending local choice.
      if (previousCamera !== data.preferredCamera && data.preferredCamera != null) {
        if (previousCamera != null) {
          const id = String(data.preferredCamera);
          if (![...device.options].some(option => option.value === id)) device.add(new Option("Camera " + id, id));
          device.value = id;
        }
        previousCamera = data.preferredCamera;
      }
      // Load worker assets only after Vision 3 is enabled. Older workers lack this panel.
      if (data.cameraSetup && !updateSetup) {
        const {cameraSetup} = await import("/vision3/camera-setup.js");
        updateSetup = cameraSetup(message, api);
      }
      updateSetup?.(data);
      showBoard(data);
      cameraMode = data.cameraMode ?? cameraMode;
      showPolicy();
      framing.hidden = !data.cameraReady || !data.images.frame;
      if (!framing.hidden) {
        syncFrame(data);
        view.src = "data:image/jpeg;base64," + data.images.frame;
      }
      message.textContent = data.cameraReady ?
        "Camera " + data.cameraId + " · " + (data.resolution?.join(" × ") || "") + " · " + (data.referenceReady ? "Reference ready" :
          "Use Live throw to capture an empty board.") :
        data.cameraConfigured ? "Waiting for frames. Check the camera index, permissions and other apps using it." :
        cameraMode === "off" ? "Stopped. Automatic start is off." : "Waiting for X01 gameplay.";
    } catch (error) {
      showBoard(null);
      framing.hidden = true;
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
  window.addEventListener("dartscorator-vision-mode", () => cameraRefresh());
  setInterval(() => cameraRefresh(), 1500);
  let reading = false;

  /** Refresh telemetry without overwriting edits to the configuration form. */
  function render(data) {
    status.textContent = data.worker + " · collection " + (data.settings.collection ? "on" : "off") +
      " · training " + (data.settings.training ? "on" : "off");
    rollback.disabled = !data.active;
    const values = data.settings;
    collectionEnabled = values.collection;
    showPolicy();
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
      ["Board status", (boardStatus.hidden ? "Camera idle" : boardStatus.textContent.split(" · ")[0]) +
        " · " + (data.captureStage || (!data.settings.collection ? "Collection off" : "Waiting for X01"))],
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
    // Update values in place so polling preserves open help and keyboard focus.
    const summary = document.getElementById("v3-summary");
    metrics.forEach(([title, value], index) => {
      let row = summary.children[index];
      if (!row) {
        row = document.createElement("div");
        row.className = "vision-choice text-break v3-field";
        const label = document.createElement("strong");
        label.textContent = title;
        row.append(label, document.createElement("span"));
        addHelp(row, title, metricHelp[title], "v3-metric-" + index);
        summary.append(row);
      }
      row.children[1].textContent = value;
    });
    document.getElementById("v3-warning").textContent = data.limit ?
      "Image limit reached. Collection paused. Back up the archive or increase the limit." : data.error;
  }

  /** Only poll visible settings and keep a failed worker independent of the power switch. */
  async function refresh() {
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
  panel.addEventListener("v3-show", () => {
    refresh();
    cameraRefresh();
  });
  window.addEventListener("dartscorator-vision-mode", refresh);
  setInterval(refresh, 5000);
  refresh();
})();
