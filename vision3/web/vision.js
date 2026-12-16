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

/** Render framed camera diagnostics, preview-only filters and training status. */
const get = id => document.getElementById(id);
if (location.pathname.startsWith("/vision3/")) {
  const back = document.createElement("a");
  back.href = "/settings.html#vision";
  back.textContent = "Vision settings";
  document.querySelector(".vision-nav").append(back);
}
const debug = document.body.dataset.view === "debug";
let snapshot;
let updating = false;

/** Replace status rows using plain text from the worker. */
function list(element, values) {
  element.replaceChildren(...values.map(value => {
    const item = document.createElement("li");
    item.textContent = value;
    return item;
  }));
}

/** Hide unavailable previews instead of displaying stale frames. */
function image(id, encoded) {
  const element = get(id);
  element.hidden = !encoded;
  if (encoded) element.src = "data:image/jpeg;base64," + encoded;
}

/** Toggle the overlay without waiting for another camera frame. */
function renderFrame() {
  const images = snapshot?.images ?? {};
  image("frame", get("show-mask").checked && images.mask || images.frame);
}

/** Refresh the active tool only. Hidden Settings tabs resume on the next timer tick. */
async function poll() {
  try {
    if (document.hidden || (window.frameElement && !window.frameElement.getClientRects().length)) return;
    const query = debug && new URLSearchParams({view: "framed", baseline: get("baseline").value,
      threshold: get("threshold").value, kernel: get("kernel").value});
    const response = await fetch(debug ? "./api/v1/debug?" + query : "./api/v1/status",
      {signal: AbortSignal.timeout(6000)});
    if (!response.ok) throw new Error("Camera status unavailable.");
    snapshot = await response.json();
    get("status").textContent = snapshot.cameraReady
      ? [snapshot.resolution?.join(" × "), snapshot.state, snapshot.capturePending ? "Waiting for stable board…" : snapshot.message].filter(Boolean).join(" · ")
      : "Start the shared camera in Camera setup.";
    if (debug) {
      const empty = query.get("baseline") === "empty";
      const available = snapshot.changePercent != null;
      get("mask-state").textContent = available ? snapshot.changePercent + "% of the visible board changed" :
        snapshot.cameraReady ? "Capture an empty board in Camera setup to see the mask." : "Waiting for camera";
      get("comparison").textContent = !available ? "No matching reference" : empty ?
        "Saved empty board · includes all changes since capture" :
        (snapshot.comparison || "Live reference") + " · updates after each accepted throw";
      renderFrame();
      image("ai", snapshot.images.ai);
      image("binary", snapshot.images.binary);
      image("comparison-image", snapshot.images.comparison);
      list(get("candidates"), (snapshot.candidates ?? []).map(dart =>
        `${dart.label ?? "Unscored"} · ${Math.round(dart.confidence * 100)}% · ${dart.accepted ? "Accepted" : "Rejected"} · ${dart.reason}`));
    } else {
      if (!updating) get("collection").checked = snapshot.collection;
      get("collection").disabled = updating;
      get("samples").textContent =
        `${snapshot.samples.training ?? 0} training negatives · ${snapshot.samples["held-out"] ?? 0} held-out negatives · ${snapshot.confirmedPositives.training ?? 0} training positives · ${snapshot.confirmedPositives["held-out"] ?? 0} held-out positives`;
      list(get("skips"), Object.entries(snapshot.skips).map(([reason, count]) => `${reason} · ${count}`));
      get("model").textContent = "Active · " + snapshot.modelVersion;
      await renderTraining();
    }
  } catch (error) {
    get("status").textContent = error.message;
  } finally {
    setTimeout(poll, debug ? 250 : 1500);
  }
}

/** Serialize control updates with the polling UI and surface worker errors. */
async function change(path, data) {
  updating = true;
  try {
    const response = await fetch("./api/v1/" + path, {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify(data),
    });
    if (!response.ok) throw new Error((await response.json()).error);
  } catch (error) {
    get("status").textContent = error.message;
  } finally {
    updating = false;
  }
}

