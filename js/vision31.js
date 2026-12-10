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

// Vision 3.1 administration. Draft coordinates are always in the corrected, oriented image.
(() => {
  "use strict";
  const root = document.getElementById("vision31");
  if (!root) return;
  const power = document.getElementById("v31-enabled");
  const powerStatus = document.getElementById("v31-power-status");
  let visionEnabled = false;
  const $ = (id) => document.getElementById("v31-" + id);
  const { escape: esc, draw, polar, drawReferenceField } = window.VisionBoard;
  const { hitName, offsetWords, throwEngine, trustWords, missingCoverage, ENGINES } = window.VisionText;
  const { attach: attachZoom } = window.VisionZoom;
  const proxy = window.DartScoratorConfig?.visionProxyPath;
  const base = new URL(proxy || "/api/", location.href);
  if (!proxy) base.port = window.DartScoratorConfig?.visionPort || 8001;
  const url = (path) => new URL(path, base).href;
  const frameUrl = (id) => url(`cameras/${id}/frame?t=${Date.now()}`);
  const zoomTransform = (zoom, pan) => {
    const scale = Math.max(1, Math.min(10, Number(zoom) || 1));
    const x = Math.max(0, Math.min(1, Number(pan?.[0]) || 0));
    const y = Math.max(0, Math.min(1, Number(pan?.[1]) || 0));
    return `translate(${-100 * (scale - 1) * x}%, ${-100 * (scale - 1) * y}%) scale(${scale})`;
  };
  const livePreview = (id, zoom = 1, pan = [.5, .5], label = `Camera ${id} live view`, previewId = "") =>
    `<div class="vision31-preview-frame" ${previewId ? `id="${previewId}"` : ""}><img class="vision31-preview" data-camera-frame="${id}" src="${frameUrl(id)}" style="transform:${zoomTransform(zoom, pan)}" alt="${esc(label)}"></div>`;
  const photo = (base64) => `data:image/jpeg;base64,${base64}`;
  const cam = (id) => `cameras/${id}`;
  const state = { tab: "overview", cameras: [], ai: null, detection: null, geometry: null,
    draft: {}, savedCalibration: {}, capture: {}, placement: {}, quality: {}, views: {}, selectedCamera: 1,
    references: {}, selectedPoints: {}, showAI: {},
    events: [], settingsPreview: null, optimization: null, diagnostics: null, diagnosticMode: "calibration",
    savedSessions: [], comparison: null, algorithmComparison: null, calibrationComparison: null,
    replayEvent: null, lastRefresh: 0, improveMode: "reviews",
    calStep: {}, zoom: {}, fit: {}, zoomControl: null, reviews: null, reviewDrafts: null,
    placedDarts: { entries: [], current: null, proposals: null } };
  try { const saved = JSON.parse(sessionStorage.getItem("v31-placed-darts") || "null");
    if (saved && Array.isArray(saved.entries)) state.placedDarts = { ...state.placedDarts, entries: saved.entries, current: saved.current || null };
  } catch (_) { /* A private browser session may disallow storage. */ }
  function storePlacedDarts() {
    try { sessionStorage.setItem("v31-placed-darts", JSON.stringify({ entries: state.placedDarts.entries, current: state.placedDarts.current })); }
    catch (_) { /* The current tab can still finish the test. */ }
  }

  async function api(path, method = "GET", body, timeoutMs = 0) {
    let response;
    try {
      response = await fetch(url(path), { method, cache: "no-store",
        ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
        ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
    } catch (error) { throw new Error(error.name === "TimeoutError" ? "The Vision service is taking too long. Check the camera connection and try again." : "Vision service is unreachable. Check the service and try Refresh status."); }
    const type = response.headers.get("content-type") || "";
    const result = type.includes("json") ? await response.json() : await response.text();
    if (!response.ok) {
      const detail = result?.detail || result;
      const problem = new Error(Array.isArray(detail) ? detail.map((item) => item.msg).join("; ") : detail?.message || String(detail));
      problem.quality = detail?.quality;
      throw problem;
    }
    return result;
  }
  function notice(message, kind = "info") {
    for (const output of [$("notice"), $("calibration-notice"), $("rectified-notice")].filter(Boolean)) {
      output.textContent = message || "";
      output.className = `vision31-notice ${kind}`;
      output.hidden = !message;
    }
  }
  async function task(button, work) {
    // Choice cards keep their markup while busy; plain buttons show "Working…".
    const keepLabel = button?.hasAttribute("data-keep-label");
    if (button) {
      button.disabled = true;
      if (keepLabel) button.classList.add("is-busy");
      else { button.dataset.oldHtml = button.innerHTML; button.textContent = "Working…"; }
    }
    try { await work(); } catch (error) { notice(error.message, "error"); }
    finally {
      if (button?.isConnected) {
        button.disabled = false;
        button.classList.remove("is-busy");
        if (!keepLabel) button.innerHTML = button.dataset.oldHtml;
      }
    }
  }
  /** A connected camera that Vision cannot assign to its saved profile on its own, so the user must confirm it. */
  const needsIdentification = (camera) => camera.connected &&
    Boolean(camera.identity?.requires_confirmation || camera.verification?.state === "identification_required" ||
      /identif/i.test(camera.verification?.reason || ""));
  /** Explains why a camera must be identified and offers the confirmation, in the camera cards and the settings dialog. */
  const identifyNotice = (camera) => `<div class="v31-identify" role="alert">
    <strong><i class="fa-solid fa-circle-question" aria-hidden="true"></i> Which camera is this?</strong>
    <p>${esc(camera.verification?.reason || "This camera has to be identified before it can score.")}</p>
    <p class="vision31-small">Compare the live picture with the saved view of this camera. If the board looks the same, confirm it.</p>
    <img class="vision31-preview" src="${url(`${cam(camera.id)}/reference`)}" alt="Saved view of camera ${camera.id}">
    ${button(`Yes, this is camera ${camera.id}`, "confirm-identity", camera.id, "primary")}</div>`;
  function badge(camera) {
    const verification = camera.verification || {};
    if (!camera.connected) return '<span class="vision31-status warning">Disconnected</span>';
    if (needsIdentification(camera))
      return '<span class="vision31-status warning">Identification required</span>';
    if (verification.state === "verified") return '<span class="vision31-status verified">Verified</span>';
    if (verification.state === "recalibration_required") return '<span class="vision31-status warning">Needs calibration</span>';
    if (verification.state === "matching") return '<span class="vision31-status warning">Checking…</span>';
    return `<span class="vision31-status warning">${esc(verification.state || "Checking")}</span>`;
  }
  const button = (label, action, value = "", style = "outline-primary") =>
    `<button type="button" class="btn btn-${style}" data-action="${action}" data-value="${esc(value)}">${esc(label)}</button>`;
  const select = (name, items, current, label) => `<label class="vision31-field">${esc(label)}<select name="${name}">${items.map(([v, text]) => `<option value="${esc(v)}" ${String(v) === String(current) ? "selected" : ""}>${esc(text)}</option>`).join("")}</select></label>`;
  const statusText = (camera) => camera.verification?.reason || camera.error || "Check the live view and calibration.";
  function setTab(tab) {
    if (!visionEnabled) return;
    state.tab = tab;
    if (tab !== "test") clearTestAudio();
    syncKeypad();
    root.querySelectorAll("[data-v31-tab]").forEach((node) => node.setAttribute("aria-current", node.dataset.v31Tab === tab ? "page" : "false"));
    ["overview", "cameras", "calibration", "test", "improve", "diagnostics"].forEach((name) => { $(name).hidden = name !== tab; });
    render();
    if (tab === "calibration") openCalibration().catch((error) => notice(error.message, "error"));
    else if ($("calibration-dialog").open) $("calibration-dialog").close();
    if (tab === "diagnostics") loadSessions().catch((error) => notice(error.message, "error"));
    if (tab === "improve") loadReviews().catch((error) => notice(error.message, "error"));
  }
  async function refresh() {
    if (!visionEnabled) return;
    const [cameras, ai, detection, geometry, reviews, layout] = await Promise.all([
      api("cameras"), api("ai"), api("detection"), state.geometry ? Promise.resolve(state.geometry) : api("geometry"),
      api("detection/reviews").catch(() => state.reviews), api("layout").catch(() => state.layout)]);
    state.cameras = cameras.cameras;
    state.layout = layout;
    state.ai = ai;
    state.detection = detection;
    state.geometry = geometry;
    state.reviews = reviews;
    state.lastRefresh = Date.now();
    render();
  }
  function render() {
    if (!visionEnabled || !state.geometry) return;
    ({ overview: renderOverview, cameras: renderCameras, calibration: renderCalibration,
      test: renderTest, improve: renderImprove, diagnostics: renderDiagnostics })[state.tab]();
  }
  const isVerified = (camera) => camera.verification?.state === "verified";
  const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
  const engineChip = (kind) => `<span class="v31-engine v31-engine-${kind}" title="${esc(ENGINES[kind].detail)}">${esc(ENGINES[kind].label)}</span>`;
  /** The single action that moves a camera one step closer to scoring. */
  function nextCameraAction(camera) {
    if (!camera.connected) return { label: "Fix connection", action: "goto-camera", style: "primary" };
    if (needsIdentification(camera))
      return { label: "Confirm camera", action: "goto-camera", style: "primary" };
    if (!isVerified(camera)) return { label: "Calibrate", action: "calibrate-camera", style: "primary" };
    return { label: "Calibrate again", action: "calibrate-camera", style: "outline-secondary" };
  }
  /** What OpenCV and the optional AI models do for calibration and dart detection right now. */
  function engineSetup() {
    const settings = state.ai?.settings || {}, models = state.ai?.models || [];
    const modelState = (task) => {
      const selected = models.find((item) => item.id === settings[`${task}_model`]);
      if (selected) return selected.status === "ready" ? "ready" : selected.status;
      return models.some((item) => item.task === task && item.installed) ? "not selected" : "not installed";
    };
    const aiOn = Boolean(settings.enabled), assisted = aiOn && settings.mode !== "opencv";
    const status = { calibration: modelState("calibration"), tip: modelState("tip") };
    const calibration = assisted && status.calibration === "ready"
      ? { kind: "ai", text: "The AI model proposes the board points. OpenCV is the backup." }
      : { kind: "opencv", text: assisted ? "OpenCV. The AI calibration model is not ready." : "OpenCV finds the board in the photo." };
    let tip = { kind: "opencv", text: "OpenCV compares the empty board with the new photo to find the dart tip." };
    if (assisted && status.tip !== "ready") tip = { kind: "opencv", text: "OpenCV. The AI dart-tip model is not ready." };
    else if (assisted && settings.mode === "hybrid") tip = { kind: "hybrid", text: "OpenCV finds the dart and the AI model double-checks it." };
    else if (assisted) tip = { kind: "ai", text: "The AI model finds the dart and OpenCV cross-checks it." };
    else if (aiOn && settings.comparison && status.tip === "ready")
      tip = { kind: "opencv", text: "OpenCV finds the dart. The AI model only compares and never changes the score." };
    return { aiOn, status, calibration, tip };
  }
  const modelStatusWords = { ready: "Ready", "runtime missing": "Installed, runtime missing", "not installed": "Not installed",
    "not selected": "Installed, not selected", "weights missing": "Weights missing" };
  function setupSteps() {
    const connected = state.cameras.filter((camera) => camera.connected), verified = connected.filter(isVerified);
    const unidentified = connected.filter(needsIdentification);
    const reviewed = state.reviews?.throws?.length || 0;
    return [
      unidentified.length
        ? { title: "Connect cameras", done: false, action: "goto-cameras", label: "Identify cameras",
            text: `${unidentified.map((camera) => `Camera ${camera.id}`).join(", ")} must be identified` }
        : { title: "Connect cameras", done: connected.length > 0, action: "goto-cameras", label: connected.length ? "Check cameras" : "Set up cameras",
            text: connected.length ? `${connected.length} of ${state.cameras.length} connected` : "No camera connected yet" },
      { title: "Calibrate the board", done: connected.length > 0 && verified.length === connected.length, action: "goto-calibration", label: "Calibrate",
        text: connected.length ? `${verified.length} of ${connected.length} ready to score` : "Connect a camera first" },
      { title: "Test and improve", done: reviewed >= 5, action: "goto-test", label: "Test throws",
        text: reviewed ? `${plural(reviewed, "throw")} reviewed` : "Throw a few darts and check the results" },
    ];
  }
  function renderOverview() {
    const latest = state.detection?.latest;
    const engine = engineSetup(), steps = setupSteps(), next = steps.findIndex((step) => !step.done);
    $("overview").innerHTML = `
      <ol class="v31-guide" aria-label="Setup progress">${steps.map((step, index) => `<li class="v31-guide-step ${step.done ? "is-done" : ""} ${index === next ? "is-next" : ""}">
        <span class="v31-guide-mark" aria-hidden="true">${step.done ? '<i class="fa-solid fa-check"></i>' : index + 1}</span>
        <div><strong>${esc(step.title)}</strong><span>${esc(step.text)}</span></div>
        ${button(step.label, step.action, "", index === next ? "primary" : "outline-secondary")}</li>`).join("")}</ol>
      <h4 class="v31-section-title">Your cameras</h4>
      <ul class="v31-camera-rows">${state.cameras.map((camera) => {
        const action = nextCameraAction(camera);
        return `<li><div><strong>Camera ${camera.id}</strong> ${badge(camera)}<span class="vision31-small">${esc(statusText(camera))}</span></div>
          ${button(action.label, action.action, camera.id, action.style)}</li>`; }).join("")}</ul>
      <section class="vision31-card v31-engine-card" aria-labelledby="v31-engine-title">
        <div class="v31-card-head"><h4 id="v31-engine-title">How darts are recognised</h4>${button("Engine settings", "open-ai")}</div>
        <p class="vision31-small">Two engines can work together. OpenCV is built in and always works. The AI model is an optional download.</p>
        <div class="v31-engine-row"><div><strong>Board calibration</strong><span class="vision31-small">Finds the board in a still photo.</span></div>
          <div>${engineChip(engine.calibration.kind)}<span>${esc(engine.calibration.text)}</span></div></div>
        <div class="v31-engine-row"><div><strong>Dart detection</strong><span class="vision31-small">Finds each new dart tip.</span></div>
          <div>${engineChip(engine.tip.kind)}<span>${esc(engine.tip.text)}</span></div></div>
        <p class="vision31-small v31-engine-models">AI models: calibration ${esc(modelStatusWords[engine.status.calibration] || engine.status.calibration)} · dart tip ${esc(modelStatusWords[engine.status.tip] || engine.status.tip)}</p>
      </section>
      <div class="v31-overview-foot"><span>${state.detection?.running ? "Detection is running." : "Detection is stopped."} ${latest ? `Latest throw: ${esc(hitName(latest.code))}.` : "No test throw yet."}</span>
        ${state.detection?.last_error ? `<span class="vision31-status warning">${esc(state.detection.last_error)}</span>` : ""}</div>`;
  }
  /** Where the calibrated cameras stand around the board, drawn like a clock, with plain advice on the spacing. */
  function layoutCard() {
    const layout = state.layout, cameras = layout?.cameras || [];
    const help = "The slot number (1, 2 or 3) does not change scoring. Where the cameras stand does: every dart should be seen from clearly different directions. With three cameras, space them evenly, about 120° apart, all aiming at the bull. With two, place them opposite each other.";
    if (!cameras.length) return `<section class="vision31-card v31-layout"><h4>Where to place the cameras</h4><p class="vision31-small">${esc(help)}</p></section>`;
    const point = (degrees, radius) => [100 + radius * Math.sin(degrees * Math.PI / 180), 100 - radius * Math.cos(degrees * Math.PI / 180)];
    const markers = cameras.map((item) => {
      const [x, y] = point(item.azimuth_deg, 80);
      return `<line class="v31-layout-ray" x1="${x.toFixed(1)}" y1="${y.toFixed(1)}" x2="100" y2="100"/><g><circle class="v31-layout-cam" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="12"/><text x="${x.toFixed(1)}" y="${y.toFixed(1)}">${item.camera_id}</text></g>`;
    }).join("");
    const advice = (layout.advice || []).map((sentence) => `<p class="vision31-status warning">${esc(sentence)}</p>`).join("");
    const verdict = layout.status === "ok" ? '<p class="v31-ok"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> The cameras are spread well around the board.</p>' : "";
    return `<section class="vision31-card v31-layout" aria-labelledby="v31-layout-title"><h4 id="v31-layout-title">Where the cameras stand</h4>
      <div class="v31-layout-body"><svg viewBox="0 0 200 200" role="img" aria-label="Camera directions around the board, seen from the front">
          <circle class="v31-layout-board" cx="100" cy="100" r="58"/><text x="100" y="52" class="v31-layout-20">20</text>${markers}</svg>
        <div><ul>${cameras.map((item) => `<li><strong>Camera ${item.camera_id}</strong> · about ${esc(item.clock)}</li>`).join("")}</ul>${verdict}${advice}</div></div>
      <p class="vision31-small">${esc(help)} Positions are estimated from the saved calibrations.</p></section>`;
  }
  function renderCameras() {
    $("cameras").innerHTML = `<div class="v31-page-head"><div><h3>Cameras</h3><p>Check each live view. The whole board should be visible with the 20 at the top.</p></div></div>
      ${layoutCard()}
      <div class="vision31-grid">${state.cameras.map((camera) => {
        const next = nextCameraAction(camera), saved = state.savedCalibration[camera.id]?.geometry_signature;
        return `<article class="vision31-card vision31-camera-card"><div class="v31-card-head"><h4>Camera ${camera.id}</h4>${badge(camera)}</div>
        ${camera.connected ? livePreview(camera.id, camera.display_zoom, camera.display_pan) : '<div class="vision31-preview-frame vision31-muted">Camera disconnected</div>'}
        ${needsIdentification(camera) ? identifyNotice(camera) : `<p class="vision31-small">${esc(statusText(camera))}</p>`}<p class="vision31-small">${esc(camera.width)} × ${esc(camera.height)} · ${esc(camera.measured_fps || camera.fps)} fps</p>
        ${saved?.rotation !== undefined && saved.rotation !== camera.rotation ? `<p class="vision31-status warning">The saved calibration used ${esc(saved.rotation)}°. The view now uses ${esc(camera.rotation)}°.</p><div class="vision31-actions">${button("Restore saved orientation", "restore-orientation", camera.id)}</div>` : ""}
        <div class="vision31-actions">${needsIdentification(camera) ? "" : button(next.label, next.action, camera.id, next.style)}${button("Settings", "camera-settings", camera.id)}
          <details class="v31-more"><summary class="btn btn-outline-secondary">More</summary><div class="v31-more-menu">${button("Auto orientation", "orientation", camera.id)}${button("Auto optimize", "optimize", camera.id)}${button("Settings assistant", "assistant", camera.id)}${button("Snapshot", "snapshot", camera.id)}${button("Reconnect", "reconnect", camera.id)}</div></details></div>
      </article>`; }).join("")}</div>
      <details class="v31-help"><summary>How camera identity works</summary><p>Each camera has its own identity and calibration. Cameras of the same model often report the same USB ID, so Vision also uses the USB port and the saved board view. After a reboot or when a camera moves to another port, Vision asks you to confirm which camera is which. Look at the live picture, compare it with the saved view and confirm. Plugging each camera into the same port every time avoids the question.</p></details>`;
  }
  function currentDraft(id) { return state.draft[id] || state.cameras.find((item) => item.id === id)?.calibration || null; }
  function draftBody(id) {
    const calibration = currentDraft(id);
    if (!calibration?.points?.length) throw new Error("Fit the board before checking alignment.");
    return { ...calibration, frame_id: state.capture[id]?.frame_id || null,
      connection: state.capture[id]?.connection || state.cameras.find((item) => item.id === id)?.connection,
      orientation_confirmed: Boolean(state.draft[id]?.orientation_confirmed) };
  }
  async function updateViews(id) {
    if (!state.capture[id] || !currentDraft(id)?.points?.length) return;
    const body = draftBody(id);
    const view = await api(`${cam(id)}/calibration/views?include_rectified=false`, "POST", body);
    if (body.points !== currentDraft(id)?.points || body.frame_id !== (state.capture[id]?.frame_id || null)) return;
    state.views[id] = view;
    renderCalibration();
  }
  function matrixProject(matrix, x, y) {
    const z = matrix[2][0] * x + matrix[2][1] * y + matrix[2][2];
    if (Math.abs(z) < 1e-10) throw new Error("Board projection is unstable. Refit the calibration.");
    return [(matrix[0][0] * x + matrix[0][1] * y + matrix[0][2]) / z,
      (matrix[1][0] * x + matrix[1][1] * y + matrix[1][2]) / z];
  }
  function reference(id) {
    return state.references[id] ??= { selected: 20, assigned: null };
  }
  /** Points the user can move: the unfinished manual outline or the current draft. */
  const editablePoints = (id) => state.manual?.id === id ? state.manual.points : state.draft[id]?.points;
  /** Scoring grid, numbers and fit markers drawn over the frozen photo. Sizes are corrected by scaleOverlay once the SVG is in the page. */
  function overlay(id, width, height) {
    const draft = currentDraft(id), geo = state.geometry, ref = reference(id);
    const matrix = state.views[id]?.transforms?.board_to_image;
    const manual = state.manual?.id === id ? state.manual : null;
    const marking = state.markField?.id === id;
    // Until a fit exists the stored points are a placeholder, so draw nothing over the photo.
    const fitted = Boolean(state.fit[id]);
    let grid = "";
    if (matrix && !manual && fitted) {
      const project = (x, y) => matrixProject(matrix, x, y);
      const numbers = ref.assigned == null && derivedStep(id) < 3 ? "" : geo.sector_order.map((sector, index) => {
        const angle = index * geo.sector_angle_degrees;
        let [x, y] = project(...polar(geo.double_outer_radius_mm * 1.09, angle));
        const inset = Math.min(width, height) * .035;
        if (x < inset || x > width - inset || y < inset || y > height - inset)
          [x, y] = project(...polar((geo.triple_outer_radius_mm + geo.double_inner_radius_mm) / 2, angle));
        return `<text class="v31-sector-number ${marking && sector === ref.selected ? "selected" : ""}" x="${x}" y="${y}">${sector}</text>`;
      }).join("");
      grid = (marking ? drawReferenceField(geo, project, ref.selected) : "") + draw(geo, project, "", false, true) + numbers;
    }
    const selected = state.selectedPoints[id];
    const points = manual?.points || (fitted ? draft?.points : null) || [];
    const markers = points.map(([x, y], index) => `<g class="v31-fit-point ${index === selected && !manual ? "selected" : ""}">
      <circle ${marking ? "" : `data-point="${index}"`} data-r="11" cx="${x * width}" cy="${y * height}" r="11"><title>${esc(manual ? `Point ${index + 1}` : draft.point_labels?.[index] || `Point ${index + 1}`)}</title></circle>
      <circle class="v31-fit-dot" data-r="1.8" cx="${x * width}" cy="${y * height}" r="1.8"/>
      <text data-fs="14" x="${x * width}" y="${y * height}" dx="1.1em" dy="-.8em">${index + 1}</text></g>`).join("");
    const predictions = state.showAI[id] && !manual && fitted ? draft?.ai_predictions || [] : [];
    const aiPoints = predictions.map((item) => {
      const keypoints = (item.keypoints || []).filter(({ x, y }) => x >= 0 && x <= width && y >= 0 && y <= height);
      return `<circle class="v31-ai-center" data-r="8" cx="${item.x}" cy="${item.y}" r="8"><title>${esc(item.class)} · ${Math.round(item.confidence * 100)}%</title></circle>` +
        keypoints.map((point) => `<circle class="v31-ai-keypoint ${point.confidence < .35 ? "low-confidence" : ""}" data-r="4" cx="${point.x}" cy="${point.y}" r="4"><title>${esc(item.class)} · ${esc(point.name)} · ${Math.round(point.confidence * 100)}%</title></circle>`).join("");
    }).join("");
    return `<svg class="v31-edit-overlay" viewBox="0 0 ${width} ${height}" aria-label="Projected scoring grid, fitted points and optional AI predictions">${edgeMarksFor(id, width, height)}${grid}${aiPoints}${markers}</svg>`;
  }
  /** Framing marks for the camera's current photo, once its photo check has finished. */
  function edgeMarksFor(id, width, height) {
    const info = state.placement[id];
    return info && !info.pending && info.frame_id === state.capture[id]?.frame_id ? edgeMarks(info, width, height) : "";
  }
  /**
   * Keep markers, labels and line widths a constant size in screen pixels.
   * One screen pixel equals `unit` drawing units at the current zoom, so the data-r and data-fs
   * values on the elements are screen pixels and the --k CSS variable scales line widths.
   */
  function scaleOverlay(svg, zoomScale) {
    if (!svg) return;
    const box = svg.viewBox.baseVal;
    const unit = box.width / Math.max(svg.clientWidth || box.width, 1) / zoomScale;
    svg.style.setProperty("--k", unit);
    svg.style.setProperty("--sector-label-size", `${14 * unit}px`);
    svg.querySelectorAll("[data-r]").forEach((node) => node.setAttribute("r", Number(node.dataset.r) * unit));
    svg.querySelectorAll("[data-fs]").forEach((node) => { node.style.fontSize = `${Number(node.dataset.fs) * unit}px`; });
  }
  /**
   * Orange bands along the image sides the board runs too close to, and the detected outer ring with the cut-off part in
   * red. `info` is the placement result for the shown photo. Returns "" when the board is framed well.
   */
  function edgeMarks(info, width, height) {
    const framing = info?.framing;
    if (!framing?.sides?.length) return "";
    const band = Math.min(width, height) * .02;
    const rects = { left: [0, 0, band, height], right: [width - band, 0, band, height], top: [0, 0, width, band], bottom: [0, height - band, width, band] };
    const bands = framing.sides.map((side) => `<rect class="v31-edge-band" x="${rects[side][0]}" y="${rects[side][1]}" width="${rects[side][2]}" height="${rects[side][3]}"/>`).join("");
    const points = framing.outline, at = ([x, y]) => `${(x * width).toFixed(1)} ${(y * height).toFixed(1)}`;
    const ring = `M${points.map(at).join(" L")}Z`;
    const cut = points.map((point, index) => {
      const next = points[(index + 1) % points.length];
      return point[2] || next[2] ? `M${at(point)} L${at(next)}` : "";
    }).join("");
    return `${bands}<path class="v31-edge-ring" d="${ring}"/><path class="v31-edge-flag" d="${cut}"/>`;
  }
  /** The photo of a capture with the framing marks over it, or "" when nothing needs marking. */
  function edgePhotoHtml(id) {
    const capture = state.capture[id], info = state.placement[id];
    if (!capture || info?.frame_id !== capture.frame_id || !info.framing?.sides?.length) return "";
    return `<figure class="v31-edge-figure"><div class="vision31-photo"><img src="${photo(capture.original)}" alt="Camera ${id} photo with the cut-off part of the board marked">
      <svg class="v31-edit-overlay" viewBox="0 0 ${capture.width} ${capture.height}" style="--k:${(capture.width / 600).toFixed(2)}" aria-hidden="true">${edgeMarks(info, capture.width, capture.height)}</svg></div>
      <figcaption>Red: where the board is cut off or too close to the ${esc(info.framing.sides.join(", "))} edge. Orange bands: the image edge zone.</figcaption></figure>`;
  }
  function rectifiedOverlay(view) {
    const matrix = view?.transforms?.board_to_rectified;
    if (!matrix) return "";
    const project = (x, y) => matrixProject(matrix, x, y);
    return `<svg viewBox="0 0 480 480" aria-label="Scoring wires in rectified board">${draw(state.geometry, project, "", false, true)}</svg>`;
  }
  const CAL_STEPS = ["Photo", "Fit", "Numbers", "Save"];
  const MANUAL_POINTS = [["Top", "the outer edge of the double ring at the top of the photo"],
    ["Right", "the outer edge of the double ring on the right"], ["Bottom", "the outer edge of the double ring at the bottom"],
    ["Left", "the outer edge of the double ring on the left"]];
  /** Furthest wizard step the camera's data allows: 1 photo, 2 fit, 3 numbers, 4 save. */
  function derivedStep(id) {
    if (!state.capture[id]) return 1;
    if (state.manual?.id === id || !state.fit[id] || !currentDraft(id)?.points?.length) return 2;
    return currentDraft(id).orientation_confirmed ? 4 : 3;
  }
  /** Step shown to the user: the furthest allowed step, unless they went back on purpose. */
  const activeStep = (id) => Math.min(state.calStep[id] ?? 4, derivedStep(id));
  const followProgress = (id) => { delete state.calStep[id]; };
  /** Plain-language alignment results; each failing check says how far off it is. */
  function qualityHtml(id) {
    const quality = state.quality[id];
    if (!quality) return '<p class="vision31-small v31-busy">Checking the alignment…</p>';
    const checks = Array.isArray(quality.checks) ? quality.checks : [];
    return `<ul class="v31-checklist v31-results">${checks.map((item) => `<li class="${item.ok ? "is-ok" : "is-bad"}"><i class="fa-solid ${item.ok ? "fa-circle-check" : "fa-circle-xmark"}" aria-hidden="true"></i>
      <span>${esc(item.label)}${item.ok ? "" : `<small>Off by ${esc(item.value)} ${esc(item.unit)} (allowed ${esc(item.limit)}). Move a point onto the wire or choose Snap to wires.</small>`}</span></li>`).join("")}</ul>
      <p class="vision31-small">${quality.ok ? "Everything is within range." : esc(quality.reason || "Adjust the grid until every check passes.")}</p>`;
  }
  /** Results of the photo checks. Passing checks are listed only when `all` is set. */
  function photoChecksHtml(id, all) {
    const info = state.placement[id];
    if (!info || info.frame_id !== state.capture[id]?.frame_id) return "";
    if (info.pending) return '<p class="vision31-small v31-busy">Checking the photo…</p>';
    if (info.error) return `<p class="vision31-small">${esc(info.error)}</p>`;
    const rows = (info.checks || []).filter((item) => all || item.level !== "pass");
    if (!rows.length) return all ? "" : '<p class="vision31-small v31-photo-ok"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> The photo looks good.</p>';
    return `<ul class="v31-checklist v31-results">${rows.map((item) => `<li class="is-${item.level === "pass" ? "ok" : item.level === "warn" ? "warn" : "bad"}">
      <i class="fa-solid ${item.level === "pass" ? "fa-circle-check" : item.level === "warn" ? "fa-triangle-exclamation" : "fa-circle-xmark"}" aria-hidden="true"></i>
      <span>${esc(item.label)}${item.level === "pass" ? "" : `<small>${esc(item.message)}</small>`}</span></li>`).join("")}</ul>`;
  }
  async function loadPlacement(id) {
    const frameId = state.capture[id]?.frame_id;
    if (!frameId) return;
    state.placement[id] = { frame_id: frameId, pending: true };
    try { state.placement[id] = { ...(await api(`${cam(id)}/calibration/placement?frame_id=${frameId}`)), frame_id: frameId }; }
    catch (error) { state.placement[id] = { frame_id: frameId, error: error.message }; }
    if ($("calibration-dialog").open && state.selectedCamera === id) renderCalibrationWorkspace();
  }
  function renderCalibration() {
    $("calibration").innerHTML = `<div class="v31-page-head"><div><h3>Calibrate</h3><p>A short guided wizard for each camera: take a photo, fit the board, check the numbers, save.</p></div></div>
      <ul class="v31-camera-rows">${state.cameras.map((camera) => `<li><div><strong>Camera ${camera.id}</strong> ${badge(camera)}<span class="vision31-small">${esc(statusText(camera))}</span></div>
        ${camera.connected ? button(isVerified(camera) ? "Calibrate again" : "Calibrate", "calibrate-camera", camera.id, isVerified(camera) ? "outline-secondary" : "primary") : ""}</li>`).join("")}</ul>
      <div class="vision31-actions">${button("Open the wizard", "open-calibration", "", "outline-secondary")}</div>`;
    if ($("calibration-dialog").open) renderCalibrationWorkspace();
  }
  async function openCalibration(id = state.selectedCamera) {
    const dialog = $("calibration-dialog");
    if (state.cameras.length && !state.cameras.some((camera) => camera.id === id)) id = state.cameras[0].id;
    const switched = id !== state.selectedCamera;
    if (switched) state.markField = null;
    state.selectedCamera = id;
    if (!dialog.open) dialog.showModal();
    // Render after the dialog is visible: a hidden dialog has no size, which would reset a restored zoom.
    renderCalibrationWorkspace();
    if (switched) dialog.querySelector('.vision31-camera-buttons [aria-pressed="true"]')?.focus();
    if (state.capture[id] && currentDraft(id)?.points?.length && !state.views[id]) await updateViews(id);
  }
  /** How the current draft was produced, with the engine that made it. */
  function fitSummary(id) {
    const draft = currentDraft(id), how = state.fit[id];
    const lines = { opencv: [engineChip("opencv"), "Fitted automatically with OpenCV."],
      ai: [engineChip("ai"), "The AI model proposed these points."],
      manual: [engineChip("manual"), "You placed these points by hand."],
      saved: ["", "This is the calibration you saved earlier."],
      tuned: ["", "This alignment was adjusted from your reviewed throws."] };
    const [chip, text] = lines[how] || ["", "Review the grid on the photo."];
    return `<p class="v31-fit-summary">${chip} <span>${text}</span></p>${draft?.fallback_reason ? `<p class="vision31-small">The AI model could not fit this photo (${esc(draft.fallback_reason)}), so OpenCV was used.</p>` : ""}`;
  }
  function stepPhotoTools(id) {
    const capture = state.capture[id];
    return `<h4>Take a photo of the empty board</h4>
      <ul class="v31-checklist"><li><i class="fa-solid fa-circle" aria-hidden="true"></i><span>Remove all darts</span></li><li><i class="fa-solid fa-circle" aria-hidden="true"></i><span>Light the board evenly</span></li><li><i class="fa-solid fa-circle" aria-hidden="true"></i><span>Keep the whole double ring in view</span></li></ul>
      <div class="vision31-actions">${button(capture ? "Retake photo" : "Take photo", "capture-one", id, "primary")}${capture ? button("Use this photo", "photo-ok", id) : ""}</div>
      ${capture ? photoChecksHtml(id, true) : '<p class="vision31-small">The live picture is on the left. Frame the board, then take the photo.</p>'}`;
  }
  function stepFitTools(id) {
    if (state.manual?.id === id) {
      const placed = state.manual.points.length;
      return `<h4>Place the 4 points</h4>
        <ol class="v31-point-list">${MANUAL_POINTS.map(([name, text], index) => `<li class="${index < placed ? "is-done" : index === placed ? "is-current" : ""}">
          <span class="v31-point-n">${index < placed ? '<i class="fa-solid fa-check" aria-hidden="true"></i>' : index + 1}</span><span><strong>${name}</strong> ${esc(text)}</span></li>`).join("")}</ol>
        <p class="vision31-small">Zoom in with the mouse wheel, pinch or the + button, then click the wire. Drag a point to fine-tune it.</p>
        <div class="vision31-actions">${button("Undo last point", "undo-manual", id)}${button("Cancel", "cancel-manual", id)}</div>`;
    }
    const engine = engineSetup(), settings = state.ai?.settings || {};
    const aiReason = !settings.enabled ? "Turn on AI in Engine settings to use this."
      : !settings.calibration_model ? "Choose a calibration model in Engine settings."
        : engine.status.calibration !== "ready" ? `The calibration model is not ready (${modelStatusWords[engine.status.calibration] || engine.status.calibration}).` : "";
    const methods = [
      { action: "fit-opencv", kind: "opencv", title: "Automatic", text: "OpenCV looks for the board rings in the photo. This works for most cameras.", recommended: true },
      { action: "fit-ai", kind: "ai", title: "AI assisted", text: aiReason || "A trained model proposes the board points. OpenCV steps in if it fails.", disabled: Boolean(aiReason) },
      { action: "manual-fit", kind: "manual", title: "By hand", text: "Click 4 points on the outer double ring. Zoom in for a precise spot." },
    ];
    return `<h4>How should the board be fitted?</h4>${photoChecksHtml(id, false)}
      <div class="v31-method-list">${methods.map((method) => `<button type="button" class="v31-method ${method.recommended ? "is-recommended" : ""}" data-action="${method.action}" data-value="${id}" data-keep-label ${method.disabled ? "disabled" : ""}>
        <span class="v31-method-head">${engineChip(method.kind)}<strong>${method.title}</strong>${method.recommended ? "<em>Recommended</em>" : ""}</span><span>${esc(method.text)}</span></button>`).join("")}</div>`;
  }
  function adjustGridHtml(id, open) {
    const draft = currentDraft(id), labels = draft?.point_labels || [];
    return `<details class="v31-adjust" id="v31-adjust" ${open ? "open" : ""}><summary>Fine-tune the grid</summary>
      <p class="vision31-small">Choose a point to zoom in on it. Drag it or press the arrow keys to move it onto the wire.</p>
      <div class="v31-point-chips">${(draft?.points || []).map((_, index) => `<button type="button" class="btn btn-sm btn-${state.selectedPoints[id] === index ? "primary" : "outline-secondary"}" data-action="zoom-point" data-value="${index}" title="${esc(labels[index] || `Point ${index + 1}`)}" aria-label="Zoom to ${esc(labels[index] || `point ${index + 1}`)}">${index + 1}</button>`).join("")}</div>
      <div class="vision31-actions">${button("Snap to wires", "refine-one", id)}${button("Undo move", "undo-edit", id)}</div></details>`;
  }
  function stepNumbersTools(id) {
    const ref = reference(id);
    if (state.markField?.id === id) {
      return `<h4>Turn the grid</h4><p class="v31-lead">Pick a printed number you can read clearly in the photo, choose it here, then click inside its wedge.</p>
        <label class="vision31-field">Printed number<select id="v31-reference-sector">${[...state.geometry.sector_order].sort((a, b) => a - b).map((sector) => `<option value="${sector}" ${sector === ref.selected ? "selected" : ""}>${sector}</option>`).join("")}</select></label>
        <p class="vision31-small" id="v31-reference-help">The yellow wedge shows where the grid now places that number.</p>
        <div class="vision31-actions">${button("Cancel", "mark-field", id)}</div>`;
    }
    return `<h4>Do the numbers match?</h4><p class="v31-lead">Compare the numbers drawn on the grid with the printed numbers on the board.</p>${fitSummary(id)}
      <div class="v31-choice">${button("Yes, they match", "confirm-numbers", id, "primary")}${button("No, turn the grid", "mark-field", id)}</div>${adjustGridHtml(id, false)}`;
  }
  function stepSaveTools(id) {
    if (state.quality[id]?.saved) {
      const next = state.cameras.find((camera) => camera.id !== id && camera.connected && !isVerified(camera));
      return `<div class="v31-done"><i class="fa-solid fa-circle-check" aria-hidden="true"></i><h4>Camera ${id} is calibrated</h4><p>The calibration is saved and active.</p>
        <div class="vision31-actions">${next ? button(`Calibrate Camera ${next.id}`, "select-calibration", next.id, "primary") : ""}${button("Test throws", "finish-calibration", "", next ? "outline-secondary" : "primary")}</div></div>`;
    }
    return `<h4>Check and save</h4>${fitSummary(id)}${qualityHtml(id)}
      <div class="vision31-actions">${button("Save calibration", "save-one", id, "primary")}${button("Check again", "check-one", id)}${button("Preview flat board", "show-rectified", id)}</div>${adjustGridHtml(id, Boolean(state.quality[id] && !state.quality[id].ok))}`;
  }
  function moreToolsHtml(id) {
    const predictions = currentDraft(id)?.ai_predictions || [];
    return `<details class="v31-more-tools" id="v31-more-tools"><summary>More tools</summary>
      <div class="vision31-actions">${button("Check photo quality", "placement", id)}${button("Load saved calibration", "load-saved", id)}</div>
      <div class="vision31-actions">${button("Photo all cameras", "capture-all")}${button("Fit all photos", "fit-all")}${button("Check all", "check-all")}</div>
      ${predictions.length ? `<label class="vision31-control-toggle"><input id="v31-show-ai" type="checkbox" ${state.showAI[id] ? "checked" : ""}> Show AI predictions (${predictions.length})</label>
        <p class="vision31-small" id="v31-ai-legend" ${state.showAI[id] ? "" : "hidden"}>Orange rings are detection centers. Blue dots are keypoints. Dim dots have confidence below 35%.</p>` : ""}</details>`;
  }
  function wizardHeadHtml(id) {
    const step = activeStep(id), reached = derivedStep(id);
    return `<div class="v31-wiz-top"><h3 id="v31-calibration-title">Calibrate</h3>
        <div class="vision31-camera-buttons" role="group" aria-label="Camera">${state.cameras.map((item) =>
          `<button type="button" class="btn btn-${item.id === id ? "primary" : "outline-secondary"}" data-action="select-calibration" data-value="${item.id}" aria-pressed="${item.id === id}">${isVerified(item) ? '<i class="fa-solid fa-circle-check" aria-hidden="true"></i> ' : ""}Camera ${item.id}</button>`).join("")}</div>
        <div class="v31-wiz-actions">${document.fullscreenEnabled ? button("Full screen", "toggle-fullscreen", "", "outline-secondary") : ""}${button("Close", "close-calibration")}</div></div>
      <ol class="v31-stepper" aria-label="Calibration steps">${CAL_STEPS.map((name, index) => {
        const number = index + 1, goBack = number <= reached && number !== step;
        return `<li class="${number === step ? "is-current" : number < step ? "is-done" : ""}"><button type="button" class="v31-step-btn" ${goBack ? `data-action="goto-step" data-value="${number}"` : "disabled"} ${number === step ? 'aria-current="step"' : ""}>
          <span class="v31-step-n">${number < step ? '<i class="fa-solid fa-check" aria-hidden="true"></i>' : number}</span><span class="v31-step-t">${name}</span></button></li>`; }).join("")}</ol>`;
  }
  /** One short instruction shown over the photo so the user never has to look away from it. */
  function calibrationBanner(id) {
    const manual = state.manual?.id === id ? state.manual : null;
    if (manual) return `<strong>Point ${manual.points.length + 1} of 4</strong> Click ${esc(MANUAL_POINTS[manual.points.length][1])}`;
    if (state.markField?.id === id) return `<strong>Click inside the wedge</strong> of the printed number ${reference(id).selected}`;
    if (state.quality[id]?.saved) return "<strong>Saved</strong> This camera is ready to score";
    return `<strong>${["", "Empty the board", "Choose how to fit the board", "Do the numbers match?", "Check and save"][activeStep(id)]}</strong>`;
  }
  /** Build the photo stage once per camera and photo so zoom, pan and the image survive step changes. */
  function buildCalibrationStage(id, key) {
    state.zoomControl?.destroy();
    state.zoomControl = null;
    const workspace = $("calibration-workspace"), capture = state.capture[id], status = $("notice");
    const camera = state.cameras.find((item) => item.id === id);
    workspace.dataset.stage = key;
    workspace.innerHTML = `<header class="vision31-calibration-head" id="v31-wizard-head"></header>
      <div id="v31-calibration-notice" class="${status.className}" role="status" aria-live="polite" ${status.hidden ? "hidden" : ""}>${esc(status.textContent)}</div>
      <div class="vision31-calibration-layout" id="v31-layout">
        <div class="vision31-calibration-stage">
          <div class="v31-viewport" id="v31-viewport">${capture
            ? `<div class="vision31-photo v31-zoom-content" id="v31-original" style="--photo-ratio:${capture.width / capture.height}"><img src="${photo(capture.original)}" draggable="false" alt="Frozen Camera ${id} calibration photo">${overlay(id, capture.width, capture.height)}</div>`
            : `<div class="v31-live">${camera?.connected ? `<img data-camera-frame="${id}" src="${frameUrl(id)}" alt="Live view of Camera ${id}">` : '<p class="vision31-muted">Camera disconnected</p>'}</div>`}</div>
          <div class="v31-stage-banner" id="v31-banner" role="status" aria-live="polite"></div>
          ${capture ? `<div class="v31-zoom-tools" id="v31-zoom-tools">
            <button type="button" data-zoom="out" aria-label="Zoom out"><i class="fa-solid fa-minus" aria-hidden="true"></i></button><output id="v31-zoom-level">100%</output>
            <button type="button" data-zoom="in" aria-label="Zoom in"><i class="fa-solid fa-plus" aria-hidden="true"></i></button>
            <button type="button" data-zoom="fit" aria-label="Fit photo to screen"><i class="fa-solid fa-expand" aria-hidden="true"></i></button>
            <button type="button" data-action="toggle-panel" aria-label="Show or hide the side panel"><i class="fa-solid fa-table-columns" aria-hidden="true"></i></button></div>
            <p class="v31-zoom-hint">Scroll or pinch to zoom · drag to move</p>` : ""}
        </div>
        <aside class="vision31-calibration-tools" id="v31-tools" aria-label="Calibration steps"></aside>
      </div>`;
    if (!capture) return;
    const content = $("original");
    state.zoomControl = attachZoom($("viewport"), content, { max: 14, ignore: ".v31-fit-point", toolbar: $("zoom-tools"),
      onChange: (view) => {
        state.zoom[id] = view;
        scaleOverlay(content.querySelector("svg"), view.scale);
        $("zoom-level").textContent = `${Math.round(view.scale * 100)}%`;
      } });
    if (state.zoom[id]) state.zoomControl.setView(state.zoom[id]);
    scaleOverlay(content.querySelector("svg"), state.zoom[id]?.scale || 1);
  }
  function renderCalibrationWorkspace() {
    const id = state.selectedCamera, capture = state.capture[id];
    const workspace = $("calibration-workspace");
    const active = document.activeElement;
    const focus = workspace.contains(active) ? { action: active.dataset.action, value: active.dataset.value, id: active.id } : null;
    const scroll = workspace.querySelector(".vision31-calibration-tools")?.scrollTop || 0;
    const open = new Set([...workspace.querySelectorAll("details[open]")].map((item) => item.id));
    const key = `${id}:${capture?.frame_id || "live"}`;
    if (workspace.dataset.stage !== key || !$("viewport")) buildCalibrationStage(id, key);
    else refreshCalibrationOverlay(id);
    const step = activeStep(id);
    $("wizard-head").innerHTML = wizardHeadHtml(id);
    $("banner").innerHTML = calibrationBanner(id);
    $("banner").classList.toggle("is-action", Boolean(state.manual?.id === id || state.markField?.id === id));
    $("tools").innerHTML = (state.manual?.id === id ? stepFitTools(id) : [null, stepPhotoTools, stepFitTools, stepNumbersTools, stepSaveTools][step](id)) + moreToolsHtml(id);
    $("tools").scrollTop = scroll;
    $("tools").querySelectorAll("details").forEach((item) => { if (open.has(item.id)) item.open = true; });
    const next = focus && ((focus.id && document.getElementById(focus.id)) ||
      (focus.action && [...workspace.querySelectorAll("[data-action]")].find((node) => node.dataset.action === focus.action && node.dataset.value === focus.value)));
    if ($("calibration-dialog").open) next?.focus({ preventScroll: true });
    if (capture && state.placement[id]?.frame_id !== capture.frame_id) loadPlacement(id);
    if (step === 4 && !state.quality[id] && !state.checking?.has(id)) {
      (state.checking ??= new Set()).add(id);
      checkOne(id).catch((error) => notice(error.message, "error")).finally(() => state.checking.delete(id));
    }
  }
  function refreshCalibrationOverlay(id) {
    const overlayNode = $("original")?.querySelector("svg");
    if (overlayNode) {
      const { width, height } = state.capture[id];
      overlayNode.outerHTML = overlay(id, width, height);
      scaleOverlay($("original").querySelector("svg"), state.zoom[id]?.scale || 1);
    }
  }
  async function showRectified(id) {
    if (!state.capture[id]) throw new Error("Take a photo of the empty board before opening the flat view.");
    const body = draftBody(id);
    const view = await api(`${cam(id)}/calibration/views`, "POST", body);
    if (!$("calibration-dialog").open || state.selectedCamera !== id ||
      body.frame_id !== state.capture[id]?.frame_id || body.points !== currentDraft(id)?.points) return;
    if (!view.rectified) throw new Error(view.rectified_error || "The rectified view is unavailable.");
    openDialog(`<h3>Camera ${id} rectified board</h3><div id="v31-rectified-notice" role="status" hidden></div>
      <div class="vision31-photo vision31-rectified-photo" id="v31-rectified"><img src="${photo(view.rectified)}" alt="Rectified board for Camera ${id}">${rectifiedOverlay(view)}</div>
      <p class="vision31-small">Check the bull, triple and double wires. Click a field to test scoring.</p>
      ${button("Close rectified view", "close-dialog")}`);
  }
  /**
   * Convert a pointer position to the SVG's own drawing units. It uses the element's box and viewBox, not getScreenCTM():
   * Firefox returns a matrix that is off by the page's CSS zoom factor (the UI scale setting), which scored taps on the
   * wrong field.
   */
  function svgPoint(svg, clientX, clientY) {
    const box = svg.getBoundingClientRect(), view = svg.viewBox.baseVal;
    const unit = Math.min(box.width / view.width, box.height / view.height) || 1;
    return {
      x: view.x + (clientX - box.left - (box.width - view.width * unit) / 2) / unit,
      y: view.y + (clientY - box.top - (box.height - view.height * unit) / 2) / unit,
    };
  }
  /** The board with up to three test darts, an optional chosen spot and optional extra markup. Positions arrive in mm. */
  function boardMarkup(events = [], latest = null, target = null, extra = "", className = "") {
    const geo = state.geometry;
    const r = geo.double_outer_radius_mm;
    const project = (x, y) => [250 + x * 210 / r, 250 + y * 210 / r];
    const numbers = geo.sector_order.map((sector, index) => {
      const [x, y] = project(...polar(185, index * geo.sector_angle_degrees));
      return `<text x="${x}" y="${y}" text-anchor="middle" dominant-baseline="middle">${sector}</text>`;
    }).join("");
    const markers = events.slice(-3).map((event, index) => {
      if (!Number.isFinite(event.board_x_mm) || !Number.isFinite(event.board_y_mm)) return "";
      const [x, y] = project(event.board_x_mm, event.board_y_mm);
      return `<g><circle class="v31-marker" data-r="10" cx="${x}" cy="${y}" r="10" opacity="${event.decision === "reject" ? .4 : 1}"/><text data-fs="12" x="${x}" y="${y + 1}" text-anchor="middle" dominant-baseline="middle">${index + 1}</text></g>`;
    }).join("");
    const actual = target ? `<circle class="v31-actual-marker" data-r="9" cx="${project(target.x, target.y)[0]}" cy="${project(target.x, target.y)[1]}" r="9"/>` : "";
    return `<svg class="vision31-board ${className}" viewBox="0 0 500 500" role="img" aria-label="Dartboard. Tap to choose a spot.">${draw(geo, project, latest?.code || "", true, true)}${numbers}${markers}${actual}${extra}</svg>`;
  }
  /** Wrap a board or photo in a frame that zooms and pans. Call enableBoardZoom on the container after inserting it. */
  function zoomFrame(contentHtml, key) {
    return `<div class="v31-board-zoom" data-board-zoom="${key}"><div class="v31-viewport v31-board-viewport"><div class="v31-zoom-content">${contentHtml}</div></div>
      <div class="v31-zoom-tools"><button type="button" data-zoom="out" aria-label="Zoom out"><i class="fa-solid fa-minus" aria-hidden="true"></i></button>
      <button type="button" data-zoom="in" aria-label="Zoom in"><i class="fa-solid fa-plus" aria-hidden="true"></i></button>
      <button type="button" data-zoom="fit" aria-label="Show everything"><i class="fa-solid fa-expand" aria-hidden="true"></i></button></div></div>`;
  }
  /** Attach zoom to every zoomable board in `scope`, restoring the view the user had before a re-render. */
  function enableBoardZoom(scope) {
    scope.querySelectorAll("[data-board-zoom]").forEach((node) => {
      node._zoom?.destroy();
      const key = node.dataset.boardZoom, content = node.querySelector(".v31-zoom-content");
      node._zoom = attachZoom(node.querySelector(".v31-viewport"), content, { max: 8, toolbar: node.querySelector(".v31-zoom-tools"),
        onChange: (view) => {
          (state.boardViews ??= {})[key] = view;
          content.style.setProperty("--zoom", view.scale);
          scaleOverlay(content.querySelector("svg"), view.scale);
        } });
      if (state.boardViews?.[key]) node._zoom.setView(state.boardViews[key]);
      scaleOverlay(content.querySelector("svg"), state.boardViews?.[key]?.scale || 1);
    });
  }
  /** Move (or create) the chosen-spot marker on a board. Coordinates are in the board drawing's own units. */
  function markBoard(board, x, y) {
    let marker = board.querySelector(".v31-actual-marker");
    if (!marker) {
      marker = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      marker.setAttribute("class", "v31-actual-marker");
      marker.dataset.r = "9";
      board.append(marker);
    }
    marker.setAttribute("cx", x);
    marker.setAttribute("cy", y);
    scaleOverlay(board, state.boardViews?.[board.closest("[data-board-zoom]")?.dataset.boardZoom]?.scale || 1);
  }
  /** Camera thumbnails for the latest dart: the frozen photo of the throw, or the live view. */
  function cameraThumbs(latest) {
    return state.cameras.filter((camera) => camera.connected).map((camera) => {
      const result = latest?.camera_results?.find((item) => item.camera_id === camera.id);
      const after = latest?.diagnostics?.[String(camera.id)]?.after;
      const found = result?.code ? `${esc(hitName(result.code))} ${engineChip(throwEngine(result).kind)}` : esc(result?.rejected ? "No dart found" : latest ? "Not seen" : "Live view");
      return `<button type="button" class="v31-thumb" data-action="enlarge-camera" data-value="${camera.id}" aria-label="Enlarge the view of Camera ${camera.id}">
        <img ${after ? "" : `data-camera-frame="${camera.id}"`} src="${after ? url(`detection/events/${latest.id}/diagnostics/${after}`) : frameUrl(camera.id)}" alt="">
        <span class="v31-thumb-meta"><strong>Camera ${camera.id}</strong><span>${found}</span></span></button>`;
    }).join("");
  }
  /** Collapsed numbers for the test session. Only throws the user confirmed or fixed count as ground truth. */
  function sessionSummary() {
    const reviewed = state.events.filter((event) => event.decision !== "pending");
    const truth = reviewed.filter((event) => event.decision === "accept" || event.decision === "correct");
    const actual = (event) => event.correction?.code || event.code;
    const right = truth.filter((event) => event.code === actual(event)).length;
    const perCamera = state.cameras.filter((camera) => camera.connected).map((camera) => {
      const samples = truth.map((event) => ({ event, result: event.camera_results?.find((item) => item.camera_id === camera.id) })).filter((item) => item.result?.code);
      return `<div><dt>Camera ${camera.id} right</dt><dd>${samples.length ? `${samples.filter(({ event, result }) => result.code === actual(event)).length} of ${samples.length}` : "No reviewed throws"}</dd></div>`;
    }).join("");
    const elapsed = state.events.map((event) => event.latency_ms).filter(Number.isFinite);
    const paired = state.events.flatMap((event) => event.camera_results || []).filter((item) => Number.isFinite(item.tip_difference_px));
    const agreed = paired.length ? `${Math.round(paired.filter((item) => item.tip_difference_px <= 28).length / paired.length * 100)}% of ${paired.length} checks` : "AI was not used";
    return `<details class="v31-summary"><summary>Session summary</summary><dl class="v31-facts">
      <div><dt>Throws detected</dt><dd>${state.events.length}</dd></div>
      <div><dt>Final score right</dt><dd>${truth.length ? `${right} of ${truth.length} reviewed` : "No throws reviewed yet"}</dd></div>${perCamera}
      <div><dt>OpenCV and AI agreed</dt><dd>${esc(agreed)}</dd></div>
      <div><dt>Average recognition time</dt><dd>${elapsed.length ? `${Math.round(elapsed.reduce((a, b) => a + b, 0) / elapsed.length)} ms` : "Not measured"}</dd></div></dl>
      <p class="vision31-small">Only throws you confirmed or fixed count as ground truth.</p></details>`;
  }
  /** The big result card: what was found, how sure the cameras are, which engine found it, and the review buttons. */
  function testResultHtml(latest, darts, turnTotal, missDisabled) {
    const running = Boolean(state.detection?.running);
    const recheckDisabled = missDisabled;
    const found = Boolean(latest?.code);
    const trust = found ? trustWords(latest.confidence, latest.uncertain) : null;
    const kinds = found ? [...new Set((latest.camera_results || []).filter((item) => item.code).map((item) => throwEngine(item).kind))] : [];
    const reviewed = { accept: ["ok", "Confirmed"], correct: ["ok", `Fixed to ${hitName(latest?.correction?.code)}`], reject: ["bad", "Marked as no dart"] }[latest?.decision];
    return `<p class="v31-eyebrow">${found ? (state.replayEvent ? "Saved throw" : "Latest dart") : running ? "Waiting for a throw…" : "Start detection to begin"}</p>
      <div class="v31-result-name">${found ? esc(hitName(latest.code)) : "—"}</div>
      <div class="v31-result-points">${found ? `${esc(latest.score)} points` : "&nbsp;"}</div>
      ${found ? `<p class="v31-trust is-${trust.tone}">${esc(trust.text)}</p>
        <p class="v31-found-with">Found with ${kinds.map(engineChip).join(" ")}</p>` : ""}
      ${found && !state.replayEvent ? (latest.decision === "pending"
        ? `<div class="v31-review" role="group" aria-label="Review this throw">
            <button type="button" class="btn btn-success" data-action="accept" data-value="${latest.id}"><i class="fa-solid fa-check" aria-hidden="true"></i> That's right</button>
            <button type="button" class="btn btn-outline-secondary" data-action="correct" data-value="${latest.id}"><i class="fa-solid fa-pen" aria-hidden="true"></i> Fix it</button>
            <button type="button" class="btn btn-outline-secondary" data-action="reject" data-value="${latest.id}"><i class="fa-solid fa-xmark" aria-hidden="true"></i> No dart there</button></div>
          <p class="vision31-small">Check the board with your own eyes. Every answer helps the system learn how accurate each camera is.</p>`
        : `<p class="v31-reviewed is-${reviewed?.[0] || "ok"}">${esc(reviewed?.[1] || "Reviewed")}</p>`) : ""}
      ${state.replayEvent ? "" : `<div class="v31-turn"><div class="v31-turn-darts">${Array.from({ length: 3 }, (_, index) => {
        const dart = darts[index];
        return `<span class="v31-turn-dart ${dart ? "is-set" : ""}"><small>Dart ${index + 1}</small><strong>${dart ? esc(hitName(dart.code)) : "—"}</strong>${dart ? `<small>${esc(dart.score)}</small>` : ""}</span>`;
      }).join("")}</div>
        <p id="v31-turn-total" role="status">${darts.length === 3 ? "Turn total" : "Total so far"} <strong>${turnTotal}</strong>${darts.length === 3 ? ". Remove the darts, then start a new turn." : ""}</p>
        <div class="vision31-actions"><button type="button" class="btn btn-outline-secondary btn-sm" data-action="recheck-board" ${recheckDisabled ? "disabled" : ""}><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i> Check the board again</button>
          <button type="button" class="btn btn-outline-secondary btn-sm" data-action="add-dart" ${missDisabled ? "disabled" : ""}><i class="fa-solid fa-plus" aria-hidden="true"></i> Add a dart</button>
          <button type="button" class="btn btn-outline-secondary btn-sm" data-action="record-miss" ${missDisabled ? "disabled" : ""}>Record a miss</button>${testAudioBlocked ? button("Enable announcements", "enable-test-audio") : ""}</div></div>`}`;
  }
  /** Keypad and announcement switches of the test tab, with the keys explained behind a disclosure. */
  function testOptionsHtml() {
    return `<section class="v31-test-options" aria-label="Test options">
      <label class="vision31-control-toggle"><input type="checkbox" data-pref="keypad" ${preference("keypad") ? "checked" : ""}> Use the keypad for test throws</label>
      <span id="v31-keypad-state" class="vision31-status ${keypadState === "ready" ? "verified" : "warning"}">${esc(keypadWords[keypadState])}</span>
      <label class="vision31-control-toggle"><input type="checkbox" data-pref="announce" ${preference("announce") ? "checked" : ""}> Announce throws aloud</label>
      <details class="v31-help"><summary>How the keypad works</summary>
        <ul class="v31-keys">
          <li><strong>Flashing key</strong> a dart that still needs a look. Green: sure, red: please check. Press it to choose that dart.</li>
          <li><strong>Then type the right dart</strong> as in a game: Double or Triple (optional), then the number, Bull or Miss. It replaces the chosen dart.</li>
          <li><strong>A key without a dart</strong> adds a dart. <strong>Double or Triple first</strong> always adds one, so a second dart on the same number works.</li>
          <li><strong>Next (P)</strong> chooses the next dart, then the empty slot to add one. <strong>Undo (Q)</strong> removes the chosen dart, or the last one.</li>
          <li><strong>L</strong> checks the board again for a dart that was not seen. <strong>OK (R)</strong> confirms all darts as right.</li>
        </ul></details></section>`;
  }
  function renderTest() {
    const darts = state.detection?.test_darts || [];
    const currentEvents = new Map(state.events.filter((event) => event.turn_id === state.detection?.turn_id)
      .map((event) => [event.id, event]));
    const latestDetection = state.detection?.latest;
    if (latestDetection?.turn_id === state.detection?.turn_id && latestDetection && !currentEvents.has(latestDetection.id))
      currentEvents.set(latestDetection.id, latestDetection);
    const boardDarts = darts.map((dart) => {
      const event = currentEvents.get(dart.id);
      return event?.correction || event || dart;
    });
    const latest = state.replayEvent || [...darts].reverse().map((dart) => currentEvents.get(dart.id)).find(Boolean);
    const turnTotal = darts.reduce((sum, dart) => sum + dart.score, 0);
    const missDisabled = !state.detection?.running || state.detection.settings?.mode === "game" || darts.length >= 3 || testCommand;
    const running = Boolean(state.detection?.running), engine = engineSetup();
    const reviewedCount = state.reviews?.throws?.length || 0;
    $("test").innerHTML = `<div class="v31-page-head"><div><h3>Test throws</h3><p>Throw a dart and let it settle. Then confirm the result or fix it. Nothing here counts in a game.</p></div>
        <p class="v31-engine-line">Dart detection ${engineChip(engine.tip.kind)} ${button("Change", "open-ai", "", "outline-secondary")}</p></div>
      <div class="v31-toolbar">${running ? button("Stop detection", "stop-test", "", "outline-secondary") : button("Start detection", "start-test", "", "primary")}${button("New turn", "reset-test")}
        <span class="v31-run-state ${running ? "is-running" : ""}">${running ? "Detection is running" : "Detection is stopped"}</span>
        <details class="v31-more"><summary class="btn btn-outline-secondary">More</summary><div class="v31-more-menu">${button("Replay a saved throw", "replay-test")}${button("Refresh", "refresh-events")}${state.replayEvent ? button("Back to live", "live-test") : ""}</div></details></div>
      ${state.replayEvent ? '<p class="vision31-status warning">Replaying a saved throw</p>' : ""}
      ${running && darts.length >= 3 && !state.replayEvent && state.detection?.settings?.mode !== "game" ? '<p class="vision31-status warning" role="status">Three darts are in. Take them out and clear the board, then a new turn starts by itself.</p>' : ""}
      ${testOptionsHtml()}
      <div class="v31-test-layout">
        <section class="vision31-card v31-board-card" aria-labelledby="v31-board-title"><h4 id="v31-board-title">Where the cameras see the darts</h4>
          ${boardMarkup(state.replayEvent ? [state.replayEvent] : boardDarts, latest?.correction || latest)}
          <p class="vision31-small">Tap the board to see what a spot scores. Nothing is recorded.</p></section>
        <section class="vision31-card v31-result-card">${testResultHtml(latest, darts, turnTotal, missDisabled)}</section>
      </div>
      ${reviewedCount ? `<p class="v31-cta"><span>${plural(reviewedCount, "throw")} reviewed. Use them to improve the alignment.</span>${button("Improve accuracy", "goto-improve", "", "primary")}</p>` : ""}
      <section class="v31-camviews" aria-labelledby="v31-camviews-title"><h4 id="v31-camviews-title">What each camera saw</h4><div class="v31-thumbs">${cameraThumbs(latest)}</div></section>
      ${sessionSummary()}
      <details class="v31-help"><summary>How detection works</summary><p>The detector compares an empty-board photo with a settled frame, finds the new dart tip, projects each camera's point through its calibration and combines the cameras. Disputed or near-wire hits need your review.</p></details>
      <div class="vision31-actions">${button("Throw diagnostics", "throw-diagnostics", latest?.id || "")}${latest && !state.replayEvent ? button("Save for evaluation", "save-evidence", latest.id) : ""}</div>
      <div id="v31-test-feedback"></div>`;
  }
  /** Dots for reviewed throws on a board drawing: green when every camera was right, orange when one was wrong. */
  function coverageDots(throws) {
    const r = state.geometry.double_outer_radius_mm;
    return throws.map((item) => `<circle class="v31-dot ${item.ok ? "is-ok" : "is-miss"}" data-r="7" cx="${250 + item.x * 210 / r}" cy="${250 + item.y * 210 / r}" r="7"/>`).join("");
  }
  /** Say in words how a camera tends to miss, without coordinates. */
  function biasWords(item) {
    if (item.mean_error_mm == null) return "No measured position yet. Choose Fix it and tap where a wrong dart landed, or review throws that several cameras saw.";
    if (item.mean_error_mm < 1.5) return "Reads right on target.";
    if (item.mean_error_mm < 3.5) return `Close: usually within about ${Math.round(item.mean_error_mm)} mm of the real hit.`;
    if (Math.hypot(...item.bias_mm) >= item.mean_error_mm * .5) return `Usually reads ${offsetWords(...item.bias_mm)} of the real hit.`;
    return `Misses by about ${Math.round(item.mean_error_mm)} mm in changing directions. Check focus, lighting and that the camera does not move.`;
  }
  /** Cards for the draft alignments the service proposed, with the camera that needs none called out. */
  function draftCardsHtml(result, applyAction) {
    if (!result) return "";
    const cards = result.cameras.map((item) => `<article class="vision31-card v31-draft"><h4><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> Camera ${item.camera_id}: a better alignment</h4>
      <p>Average miss <strong>${item.before_error_mm} mm → ${item.after_error_mm} mm</strong> on the throws you marked.</p>
      <p class="vision31-small">It is only a draft. Take a fresh empty-board photo and check it in the wizard before saving.</p>${button("Check it in the wizard", applyAction, item.camera_id, "primary")}</article>`).join("");
    const accurate = (result.accurate || []).map((id) => `<p class="v31-ok"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> Camera ${id} is already accurate. No change needed.</p>`).join("");
    const problems = result.errors.map((item) => `<p class="vision31-status warning">Camera ${item.camera_id}: ${esc(item.message)}</p>`).join("");
    return `<div class="v31-drafts">${cards ? `<div class="vision31-grid">${cards}</div>` : ""}${accurate}${problems}${!cards && !accurate && !problems ? '<p class="vision31-small">Nothing to improve yet. Review a few more throws first.</p>' : ""}</div>`;
  }
  /** Open a proposed alignment in the wizard. The user still takes a fresh photo, checks the numbers and saves. */
  function openDraftInWizard(id, proposal) {
    state.draft[id] = { ...proposal, orientation_confirmed: false };
    delete state.capture[id]; delete state.views[id]; delete state.quality[id];
    state.fit[id] = "tuned";
    followProgress(id);
    state.selectedCamera = id;
    setTab("calibration");
    notice(`Camera ${id}: the new alignment is ready. Take a photo of the empty board, check the numbers, then save.`, "success");
  }
  async function loadReviews() {
    state.reviews = await api("detection/reviews");
    if (state.tab === "improve") renderImprove();
  }
  function renderImprove() {
    if (state.improveMode === "placed") { renderPlacedDarts(); return; }
    const summary = state.reviews;
    if (!summary) { $("improve").innerHTML = '<p class="vision31-small v31-busy">Loading your reviewed throws…</p>'; return; }
    const total = summary.throws.length, missing = missingCoverage(summary.throws);
    const rows = state.cameras.filter((camera) => camera.connected).map((camera) => {
      const item = summary.cameras.find((entry) => entry.camera_id === camera.id);
      if (!item) return `<li class="v31-cam-row"><strong>Camera ${camera.id}</strong><small>No reviewed throws yet.</small></li>`;
      const percent = Math.round(item.correct / item.samples * 100);
      return `<li class="v31-cam-row"><div class="v31-cam-top"><strong>Camera ${camera.id}</strong><span>${item.correct} of ${item.samples} right</span></div>
        <div class="v31-meter" role="img" aria-label="${percent}% right"><span style="width:${percent}%"></span></div><small>${esc(biasWords(item))}</small></li>`;
    }).join("");
    $("improve").innerHTML = `<div class="v31-page-head"><div><h3>Improve accuracy</h3><p>Confirm or fix throws on the Test throws page. DartScorator learns how far each camera is off and proposes a better alignment.</p></div></div>
      <ol class="v31-how"><li>Throw darts and review each result</li><li>Create a better alignment</li><li>Check and save it in the wizard</li></ol>
      <div class="v31-improve-layout">
        <section class="vision31-card"><h4>Throws you reviewed</h4>
          <div class="v31-coverage">${boardMarkup([], null, null, coverageDots(summary.throws), "is-static")}</div>
          <p class="vision31-small v31-legend"><span class="v31-dot-key is-ok"></span> every camera right <span class="v31-dot-key is-miss"></span> a camera was wrong</p>
          <p>${total ? `${plural(total, "throw")} reviewed.` : "No throws reviewed yet."}${total && missing.length ? ` Throw at the ${missing.join(", ")} of the board too.` : ""}</p></section>
        <section class="vision31-card"><h4>How each camera did</h4><ul class="v31-cam-list">${rows || "<li><small>Connect and calibrate a camera first.</small></li>"}</ul>
          ${summary.stale_samples ? `<p class="vision31-small">${plural(summary.stale_samples, "older answer")} ignored because that camera was recalibrated.</p>` : ""}</section>
      </div>
      <div class="vision31-actions"><button type="button" class="btn btn-primary" data-action="tune-from-reviews" ${total ? "" : "disabled"}>Create a better alignment</button>${button("Guided test with placed darts", "placed-test")}${total ? button("Clear my answers", "clear-reviews") : ""}</div>
      ${draftCardsHtml(state.reviewDrafts, "apply-review-draft")}
      <details class="v31-help"><summary>What does this change?</summary><p>Your answers shift each camera's board alignment by a small, safe amount. The AI models themselves are not retrained. Reviewed throws can also be saved for later evaluation with Save for evaluation on the Test throws page.</p></details>`;
  }
  const PLACEMENT_AREAS = ["top", "right", "bottom", "left", "center"];
  function renderPlacedDarts() {
    const session = state.placedDarts, current = session.current, done = session.entries.length;
    const cameras = state.cameras.filter((camera) => camera.connected && camera.verification?.state === "verified");
    const area = PLACEMENT_AREAS[done % PLACEMENT_AREAS.length];
    const marked = current?.photos ? Object.values(current.photos).filter((item) => item.tip).length : 0;
    const stage = !current?.target ? 1 : !current.photos ? 2 : 3;
    const photoCard = (camera) => {
      const sample = current?.photos?.[camera.id];
      return `<article class="vision31-card"><h4>Camera ${camera.id} ${sample?.tip ? '<span class="vision31-status verified">Tip marked</span>' : ""}</h4>
        ${sample ? `${zoomFrame(`<div class="v31-tip-photo"><img data-placed-tip="${camera.id}" src="${url(`calibration/sessions/${sample.frame_id}/photo`)}" alt="Frozen Camera ${camera.id} photo of the dart">${sample.tip ? `<span class="v31-tip-marker" style="left:${sample.tip[0] / sample.width * 100}%;top:${sample.tip[1] / sample.height * 100}%"></span>` : ""}</div>`, `tip-${camera.id}`)}
          <p class="vision31-small">Zoom in, then click where the dart tip meets the board. Click again to move the mark.</p>` : `<p class="vision31-muted">The photo appears here after you take the photos.</p>`}</article>`;
    };
    $("improve").innerHTML = `<div class="v31-page-head"><div><h3>Guided test with placed darts</h3><p>Stick one dart at a time in the board. The cameras' view of it is compared with where you say it is.</p></div>${button("Back", "improve-reviews", "", "outline-secondary")}</div>
      <ol class="v31-place-progress" aria-label="Placements">${PLACEMENT_AREAS.map((name, index) => `<li class="${index < done ? "is-done" : index === done ? "is-current" : ""}"><span>${index < done ? '<i class="fa-solid fa-check" aria-hidden="true"></i>' : index + 1}</span>${name}</li>`).join("")}</ol>
      <div class="v31-place-layout">
        <section class="vision31-card"><h4>${stage === 1 ? "1 · Tap where the dart is stuck" : "Where you marked the dart"}</h4>
          ${zoomFrame(boardMarkup([], null, current?.target), "placed")}
          <p class="vision31-small">Tap the exact spot where the tip entered the board. Choose a clear field, not a wire.</p></section>
        <section class="vision31-card"><h4>${["", "Place a dart", "Take the photos", "Mark the dart tips"][stage]}</h4>
          ${stage === 1 ? `<p class="v31-lead">Stick a dart in the <strong>${area}</strong> of the board. Wait until it stops moving, then tap its spot on the board.</p>` : ""}
          ${stage === 2 ? `<p class="v31-lead">You marked <strong>${esc(hitName(current.target.code))}</strong>. Keep the dart where it is and take the photos.</p>
            <div class="vision31-actions">${button("Take photos with all cameras", "capture-placed", "", "primary")}${button("Discard", "discard-placed")}</div>` : ""}
          ${stage === 3 ? `<p class="v31-lead">Click the dart tip in each photo below. <strong>${marked} of ${cameras.length}</strong> marked.</p>
            <div class="vision31-actions">${marked === cameras.length ? button("Save this placement", "save-placed", "", "primary") : ""}${button("Discard", "discard-placed")}</div>` : ""}
          <p class="vision31-small">${done < PLACEMENT_AREAS.length ? `${plural(done, "placement")} saved of at least ${PLACEMENT_AREAS.length}.` : `${plural(done, "placement")} saved. You can analyze now or add more.`} Remove each dart before the next one.</p></section>
      </div>
      ${stage === 3 ? `<div class="v31-tip-grid">${cameras.map(photoCard).join("")}</div>` : ""}
      <div class="vision31-actions">${button("Analyze my placements", "analyze-placed", "", done >= PLACEMENT_AREAS.length ? "primary" : "outline-secondary")}${button("Start over", "reset-placed")}</div>
      ${draftCardsHtml(session.proposals, "apply-placed")}`;
    enableBoardZoom($("improve"));
  }
  function renderDiagnostics() {
    const session = state.diagnostics;
    const panels = session?.kind === "calibration" && state.diagnosticMode === "quality"
      ? qualityPanels(session.camera_id, session.id) : session?.panels || [];
    const options = state.savedSessions.map((item) => [item.id, `Camera ${item.camera_id} · ${item.timestamp}`]);
    const comparison = state.comparison;
    $("diagnostics").innerHTML = `<h3>Diagnostics</h3><p class="vision31-intro">Inspect processing stages from one frozen image. Measured issues and unavailable stages are labeled; no intermediate AI image is invented when a model was not run.</p>
      <div class="vision31-actions"><label class="vision31-field">Camera<select id="v31-diag-camera">${state.cameras.map((camera) => `<option value="${camera.id}" ${camera.id === state.selectedCamera ? "selected" : ""}>Camera ${camera.id}</option>`).join("")}</select></label>
        ${button("Capture diagnostic session", "capture-diagnostics", state.selectedCamera, "primary")}${session?.kind === "calibration" ? `${button("Calibration stages", "diag-calibration")}${button("Camera quality", "diag-quality")}` : ""}${button("Latest throw", "throw-diagnostics", state.events.at(-1)?.id || "")}${button("Refresh logs", "refresh-logs")}</div>
      ${session ? `<p class="vision31-small">Session ${esc(session.id || session.frame_id)} · Camera ${esc(session.camera_id)} · ${esc(session.timestamp || "frozen")}</p>
        <div class="vision31-diagnostics">${panels.map((panel) => `<figure class="vision31-card"><figcaption>${esc(panel.title)}</figcaption>${panel.url ? `<a href="${panel.url}" target="_blank" rel="noopener"><img src="${panel.url}" alt="${esc(panel.title)}"></a>` : `<div class="vision31-preview vision31-muted">${esc(panel.reason || "Stage unavailable")}</div>`}<p class="vision31-small">${esc(panel.explanation || "")}</p></figure>`).join("")}</div>` : '<div class="vision31-card">Capture a session or select a throw to inspect six synchronized stages.</div>'}
      ${session?.kind === "calibration" && state.diagnosticMode === "quality" && session.quality ? `<div class="vision31-card"><h4>Measured camera quality</h4><p>Sharpness ${esc(session.quality.measurements.sharpness)} · brightness ${esc(session.quality.measurements.median_brightness)} · edge contrast ${esc(session.quality.measurements.edge_contrast)}</p><ul class="vision31-checks">${session.quality.recommendations.map((item) => `<li><strong>${esc(item.problem)}</strong> · measured ${esc(item.measurement)}<br>${esc(item.action)} ${esc(item.tradeoff)}</li>`).join("") || "<li>No measured issue crossed the current thresholds.</li>"}</ul></div>` : ""}
      ${session?.kind === "calibration" ? `<div class="vision31-actions"><a class="btn btn-outline-secondary" href="${url(`calibration/sessions/${session.id}/bundle`)}">Download frozen capture</a></div>` : ""}
      <details><summary>How to read diagnostics</summary><p>Compare the original with preprocessing and fitted geometry to locate calibration errors. For a throw, compare before and after images with the motion mask and camera tip marker. A stage marked unavailable was not produced by the current engine.</p></details>
      <details><summary>Compare saved camera photos</summary><p>Choose two captures from the same camera. This compares measured image quality and camera settings; score accuracy requires reviewed test throws.</p>
        <div class="vision31-actions">${select("before", options, options[1]?.[0] || options[0]?.[0], "Before")}${select("after", options, options[0]?.[0], "After")}${button("Compare photos", "compare-sessions")}${button("Compare calibrations", "compare-calibrations")}${button("Compare OpenCV and AI on Before", "compare-algorithms")}</div>
        ${state.algorithmComparison ? `<div class="vision31-card"><h4>Same-photo algorithm comparison</h4><p>${esc(state.algorithmComparison.note)}</p><table><thead><tr><th>Method</th><th>Status</th><th>Wire fit</th><th>Time</th></tr></thead><tbody>${Object.entries(state.algorithmComparison.algorithms).map(([method, item]) => `<tr><td>${esc(method)}${item.model ? ` · ${esc(item.model)}` : ""}</td><td>${esc(item.status)}${item.reason ? ` · ${esc(item.reason)}` : ""}</td><td>${esc(item.quality?.reason || "—")}</td><td>${esc(item.elapsed_ms)} ms</td></tr>`).join("")}</tbody></table></div>` : ""}
        ${state.calibrationComparison ? `<div class="vision31-card"><h4>Same-photo calibration comparison</h4><p>${esc(state.calibrationComparison.note)}</p><table><thead><tr><th>Profile</th><th>Status</th><th>Wire fit</th></tr></thead><tbody>${Object.entries(state.calibrationComparison.profiles).map(([label, item]) => `<tr><td>${esc(label)}</td><td>${esc(item.status)}${item.reason ? ` · ${esc(item.reason)}` : ""}</td><td>${esc(item.quality?.reason || "—")}</td></tr>`).join("")}</tbody></table></div>` : ""}
        ${comparison ? `<div class="vision31-workspace"><img class="vision31-preview" src="${url(`calibration/sessions/${comparison.before_id}/photo`)}" alt="Before photo"><img class="vision31-preview" src="${url(`calibration/sessions/${comparison.after_id}/photo`)}" alt="After photo"></div>
        <table><thead><tr><th>Measurement</th><th>Before</th><th>After</th><th>Change</th></tr></thead><tbody>${Object.entries(comparison.measurements).map(([name, item]) => `<tr><td>${esc(name.replaceAll("_", " "))}</td><td>${esc(item.before)}</td><td>${esc(item.after)}</td><td>${esc(item.change)}</td></tr>`).join("")}</tbody></table>
        <pre>${esc(JSON.stringify(comparison.changed_settings, null, 2))}</pre><p>${esc(comparison.interpretation)}</p>` : ""}</details>
      <details><summary>Service logs</summary><pre id="v31-logs">Select Refresh logs to load recent entries.</pre></details>`;
  }
  async function loadSessions() {
    state.savedSessions = (await api("calibration/sessions")).sessions;
    if (state.tab === "diagnostics") renderDiagnostics();
  }
  function openDialog(html) {
    // A browser limits concurrent requests to one origin. Release the three
    // long-lived MJPEG requests before opening a fourth preview in the dialog.
    if (state.tab === "cameras") $("cameras").querySelectorAll("img[data-camera-frame]").forEach((image) => { image.dataset.paused = "true"; image.removeAttribute("src"); });
    $("dialog-body").innerHTML = html;
    if (!$("dialog").open) $("dialog").showModal();
  }
  function closeDialog(resumeStreams = true) {
    clearDialogBusy();
    $("dialog-body").querySelectorAll("img[data-camera-frame]").forEach((image) => image.removeAttribute("src"));
    $("dialog").close();
    $("dialog-body").innerHTML = "";
    if (resumeStreams && state.tab === "cameras") renderCameras();
  }
  async function loadSaved(id) {
    const result = await api(`${cam(id)}/calibration`);
    if (!result.calibration?.points?.length) throw new Error(`Camera ${id} has no saved calibration yet.`);
    if (!state.capture[id]) await captureOne(id);
    state.draft[id] = structuredClone(result.calibration);
    state.savedCalibration[id] = structuredClone(result.calibration);
    state.draft[id].orientation_confirmed = false;
    resetReference(id);
    state.fit[id] = "saved";
    followProgress(id);
    delete state.quality[id];
    await updateViews(id);
  }
  async function captureOne(id) {
    const shot = await api(`${cam(id)}/calibration/capture`, "POST");
    state.capture[id] = shot;
    resetReference(id);
    delete state.zoom[id];
    delete state.placement[id];
    followProgress(id);
    if (state.draft[id]) {
      delete state.draft[id].ai_predictions;
      delete state.draft[id].ai_used;
      delete state.draft[id].fallback_reason;
      state.draft[id].orientation_confirmed = false;
    }
    delete state.quality[id];
    delete state.views[id];
    renderCalibration();
    if (state.draft[id]?.points?.length && state.fit[id]) await updateViews(id);
    return shot;
  }
  async function fitOne(id, method) {
    const settings = state.ai?.settings;
    method ??= settings?.enabled && settings.calibration_model && settings.mode !== "opencv" ? "ai" : "auto";
    if (!state.capture[id]) await captureOne(id);
    const result = await api(`${cam(id)}/calibration/${method}?frame_id=${encodeURIComponent(state.capture[id].frame_id)}`, "POST");
    const proposal = result.proposal;
    if (!proposal?.points?.length) throw new Error("No board proposal was produced. Improve the lighting or place the points by hand.");
    state.draft[id] = { ...proposal, orientation_confirmed: false };
    resetReference(id);
    state.fit[id] = proposal.ai_used ? "ai" : "opencv";
    followProgress(id);
    state.quality[id] = proposal.quality || null;
    await updateViews(id);
    notice(proposal.fallback_reason ? `Camera ${id}: the AI model could not fit this photo, so OpenCV was used.`
      : `Camera ${id}: board fitted with ${proposal.ai_used ? "the AI model" : "OpenCV"}.`, proposal.fallback_reason ? "info" : "success");
  }
  function resetReference(id) {
    reference(id).assigned = null;
    delete state.selectedPoints[id];
    if (state.markField?.id === id) state.markField = null;
    if (state.manual?.id === id) state.manual = null;
  }
  async function checkOne(id) {
    state.quality[id] = await api(`${cam(id)}/calibration/quality`, "POST", draftBody(id));
    renderCalibration();
    return state.quality[id];
  }
  async function saveOne(id) {
    const draft = draftBody(id);
    if (!draft.frame_id) throw new Error("Take an empty-board photo before saving.");
    if (!draft.orientation_confirmed) throw new Error("Confirm that the numbers on the grid match the printed numbers first.");
    const quality = await checkOne(id);
    if (!quality.ok) throw new Error(`Camera ${id}: ${quality.reason}. Adjust the grid or retake the photo.`);
    const result = await api(`${cam(id)}/calibration`, "PUT", draft);
    state.savedCalibration[id] = structuredClone(result.calibration);
    state.draft[id] = { ...result.calibration, ai_predictions: state.draft[id]?.ai_predictions, orientation_confirmed: true };
    state.quality[id] = { ...quality, saved: true };
    await refresh();
    notice(`Camera ${id} is calibrated and ready.`, "success");
  }
  async function placement(id) {
    if (!state.capture[id]) await captureOne(id);
    const frameId = state.capture[id].frame_id;
    const result = await api(`${cam(id)}/calibration/placement?frame_id=${frameId}`);
    state.placement[id] = { ...result, frame_id: frameId };
    openDialog(`<h3>Camera ${id} placement</h3><p>${result.ready ? "This view is ready for a first calibration fit." : "Improve the failing checks and retake the photo."}</p>
      <ul class="vision31-checks">${result.checks.map((check) => `<li><strong>${esc(check.label)} · ${esc(check.level)}</strong><br>${esc(check.message)}</li>`).join("")}</ul>
      ${edgePhotoHtml(id)}
      <p>AI placement: ${esc(result.ai?.message || "No AI placement result")}</p>
      <p class="vision31-small">Measured sharpness ${esc(result.measurements.sharpness)}; median brightness ${esc(result.measurements.brightness)}.</p>
      <div class="vision31-actions">${button("Close", "close-dialog")}</div>`);
  }
  async function cameraSettings(id) {
    const camera = state.cameras.find((item) => item.id === id);
    // Free the three long-lived feeds before requesting capabilities; a busy
    // browser otherwise queues the request behind its own MJPEG connections.
    $("cameras").querySelectorAll("img[data-camera-frame]").forEach((image) => { image.dataset.paused = "true"; image.removeAttribute("src"); });
    let capabilities, inventory;
    try { [capabilities, inventory] = await Promise.all([api(`${cam(id)}/capabilities`), api("devices")]); }
    catch (error) { if (!$("dialog").open) renderCameras(); throw error; }
    const modes = capabilities.modes || [];
    const mode = `${camera.pixel_format}|${camera.width}|${camera.height}|${camera.fps}`;
    const options = modes.flatMap((item) => (item.fps?.length ? item.fps : [camera.fps]).map((fps) => [
      `${item.pixel_format}|${item.width}|${item.height}|${fps}`,
      `${item.width} × ${item.height} · ${fps} fps · ${item.pixel_format}`]));
    openDialog(`<h3>Camera ${id} settings</h3>${needsIdentification(camera) ? identifyNotice(camera) : ""}<p class="vision31-muted">Choose a supported capture mode. Rotation and flips affect calibration and scoring together; check the board again after changing them.</p>
      ${livePreview(id, camera.display_zoom, camera.display_pan, `Camera ${id} settings preview`, "v31-settings-preview")}
      <form id="v31-camera-form" data-camera="${id}">
      ${select("device", [["auto", "Automatic assignment"], ["disabled", "Disabled"], ...(inventory.devices || []).map((item) => [
        item.path,
        `${item.usb?.product || item.name || "Camera"} · ${Number.isInteger(item.capture_index) ? item.capture_index + 1 : item.path}`,
      ])], camera.configured_device || "auto", "Physical device")}
      ${select("mode", options.length ? options : [[mode, mode]], mode, "Capture mode")}
      ${select("rotation", [0, 90, 180, 270].map((n) => [n, `${n}°`]), camera.rotation, "Rotate image")}
      <label><input type="checkbox" name="flip_horizontal" ${camera.flip_horizontal ? "checked" : ""}> Flip horizontally</label>
      <label><input type="checkbox" name="flip_vertical" ${camera.flip_vertical ? "checked" : ""}> Flip vertically</label>
      <label class="vision31-field">Display zoom <output id="v31-zoom-value">${esc(camera.display_zoom || 1)}×</output><input name="display_zoom" type="range" min="1" max="10" step="0.1" value="${esc(camera.display_zoom || 1)}"></label>
      <label class="vision31-field">Move view horizontally<input name="display_pan_x" type="range" min="0" max="1" step="0.01" value="${esc(camera.display_pan?.[0] ?? .5)}"></label>
      <label class="vision31-field">Move view vertically<input name="display_pan_y" type="range" min="0" max="1" step="0.01" value="${esc(camera.display_pan?.[1] ?? .5)}"></label>
      <p class="vision31-small">Zoom and pan affect this display only. Calibration and scoring keep the full camera image.</p>
      <div class="vision31-actions"><button class="btn btn-primary" type="submit">Apply</button>${button("Hardware controls", "hardware-controls", id)}${button("Settings assistant", "assistant", id)}${button("Cancel", "close-dialog")}</div></form>`);
  }
  async function hardwareControls(id) {
    const result = await api(`${cam(id)}/settings/preview`, "POST");
    state.settingsPreview = { id, token: result.token, controls: result.controls || {}, pending: new Map(), timer: null, inFlight: null };
    const controls = Object.entries(result.controls || {}).filter(([, item]) => ["int", "intmenu", "bool", "menu"].includes(item.type));
    const controlField = ([name, item]) => {
      const caption = esc(name.replaceAll("_", " "));
      const inactive = item.inactive ? "disabled" : "";
      if (item.type === "bool") return `<label class="vision31-control-toggle"><input data-hardware-control name="${esc(name)}" type="checkbox" ${item.value ? "checked" : ""} ${inactive}> ${caption}</label>`;
      if (item.type === "menu" || item.type === "intmenu") return `<label class="vision31-field">${caption}<select data-hardware-control name="${esc(name)}" ${inactive}>${Object.entries(item.options || {}).map(([value, label]) => `<option value="${esc(value)}" ${Number(value) === item.value ? "selected" : ""}>${esc(label)}</option>`).join("")}</select></label>`;
      return `<label class="vision31-field">${caption} <output data-control-value="${esc(name)}">${esc(item.value)}</output><input data-hardware-control name="${esc(name)}" type="range" min="${esc(item.min)}" max="${esc(item.max)}" step="${esc(item.step || 1)}" value="${esc(item.value)}" ${inactive}></label>`;
    };
    openDialog(`<h3>Camera ${id} hardware controls</h3><p>Move a slider and watch the live picture. Changes are temporary until Apply; Cancel restores the previous controls where supported.</p>
      ${livePreview(id, 1, [.5, .5], `Camera ${id} hardware preview`)}
      <form id="v31-controls-form" data-camera="${id}">${controls.map(controlField).join("") || "No adjustable controls reported by this camera."}
      <p class="vision31-small" id="v31-control-status" role="status" aria-live="polite">Ready to preview camera controls.</p>
      <div class="vision31-actions">${button("Restore defaults", "default-controls", id)}${button("Apply", "apply-controls", id, "primary")}${button("Cancel", "cancel-controls", id)}</div></form>`);
  }
  function queueHardwarePreview(name, value) {
    const preview = state.settingsPreview;
    if (!preview) return;
    preview.pending.set(name, value);
    const status = $("control-status");
    if (status) status.textContent = "Applying temporary camera change…";
    clearTimeout(preview.timer);
    preview.timer = setTimeout(() => flushHardwarePreview().catch((error) => {
      if (status) status.textContent = error.message;
    }), 220);
  }
  async function flushHardwarePreview() {
    const preview = state.settingsPreview;
    if (!preview) return;
    clearTimeout(preview.timer);
    if (preview.inFlight) return preview.inFlight;
    preview.inFlight = (async () => {
      while (preview.pending.size) {
        const values = Object.fromEntries(preview.pending);
        preview.pending.clear();
        const result = await api(`${cam(preview.id)}/settings/preview`, "PUT", { token: preview.token, values }, 15000);
        preview.controls = result.controls || preview.controls;
        const form = $("controls-form");
        if (form) for (const [name, control] of Object.entries(preview.controls)) {
          const field = form.elements[name];
          if (field) field.disabled = Boolean(control.inactive);
        }
        const status = $("control-status");
        if (status) status.textContent = "Temporary change shown in the live camera preview.";
      }
    })();
    try { await preview.inFlight; } finally { preview.inFlight = null; }
  }
  async function cancelPreview() {
    if (!state.settingsPreview) return;
    const { id, token, timer, inFlight } = state.settingsPreview;
    clearTimeout(timer);
    state.settingsPreview.pending.clear();
    if (inFlight) try { await inFlight; } catch (_) { /* Cancel still restores the controls. */ }
    state.settingsPreview = null;
    await api(`${cam(id)}/settings/cancel`, "POST", { token });
  }
  function dialogBusy(message) {
    const dialog = $("dialog");
    let overlay = dialog.querySelector(".vision31-dialog-busy");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.className = "vision31-dialog-busy";
      overlay.innerHTML = '<span class="vision31-spinner" aria-hidden="true"></span><p role="status" aria-live="polite"></p>';
      dialog.append(overlay);
    }
    overlay.querySelector("p").textContent = message;
    overlay.hidden = false;
    dialog.setAttribute("aria-busy", "true");
  }
  function clearDialogBusy() {
    const dialog = $("dialog");
    const overlay = dialog.querySelector(".vision31-dialog-busy");
    if (overlay) overlay.hidden = true;
    dialog.removeAttribute("aria-busy");
  }
  async function waitForCamera(id, timeoutMs = 20000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const response = await fetch(url("cameras"), { cache: "no-store", signal: AbortSignal.timeout(2500) });
        if (response.ok) {
          const result = await response.json();
          const camera = result.cameras?.find((item) => item.id === id);
          if (camera?.connected) return true;
          dialogBusy(`Camera ${id} is reconnecting. Waiting for a fresh video frame…`);
        } else dialogBusy("Vision is responding, but the camera is not ready yet…");
      } catch (_) { dialogBusy("Vision service is temporarily unavailable. Retrying…"); }
      await new Promise((resolve) => setTimeout(resolve, 800));
    }
    return false;
  }
  async function optimize(id) {
    const result = await api(`${cam(id)}/optimize`, "POST");
    state.optimization = { id, ...result };
    const before = result.before?.measurements || {};
    const after = result.after?.measurements || {};
    openDialog(`<h3>Auto optimize Camera ${id}</h3><p>${esc(result.message)}</p>
      <div class="vision31-workspace"><figure><figcaption>Before · score ${esc(before.score)}</figcaption><img src="${photo(result.before_image)}" alt="Before optimization"></figure>
      <figure><figcaption>Preview · score ${esc(after.score ?? "—")}</figcaption>${result.after_image ? `<img src="${photo(result.after_image)}" alt="Temporary optimized image">` : "No setting changed"}</figure></div>
      <p>${result.control ? `Tested ${esc(result.control.name)}: ${esc(result.control.before)} → ${esc(result.control.after)}. ${result.improved ? "Measured improvement." : "No measured improvement; inspect the wires before keeping."}` : "No safe supported control change was found."}</p>
      <ul class="vision31-checks">${(result.before?.recommendations || []).map((item) => `<li><strong>${esc(item.problem)}</strong> · measured ${esc(item.measurement)}<br>${esc(item.action)} ${esc(item.tradeoff)}</li>`).join("")}</ul>
      <div class="vision31-actions">${result.token ? `${button("Keep", "keep-optimization", id, "primary")}${button("Revert", "revert-optimization", id)}` : button("Close", "close-dialog")}</div>`);
  }
  /** Wording for the assistant dialog: what it will do and how the result is judged. */
  function assistantIntro() {
    const settings = state.ai?.settings || {}, engine = engineSetup();
    const modelReady = settings.enabled && (settings.mode !== "opencv" || settings.comparison) && engine.status.calibration === "ready";
    return `<p>Clear the board and keep the lights as they are during play. The assistant tries the contrast, brightness, hue and the other image settings your camera offers, one at a time, and keeps what helps detection most. Nothing is saved until you choose Keep.</p>
      <p class="vision31-small">${modelReady ? "Each picture is scored by the local AI calibration model: the better it finds the board's rings, bull and numbers, the higher the score. This takes a few minutes."
        : "No AI calibration model is active, so picture quality is measured with OpenCV. For the best result, install the AI models and turn them on in Engine settings first."}</p>`;
  }
  function assistantHtml(id, status) {
    const scores = (status.baseline != null && status.best != null) ? `Detection score ${Math.round(status.baseline * 100)} → ${Math.round(status.best * 100)}` : "";
    const message = ["error", "cancelled", "done", "kept"].includes(status.state) && status.message
      ? `<div class="vision31-notice ${status.state === "error" ? "error" : status.state === "kept" ? "success" : ""}" role="status">${esc(status.message)}</div>` : "";
    if (status.state === "running") {
      const { done = 0, total = 0, current = "" } = status.progress || {};
      return `<h3>Camera ${id} settings assistant</h3><p>${esc(status.message || "Working…")}</p>
        <progress class="v31-progress" max="${Math.max(total, done, 1)}" value="${done}" aria-label="Assistant progress"></progress>
        <p class="vision31-small">${current ? `Testing ${esc(current)}. ` : ""}${done} of about ${total} pictures checked. Keep the board clear.</p>
        ${status.note ? `<p class="vision31-small">${esc(status.note)}</p>` : ""}
        <div class="vision31-actions">${button("Cancel", "assistant-cancel", id)}</div>`;
    }
    if (status.state === "ready") {
      return `<h3>Camera ${id} settings assistant</h3><p>${esc(status.message)}</p>
        <div class="vision31-workspace"><figure><figcaption>Before</figcaption><img src="${photo(status.before_image)}" alt="Picture before the assistant"></figure>
        <figure><figcaption>With the new settings</figcaption><img src="${photo(status.after_image)}" alt="Picture with the new settings"></figure></div>
        <p><strong>${esc(scores)}</strong> <span class="vision31-small">(${status.engine === "ai" ? "AI model" : "OpenCV"})</span></p>
        <ul class="vision31-checks">${status.changes.map((item) => `<li><strong>${esc(item.name.replaceAll("_", " "))}</strong>: ${esc(item.before)} → ${esc(item.after)}</li>`).join("")}</ul>
        <div class="vision31-actions">${button("Keep these settings", "assistant-keep", id, "primary")}${button("Revert", "assistant-revert", id)}</div>`;
    }
    return `<h3>Camera ${id} settings assistant</h3>${message}${assistantIntro()}
      <div class="vision31-actions">${button(status.state === "idle" ? "Start" : "Start again", "assistant-start", id, "primary")}${button("Close", "close-dialog")}</div>`;
  }
  let assistantTimer = null;
  function renderAssistant() {
    if (state.assistant) openDialog(assistantHtml(state.assistant.id, state.assistant.status));
  }
  /** Poll while the assistant works or waits for a decision, which also keeps the preview from expiring. */
  function pollAssistant(id) {
    clearTimeout(assistantTimer);
    assistantTimer = setTimeout(async () => {
      if (state.assistant?.id !== id || !$("dialog").open) return;
      try { state.assistant.status = await api(`${cam(id)}/assistant`); }
      catch (error) { notice(error.message, "error"); return; }
      renderAssistant();
      if (["running", "ready"].includes(state.assistant.status.state)) pollAssistant(id);
    }, 1500);
  }
  async function openAssistant(id) {
    state.assistant = { id, status: await api(`${cam(id)}/assistant`) };
    renderAssistant();
    if (["running", "ready"].includes(state.assistant.status.state)) pollAssistant(id);
  }
  /** Close the assistant: stop a running search or revert a result nobody kept. */
  async function cancelAssistant() {
    clearTimeout(assistantTimer);
    const current = state.assistant;
    state.assistant = null;
    if (current && ["running", "ready"].includes(current.status.state)) await api(`${cam(current.id)}/assistant/cancel`, "POST").catch(() => {});
  }
  function aiSettings() {
    const settings = state.ai.settings || {}, models = state.ai.models || [], engine = engineSetup();
    const installed = (task) => models.filter((item) => item.installed && item.task === task);
    const modelOptions = (task) => [["", "None"], ...installed(task).map((item) => [item.id, `${item.id} · ${modelStatusWords[item.status] || item.status}`])];
    const hasModel = installed("calibration").length + installed("tip").length > 0;
    const runtimeMissing = models.some((item) => item.installed && item.status === "runtime missing");
    const modes = [
      ["opencv", "OpenCV only", "Classic image processing. Works everywhere and needs no download."],
      ["hybrid", "OpenCV + AI check", "OpenCV finds the dart and the AI model double-checks it. If they disagree, OpenCV wins and you see a warning."],
      ["ai", "AI first", "The AI model finds the dart and OpenCV only cross-checks. If the AI sees nothing, no dart is reported."]];
    const analyses = [
      ["video", "Video (recommended)", "Looks at several pictures while the dart settles and keeps the result most of them agree on. A change that could not be read as a dart is checked again for a few seconds instead of being forgotten. Uses more CPU."],
      ["single", "One picture", "Uses a single picture after the board has been still for a moment. Fastest, but one bad picture can miss a dart."]];
    const hasTip = installed("tip").length > 0, current = settings.mode || "opencv";
    openDialog(`<h3>Engine settings</h3><p class="v31-lead">OpenCV is built in and always works. An AI model is optional and helps in two places: finding the board in a photo and finding a dart tip.</p>
      ${!hasModel ? `<p class="v31-callout">No AI model is installed. The options below that need one are switched off. Install the optional models with <code>bash scripts/pi/install-vision-ai.sh</code> on Linux, or follow the Vision install guide.</p>`
        : runtimeMissing ? '<p class="v31-callout">The models are installed but the OpenVINO runtime is missing, so they cannot run yet.</p>' : ""}
      <form id="v31-ai-form" class="v31-ai-form">
        <fieldset><legend>Dart detection</legend>${modes.map(([value, title, text]) => `<label class="v31-mode">
          <input type="radio" name="mode" value="${value}" ${current === value ? "checked" : ""} ${value !== "opencv" && !hasTip && current !== value ? "disabled" : ""}>
          <span class="v31-mode-body"><span class="v31-mode-head">${engineChip(value === "opencv" ? "opencv" : value)}<strong>${title}</strong></span><span>${text}</span></span></label>`).join("")}
          <label class="vision31-control-toggle"><input type="checkbox" name="comparison" ${settings.comparison ? "checked" : ""} ${hasTip ? "" : "disabled"}> Also run the AI quietly to compare. It never changes the score. Only used with OpenCV only.</label></fieldset>
        <fieldset><legend>Pictures per throw</legend>${analyses.map(([value, title, text]) => `<label class="v31-mode">
          <input type="radio" name="analysis" value="${value}" ${(settings.analysis || "video") === value ? "checked" : ""}>
          <span class="v31-mode-body"><span class="v31-mode-head"><strong>${title}</strong></span><span>${text}</span></span></label>`).join("")}</fieldset>
        <fieldset><legend>AI models</legend>
          ${select("calibration_model", modelOptions("calibration"), settings.calibration_model, `Board calibration model · ${modelStatusWords[engine.status.calibration] || engine.status.calibration}`)}
          ${select("tip_model", modelOptions("tip"), settings.tip_model, `Dart-tip model · ${modelStatusWords[engine.status.tip] || engine.status.tip}`)}
          <label class="vision31-field">How sure the AI must be: <output id="v31-ai-confidence-out">${Math.round((settings.confidence || .45) * 100)}%</output>
            <input name="confidence" type="range" min="0.05" max="0.95" step="0.05" value="${esc(settings.confidence || .45)}"></label>
          <p class="vision31-small">A higher value reports fewer false darts but may miss real ones.</p></fieldset>
        <div class="vision31-actions"><button class="btn btn-primary">Save</button>${button("Cancel", "close-dialog")}</div></form>`);
  }
  /** Move the selected calibration point by whole image pixels, then refresh the projected grid once typing stops. */
  let nudgeTimer = null;
  function nudgePoint(id, index, dx, dy) {
    const points = editablePoints(id), capture = state.capture[id];
    if (!points?.[index] || !capture) return;
    const [x, y] = points[index];
    points[index] = [Math.max(0, Math.min(1, x + dx / capture.width)), Math.max(0, Math.min(1, y + dy / capture.height))];
    if (state.manual?.id === id) { refreshCalibrationOverlay(id); return; }
    state.draft[id].orientation_confirmed = false;
    state.draft[id].points = [...points];
    delete state.quality[id];
    refreshCalibrationOverlay(id);
    clearTimeout(nudgeTimer);
    nudgeTimer = setTimeout(() => updateViews(id).catch((error) => notice(error.message, "error")), 300);
  }
  function diagnosticPanels(id, frameId) {
    const source = (stage) => url(`${cam(id)}/calibration/sessions/${frameId}/stage/${stage}`);
    return [
      { title: "1 · Frozen camera photo", url: source("original"), explanation: "The same image used for all following stages." },
      { title: "2 · Grayscale preprocessing", url: source("grayscale"), explanation: "Color removed before edge detection." },
      { title: "3 · OpenCV edges", url: source("canny"), explanation: "Real Canny edges from this photograph." },
      { title: "4 · AI landmarks", reason: "Unavailable unless a compatible local model produced landmarks for this capture.", explanation: "No landmark prediction is fabricated." },
      { title: "5 · Fitted landmarks", url: source("landmarks"), explanation: "Saved calibration landmarks on the frozen photo." },
      { title: "6 · Rectified board", url: source("rectified"), explanation: "The saved scoring projection applied to this photo." },
    ];
  }
  function qualityPanels(id, frameId) {
    const source = (stage) => url(`${cam(id)}/calibration/sessions/${frameId}/quality/${stage}`);
    return [
      { title: "1 · Original frame", url: url(`${cam(id)}/calibration/sessions/${frameId}/stage/original`) },
      { title: "2 · Exposure clipping", url: source("exposure"), explanation: "Red marks near-white pixels; blue marks near-black pixels." },
      { title: "3 · Edge contrast", url: source("edges"), explanation: "Real Canny edges show visible wires and printed detail." },
      { title: "4 · Sharpness detail", url: source("sharpness"), explanation: "Laplacian magnitude highlights fine edge detail." },
      { title: "5 · High-frequency noise", url: source("noise"), explanation: "Residual from local blur highlights noise and fine texture." },
      { title: "6 · Optimized preview", reason: "No optimized image belongs to this frozen capture. Run Auto optimize on the Cameras page to compare a reversible trial." },
    ];
  }
  async function captureDiagnostics(id) {
    const shot = await captureOne(id);
    const report = await api(`${cam(id)}/calibration/sessions/${shot.frame_id}/quality-report`);
    const panels = diagnosticPanels(id, shot.frame_id);
    if (state.ai?.settings?.enabled && state.ai.settings.calibration_model) {
      const response = await fetch(url(`${cam(id)}/calibration/sessions/${shot.frame_id}/ai-landmarks`), { cache: "no-store" });
      if (response.ok) {
        if (state.aiDiagnosticUrl) URL.revokeObjectURL(state.aiDiagnosticUrl);
        state.aiDiagnosticUrl = URL.createObjectURL(await response.blob());
        panels[3].url = state.aiDiagnosticUrl;
        panels[3].reason = null;
        panels[3].explanation = `${state.ai.settings.calibration_model} predictions. Orange rings mark detection centers. Blue dots mark pose keypoints, with dimmer dots below 35% confidence.`;
      } else {
        const problem = await response.json();
        panels[3].reason = problem.detail || "AI predictions unavailable for this photo.";
      }
    }
    state.diagnostics = { kind: "calibration", id: shot.frame_id, camera_id: id, timestamp: shot.timestamp,
      quality: report, panels };
    state.diagnosticMode = "calibration";
    setTab("diagnostics");
  }
  function throwDiagnostics(event) {
    const id = state.selectedCamera;
    const files = event?.diagnostics?.[String(id)] || {};
    const source = (name) => files[name] ? url(`detection/events/${event.id}/diagnostics/${files[name]}`) : null;
    state.diagnostics = { kind: "throw", id: event.id, camera_id: id, timestamp: new Date(event.timestamp * 1000).toLocaleString(), panels: [
      { title: "1 · Before throw", url: source("before"), reason: "No before frame recorded." },
      { title: "2 · Settled after throw", url: source("after"), reason: "No after frame recorded." },
      { title: "3 · Motion mask", url: source("mask"), reason: "No mask recorded." },
      { title: "4 · AI tip", url: source("ai"), reason: "No AI tip prediction was recorded for this camera." },
      { title: "5 · OpenCV estimate", url: source("opencv"), reason: "No OpenCV tip estimate was recorded for this camera." },
      { title: "6 · Final fused result", url: source("final"), reason: `${hitName(event.code) || "No score"} · ${event.confidence || "uncertain"}. This camera did not contribute a final tip.` },
    ] };
    setTab("diagnostics");
  }
  const testAudioQueue = [];
  let testAnnouncement = null, testAudio = null, testAudioBlocked = false;
  let announcedTurn = null, announcedTotal = null;
  const announcedDarts = new Set();
  let testCommand = false;

  function clearTestAudio() {
    testAudioQueue.length = 0;
    testAudioBlocked = false;
    if (!testAnnouncement) return;
    testAnnouncement = null;
    window.speechSynthesis?.cancel();
    testAudio?.pause();
    testAudio = null;
  }
  function playTestAudio() {
    if (testAnnouncement || testAudioBlocked || !testAudioQueue.length) return;
    const announcement = testAnnouncement = testAudioQueue.shift();
    const finish = () => {
      if (testAnnouncement !== announcement) return;
      testAnnouncement = testAudio = null;
      playTestAudio();
    };
    const useRecording = () => {
      if (testAnnouncement !== announcement) return;
      const path = `audio/packs/classic/scores/${announcement.score || 0}.wav`;
      const audio = testAudio = new Audio(path);
      audio.onended = finish;
      audio.onerror = finish;
      audio.play().catch((error) => {
        if (testAnnouncement !== announcement) return;
        if (error.name !== "NotAllowedError") { finish(); return; }
        testAudioBlocked = true;
        testAudioQueue.unshift(announcement);
        finish();
        if (state.tab === "test") renderTest();
      });
    };
    if (window.speechSynthesis && window.SpeechSynthesisUtterance) {
      const speech = new SpeechSynthesisUtterance(announcement.text);
      speech.lang = "en";
      speech.onend = finish;
      speech.onerror = useRecording;
      window.speechSynthesis.speak(speech);
    } else {
      useRecording();
    }
  }
  /** Browser-only preferences of the test tab. Missing means on. */
  const preference = (name) => { try { return localStorage.getItem(`vision31.${name}`) !== "0"; } catch (_) { return true; } };
  const setPreference = (name, on) => { try { localStorage.setItem(`vision31.${name}`, on ? "1" : "0"); } catch (_) { /* Private mode: the choice lasts until reload. */ } };
  function announceTestDarts(status, live) {
    const darts = status.test_darts || [];
    const audible = preference("announce") && announcedTurn !== null && live && status.running && state.tab === "test" &&
      !state.replayEvent && !document.hidden;
    if (status.turn_id !== announcedTurn) {
      clearTestAudio();
      announcedTurn = status.turn_id;
      announcedDarts.clear();
      announcedTotal = null;
    }
    darts.forEach((dart, index) => {
      if (audible && !announcedDarts.has(dart.id))
        testAudioQueue.push({ text: `Dart ${index + 1}, ${dart.score ? dart.score : "miss"}.`, score: dart.score });
      announcedDarts.add(dart.id);
    });
    const total = darts.length === 3 ? darts.reduce((sum, dart) => sum + dart.score, 0) : null;
    if (audible && total !== null && announcedTotal !== total)
      testAudioQueue.push({ text: `${announcedTotal === null ? "Turn total" : "Corrected turn total"}, ${total}.`, score: total });
    announcedTotal = total;
    playTestAudio();
  }
  let eventsRequest = null;
  async function updateEvents(force = false) {
    while (eventsRequest) {
      if (!force) return eventsRequest;
      await eventsRequest.catch(() => {});
    }
    eventsRequest = (async () => {
      const [events, status] = await Promise.all([api("detection/events"), api("detection")]);
      const signature = (history, detection) => JSON.stringify([
        history.map((event) => [event.id, event.decision]), detection?.turn_id, detection?.running, detection?.test_darts
      ]);
      const changed = signature(state.events, state.detection) !== signature(events.events, status);
      state.events = events.events;
      state.detection = status;
      // The service starts a new test turn by itself once a full turn is cleared. Say so, but not for an old restart.
      if (status.rearmed_at && status.rearmed_at !== state.lastRearm) {
        const announce = state.lastRearm !== undefined;
        state.lastRearm = status.rearmed_at;
        if (announce) notice("Board cleared. Three new darts can be thrown.", "success");
      } else if (state.lastRearm === undefined) state.lastRearm = status.rearmed_at || 0;
      announceTestDarts(status, true);
      syncKeypad();
      if (state.tab === "test" && (force || changed)) renderTest();
    })();
    try { return await eventsRequest; } finally { eventsRequest = null; }
  }
  /** The test turn as the keypad needs it: each dart with its review state and whether the cameras were unsure of it. */
  function keypadTurn() {
    const detection = state.detection;
    const events = new Map(state.events.map((event) => [event.id, event]));
    if (detection?.latest && !events.has(detection.latest.id)) events.set(detection.latest.id, detection.latest);
    return { running: Boolean(detection?.running) && detection.settings?.mode !== "game", turnId: detection?.turn_id || "",
      darts: (detection?.test_darts || []).map((dart) => {
        const event = events.get(dart.id);
        return { id: dart.id, code: dart.code, score: dart.score, manual: Boolean(dart.manual), decision: event?.decision || "pending",
          doubtful: !dart.manual && event ? event.confidence !== "confirmed" || Boolean(event.uncertain) : false };
      }) };
  }
  const turnIds = () => (state.detection?.test_darts || []).map((dart) => dart.id);
  /** Ask the service to look at the board again and wait for its answer. Resolves to true when a dart was found. */
  async function recheckBoard() {
    const asked = await api("detection/recheck", "POST", { turn_id: state.detection.turn_id });
    let outcome = asked.recheck;
    for (let attempt = 0; attempt < 30 && !outcome?.finished_at; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 300));
      outcome = (await api("detection")).recheck;
    }
    await updateEvents(true);
    if (!outcome?.finished_at) notice("The check is taking longer than expected. Wait a moment and look at the darts again.", "error");
    else notice(outcome.found ? `A dart was found: ${hitName(outcome.code)}.` : "No new dart was found. If a dart is missing, add it by hand.", outcome.found ? "success" : "info");
    return Boolean(outcome?.found);
  }
  /** What the keypad can do to the test turn. Each action returns when the page shows the result. */
  const keypadActions = {
    add: (code) => changeTest("test/dart", `${hitName(code)} added.`, { turn_id: state.detection.turn_id, dart_ids: turnIds(), code }),
    correct: (id, code) => changeTest(`test/dart/${id}`, `Dart changed to ${hitName(code)}.`, { turn_id: state.detection.turn_id, action: "correct", code }),
    remove: (id) => changeTest(`test/dart/${id}`, "Dart removed.", { turn_id: state.detection.turn_id, action: "remove" }),
    async confirmAll() {
      const pending = keypadTurn().darts.filter((dart) => !dart.manual && dart.decision === "pending");
      await Promise.all(pending.map((dart) => api(`detection/events/${dart.id}`, "POST", { action: "accept" }).catch(() => null)));
      await loadReviews().catch(() => {});
      await updateEvents(true);
      notice(pending.length ? "All darts confirmed." : "Nothing left to confirm.", "success");
    },
    recheck: recheckBoard,
  };
  let keypad = null, keypadLink = null, keypadState = "off";
  const keypadWords = { off: "Keypad off", connecting: "Looking for the keypad…", "bridge-missing": "Keypad service not reachable",
    "no-device": "No keypad plugged in", ready: "Keypad ready" };
  function keypadUrl() {
    const scheme = location.protocol === "https:" ? "wss:" : "ws:";
    const proxy = window.DartScoratorConfig?.keyserverProxyPath;
    return proxy ? `${scheme}//${location.host}${proxy}` : `${scheme}//${location.hostname}:${window.DartScoratorConfig?.keyserverPort || 8080}`;
  }
  /** Connect to the keypad while the test tab is open and the user wants it, and disconnect (home screen) otherwise. */
  function syncKeypad() {
    const wanted = Boolean(window.VisionKeypad) && visionEnabled && state.tab === "test" && preference("keypad");
    if (wanted && !keypadLink) {
      keypad = window.VisionKeypad.create({ getTurn: keypadTurn, actions: keypadActions, send: (payload) => keypadLink?.send(payload),
        notify: (message, kind) => notice(message, kind) });
      keypadLink = window.VisionKeypad.connect({ url: keypadUrl(), onKey: (key) => keypad?.press(key), onState: (next) => {
        keypadState = next;
        if (next === "ready") keypad?.render(true);
        const line = $("keypad-state");
        if (line) { line.textContent = keypadWords[next]; line.className = `vision31-status ${next === "ready" ? "verified" : "warning"}`; }
      } });
    } else if (!wanted && keypadLink) {
      keypad?.reset();
      keypadLink.close();
      keypadLink = keypad = null;
      keypadState = "off";
    } else keypad?.render();
  }
  async function changeTest(command, message, body) {
    if (testCommand) return;
    testCommand = true;
    try {
      await eventsRequest?.catch(() => {});
      const status = await api(`detection/${command}`, "POST", body);
      if (command === "reset" || command === "start") state.replayEvent = null;
      if (command === "stop") clearTestAudio();
      state.detection = status;
      announceTestDarts(status, command.startsWith("test/"));
      notice(message, "success");
      await updateEvents(true);
    } catch (error) {
      await updateEvents(true).catch(() => {});
      throw error;
    } finally {
      testCommand = false;
      if (state.tab === "test") renderTest();
    }
  }
  async function handleAction(action, value, buttonNode) {
    const id = Number(value) || state.selectedCamera;
    switch (action) {
      case "goto-camera": state.selectedCamera = id; setTab("cameras"); break;
      case "goto-cameras": setTab("cameras"); break;
      case "calibrate-camera": state.selectedCamera = id; setTab("calibration"); break;
      case "goto-improve": setTab("improve"); break;
      case "improve-reviews": state.improveMode = "reviews"; renderImprove(); break;
      case "photo-ok": followProgress(state.selectedCamera); renderCalibration(); break;
      case "goto-step": state.calStep[state.selectedCamera] = Number(value); state.markField = null; renderCalibration(); break;
      case "confirm-numbers": {
        const target = state.selectedCamera;
        state.draft[target] = { ...currentDraft(target), orientation_confirmed: true };
        followProgress(target); renderCalibration(); break;
      }
      case "finish-calibration": $("calibration-dialog").close(); setTab("test"); await updateEvents(); break;
      case "toggle-fullscreen":
        if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); break;
      case "toggle-panel": $("layout")?.classList.toggle("is-wide"); break;
      case "zoom-point": {
        const target = state.selectedCamera, index = Number(value), point = currentDraft(target)?.points?.[index];
        if (!point) break;
        state.selectedPoints[target] = index;
        state.zoomControl?.zoomToPoint(point[0], point[1], 6);
        refreshCalibrationOverlay(target); renderCalibrationWorkspace(); break;
      }
      case "goto-calibration": setTab("calibration"); break;
      case "open-calibration": await openCalibration(); break;
      case "close-calibration": $("calibration-dialog").close(); break;
      case "show-rectified": await showRectified(id); break;
      case "goto-test": await updateEvents(); setTab("test"); break;
      case "goto-diagnostics": setTab("diagnostics"); break;
      case "open-ai": await aiSettings(); break;
      case "camera-settings": await cameraSettings(id); break;
      case "hardware-controls": await hardwareControls(id); break;
      case "close-dialog": await cancelAssistant(); await cancelPreview(); if (state.optimization?.token) await api(`${cam(state.optimization.id)}/settings/cancel`, "POST", { token: state.optimization.token }); state.optimization = null; closeDialog(); break;
      case "preview-controls": {
        await flushHardwarePreview(); break;
      }
      case "default-controls": {
        for (const [name, control] of Object.entries(state.settingsPreview.controls)) {
          if (control.inactive || control.default == null) continue;
          const field = $("controls-form").elements[name];
          if (field) {
            if (field.type === "checkbox") field.checked = Boolean(control.default);
            else field.value = control.default;
            const label = $("controls-form").querySelector(`[data-control-value="${name}"]`);
            if (label) label.textContent = control.default;
            queueHardwarePreview(name, control.default);
          }
        }
        await flushHardwarePreview(); break;
      }
      case "apply-controls": {
        await flushHardwarePreview();
        dialogBusy(`Saving Camera ${id} hardware controls…`);
        try {
          await api(cam(id), "PUT", { preview_token: state.settingsPreview.token }, 15000);
          dialogBusy(`Waiting for Camera ${id} video…`);
          const ready = await waitForCamera(id);
          state.settingsPreview = null;
          closeDialog(false);
          notice(ready ? "Camera controls saved. The live picture is ready." : "Controls saved, but the camera is still reconnecting. Check its status on the Cameras page.", ready ? "success" : "error");
          refresh().catch((error) => notice(error.message, "error"));
        } finally { clearDialogBusy(); }
        break;
      }
      case "cancel-controls": await cancelPreview(); closeDialog(); notice("Camera controls reverted."); break;
      case "orientation": {
        const proposal = await api(`${cam(id)}/orientation/proposal`, "POST");
        openDialog(`<h3>Camera ${id} orientation</h3><p>${esc(proposal.reason || "Compare this proposal with the numbered board. Confirm that 20 is at the top.")}</p>
          ${proposal.preview ? `<img src="${photo(proposal.preview)}" alt="Proposed orientation">` : ""}
          <div class="vision31-actions">${proposal.status === "proposal" ? button(`Apply ${proposal.settings.rotation}°`, "apply-orientation", `${id}:${proposal.settings.rotation}:${Number(proposal.settings.flip_horizontal)}:${Number(proposal.settings.flip_vertical)}` , "primary") : ""}${button("Open manual settings", "camera-settings", id)}${button("Close", "close-dialog")}</div>`);
        break;
      }
      case "apply-orientation": {
        const [cameraId, rotation, horizontal, vertical] = value.split(":").map(Number);
        await api(cam(cameraId), "PUT", { rotation, flip_horizontal: Boolean(horizontal), flip_vertical: Boolean(vertical) }); closeDialog(); await refresh();
        notice("Orientation applied. Review calibration before scoring.", "success"); break;
      }
      case "optimize": await optimize(id); break;
      case "assistant": await openAssistant(id); break;
      case "assistant-start": state.assistant = { id, status: await api(`${cam(id)}/assistant`, "POST") }; renderAssistant(); pollAssistant(id); break;
      case "assistant-cancel": state.assistant.status = await api(`${cam(id)}/assistant/cancel`, "POST"); renderAssistant(); break;
      case "assistant-keep": await api(`${cam(id)}/assistant/keep`, "POST"); state.assistant = null; clearTimeout(assistantTimer); closeDialog(); await refresh(); notice("Camera settings saved. Check the calibration again.", "success"); break;
      case "assistant-revert": await cancelAssistant(); closeDialog(); notice("Camera settings reverted."); break;
      case "keep-optimization": await api(cam(id), "PUT", { preview_token: state.optimization.token }); state.optimization = null; closeDialog(); await refresh(); notice("Optimized control kept. Check calibration again.", "success"); break;
      case "revert-optimization": await api(`${cam(id)}/settings/cancel`, "POST", { token: state.optimization.token }); state.optimization = null; closeDialog(); notice("Camera setting reverted."); break;
      case "confirm-identity": await api(`${cam(id)}/identity/confirm`, "POST", { device_path: state.cameras.find((item) => item.id === id).device }); await refresh(); if ($("dialog").open) closeDialog(); notice(`Camera ${id} identity confirmed. Calibration still needs independent validation.`, "success"); break;
      case "snapshot": { const shot = await api(`${cam(id)}/snapshot`, "POST"); window.open(url(shot.url.replace(/^\/api\//, "")), "_blank", "noopener"); break; }
      case "reconnect": await api(`${cam(id)}/reconnect`, "POST"); await refresh(); break;
      case "restore-orientation": {
        const saved = state.savedCalibration[id]?.geometry_signature;
        if (!saved) throw new Error("No saved camera orientation was found.");
        await api(cam(id), "PUT", { rotation: saved.rotation,
          flip_horizontal: saved.flip_horizontal, flip_vertical: saved.flip_vertical });
        await refresh(); notice(`Camera ${id} uses its saved orientation again. Wait for board verification.`, "success"); break;
      }
      case "capture-one": await captureOne(id); notice(`Camera ${id} photo captured.`, "success"); break;
      case "capture-all": {
        const errors = [];
        for (const camera of state.cameras.filter((item) => item.connected)) {
          try { await captureOne(camera.id); } catch (problem) { errors.push(`Camera ${camera.id}: ${problem.message}`); }
        }
        notice(errors.length ? errors.join(" ") : "Photos taken with every connected camera.", errors.length ? "error" : "success"); break;
      }
      case "fit-one": await fitOne(id); break;
      case "fit-opencv": await fitOne(id, "auto"); break;
      case "fit-ai": await fitOne(id, "ai"); break;
      case "manual-fit": {
        if (!state.capture[id]) await captureOne(id);
        if (state.markField?.id === id) state.markField = null;
        state.manual = { id, points: [] };
        followProgress(id);
        renderCalibration();
        notice("");
        break;
      }
      case "cancel-manual": state.manual = null; renderCalibration(); break;
      case "fit-all": {
        const errors = [];
        for (const camera of state.cameras.filter((item) => item.connected)) {
          try { await fitOne(camera.id); }
          catch (problem) { errors.push(`Camera ${camera.id}: ${problem.message}`); }
        }
        if (errors.length) notice(errors.join(" "), "error"); break;
      }
      case "select-calibration": await openCalibration(id); break;
      case "check-one": await checkOne(id); break;
      case "check-all": for (const camera of state.cameras.filter((item) => state.draft[item.id])) await checkOne(camera.id); break;
      case "save-one": await saveOne(id); break;
      case "placement": await placement(id); break;
      case "undo-manual": state.manual?.points.pop(); renderCalibration(); break;
      case "mark-field": {
        if (state.markField?.id === id) {
          if (state.markField.pending) break;
          state.markField = null;
        } else {
          if (!state.capture[id] || !state.views[id]?.transforms || state.manual?.id === id)
            throw new Error("Take a photo and fit the board first.");
          state.markField = { id };
        }
        notice("");
        renderCalibration(); break;
      }
      case "load-saved": await loadSaved(id); notice(`Loaded Camera ${id}'s saved profile into the draft.`, "success"); break;
      case "undo-edit": {
        const previous = state.draft[id]?._undo;
        if (!previous) throw new Error("No point edit to undo.");
        state.draft[id].points = previous; delete state.draft[id]._undo; await updateViews(id); break;
      }
      case "refine-one": {
        const result = await api(`${cam(id)}/calibration/refine`, "POST", draftBody(id));
        if (!result.proposal) throw new Error("The current wire alignment already passes, or no safe improvement was found.");
        state.draft[id] = { ...state.draft[id], ...result.proposal, orientation_confirmed: false };
        state.quality[id] = result.quality; await updateViews(id); break;
      }
      case "start-test": await changeTest("start", "Detection started. Throw one dart and wait for the cameras to settle."); break;
      case "stop-test": await changeTest("stop", "Detection stopped."); break;
      case "reset-test": await changeTest("reset", "New test turn. Three dart slots are ready."); break;
      case "refresh-events": await updateEvents(true); break;
      case "recheck-board": await recheckBoard(); break;
      case "add-dart":
        delete state.boardViews?.correct;
        openDialog(`<h3>Which field did the dart hit?</h3><p class="v31-lead">Tap the field where the dart is stuck. Use this for a dart the cameras did not see.</p>
          ${zoomFrame(boardMarkup(), "correct")}
          <form id="v31-add-form"><input type="hidden" name="code">
            <p class="v31-pick" id="v31-pick" role="status">Tap the board to choose a field.</p>
            <div class="vision31-actions"><button class="btn btn-primary" disabled>Add dart</button>${button("Cancel", "close-dialog")}</div></form>`);
        enableBoardZoom($("dialog-body")); break;
      case "record-miss": await changeTest("test/miss", "Miss recorded as zero points.", {
        turn_id: state.detection.turn_id, dart_ids: (state.detection.test_darts || []).map((dart) => dart.id)
      }); break;
      case "enable-test-audio": testAudioBlocked = false; playTestAudio(); renderTest(); break;
      case "replay-test": {
        const sessions = (await api("detection/sessions")).sessions;
        if (!sessions.length) throw new Error("No reviewed throw has been saved yet. Accept, correct, or reject a test throw first.");
        state.savedThrows = sessions;
        openDialog(`<h3>Replay a saved throw</h3><p>Inspect a previously reviewed result and its frozen camera images.</p>
          <div class="vision31-actions">${select("saved-throw", sessions.map((item) => [item.id, `${new Date(item.timestamp * 1000).toLocaleString()} · ${hitName(item.code) || "No score"} · ${item.decision}`]), sessions[0].id, "Throw")}
          ${button("Replay", "select-replay", "", "primary")}${button("Cancel", "close-dialog")}</div>`); break;
      }
      case "select-replay": {
        const selected = $("dialog").querySelector('[name="saved-throw"]').value;
        state.replayEvent = state.savedThrows.find((item) => item.id === selected);
        clearTestAudio(); closeDialog(); renderTest(); break;
      }
      case "live-test": state.replayEvent = null; renderTest(); break;
      case "placed-test":
        if (state.detection?.running) { await api("detection/stop", "POST"); state.detection.running = false; }
        clearTestAudio();
        state.improveMode = "placed"; renderImprove();
        notice("Live detection paused. Place one dart and tap its spot on the board."); break;
      case "tune-from-reviews": {
        state.reviewDrafts = await api("detection/reviews/tune", "POST", undefined, 20000);
        renderImprove();
        notice(state.reviewDrafts.cameras.length ? "Better alignments are ready. Check each one in the wizard." : "No change was proposed. Details are below.", state.reviewDrafts.cameras.length ? "success" : "info"); break;
      }
      case "clear-reviews": state.reviews = await api("detection/reviews", "DELETE"); state.reviewDrafts = null; renderImprove(); notice("Your reviewed throws were cleared."); break;
      case "apply-review-draft": {
        const candidate = state.reviewDrafts?.cameras.find((item) => item.camera_id === id);
        if (!candidate) throw new Error("Create the alignment again before opening it.");
        openDraftInWizard(id, candidate.proposal); break;
      }
      case "enlarge-camera": {
        const latest = state.replayEvent || state.detection?.latest;
        const result = latest?.camera_results?.find((item) => item.camera_id === id);
        const after = latest?.diagnostics?.[String(id)]?.after;
        const engine = result?.code ? throwEngine(result) : null;
        openDialog(`<h3>Camera ${id}</h3>
          ${after ? `<img class="vision31-preview" src="${url(`detection/events/${latest.id}/diagnostics/${after}`)}" alt="Camera ${id} photo of the throw">` : livePreview(id)}
          ${result?.code ? `<p><strong>${esc(hitName(result.code))}</strong> ${engineChip(engine.kind)}</p><p class="vision31-small">${esc(engine.note)}</p>` : `<p class="vision31-small">${esc(result?.rejected || "This camera has no result for the latest dart.")}</p>`}
          <div class="vision31-actions">${button("Close", "close-dialog")}</div>`); break;
      }
      case "capture-placed": {
        const current = state.placedDarts.current;
        if (!current?.target) throw new Error("Tap the dart's spot on the board first.");
        const cameras = state.cameras.filter((camera) => camera.connected && camera.verification?.state === "verified");
        if (!cameras.length) throw new Error("At least one verified camera is needed. Calibrate a camera first.");
        current.photos = {};
        const problems = [];
        for (const camera of cameras) {
          try { const shot = await api(`${cam(camera.id)}/calibration/capture`, "POST", undefined, 12000);
            current.photos[camera.id] = { frame_id: shot.frame_id }; }
          catch (error) { problems.push(`Camera ${camera.id}: ${error.message}`); }
        }
        storePlacedDarts(); renderImprove();
        notice(problems.length ? `Some photos failed. ${problems.join(" ")}` : "Photos taken. Click the dart tip in every photo.", problems.length ? "error" : "success"); break;
      }
      case "discard-placed": state.placedDarts.current = null; storePlacedDarts(); renderImprove(); break;
      case "save-placed": {
        const current = state.placedDarts.current;
        const cameras = state.cameras.filter((camera) => camera.connected && camera.verification?.state === "verified");
        if (!current?.photos || cameras.some((camera) => !current.photos[camera.id]?.tip))
          throw new Error("Click the dart tip in each camera photo first.");
        state.placedDarts.entries.push(current); state.placedDarts.current = null; state.placedDarts.proposals = null;
        storePlacedDarts(); renderImprove(); notice("Saved. Remove this dart, then stick the next one in a different part of the board.", "success"); break;
      }
      case "reset-placed": state.placedDarts = { entries: [], current: null, proposals: null }; storePlacedDarts(); renderImprove(); break;
      case "analyze-placed": {
        if (state.placedDarts.entries.length < 5) throw new Error("Save at least five placements across the top, right, bottom, left and center first.");
        const samples = state.placedDarts.entries.flatMap((entry) => Object.entries(entry.photos).map(([camera_id, item]) => ({
          camera_id: Number(camera_id), frame_id: item.frame_id, tip_x_px: item.tip[0], tip_y_px: item.tip[1],
          board_x_mm: entry.target.x, board_y_mm: entry.target.y })));
        state.placedDarts.proposals = await api("calibration/placed-darts/refine", "POST", { samples }, 20000);
        renderImprove(); notice(state.placedDarts.proposals.cameras.length ? "Better alignments are ready. Check each one in the wizard." : "No safe change was found. Check the marked tips and spots.", state.placedDarts.proposals.cameras.length ? "success" : "error"); break;
      }
      case "apply-placed": {
        const candidate = state.placedDarts.proposals?.cameras.find((item) => item.camera_id === id);
        if (!candidate) throw new Error("Analyze your placements again before opening the draft.");
        openDraftInWizard(id, candidate.proposal); break;
      }
      case "accept": case "reject":
        await api(`detection/events/${value}`, "POST", { action });
        await loadReviews().catch(() => {}); await updateEvents(true); break;
      case "correct":
        delete state.boardViews?.correct;
        openDialog(`<h3>Where did the dart land?</h3><p class="v31-lead">Tap the spot where the tip entered the board. Zoom in for close calls.</p>
          ${zoomFrame(boardMarkup(), "correct")}
          <form id="v31-correct-form" data-event="${value}"><input type="hidden" name="board_x_mm"><input type="hidden" name="board_y_mm">
            <p class="v31-pick" id="v31-pick" role="status">Tap the board to choose a spot.</p>
            <div class="vision31-actions"><button class="btn btn-primary" disabled>Save</button>${button("Cancel", "close-dialog")}</div></form>`);
        enableBoardZoom($("dialog-body")); break;
      case "save-evidence": await api(`detection/events/${value}/save`, "POST"); notice("Frozen throw and camera evidence saved for evaluation.", "success"); break;
      case "capture-diagnostics": await captureDiagnostics(id); break;
      case "diag-calibration": state.diagnosticMode = "calibration"; renderDiagnostics(); break;
      case "diag-quality": state.diagnosticMode = "quality"; renderDiagnostics(); break;
      case "throw-diagnostics": {
        const event = state.events.find((item) => item.id === value) || state.detection?.latest;
        if (!event) throw new Error("No throw has been recorded yet.");
        throwDiagnostics(event); break;
      }
      case "refresh-logs": {
        const result = await api("diagnostics/logs");
        const entries = result.entries || [];
        $("logs").textContent = entries.slice(-100).map((item) => `${item.timestamp || ""} ${item.level || ""} ${item.component || ""}: ${item.message || ""}`).join("\n") || "No recent logs."; break;
      }
      case "compare-sessions": {
        const area = $("diagnostics");
        const before_id = area.querySelector('[name="before"]')?.value;
        const after_id = area.querySelector('[name="after"]')?.value;
        if (!before_id || !after_id || before_id === after_id) throw new Error("Choose two different saved photos from one camera.");
        state.comparison = await api("calibration/sessions/compare", "POST", { before_id, after_id });
        renderDiagnostics(); break;
      }
      case "compare-algorithms": {
        const frameId = $("diagnostics").querySelector('[name="before"]')?.value;
        if (!frameId) throw new Error("Capture a photo before comparing algorithms.");
        state.algorithmComparison = await api(`calibration/sessions/${frameId}/compare-algorithms`, "POST");
        renderDiagnostics(); break;
      }
      case "compare-calibrations": {
        const area = $("diagnostics");
        const before_id = area.querySelector('[name="before"]')?.value;
        const after_id = area.querySelector('[name="after"]')?.value;
        if (!before_id || !after_id || before_id === after_id) throw new Error("Choose two different saved photos from one camera.");
        state.calibrationComparison = await api("calibration/sessions/compare-calibrations", "POST", { before_id, after_id });
        renderDiagnostics(); break;
      }
      default: throw new Error(`Unknown Vision action: ${action}`);
    }
  }
  root.addEventListener("click", (event) => {
    const action = event.target.closest("[data-action]");
    if (action) {
      event.preventDefault();
      task(action, () => handleAction(action.dataset.action, action.dataset.value, action));
      return;
    }
    const placing = state.tab === "improve" && state.improveMode === "placed";
    const tipPhoto = event.target.closest("img[data-placed-tip]");
    if (tipPhoto && placing) {
      const sample = state.placedDarts.current?.photos?.[tipPhoto.dataset.placedTip];
      if (!sample || !tipPhoto.naturalWidth) return;
      const rect = tipPhoto.getBoundingClientRect();
      sample.width = tipPhoto.naturalWidth; sample.height = tipPhoto.naturalHeight;
      sample.tip = [(event.clientX - rect.left) / rect.width * sample.width,
        (event.clientY - rect.top) / rect.height * sample.height];
      storePlacedDarts(); renderImprove(); return;
    }
    const board = event.target.closest(".vision31-board");
    if (board && board.classList.contains("is-static")) return;
    if (board) {
      const local = svgPoint(board, event.clientX, event.clientY);
      const x = local.x, y = local.y;
      const radius = state.geometry.double_outer_radius_mm;
      task(null, async () => {
        const x_mm = (x - 250) * radius / 210, y_mm = (y - 250) * radius / 210;
        const inDialog = Boolean(board.closest("dialog"));
        const score = await api("board/score", "POST", { x_mm, y_mm, tolerance_mm: placing && !inDialog ? 3 : 1 });
        if (placing && !inDialog) {
          if (score.uncertain || Math.hypot(x_mm, y_mm) > radius) throw new Error("Tap a spot inside a scoring field, away from a wire.");
          state.placedDarts.current = { target: { x: x_mm, y: y_mm, code: score.code }, photos: null };
          storePlacedDarts(); renderImprove(); notice(`Marked ${hitName(score.code)}. Now take the photos with the dart still in the board.`, "success");
        } else if (inDialog) {
          const form = $("correct-form") || $("add-form");
          if (form.elements.board_x_mm) {
            form.elements.board_x_mm.value = x_mm.toFixed(1);
            form.elements.board_y_mm.value = y_mm.toFixed(1);
          }
          if (form.elements.code) form.elements.code.value = score.code;
          form.querySelector("button.btn-primary").disabled = false;
          $("pick").innerHTML = `You chose <strong>${esc(hitName(score.code))}</strong> · ${esc(score.score)} points${score.uncertain ? ". It is close to a wire." : ""}`;
          markBoard(board, x, y);
        } else notice(`${hitName(score.code)} · ${score.score} points${score.uncertain ? " · close to a wire" : ""}. Nothing was recorded.`, "success");
      });
      return;
    }
    const original = event.target.closest("#v31-original");
    if (original && event.target.closest(".v31-fit-point") && !state.markField) return;
    if (original && state.manual?.id === state.selectedCamera) {
      const image = original.querySelector("img");
      if (!image) return;
      const rect = image.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width;
      const y = (event.clientY - rect.top) / rect.height;
      if (x < 0 || x > 1 || y < 0 || y > 1) return;
      const manual = state.manual;
      manual.points.push([x, y]);
      if (manual.points.length === 4) {
        resetReference(manual.id);
        delete state.quality[manual.id];
        state.draft[manual.id] = { points: manual.points, source_points_mm: [[0,-170],[170,0],[0,170],[-170,0]],
          point_labels: ["Top double", "Right double", "Bottom double", "Left double"], tolerance_mm: 1,
          orientation_confirmed: false };
        state.fit[manual.id] = "manual";
        followProgress(manual.id);
        task(null, async () => { await updateViews(manual.id); notice("All 4 points are placed. Check that the numbers on the grid match the printed numbers.", "success"); });
      } else { renderCalibration(); }
      return;
    }
    if (original && state.markField?.id === state.selectedCamera) {
      const image = original.querySelector("img");
      const mark = state.markField;
      if (!image || mark.pending) return;
      const rect = image.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width;
      const y = (event.clientY - rect.top) / rect.height;
      if (x < 0 || x > 1 || y < 0 || y > 1) return;
      const { id } = mark;
      const sector = reference(id).selected;
      const draft = draftBody(id);
      mark.pending = true;
      task(null, async () => {
        let result;
        try {
          result = await api(`${cam(id)}/calibration/reference-field`, "POST", { calibration: draft, x, y, sector });
        } finally {
          mark.pending = false;
        }
        if (state.capture[id]?.frame_id !== draft.frame_id || currentDraft(id)?.points !== draft.points) return;
        if (state.markField === mark) state.markField = null;
        state.draft[id] = { ...state.draft[id], ...result.proposal, orientation_confirmed: true };
        reference(id).assigned = sector;
        state.quality[id] = result.quality;
        followProgress(id);
        await updateViews(id);
        notice(`Camera ${id}: the grid was turned to match the printed ${sector}. Check the result and save.`, "success");
      });
      return;
    }
    const cameraImage = original?.querySelector("img");
    const rectified = event.target.closest("#v31-rectified");
    const targetImage = cameraImage || rectified?.querySelector("img");
    if (targetImage && !event.target.closest("circle[data-point]")) {
      const id = state.selectedCamera, view = state.views[id];
      if (!view?.transforms) return;
      const rect = targetImage.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width;
      const y = (event.clientY - rect.top) / rect.height;
      const [width, height] = view.transforms.image_size;
      task(null, async () => {
        const result = await api(`${cam(id)}/score`, "POST", { x: cameraImage ? x * width : x,
          y: cameraImage ? y * height : y, width, height, space: cameraImage ? "camera" : "rectified",
          points: currentDraft(id).points, source_points_mm: currentDraft(id).source_points_mm });
        notice(`Camera ${id}: ${hitName(result.code)} · ${result.score} points${result.uncertain ? " · close to a wire" : ""}. Nothing was recorded.`, "success");
      });
    }
  });
  root.addEventListener("change", (event) => {
    const preferenceName = event.target.dataset?.pref;
    if (preferenceName) {
      setPreference(preferenceName, event.target.checked);
      if (preferenceName === "announce" && !event.target.checked) clearTestAudio();
      if (preferenceName === "keypad") syncKeypad();
      return;
    }
    if (event.target.matches('#v31-controls-form [data-hardware-control]:not([type="range"])')) {
      queueHardwarePreview(event.target.name, event.target.type === "checkbox" ? Number(event.target.checked) : Number(event.target.value));
      return;
    }
    if (event.target.id === "v31-diag-camera") {
      state.selectedCamera = Number(event.target.value);
      render();
    }
    if (event.target.id === "v31-reference-sector") {
      const id = state.selectedCamera, ref = reference(id);
      ref.selected = Number(event.target.value);
      refreshCalibrationOverlay(id);
    }
    if (event.target.id === "v31-show-ai") {
      state.showAI[state.selectedCamera] = event.target.checked;
      $("ai-legend").hidden = !event.target.checked;
      refreshCalibrationOverlay(state.selectedCamera);
    }
  });
  root.addEventListener("input", (event) => {
    if (event.target.matches('#v31-controls-form [data-hardware-control][type="range"]')) {
      const label = $("controls-form")?.querySelector(`[data-control-value="${event.target.name}"]`);
      if (label) label.textContent = event.target.value;
      queueHardwarePreview(event.target.name, Number(event.target.value));
      return;
    }
    if (event.target.closest("#v31-camera-form") && ["display_zoom", "display_pan_x", "display_pan_y"].includes(event.target.name)) {
      const form = $("camera-form");
      const image = $("settings-preview")?.querySelector("img");
      if (image) image.style.transform = zoomTransform(form.elements.display_zoom.value,
        [form.elements.display_pan_x.value, form.elements.display_pan_y.value]);
      $("zoom-value").textContent = `${Number(form.elements.display_zoom.value).toFixed(1)}×`;
      return;
    }
    if (event.target.name === "confidence" && event.target.closest("#v31-ai-form")) {
      $("ai-confidence-out").textContent = `${Math.round(Number(event.target.value) * 100)}%`;
    }
  });
  root.addEventListener("keydown", (event) => {
    if (!$("calibration-dialog").open || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key) ||
      /^(INPUT|SELECT|TEXTAREA)$/.test(event.target.tagName)) return;
    const id = state.selectedCamera, index = state.selectedPoints[id];
    if (index === undefined || !editablePoints(id)?.[index]) return;
    event.preventDefault();
    // One pixel steps are too coarse at high zoom, so scale them with the zoom level.
    const step = (event.shiftKey ? 5 : 1) / Math.max(1, (state.zoom[id]?.scale || 1) / 2);
    nudgePoint(id, index, (event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0),
      (event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0));
  });
  root.addEventListener("submit", (event) => {
    const form = event.target;
    if (!form.id.startsWith("v31-")) return;
    event.preventDefault();
    task(form.querySelector("button[type=submit]"), async () => {
      if (form.id === "v31-camera-form") {
        const id = Number(form.dataset.camera);
        const [pixel_format, width, height, fps] = form.elements.mode.value.split("|");
        const changes = { device: form.elements.device.value, pixel_format, width: Number(width), height: Number(height), fps: Number(fps),
          rotation: Number(form.elements.rotation.value), flip_horizontal: form.elements.flip_horizontal.checked,
          flip_vertical: form.elements.flip_vertical.checked, display_zoom: Number(form.elements.display_zoom.value),
          display_pan: [Number(form.elements.display_pan_x.value), Number(form.elements.display_pan_y.value)] };
        dialogBusy(`Applying Camera ${id} settings…`);
        try {
          await api(cam(id), "PUT", changes, 15000);
          const ready = changes.device === "disabled" ? true : await waitForCamera(id);
          closeDialog(false);
          notice(ready ? `Camera ${id} settings saved. Check calibration again.` : `Settings saved, but Camera ${id} is still reconnecting. Check its status on the Cameras page.`, ready ? "success" : "error");
          refresh().catch((error) => notice(error.message, "error"));
        } finally { clearDialogBusy(); }
      } else if (form.id === "v31-ai-form") {
        const names = ["comparison", "mode", "analysis", "calibration_model", "tip_model", "confidence"];
        const values = Object.fromEntries(names.map((name) => [name, form.elements[name].type === "checkbox" ? form.elements[name].checked : form.elements[name].value]));
        values.confidence = Number(values.confidence);
        // AI is on exactly when something uses it, so there is no separate master switch to forget.
        values.enabled = values.mode !== "opencv" || values.comparison;
        await api("ai", "PUT", values); closeDialog(); await refresh(); notice("Engine settings saved. New tests use them.", "success");
      } else if (form.id === "v31-add-form") {
        const code = form.elements.code.value;
        closeDialog();
        await changeTest("test/dart", `${hitName(code)} added.`, { turn_id: state.detection.turn_id, dart_ids: turnIds(), code });
      } else if (form.id === "v31-correct-form") {
        const correction = { board_x_mm: Number(form.elements.board_x_mm.value), board_y_mm: Number(form.elements.board_y_mm.value) };
        await api(`detection/events/${form.dataset.event}`, "POST", { action: "correct", correction });
        closeDialog(); await loadReviews().catch(() => {}); await updateEvents(true);
      }
    });
  });
  let drag = null;
  root.addEventListener("pointerdown", (event) => {
    const marker = event.target.closest(".v31-edit-overlay circle[data-point]");
    if (!marker) return;
    const id = state.selectedCamera;
    const points = editablePoints(id);
    if (!points) return;
    drag = { id, index: Number(marker.dataset.point), svg: marker.ownerSVGElement,
      before: structuredClone(points), pointerId: event.pointerId };
    state.selectedPoints[id] = drag.index;
    drag.svg.querySelector(".v31-fit-point.selected")?.classList.remove("selected");
    marker.parentElement.classList.add("selected");
    try { marker.setPointerCapture(event.pointerId); } catch (_) { /* The pointer may already be gone. */ }
    event.preventDefault();
  });
  root.addEventListener("pointermove", (event) => {
    if (drag?.pointerId !== event.pointerId || !drag.svg.isConnected) return;
    const local = svgPoint(drag.svg, event.clientX, event.clientY);
    const box = drag.svg.viewBox.baseVal;
    const x = Math.max(0, Math.min(1, local.x / box.width));
    const y = Math.max(0, Math.min(1, local.y / box.height));
    editablePoints(drag.id)[drag.index] = [x, y];
    const group = drag.svg.querySelector(`circle[data-point="${drag.index}"]`).parentElement;
    group.querySelectorAll("circle").forEach((node) => { node.setAttribute("cx", x * box.width); node.setAttribute("cy", y * box.height); });
    group.querySelector("text").setAttribute("x", x * box.width);
    group.querySelector("text").setAttribute("y", y * box.height);
  });
  root.addEventListener("pointerup", (event) => {
    if (drag?.pointerId !== event.pointerId) return;
    const { id, before, index } = drag; drag = null;
    const points = editablePoints(id);
    if (before[index].every((value, axis) => value === points[index][axis])) return;
    if (state.manual?.id === id) return;
    state.draft[id].points = [...points];
    state.draft[id]._undo = before;
    state.draft[id].orientation_confirmed = false;
    delete state.quality[id];
    task(null, () => updateViews(id));
  });
  root.addEventListener("pointercancel", (event) => {
    if (drag?.pointerId !== event.pointerId) return;
    const { id, before, index } = drag; drag = null;
    editablePoints(id)[index] = before[index];
    refreshCalibrationOverlay(id);
  });
  $("calibration-dialog").addEventListener("close", () => {
    if ($("calibration-dialog").open) return;
    state.markField = null;
    state.zoomControl?.destroy();
    state.zoomControl = null;
    $("calibration-workspace").dataset.stage = "";
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (state.tab === "calibration") $("calibration").querySelector("button")?.focus();
  });
  root.querySelectorAll("[data-v31-tab]").forEach((node) => node.addEventListener("click", () => setTab(node.dataset.v31Tab)));
  function showPower(enabled) {
    visionEnabled = enabled;
    power.checked = enabled;
    root.hidden = !enabled;
    powerStatus.textContent = enabled ? "Vision is on. Cameras and detection are available." : "Vision is off. Cameras are disconnected and detection is stopped.";
    if (!enabled) {
      root.querySelectorAll("img[data-camera-frame]").forEach((image) => image.removeAttribute("src"));
      if ($("calibration-dialog").open) $("calibration-dialog").close();
      if ($("dialog").open) $("dialog").close();
      state.cameras = [];
      state.ai = state.detection = state.geometry = null;
    }
  }
  power.addEventListener("change", async () => {
    const desired = power.checked;
    power.disabled = true;
    powerStatus.textContent = desired ? "Starting Vision and connecting cameras…" : "Stopping detection and disconnecting cameras…";
    try {
      // Vision 1 and Vision 2 never run together: the mode helper switches the other one off first
      const mode = window.DartScoratorVisionMode;
      const result = mode ? { enabled: (await mode.set("vision1", desired)).vision1 === true } : await api("vision", "PUT", { enabled: desired }, 15000);
      showPower(result.enabled);
      if (result.enabled) await refresh();
    } catch (error) {
      power.checked = visionEnabled;
      powerStatus.textContent = error.message;
    } finally {
      power.disabled = false;
    }
  });
  // Vision 2 was switched on (which switches Vision 1 off) or the other way round
  window.addEventListener("dartscorator-vision-mode", (event) => {
    const mode = event.detail.vision1;
    if (power.disabled || mode === null || mode === visionEnabled) return;
    showPower(mode);
    if (mode) refresh().catch((error) => notice(error.message, "error"));
  });
  setInterval(() => {
    if (!visionEnabled || document.hidden || !document.getElementById("pane-vision")?.classList.contains("active")) return;
    root.querySelectorAll("img[data-camera-frame]").forEach((image) => {
      if (image.dataset.paused || !image.getClientRects().length || !image.complete) return;
      image.src = frameUrl(image.dataset.cameraFrame);
    });
  }, 1500);
  async function updateFooterMetrics() {
    const cpu = $("footer-cpu"), memory = $("footer-memory");
    if (!cpu || !memory) return;
    try {
      const response = await fetch(url("system"), { cache: "no-store", signal: AbortSignal.timeout(4000) });
      if (!response.ok) throw new Error("System status unavailable");
      const result = await response.json();
      const usage = Number(result.usage_percent);
      const load = Number(result.load_average?.[0]);
      cpu.querySelector("span").textContent = Number.isFinite(usage) && result.usage_percent != null
        ? `CPU ${Math.round(usage)}%` : Number.isFinite(load) ? `CPU ${load.toFixed(1)} load` : "CPU —";
      cpu.title = `CPU usage${Number.isFinite(load) ? ` · 1-minute load ${load.toFixed(2)} across ${result.cores || "?"} cores` : ""}`;
      const ram = Number(result.memory_percent);
      memory.querySelector("span").textContent = Number.isFinite(ram) && result.memory_percent != null ? `RAM ${Math.round(ram)}%` : "RAM —";
      memory.title = result.memory_used_mb != null && result.memory_total_mb != null
        ? `System memory ${result.memory_used_mb} of ${result.memory_total_mb} MB used` : "Memory usage unavailable";
    } catch (_) {
      cpu.title = memory.title = "Latest system reading is temporarily unavailable";
    }
  }
  updateFooterMetrics();
  setInterval(() => { if (!document.hidden) updateFooterMetrics(); }, 10000);
  $("refresh").addEventListener("click", (event) => task(event.currentTarget, refresh));
  $("dialog").addEventListener("cancel", (event) => {
    event.preventDefault(); task(null, async () => {
      await cancelAssistant();
      await cancelPreview();
      if (state.optimization?.token) await api(`${cam(state.optimization.id)}/settings/cancel`, "POST", { token: state.optimization.token });
      state.optimization = null; closeDialog();
    });
  });
  setInterval(() => {
    if (!visionEnabled || document.hidden || !document.getElementById("pane-vision")?.classList.contains("active")) return;
    if (state.tab === "test" && !testCommand)
      updateEvents().catch((error) => notice(error.message, "error"));
  }, 1000);
  setInterval(() => {
    if (!visionEnabled || document.hidden || !document.getElementById("pane-vision")?.classList.contains("active")) return;
    if (state.tab === "overview" && Date.now() - state.lastRefresh > 15000) refresh().catch((error) => notice(error.message, "error"));
    if (state.tab === "cameras" && state.cameras.some((camera) => !camera.connected) && Date.now() - state.lastRefresh > 5000)
      refresh().catch((error) => notice(error.message, "error"));
  }, 3000);
  api("vision").then((result) => {
    showPower(result.enabled);
    power.disabled = false;
    return result.enabled ? refresh() : null;
  }).then(() => visionEnabled && Promise.all([1, 2, 3].map(async (id) => {
    try { const result = await api(`${cam(id)}/calibration`); if (result.calibration?.points?.length) {
      state.savedCalibration[id] = structuredClone(result.calibration);
      state.draft[id] ??= { ...result.calibration, orientation_confirmed: false };
      // A verified camera already has a real fit. Otherwise the stored points are only the factory placeholder.
      if (isVerified(state.cameras.find((camera) => camera.id === id) || {})) state.fit[id] ??= "saved";
    } }
    catch (_) { /* Unconnected cameras can still appear in Overview. */ }
  })).then(render)).catch((error) => { powerStatus.textContent = error.message; notice(error.message, "error"); });
})();
