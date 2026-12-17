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
let selectedComputer;
let computers = [];
let trainingRevision = 0;

/** Serialize destination changes and refresh the switch even when a request fails. */
async function saveTrainer(path, data, message) {
  if (updating) return;
  updating = true;
  trainingRevision++;
  const feedback = get("trainer-feedback");
  feedback.dataset.error = "false";
  feedback.textContent = "Saving…";
  const controls = ["trainer-target", "trainer-manage", "trainer-connect", "trainer-forget", "retraining", "x01-tips"];
  controls.forEach(id => get(id).disabled = true);
  try {
    const response = await fetch("./api/v1/" + path, {
      method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(data),
    });
    if (!response.ok) throw new Error((await response.json()).error);
    if (data.action === "pair") {
      get("trainer-pair").reset();
      if (!get("trainer-guide").hidden) get("trainer-add").click();
    }
    get("trainer-edit").hidden = true;
    feedback.textContent = message;
  } catch (error) {
    feedback.dataset.error = "true";
    feedback.textContent = error.message;
    feedback.scrollIntoView({block: "nearest"});
  } finally {
    updating = false;
    trainingRevision++;
    try {
      await renderTraining();
    } catch {
      feedback.textContent = "Could not confirm settings. Check the scoring computer connection.";
    }
  }
}

