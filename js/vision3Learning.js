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

/** Guide X01 learning setup and show aggregate progress without requesting raw samples. */
(() => {
  const panel = document.getElementById("v3-learning");
  const form = document.getElementById("v3-options");
  const status = document.getElementById("v3-worker");
  const saved = document.getElementById("v3-saved");
  const button = form.querySelector('button[type="submit"]');
  const rollback = document.getElementById("v3-rollback");
  const endpoint = "/vision3/api/learning";
  /** Explain the control next to its label, including the units of fractional thresholds. */
  const help = {
    sequence: "With visit saving on, keep up to three extra photos per visit. Enter scores in throwing order. Check tip positions in Captured images. First-dart photos stay local unless you opt in under Detector training.",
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
    Training: "Waiting examples have new labels. Used examples have been through training. Excluded examples include photos awaiting approval, quality rejects and cancelled visits.",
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

  const ui = name => document.getElementById("v3-" + name);
  const guide = ui("camera-guide");
  let applying = false;
  let reading = false;
  let initialized = false;
  const edited = new Set();
  for (const name of ["collection", "training", "sequence"]) {
    form.elements.namedItem(name).addEventListener("change", () => edited.add(name));
  }

  /** Navigate through the existing tab controls so only one camera view ever loads. */
  function go(tab) {
    ui("tab-" + tab).click();
    ui("tab-" + tab).focus();
  }

  /** Derive the current step from saved settings, including changes made on another device. */
  function showStep(step, title, detail, note, action, run, alternative, back) {
    [...ui("steps").children].forEach((item, index) => {
      item.classList.toggle("done", index + 1 < step);
      if (index + 1 === step) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    });
    ui("next-title").textContent = title;
    ui("next-detail").textContent = detail;
    ui("next-note").textContent = note;
    ui("primary").textContent = action;
    ui("primary").onclick = run;
    ui("primary").hidden = false;
    ui("secondary").hidden = !alternative;
    ui("secondary").textContent = alternative || "";
    ui("secondary").onclick = back || null;
  }

  /** Apply only the advertised switches after explicit confirmation of the displayed calibration. */
  async function enable(reference) {
    applying = true;
    ui("primary").disabled = true;
    ui("setup-message").textContent = "Applying settings…";
    try {
      const response = await fetch("/vision3/api/v1/learning-setup", {
        method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({reference}), signal: AbortSignal.timeout(12000),
      });
      const result = await response.json();
      if (!response.ok || !result.saved) throw new Error(result.error);
      edited.clear();
      saved.textContent = "";
      ui("setup-message").textContent = "";
    } catch (error) {
      ui("setup-message").textContent = "Could not confirm setup. " + error.message;
    } finally {
      applying = false;
      ui("primary").disabled = false;
      refresh();
    }
  }

  /** Show the next unmet requirement using the worker's active detector and validation window. */
  function progress(data) {
    const r = data.readiness;
    const s = data.settings;
    ui("progress").hidden = !s.collection && !r.waiting && !data.last && !r.review;
    const counts = [[r.waiting, s.minimum], [r.validationVisits, r.requiredVisits],
      [r.validationEmpty, r.requiredEmpty]];
    ui("progress").querySelectorAll("label").forEach((label, index) => {
      const [value, target] = counts[index];
      label.querySelector("span").textContent = value + " / " + target;
      const bar = label.querySelector("progress");
      bar.max = target;
      bar.value = value;
    });
    let next = "Enough examples. Training starts automatically when resources are available.";
    if (!r.compatible) next = "Restart Vision 3 to load the new detector for learning.";
    else if (!s.training) next = "Training is off. Saved images stay on this device.";
    else if (data.worker === "training") next = "Training in the background. You can keep playing.";
    else if (data.worker === "paused") next = "Training paused. It resumes automatically when resources are available.";
    else if (r.resuming) next = "A saved training run will resume automatically.";
    else if (!s.collection && r.waiting < s.minimum) next = "Image saving is off. Enable it to collect more training examples.";
    else if (s.review && r.review && r.waiting < s.minimum) next = "Review photos in Captured images to release useful examples for learning.";
    else if (r.waiting < s.minimum) next = "Keep playing X01. The next run needs " +
      (s.minimum - r.waiting) + " more eligible training images.";
    else if (!r.visits || !r.empty) next = "Training needs both scored visits and clear boards. Leave the board clear between visits.";
    else if (r.validationVisits < r.requiredVisits || r.validationEmpty < r.requiredEmpty)
      next = r.currentSplit === "validation"
        ? "This game counts toward validation. Keep playing and clear the board between visits."
        : r.prioritizeValidation
          ? "Training images are ready. Start a new X01 game to collect validation photos."
          : "Play more X01 games. Only games reserved for validation fill the last two bars.";
    ui("progress-detail").textContent = next + (r.review ? " Awaiting approval in Captured images · " + r.review : "");
    ui("result").textContent = (data.active ? "Local score model active" : "Original detector active") +
      (data.last ? " · Last run " + new Date(data.last * 1000).toLocaleString() + " · " + data.decision : "");
  }

  /** Explain the automatic path while keeping custom review and manual capture available. */
  function wizard(camera, data) {
    const ref = camera.learningReference;
    const s = data.settings;
    const setup = () => {
      guide.hidden = false;
      ui("continue").disabled = true;
      go("camera");
    };
    progress(data);
    if (!ref) {
      showStep(1, "Set up your board", "Start the camera and fit the entire scoring area in the picture. Save an empty board so Vision 3 can spot changes.",
        "Repeat this step if you move the camera or change the zoom.", "Set up camera", setup);
    } else if (!data.readiness.compatible) {
      showStep(2, "Detector changed", "Restart Vision 3 to use the current detector for learning.", "", "Check again", refresh);
    } else if ((!camera.startupPath && camera.cameraMode !== "auto") || !s.collection || !s.training || s.review) {
      showStep(2, s.review ? "Manual review is on" : "Enable automatic learning",
        (camera.startupPath ? "Your configured camera stays on." : "The preview stops and the camera starts automatically for X01 games.") +
        " Vision 3 saves full camera photos locally with your confirmed scores and trains on eligible images automatically.",
        "Enabling this skips manual approval for new photos. Photos already waiting for review stay on hold. You can customize this below.",
        "Enable automatic learning", () => enable(ref), s.review ? "Review images" : "Check camera", s.review ? () => go("images") : setup);
    } else {
      showStep(3, camera.cameraReady ? "Camera live · Play X01" : "Ready for X01",
        "Play X01 on the main board. After your third throw, leave the darts in place until the board settles. Confirm all three scores on the keypad, including misses. A checkmark means the photo was saved. Clear the board between visits.",
        "Your entries label the whole visit. Training runs automatically. Leave Detector training off for this workflow.",
        "Go to games", () => location.assign("index.html"), "Review images", () => go("images"));
    }
  }

  ui("continue").onclick = () => go("learning");
  document.getElementById("vision3-panel").addEventListener("v3-tab-change", event => {
    if (event.detail !== "v3-tab-camera") guide.hidden = true;
    else refresh();
  });

  /** Refresh telemetry without overwriting edits to the configuration form. */
  function render(data) {
    status.textContent = data.worker + " · collection " + (data.settings.collection ? "on" : "off") +
      " · training " + (data.settings.training ? "on" : "off");
    rollback.disabled = !data.active;
    const values = data.settings;
    for (const name of ["collection", "training", "sequence"]) {
      if (!edited.has(name)) form.elements.namedItem(name).checked = values[name];
    }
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
      ["Board status", (data.cameraReady ? "Camera live" : "Camera idle") +
        " · " + (data.captureStage || (!data.settings.collection ? "Collection off" : "Waiting for X01"))],
      ["Storage", data.storageMiB.toFixed(1) + " / " + data.settings.storageMB + " MiB"],
      ["Archive", data.total + " images · " + data.manual + " manual · " + data.empty + " empty"],
      ["Training", data.waiting + " waiting · " + data.used + " used · " + data.quarantine + " excluded"],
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

  /** Poll only the visible guide. Camera setup needs a faster calibration check. */
  async function refresh() {
    const cameraStep = guide.getClientRects().length > 0;
    if (reading || applying || document.hidden || (!cameraStep && !panel.getClientRects().length)) return;
    reading = true;
    try {
      const get = async url => {
        const response = await fetch(url, {cache: "no-store", signal: AbortSignal.timeout(4000)});
        if (!response.ok) throw new Error();
        return response.json();
      };
      const [camera, data] = await Promise.all([get("/vision3/api/v1/status"), cameraStep ? null : get(endpoint)]);
      if (cameraStep) {
        ui("continue").disabled = !camera.learningReference;
        ui("camera-hint").textContent = camera.learningReference ? "Empty board saved. Continue to check automatic learning." :
          "Start the camera, adjust the view and clear the board. Select Capture empty board and wait for confirmation.";
      } else if (!applying) {
        render(data);
        wizard(camera, data);
      }
    } catch {
      if (cameraStep) {
        ui("continue").disabled = true;
        ui("camera-hint").textContent = "Waiting for the Vision 3 camera service…";
      } else {
        status.textContent = "Learning unavailable";
        ui("progress").hidden = true;
        showStep(0, "Learning unavailable", "Check that the updated Vision 3 service is running.", "", "Try again", refresh);
      }
    } finally {
      reading = false;
      if (cameraStep && panel.getClientRects().length) refresh();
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
      edited.clear();
      refresh();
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
  panel.addEventListener("v3-show", refresh);
  window.addEventListener("dartscorator-vision-mode", refresh);
  setInterval(() => { if (!guide.hidden) refresh(); }, 1000);
  setInterval(() => { if (guide.hidden) refresh(); }, 5000);
  refresh();
})();
