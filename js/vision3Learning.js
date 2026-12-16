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

  let initialized = false;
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
      ["Board status", (data.cameraReady ? "Camera live" : "Camera idle") +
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
  panel.addEventListener("v3-show", refresh);
  window.addEventListener("dartscorator-vision-mode", refresh);
  setInterval(refresh, 5000);
  refresh();
})();