/** Update trusted destinations without replacing options while a user is choosing one. */
function renderComputers(jobs) {
  const target = get("trainer-target");
  if (selectedComputer !== jobs.selectedComputer) get("trainer-edit").hidden = true;
  selectedComputer = jobs.selectedComputer;
  computers = jobs.computers;
  const signature = JSON.stringify(computers);
  if (target.dataset.options !== signature) {
    target.replaceChildren(new Option("This computer", "local"),
      ...computers.map(item => new Option(
        item.name === item.host ? item.host : item.name + " · " + (item.host || "Auto-detect"), item.id)));
    target.dataset.options = signature;
  }
  target.value = selectedComputer;
  target.disabled = !computers.length;
  get("trainer-manage").hidden = !jobs.computerAdmin || selectedComputer === "local";
  for (const id of ["trainer-connect", "trainer-manage", "trainer-forget"]) get(id).disabled = false;
  get("trainer-pair").hidden = !jobs.computerAdmin;
  get("trainer-admin-note").textContent = jobs.computerAdmin
    ? "Name the computer, choose the connection file and click Connect. Then enable remote training above."
    : "To add or manage computers, open " + location.protocol + "//localhost" +
      (location.port ? ":" + location.port : "") + "/settings.html on the scoring computer. Choose Vision 3 → Detector training → Add computer.";
  get("trainer-switch-label").textContent = jobs.remote ? "Enable remote training" : "Retrain automatically";
  get("trainer-privacy").hidden = !jobs.remote;
}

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
    // Render the first mask with the saved settings, before this client knows the camera.
    const query = debug && new URLSearchParams(filterCamera === undefined ? {view: "framed", saved: "1"} :
      {view: "framed", baseline: get("baseline").value,
      threshold: get("threshold").value, kernel: get("kernel").value});
    const response = await fetch(debug ? "./api/v1/debug?" + query : "./api/v1/status",
      {signal: AbortSignal.timeout(6000)});
    if (!response.ok) throw new Error("Camera status unavailable.");
    snapshot = await response.json();
    get("status").textContent = snapshot.cameraReady
      ? [snapshot.resolution?.join(" × "), snapshot.state, snapshot.capturePending ? "Waiting for stable board…" : snapshot.message].filter(Boolean).join(" · ")
      : "Start the shared camera in Camera setup.";
    if (debug) {
      if (!savingFilters && filterCamera !== snapshot.filterCamera) {
        displayFilters(snapshot.filters);
        filterCamera = snapshot.filterCamera;
      }
      const calibrated = snapshot.filters.measured &&
        JSON.stringify(snapshot.filters.context) === JSON.stringify(snapshot.filterContext);
      get("auto-mask").disabled = savingFilters || !snapshot.cameraReady || !snapshot.referenceReady ||
        snapshot.capturePending || snapshot.stableFrames < 8;
      get("filter-live").textContent = (calibrated ?
        "Live speck filter · Threshold " + snapshot.filters.measured[0] + " · Kernel " + snapshot.filters.measured[1] :
        "Live throw uses default filters.") + (snapshot.stableFrames < 8 ?
        " Clear the board and wait for stable frames (" + snapshot.stableFrames + "/8)." : "");
      const empty = get("baseline").value === "empty";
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
      get("ai-note").textContent = snapshot.state === "Empty board"
        ? "Empty board · No darts accepted. Amber circles show rejected AI predictions."
        : "Green marks accepted tips. Amber marks rejected predictions.";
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

/** Attach a keyboard-accessible explanation beside a switch, heading or action. */
function explain(target, id, text) {
  const wrapper = document.createElement("div");
  wrapper.className = "training-help";
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "i";
  button.setAttribute("aria-label", "About " + (target.textContent.trim() || "sample counts"));
  button.setAttribute("aria-controls", id);
  button.setAttribute("aria-expanded", "false");
  const description = document.createElement("p");
  description.id = id;
  description.hidden = true;
  description.textContent = text;
  button.onclick = () => {
    description.hidden = !description.hidden;
    button.setAttribute("aria-expanded", String(!description.hidden));
  };
  target.before(wrapper);
  wrapper.append(target, button, description);
}

let filterCamera;
let savingFilters = false;

/** Restore per-camera controls, keeping filter units and live calibration distinct. */
function displayFilters(settings) {
  get("baseline").value = settings.baseline;
  get("threshold").value = settings.threshold;
  get("kernel").value = settings.kernel;
  get("show-mask").checked = settings.highlight;
  showFilters();
}

/** Show slider values immediately during a drag. Persist the final value on change. */
function showFilters() {
  get("threshold-value").textContent = get("threshold").value;
  const size = get("kernel").value;
  get("kernel-value").textContent = size === "1" ? "Off" : size + " × " + size;
}

/** Save a camera-bound preview or explicitly measure the current clear board. */
async function saveFilters(action) {
  if (savingFilters || !snapshot) return;
  if (action === "auto" && !window.confirm("Is the board empty and unobstructed? Vision 3 will measure noise and use the result to filter small specks in Live throw.")) return;
  savingFilters = true;
  const status = get("filter-status");
  status.textContent = "Saving…";
  const controls = ["threshold", "kernel", "baseline", "show-mask", "reset-mask", "auto-mask"];
  controls.forEach(id => get(id).disabled = true);
  try {
    const response = await fetch("./api/v1/debug-filters", {method: "POST", keepalive: true,
      headers: {"Content-Type": "application/json"}, body: JSON.stringify({
        cameraId: filterCamera, context: snapshot.filterContext, auto: action === "auto", reset: action === "reset",
        baseline: get("baseline").value, highlight: get("show-mask").checked,
        threshold: Number(get("threshold").value), kernel: Number(get("kernel").value),
      })});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not save filters.");
    displayFilters(result);
    status.textContent = action === "auto" ? "Calibrated using eight stable frames." :
      action === "reset" ? "Defaults restored. Live noise calibration cleared." : "Preview saved for this camera.";
  } catch (error) {
    status.textContent = error.message;
    filterCamera = undefined;
  } finally {
    savingFilters = false;
    controls.forEach(id => get(id).disabled = false);
  }
}

if (debug) {
  get("threshold").oninput = get("kernel").oninput = showFilters;
  for (const id of ["kernel", "threshold", "baseline", "show-mask"]) {
    get(id).onchange = () => {
      if (id === "show-mask") renderFrame();
      saveFilters("preview");
    };
  }
  get("reset-mask").onclick = () => saveFilters("reset");
  get("auto-mask").onclick = () => saveFilters("auto");
} else {
  const topics = {
    collection: "Saves detector mistakes on empty boards and evidence for confirmed dart positions. This is separate from X01 visit photos. Leave it off if you only want to learn from keypad scores.",
    retraining: "Starts training after enough new examples are ready and the board is idle. Remote training uploads images to the selected computer. Turning it off pauses transfers and keeps the pairing.",
    activate: "Switches to the approved detector. Check its results first. Models learned from X01 scores are specific to their detector version.",
    rollback: "Restores the previous dart detector. This does not restore deleted images or change match scores.",
    boundary: "Delays activation of an approved detector until the worker receives a game boundary event, so the model need not change during play.",
  };
  for (const [id, text] of Object.entries(topics)) {
    const control = get(id);
    explain(control.closest("label") || control, "about-" + id, text);
  }
  explain(get("samples"), "about-samples", "Negatives show empty boards. Positives have confirmed dart labels. Held-out images test accuracy and stay separate from the training set.");
  explain(get("run").previousElementSibling, "about-run", "Shows the current training step, elapsed time and number of passes through the data. Open the log for technical details if a run fails.");
  explain(get("evaluation").previousElementSibling, "about-evaluation", "A phantom is a dart reported on an empty board. Fewer phantoms are better. Real-throw checks also measure whether the new detector still recognizes actual darts.");
  get("activate").onclick = () => change("activate-model", {});
  get("rollback").onclick = () => change("rollback-model", {});
  get("boundary").onchange = event => change("boundary-activation", {enabled: event.target.checked});
  get("retraining").onchange = event => saveTrainer("retraining",
    {enabled: event.target.checked, computer: selectedComputer},
    event.target.checked ? "Automatic training enabled." : "Automatic training paused.");
  get("trainer-add").onclick = event => {
    const guide = get("trainer-guide");
    guide.hidden = !guide.hidden;
    event.currentTarget.setAttribute("aria-expanded", String(!guide.hidden));
    event.currentTarget.textContent = guide.hidden ? "+ Add computer" : "Close setup";
  };
  get("trainer-target").onchange = event => saveTrainer("training-computer",
    {action: "select", id: event.target.value}, "Computer changed. Enable automatic training when ready.");
  get("trainer-manage").onclick = () => {
    get("trainer-alias").value = computers.find(item => item.id === selectedComputer).name;
    get("trainer-edit").hidden = !get("trainer-edit").hidden;
  };
  get("trainer-edit").onsubmit = event => {
    event.preventDefault();
    saveTrainer("training-computer", {action: "rename", id: selectedComputer,
      name: get("trainer-alias").value}, "Name saved.");
  };
  get("trainer-forget").onclick = () => {
    if (confirm("Forget this computer? To use it again you’ll need a new connection file. Uploaded images will remain on that computer."))
      saveTrainer("training-computer", {action: "forget", id: selectedComputer}, "Computer forgotten. Training paused.");
  };
  get("trainer-file").onchange = async event => {
    const file = event.target.files[0];
    const host = file && file.size <= 1024 ? (await file.text()).split(/\r?\n/)[1]?.trim() : "";
    get("trainer-address").value = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ? host : "";
  };
  get("trainer-pair").onsubmit = async event => {
    event.preventDefault();
    const file = get("trainer-file").files[0];
    try {
      if (!file || file.size > 1024) throw new Error();
      const code = (await file.text()).split(/\r?\n/)[0].trim();
      await saveTrainer("training-computer", {action: "pair", code,
        host: get("trainer-address").value.trim(), name: get("trainer-name").value},
        "Connected. Delete the connection file and enable remote training when ready.");
    } catch {
      get("trainer-feedback").textContent = "Choose the small Connect Vision 3.txt file created by the launcher.";
    }
  };
  get("x01-tips").onchange = event => saveTrainer("x01-tips",
    {computer: selectedComputer, enabled: event.target.checked},
    event.target.checked ? "Eligible first-dart photos included." : "X01 photos excluded from new training jobs.");
  get("collection").onchange = event => change("collection", {enabled: event.target.checked});
}
poll();

/** Distinguish missing data from incompatible hardware and keep installation help accessible. */
function renderPack(jobs) {
  const status = get("pack-state");
  const help = get("pack-help");
  const unsupported = ["no-avx", "unsupported-cpu"].includes(jobs.trainingPack);
  let label, detail;
  get("pack-heading").textContent = jobs.remote ? "Paired training computer" : "Detector training pack";
  get("pack-guide").hidden = Boolean(jobs.remote) || unsupported;
  if (jobs.remote) {
    status.textContent = jobs.enabled ? jobs.remote.state : "Remote training off";
    status.dataset.ready = String(jobs.enabled && jobs.remote.ready);
    help.textContent = jobs.enabled
      ? "Keep Docker running on the selected computer. Training starts automatically once enough samples are ready and the board is idle."
      : "Enable remote training to connect to the selected computer. Local X01 learning works independently.";
    get("pack-diagnostics").hidden = true;
    return;
  }
  if (jobs.checking) {
    label = "Checking";
    detail = "Checking the training environment…";
  } else if (!jobs.missing.length) {
    label = "Ready";
    detail = "The detector can train when enough examples are available and the board is idle.";
  } else if (unsupported) {
    label = "Local training unavailable";
    detail = "This processor lacks AVX, which TensorFlow needs for detector training. Choose Add computer to set up Docker training elsewhere, or select a paired computer. Local learning from X01 games still works here.";
  } else if (jobs.trainingPack === "failed" || jobs.trainingPack === "ready") {
    label = "Installed · Setup incomplete";
    detail = "The pack is installed. Check the technical requirements and installer output, then rerun setup. Local X01 learning remains available.";
  } else {
    label = "Optional · Not installed";
    detail = "Install the private pack to retrain the dart-tip detector. You can already learn from keypad scores in Local learning.";
  }
  if (status.textContent !== label) {
    status.textContent = label;
    status.dataset.ready = String(label === "Ready");
    help.textContent = detail;
    list(get("readiness"), jobs.missing);
    get("pack-diagnostics").hidden = !jobs.missing.length || unsupported;
  }
}

/** Show readiness, version history and evaluation results for the current model. */
async function renderTraining() {
  const revision = trainingRevision;
  const response = await fetch("./api/v1/training");
  if (!response.ok) throw new Error("Training status unavailable.");
  const jobs = await response.json();
  if (updating || revision !== trainingRevision) return;
  renderComputers(jobs);
  get("x01-tips").disabled = false;
  get("x01-tips").checked = jobs.includeTips;
  get("x01-count").textContent = jobs.includeTips ? jobs.tipCount + " eligible first-dart " + (jobs.tipCount === 1 ? "photo" : "photos") + " included in the sample total." :
    "Off · X01 photos stay in Local learning.";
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
  const run = jobs.remote ? jobs.remote.result : jobs.history[0];
  const progress = jobs.remote?.progress || run?.progress;
  const metrics = progress?.evaluation;
  if (!updating) get("retraining").checked = jobs.enabled;
  get("retraining").disabled = !jobs.remote && !jobs.enabled && (jobs.checking || jobs.missing.length > 0);
  get("trigger").textContent = `${jobs.new} of ${jobs.trigger} new eligible training samples`;
  renderPack(jobs);
  get("log").parentElement.hidden = Boolean(jobs.remote);
  get("run").textContent = jobs.remote
    ? [jobs.enabled ? jobs.remote.state : "Remote training off", run && "Last result · " + (progress?.phase ?? run.phase),
       progress?.datasetSize && progress.datasetSize + " images"].filter(Boolean).join(" · ")
    : run
    ? [run.phase === "Running" ? progress?.phase ?? run.phase : run.phase,
       progress?.device, progress?.datasetSize && `${progress.datasetSize} images`,
       run.elapsed && `${Math.floor(run.elapsed)} s elapsed`, run.base,
       `Updated ${new Date(run.updated * 1000).toLocaleString()}`, run.detail].filter(Boolean).join(" · ")
    : jobs.enabled ? "Waiting for eligible samples and idle time." : "No runs recorded.";
  get("run-progress").hidden = jobs.remote ? !jobs.remote.progress || Boolean(run) : run?.phase !== "Running";
  const comparison = metrics?.d2;
  const summary = get("d2-comparison");
  summary.hidden = !comparison;
  if (comparison) {
    const {active, candidate} = comparison;
    summary.textContent = [
      "D2 validation · " + comparison.images + " images · Active → candidate",
      "Correct totals " + active.correct + " → " + candidate.correct,
      "Missed tips " + active.missed + " → " + candidate.missed,
      "Extra tips " + active.extra + " → " + candidate.extra,
      "Mean tip error " + (active.meanErrorPixels?.toFixed(2) ?? "—") + " → " +
        (candidate.meanErrorPixels?.toFixed(2) ?? "—") + " px",
    ].join(" · ");
  }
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
  if (!jobs.remote && run && get("log").parentElement.open) {
    const log = await fetch(`./api/v1/training-log?run=${run.id}`);
    if (log.ok) get("log").textContent = (await log.json()).log;
  }
}