if (debug) {
  /** Keep the filter units visible as the user adjusts each preview slider. */
  function showFilters() {
    get("threshold-value").textContent = get("threshold").value;
    const size = get("kernel").value;
    get("kernel-value").textContent = size === "1" ? "Off" : size + " × " + size;
  }
  get("threshold").oninput = get("kernel").oninput = showFilters;
  get("reset-mask").onclick = () => {
    get("threshold").value = 18;
    get("kernel").value = 3;
    showFilters();
  };
  get("show-mask").onchange = renderFrame;
} else {
  get("activate").onclick = () => change("activate-model", {});
  get("rollback").onclick = () => change("rollback-model", {});
  get("boundary").onchange = event => change("boundary-activation", {enabled: event.target.checked});
  get("retraining").onchange = event => change("retraining", {enabled: event.target.checked});
  get("collection").onchange = event => change("collection", {enabled: event.target.checked});
}
poll();

/** Show readiness, version history and evaluation results for the current model. */
async function renderTraining() {
  const response = await fetch("./api/v1/training");
  if (!response.ok) throw new Error("Training status unavailable.");
  const jobs = await response.json();
  get("model").textContent = jobs.previous
    ? `Active · ${jobs.active} · Previous · ${jobs.previous}`
    : `Active · ${jobs.active}`;
  get("staged").textContent = jobs.approved ? `Approved candidate · Run ${jobs.approved}` : "No approved candidate.";
  get("activate").disabled = updating || !jobs.approved;
  get("rollback").disabled = updating || !jobs.previous;
  if (!updating) get("boundary").checked = jobs.boundaryActivation;
  get("boundary").disabled = updating;
  list(get("decisions"), jobs.decisions.map(([date, action, detail]) =>
    `${new Date(date * 1000).toLocaleString()} · ${action} · ${detail}`));
  const run = jobs.history[0];
  const progress = run?.progress;
  const metrics = progress?.evaluation;
  if (!updating) get("retraining").checked = jobs.enabled;
  get("retraining").disabled = updating || jobs.checking || jobs.missing.length > 0;
  get("trigger").textContent = `${jobs.new} of ${jobs.trigger} new eligible training samples`;
  list(get("readiness"), jobs.missing.map(asset => `Missing · ${asset}`));
  get("run").textContent = run
    ? [run.phase === "Running" ? progress?.phase ?? run.phase : run.phase,
       progress?.device, progress?.datasetSize && `${progress.datasetSize} images`,
       run.elapsed && `${Math.floor(run.elapsed)} s elapsed`, run.base,
       `Updated ${new Date(run.updated * 1000).toLocaleString()}`, run.detail].filter(Boolean).join(" · ")
    : jobs.enabled ? "Waiting for eligible samples and idle time." : "No runs recorded.";
  get("run-progress").hidden = run?.phase !== "Running";
  get("real-throws").textContent = metrics && !metrics.realThrows
    ? "Real-throw validation coverage · 0 independently scored recordings"
    : metrics?.realThrows
      ? [`${metrics.realThrows.throws} throws across ${metrics.realThrows.visits} visits`,
         ...Object.entries({correct: "Correct segments", missed: "Missed darts",
                            wrong: "Wrong segments", extra: "Extra hits"}).map(([key, title]) => {
           const active = metrics.realThrows.active[key];
           const candidate = metrics.realThrows.candidate[key];
           return `${title} · ${active} · ${candidate} · Change ${candidate - active}`;
         })].join(" | ")
      : "";
  list(get("epochs"), (progress?.epochs ?? []).map(row =>
    `Epoch ${row.epoch} · Training loss ${row.loss.toFixed(4)}`));
  get("evaluation").textContent = metrics
    ? `Raw phantom frames · Active ${metrics.activeRawPhantoms}/${metrics.emptyFrames} · Candidate ${metrics.candidateRawPhantoms}/${metrics.emptyFrames} · Change ${metrics.candidateRawPhantoms - metrics.activeRawPhantoms} · Set ${metrics.set} (${metrics.version})`
    : "No held-out comparison is available.";
  get("accepted-phantoms").textContent = metrics?.acceptedPhantoms
    ? `Accepted phantom hits on ${metrics.emptyReplayFrames} replayed empty photos · Active ${metrics.acceptedPhantoms[0]} · Candidate ${metrics.acceptedPhantoms[1]} · Change ${metrics.acceptedPhantoms[1] - metrics.acceptedPhantoms[0]}`
    : "";
  get("decision").textContent = metrics?.decision ?? "";
  list(get("history"), jobs.history.map(item =>
    `${new Date(item.started * 1000).toLocaleString()} · ${item.phase} · ${item.eligible} collected examples`));
  if (run && get("log").parentElement.open) {
    const log = await fetch(`./api/v1/training-log?run=${run.id}`);
    if (log.ok) get("log").textContent = (await log.json()).log;
  }
}
