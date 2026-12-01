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
    replayEvent: null, lastRefresh: 0, testMode: "review",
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
    if (button) { button.disabled = true; button.dataset.oldText = button.textContent; button.textContent = "Working…"; }
    try { await work(); } catch (error) { notice(error.message, "error"); }
    finally { if (button) { button.disabled = false; button.textContent = button.dataset.oldText; } }
  }
  function badge(camera) {
    const verification = camera.verification || {};
    if (!camera.connected) return '<span class="vision31-status warning">Disconnected</span>';
    if (camera.identity?.requires_confirmation || /identif/i.test(verification.reason || ""))
      return '<span class="vision31-status warning">Identification required</span>';
    if (verification.state === "verified") return '<span class="vision31-status verified">Verified</span>';
    if (verification.state === "recalibration_required") return '<span class="vision31-status warning">Recalibration required</span>';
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
    root.querySelectorAll("[data-v31-tab]").forEach((node) => node.setAttribute("aria-current", node.dataset.v31Tab === tab ? "page" : "false"));
    ["overview", "cameras", "calibration", "test", "diagnostics"].forEach((name) => { $(name).hidden = name !== tab; });
    render();
    if (tab === "calibration") openCalibration().catch((error) => notice(error.message, "error"));
    else if ($("calibration-dialog").open) $("calibration-dialog").close();
    if (tab === "diagnostics") loadSessions().catch((error) => notice(error.message, "error"));
  }
  async function refresh() {
    if (!visionEnabled) return;
    const [cameras, ai, detection, geometry] = await Promise.all([
      api("cameras"), api("ai"), api("detection"), state.geometry ? Promise.resolve(state.geometry) : api("geometry")]);
    state.cameras = cameras.cameras;
    state.ai = ai;
    state.detection = detection;
    state.geometry = geometry;
    state.lastRefresh = Date.now();
    render();
  }
  function render() {
    if (!visionEnabled || !state.geometry) return;
    ({ overview: renderOverview, cameras: renderCameras, calibration: renderCalibration,
      test: renderTest, diagnostics: renderDiagnostics })[state.tab]();
  }
  function renderOverview() {
    const latest = state.detection?.latest;
    const models = state.ai?.models || [];
    $("overview").innerHTML = `
      <p class="vision31-intro">A verified camera has a confirmed identity and a checked board calibration. Only verified cameras contribute to automatic scoring.</p>
      <div class="vision31-grid">${state.cameras.map((camera) => `<article class="vision31-card">
        <h4>Camera ${camera.id} ${badge(camera)}</h4><p>${esc(statusText(camera))}</p>
        <p class="vision31-small">${esc(camera.width)} × ${esc(camera.height)} · ${esc(camera.fps)} fps · ${esc(camera.device || "Automatic")}</p>
        ${button("Set up", "goto-camera", camera.id)}</article>`).join("")}</div>
      <div class="vision31-grid" style="margin-top:1rem"><article class="vision31-card"><h4>Recognition engine</h4>
        <p>${esc(state.ai?.settings?.mode || "OpenCV")} · ${state.ai?.settings?.enabled ? "Local AI enabled" : "Local AI off"}</p>
        <p class="vision31-small">Calibration: ${esc(state.ai?.settings?.calibration_model || "none")}<br>Tip: ${esc(state.ai?.settings?.tip_model || "none")}</p>
        <p class="vision31-small">${models.filter((item) => item.installed).map((item) => `${esc(item.id)} ${esc(item.version)} · ${esc(item.status)}`).join("<br>") || "No local model weights installed."}</p>
        ${button("Configure AI", "open-ai")}</article>
      <article class="vision31-card"><h4>Detection</h4><p>${state.detection?.running ? "Running" : "Stopped"}</p><p>${esc(state.detection?.last_error || "No current service error")}</p>${button("Test recognition", "goto-test")}</article>
      <article class="vision31-card"><h4>Latest throw</h4><p>${latest ? `${esc(latest.code)} · ${esc(latest.score)} points` : "No test throw yet"}</p><p>${latest ? esc(latest.decision) : "Start a test with an empty board."}</p>${button("Open diagnostics", "goto-diagnostics")}</article></div>
      <div class="vision31-actions">${button("Set up cameras", "goto-cameras", "", "primary")}${button("Calibrate dartboard", "goto-calibration", "", "primary")}${button("Live scoring test", "goto-test")}</div>`;
  }
  function renderCameras() {
    $("cameras").innerHTML = `<h3>Camera setup</h3><p class="vision31-intro">Connect up to three cameras. Check each live view, rotate it until the numbered board is upright, and optimize the image before calibration. A camera with uncertain identity needs your confirmation.</p>
      <div class="vision31-grid">${state.cameras.map((camera) => `<article class="vision31-card vision31-camera-card"><h4>Camera ${camera.id} ${badge(camera)}</h4>
        ${camera.connected ? livePreview(camera.id, camera.display_zoom, camera.display_pan) : '<div class="vision31-preview-frame vision31-muted">Camera disconnected</div>'}
        <p class="vision31-small">${esc(statusText(camera))}</p><p class="vision31-small">${esc(camera.width)} × ${esc(camera.height)} · requested ${esc(camera.fps)} fps · measured ${esc(camera.measured_fps || "—")} fps</p>
        ${state.savedCalibration[camera.id]?.geometry_signature?.rotation !== undefined && state.savedCalibration[camera.id].geometry_signature.rotation !== camera.rotation ? `<p class="vision31-status warning">Saved calibration used ${esc(state.savedCalibration[camera.id].geometry_signature.rotation)}°; current view uses ${esc(camera.rotation)}°.</p><div class="vision31-actions">${button("Restore saved orientation", "restore-orientation", camera.id)}</div>` : ""}
        <div class="vision31-actions">${button("Settings", "camera-settings", camera.id)}${button("Auto orientation", "orientation", camera.id)}${button("Auto optimize", "optimize", camera.id)}${button("Snapshot", "snapshot", camera.id)}${button("Reconnect", "reconnect", camera.id)}</div>
        ${camera.identity?.requires_confirmation ? `<div class="vision31-actions">${button("Confirm this camera", "confirm-identity", camera.id, "primary")}</div><p class="vision31-small">Compare the live picture with its saved reference before confirming.</p><img class="vision31-preview" src="${url(`${cam(camera.id)}/reference`)}" alt="Saved reference for camera ${camera.id}">` : ""}
      </article>`).join("")}</div><details><summary>How camera identity works</summary><p>Each logical camera has its own UUID and calibration. The service checks hardware details and the board image together. If two devices cannot be distinguished reliably, confirm the live view before scoring.</p></details>`;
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
  function overlay(id, width, height) {
    const draft = currentDraft(id), geo = state.geometry, ref = reference(id);
    const matrix = state.views[id]?.transforms?.board_to_image;
    const manual = state.manual?.id === id ? state.manual : null;
    let grid = "";
    if (matrix && !manual) {
      const project = (x, y) => matrixProject(matrix, x, y);
      const highlight = drawReferenceField(geo, project, ref.selected);
      const numbers = ref.assigned == null ? "" : geo.sector_order.map((sector, index) => {
        const angle = index * geo.sector_angle_degrees;
        let [x, y] = project(...polar(geo.double_outer_radius_mm * 1.09, angle));
        const inset = Math.min(width, height) * .035;
        if (x < inset || x > width - inset || y < inset || y > height - inset)
          [x, y] = project(...polar((geo.triple_outer_radius_mm + geo.double_inner_radius_mm) / 2, angle));
        return `<text class="v31-sector-number ${sector === ref.selected ? "selected" : ""}" x="${x}" y="${y}">${sector}</text>`;
      }).join("");
      grid = highlight + draw(geo, project, "", false, true) + numbers;
    }
    const selected = state.selectedPoints[id] ?? 0;
    const points = manual?.points || draft?.points || [];
    const marking = state.markField?.id === id;
    const markers = points.map(([x, y], index) => `<g class="v31-fit-point ${index === selected && !manual ? "selected" : ""}">
      <circle ${manual || marking ? "" : `data-point="${index}"`} cx="${x * width}" cy="${y * height}" r="7"><title>${esc(manual ? `Point ${index + 1}` : draft.point_labels?.[index] || `Point ${index + 1}`)}</title></circle>
      <text x="${x * width + 10}" y="${y * height - 9}">${index + 1}</text></g>`).join("");
    const predictions = state.showAI[id] && !manual ? draft?.ai_predictions || [] : [];
    const aiPoints = predictions.map((item) => {
      const keypoints = (item.keypoints || []).filter(({ x, y }) => x >= 0 && x <= width && y >= 0 && y <= height);
      return `<circle class="v31-ai-center" cx="${item.x}" cy="${item.y}" r="8"><title>${esc(item.class)} · ${Math.round(item.confidence * 100)}%</title></circle>` +
        keypoints.map((point) => `<circle class="v31-ai-keypoint ${point.confidence < .35 ? "low-confidence" : ""}" cx="${point.x}" cy="${point.y}" r="4"><title>${esc(item.class)} · ${esc(point.name)} · ${Math.round(point.confidence * 100)}%</title></circle>`).join("");
    }).join("");
    return `<svg class="v31-edit-overlay" viewBox="0 0 ${width} ${height}" style="--sector-label-size:${Math.min(width, height) * .032}px" aria-label="Projected scoring grid, fitted points and optional AI predictions">${grid}${aiPoints}${markers}</svg>`;
  }
  function rectifiedOverlay(view) {
    const matrix = view?.transforms?.board_to_rectified;
    if (!matrix) return "";
    const project = (x, y) => matrixProject(matrix, x, y);
    return `<svg viewBox="0 0 480 480" aria-label="Scoring wires in rectified board">${draw(state.geometry, project, "", false, true)}</svg>`;
  }
  function qualitySummary(id) {
    const quality = state.quality[id];
    if (!quality) return "Alignment has not been checked yet.";
    const checks = quality.checks || quality.issues || [];
    const list = Array.isArray(checks) ? checks.filter((item) => item.ok === false) : [];
    return `${quality.ok ? "Alignment passed." : "Review alignment before saving."} ${list.map((item) => `${item.label}: ${item.value} ${item.unit} (limit ${item.limit})`).join(" · ")}`;
  }
  function renderCalibration() {
    if (!$("calibration").firstElementChild) {
      $("calibration").innerHTML = `<h3>Calibrate the dartboard</h3>
        <p class="vision31-intro">Capture an empty board and review the scoring grid for each camera.</p>
        ${button("Open calibration", "open-calibration", "", "primary")}`;
    }
    if ($("calibration-dialog").open) renderCalibrationWorkspace();
  }
  async function openCalibration(id = state.selectedCamera) {
    const dialog = $("calibration-dialog");
    if (state.cameras.length && !state.cameras.some((camera) => camera.id === id)) id = state.cameras[0].id;
    const switched = id !== state.selectedCamera;
    if (switched) state.markField = null;
    state.selectedCamera = id;
    renderCalibrationWorkspace();
    if (!dialog.open) dialog.showModal();
    if (switched) dialog.querySelector('.vision31-camera-buttons [aria-pressed="true"]')?.focus();
    if (state.capture[id] && currentDraft(id)?.points?.length && !state.views[id]) await updateViews(id);
  }
  function renderCalibrationWorkspace() {
    const id = state.selectedCamera;
    const capture = state.capture[id], draft = currentDraft(id), view = state.views[id];
    const camera = state.cameras.find((item) => item.id === id);
    const { original: source, width, height } = capture || {};
    const ref = reference(id), marking = state.markField?.id === id;
    const manual = state.manual?.id === id ? state.manual : null;
    const predictions = draft?.ai_predictions || [];
    const workspace = $("calibration-workspace");
    const active = document.activeElement;
    const focusedAction = workspace.contains(active) ? active.dataset.action : null;
    const focusedId = workspace.contains(active) ? active.id : null;
    const sidebarScroll = workspace.querySelector(".vision31-calibration-tools")?.scrollTop || 0;
    const expanded = new Set([...workspace.querySelectorAll("details[open]")].map((item) => item.id));
    const status = $("notice");
    workspace.innerHTML = `
      <header class="vision31-calibration-head">
        <h3 id="v31-calibration-title">Calibrate the dartboard</h3>
        <div class="vision31-camera-buttons" role="group" aria-label="Calibration camera">${state.cameras.map((item) =>
          `<button type="button" class="btn btn-${item.id === id ? "primary" : "outline-primary"}" data-action="select-calibration" data-value="${item.id}" aria-pressed="${item.id === id}">Camera ${item.id}</button>`).join("")}</div>
        ${button("Close", "close-calibration")}
      </header>
      <div id="v31-calibration-notice" class="${status.className}" role="status" aria-live="polite" ${status.hidden ? "hidden" : ""}>${esc(status.textContent)}</div>
      <div class="vision31-calibration-layout">
        <div class="vision31-calibration-stage">
          <div class="vision31-photo" id="v31-original" ${source ? `style="--photo-ratio:${width / height}"` : ""}>
            ${source ? `<img src="${photo(source)}" draggable="false" alt="Frozen Camera ${id} calibration photo">${overlay(id, width, height)}` :
              '<p class="vision31-muted">Capture the empty board to begin.</p>'}
          </div>
        </div>
        <aside class="vision31-calibration-tools" aria-label="Calibration controls">
          <h4>Camera ${id} ${camera ? badge(camera) : ""}</h4>
          ${capture ? `<p class="vision31-small">Frozen photo · ${width} × ${height}</p>` : ""}
          <div class="vision31-actions">${button(capture ? "Retake photo" : "Capture photo", "capture-one", id, "primary")}${button("Auto fit", "fit-one", id)}
            ${button("Rectified view", "show-rectified", id)}</div>
          <label class="vision31-field">Printed reference number<select id="v31-reference-sector" ${view?.transforms && !manual ? "" : "disabled"}>
            ${[...state.geometry.sector_order].sort((a, b) => a - b).map((sector) => `<option value="${sector}" ${sector === ref.selected ? "selected" : ""}>${sector}</option>`).join("")}</select></label>
          <div class="vision31-actions">${button(marking ? "Cancel marking" : "Mark field in photo", "mark-field", id, marking ? "primary" : "outline-primary")}</div>
          <p class="vision31-small" id="v31-reference-help">${esc(manual ? `Click the outer double wire at the ${["top", "right", "bottom", "left"][manual.points.length]}.` :
            marking ? `Click inside the scoring field for printed number ${ref.selected}.` :
            ref.assigned == null ? "Choose a printed number. The yellow wedge shows its position in the current grid. Mark the field to align the grid with the photo." :
            `Reference ${ref.assigned} assigned. Compare the projected numbers with the board.`)}</p>
          <label><input type="checkbox" id="v31-confirm-orientation" ${draft?.orientation_confirmed ? "checked" : ""}> I checked a printed sector number against the grid</label>
          <div class="vision31-actions">${button("Check alignment", "check-one", id)}${button("Save calibration", "save-one", id, "primary")}</div>
          <p id="v31-quality" class="vision31-small">${esc(qualitySummary(id))}</p>
          ${predictions.length ? `<label><input id="v31-show-ai" type="checkbox" ${state.showAI[id] ? "checked" : ""}> Show AI predictions (${predictions.length})</label>
            <p class="vision31-small" id="v31-ai-legend" ${state.showAI[id] ? "" : "hidden"}>Orange rings are detection centers. Blue dots are keypoints. Dim dots have confidence below 35%. Hover for names and confidence.</p>` : ""}
          <details id="v31-calibration-fit" ${expanded.has("v31-calibration-fit") ? "open" : ""}><summary>Fit and edit points</summary>
            <div class="vision31-actions">${button("Check placement", "placement", id)}${button("OpenCV fit", "fit-opencv", id)}${button("AI landmark fit", "fit-ai", id)}${button("Place points manually", "manual-fit", id)}${manual ? button("Cancel manual fit", "cancel-manual", id) : ""}
              ${button("Refine wires", "refine-one", id)}${button("Undo edit", "undo-edit", id)}${button("Load saved", "load-saved", id)}</div>
            ${draft?.points?.length ? `${select("point-index", draft.points.map((_, index) => [index, draft.point_labels?.[index] || `Point ${index + 1}`]), state.selectedPoints[id] ?? 0, "Reference point")}${button("Magnify point", "magnify", id)}
              <p class="vision31-small">Drag a numbered point to its physical landmark. Click elsewhere on the photo to test scoring.</p>` : ""}
            <details id="v31-calibration-coordinates" ${expanded.has("v31-calibration-coordinates") ? "open" : ""}><summary>Point coordinates</summary><pre>${draft?.points ? esc(JSON.stringify(draft.points, null, 2)) : "No draft"}</pre></details>
          </details>
          <details id="v31-calibration-all" ${expanded.has("v31-calibration-all") ? "open" : ""}><summary>All cameras</summary>
            <div class="vision31-actions">${button("Capture all connected cameras", "capture-all")}${button("Auto fit all photos", "fit-all")}${button("Check all alignments", "check-all")}${button("Camera setup", "goto-cameras")}</div>
          </details>
        </aside>
      </div>`;
    workspace.querySelector(".vision31-calibration-tools").scrollTop = sidebarScroll;
    const nextFocus = (focusedId && document.getElementById(focusedId)) ||
      (focusedAction && [...workspace.querySelectorAll("[data-action]")].find((node) =>
        node.dataset.action === focusedAction && (focusedAction !== "select-calibration" || Number(node.dataset.value) === id)));
    if ($("calibration-dialog").open) nextFocus?.focus({ preventScroll: true });
  }
  function refreshCalibrationOverlay(id) {
    const overlayNode = $("original")?.querySelector("svg");
    if (overlayNode) {
      const { width, height } = state.capture[id];
      overlayNode.outerHTML = overlay(id, width, height);
    }
  }
  async function showRectified(id) {
    if (!state.capture[id]) throw new Error("Capture a frozen photo before opening the rectified view.");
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
  function boardMarkup(events = [], latest = null, target = null) {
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
      return `<g><circle class="v31-marker" cx="${x}" cy="${y}" r="10" opacity="${event.decision === "reject" ? .4 : 1}"/><text x="${x}" y="${y + 1}" text-anchor="middle" dominant-baseline="middle">${index + 1}</text></g>`;
    }).join("");
    const actual = target ? `<circle class="v31-actual-marker" cx="${project(target.x, target.y)[0]}" cy="${project(target.x, target.y)[1]}" r="9"/>` : "";
    return `<svg class="vision31-board" viewBox="0 0 500 500" role="img" aria-label="Official dartboard; click to mark the actual dart position">${draw(geo, project, latest?.code || "", true, true)}${numbers}${markers}${actual}</svg>`;
  }
  function renderTest() {
    if (state.testMode === "refine") { renderPlacedDarts(); return; }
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
    const count = state.events.length;
    const reviewed = state.events.filter((event) => event.decision !== "pending");
    const groundTruth = reviewed.filter((event) => event.decision === "accept" || event.decision === "correct");
    const actual = (event) => event.correction?.code || event.code;
    const correct = groundTruth.filter((event) => event.code === actual(event)).length;
    const cameraAccuracy = state.cameras.map((camera) => {
      const samples = groundTruth.map((event) => ({ event, result: event.camera_results?.find((item) => item.camera_id === camera.id) })).filter((item) => item.result?.code);
      return `Camera ${camera.id}: ${samples.length ? `${samples.filter(({ event, result }) => result.code === actual(event)).length}/${samples.length}` : "no verified throws"}`;
    }).join(" · ");
    const elapsed = state.events.map((event) => event.latency_ms).filter(Number.isFinite);
    const paired = state.events.flatMap((event) => event.camera_results || []).filter((item) => Number.isFinite(item.tip_difference_px));
    const aiAgreement = paired.length ? `${Math.round(paired.filter((item) => item.tip_difference_px <= 28).length / paired.length * 100)}% of ${paired.length} paired guesses` : "No paired AI/OpenCV guesses";
    const multi = state.events.filter((event) => (event.camera_results || []).filter((item) => item.code).length >= 2);
    const multiAgreement = multi.length ? `${Math.round(multi.filter((event) => new Set(event.camera_results.filter((item) => item.code).map((item) => item.code)).size === 1).length / multi.length * 100)}% of ${multi.length} multi-camera throws` : "No multi-camera throws";
    const verified = state.cameras.filter((camera) => camera.verification?.state === "verified");
    $("test").innerHTML = `<h3>Test scoring</h3><div class="vision31-actions">${button("Review live throws", "review-test", "", "primary")}${button("Improve calibration with placed darts", "placed-test")}</div><p class="vision31-intro">The large board shows the combined score from all verified cameras. Review that score once below. Camera cards show each camera's guess so you can see which view may need calibration. This test does not enter hits into an active game.</p>
      <div class="vision31-actions">${button(state.detection?.running ? "Detection running" : "Start detection", "start-test", "", "primary")}${button("Stop", "stop-test")}${button("Reset test turn", "reset-test")}${button("Refresh throws", "refresh-events")}${button("Replay saved throw", "replay-test")}${state.replayEvent ? button("Back to live", "live-test") : ""}</div>
      ${state.replayEvent ? '<p class="vision31-status warning">Offline replay · saved throw</p>' : ""}
      ${state.replayEvent ? "" : `<section class="vision31-card vision31-test-turn" aria-labelledby="v31-test-turn-title">
        <h4 id="v31-test-turn-title">Test turn</h4>
        <ol class="vision31-turn-darts">${Array.from({ length: 3 }, (_, index) => {
          const dart = darts[index];
          return `<li><span>Dart ${index + 1}</span><strong>${dart ? `${esc(dart.code)} · ${esc(dart.score)}` : "Waiting"}</strong>${dart?.manual ? "<small>Manually recorded</small>" : ""}</li>`;
        }).join("")}</ol>
        <p id="v31-turn-total" role="status"><strong>${darts.length === 3 ? "Turn total" : "Running total"} · ${turnTotal}</strong>${darts.length === 3 ? " · Clear the board, then reset for a new turn." : ""}</p>
        <button type="button" class="btn btn-outline-primary" data-action="record-miss" ${missDisabled ? "disabled" : ""}>Record miss (0)</button>
        ${testAudioBlocked ? button("Enable announcements", "enable-test-audio") : ""}
      </section>`}
      <div class="vision31-workspace"><article class="vision31-card"><h4>Combined position</h4>${boardMarkup(state.replayEvent ? [state.replayEvent] : boardDarts, latest?.correction || latest)}<p class="vision31-small">Click the board to test a position without recording a throw.</p></article>
      <article class="vision31-card"><h4>Combined score to review</h4><p class="vision31-result">${latest?.code ? `${esc(latest.code)} · ${esc(latest.score)} points` : "Waiting for a throw"}</p>
        <p>${latest ? `Confidence: ${esc(latest.confidence)} · Decision: ${esc(latest.decision)}` : "Only verified cameras contribute to this result."}</p>
        ${latest?.uncertain ? '<p class="vision31-status warning">Near a wire: verify by eye</p>' : ""}
        <div class="vision31-actions">${!state.replayEvent && latest?.decision === "pending" ? `${button("Score is right", "accept", latest.id, "primary")}${button("Choose actual hit", "correct", latest.id)}${button("No new dart", "reject", latest.id)}` : ""}</div><p class="vision31-small">These buttons review the combined result only. Use “Choose actual hit” when a dart was detected at the wrong location.</p>
        <h4>Test statistics</h4><p>${count} detected · ${reviewed.filter((event) => event.decision === "accept").length} accepted · ${reviewed.filter((event) => event.decision === "correct").length} corrected · ${reviewed.filter((event) => event.decision === "reject").length} rejected</p>
        <p class="vision31-small">${verified.length} verified camera${verified.length === 1 ? "" : "s"}. Accuracy needs a verified actual hit for each throw; predictions alone are not ground truth.</p>
        <p class="vision31-small">Verified score accuracy: ${groundTruth.length ? `${Math.round(correct / groundTruth.length * 100)}% of ${groundTruth.length} reviewed throws` : "No reviewed ground truth"}<br>${esc(cameraAccuracy)}<br>AI/OpenCV tip agreement: ${esc(aiAgreement)}<br>Multi-camera score agreement: ${esc(multiAgreement)}<br>Average recognition latency: ${elapsed.length ? `${Math.round(elapsed.reduce((a, b) => a + b, 0) / elapsed.length)} ms` : "not measured"}</p>
        <details><summary>How detection works</summary><p>The detector compares an empty-board reference with a settled frame, locates the new dart tip, projects each camera's point through its saved calibration, and fuses agreeing scores. Disputed or near-wire hits need your review.</p></details></article></div>
      <h4 style="margin-top:1rem">What each camera saw</h4><p class="vision31-small">Compare these guesses with the actual hit. For calibration help, use the placed-dart test above; it asks for marked positions across the board.</p><div class="vision31-grid">${state.cameras.map((camera) => {
        const result = latest?.camera_results?.find((item) => item.camera_id === camera.id);
        const after = latest?.diagnostics?.[String(camera.id)]?.after;
        return `<article class="vision31-card"><h4>Camera ${camera.id} ${badge(camera)}</h4>
          <img class="vision31-preview" ${after ? "" : `data-camera-frame="${camera.id}"`} src="${after ? url(`detection/events/${latest.id}/diagnostics/${after}`) : frameUrl(camera.id)}" alt="Camera ${camera.id} ${after ? "frozen throw" : "live view"}">
          <p>${result?.code ? `${esc(result.code)} · ${esc(result.score)} points` : esc(result?.rejected || "No tip located")}</p>
          <p class="vision31-small">${result?.method ? `Method ${esc(result.method)} · quality ${Number(result.quality).toFixed(2)}` : ""}${result?.ai_confidence != null ? ` · AI confidence ${Number(result.ai_confidence).toFixed(2)}` : ""}<br>${result?.board_x_mm != null ? `Board ${esc(result.board_x_mm)}, ${esc(result.board_y_mm)} mm` : ""}</p>
        </article>`; }).join("")}</div>
      <div class="vision31-actions">${button("Open throw diagnostics", "throw-diagnostics", latest?.id || "")}${latest && !state.replayEvent ? button("Save to evaluation dataset", "save-evidence", latest.id) : ""}</div>
      <div id="v31-test-feedback"></div>`;
  }
  function renderPlacedDarts() {
    const session = state.placedDarts;
    const current = session.current;
    const cameras = state.cameras.filter((camera) => camera.connected && camera.verification?.state === "verified");
    const photoCard = (camera) => {
      const sample = current?.photos?.[camera.id];
      return `<article class="vision31-card"><h4>Camera ${camera.id} ${sample?.tip ? "· tip marked" : "· mark dart tip"}</h4>
        ${sample ? `<div class="v31-tip-photo"><img data-placed-tip="${camera.id}" src="${url(`calibration/sessions/${sample.frame_id}/photo`)}" alt="Frozen Camera ${camera.id} dart photo">${sample.tip ? `<span class="v31-tip-marker" style="left:${sample.tip[0] / sample.width * 100}%;top:${sample.tip[1] / sample.height * 100}%"></span>` : ""}</div><p class="vision31-small">Click the point where the dart enters the board in this frozen photo. Click again to move the mark.</p>` : `<p class="vision31-muted">Capture the placed dart to see this camera's frozen photo.</p>`}</article>`;
    };
    const results = session.proposals;
    $("test").innerHTML = `<h3>Improve calibration with placed darts</h3><div class="vision31-actions">${button("Review live throws", "review-test")}${button("Improve calibration with placed darts", "placed-test", "", "primary")}</div>
      <p class="vision31-intro">Use five stationary darts at different locations: top, right, bottom, left and near the center. Place one dart at a time, mark its actual contact point on the front board, capture all cameras, and mark the tip in each frozen photo. Keep marks inside a field, away from wires. Remove each dart before the next placement.</p>
      <div class="vision31-steps"><span class="vision31-step">1 · Place one dart</span><span class="vision31-step">2 · Mark actual hit on board</span><span class="vision31-step">3 · Capture and mark each camera tip</span><span class="vision31-step">4 · Repeat across the board</span><span class="vision31-step">5 · Review draft</span></div>
      <p class="vision31-status">${session.entries.length} placement${session.entries.length === 1 ? "" : "s"} recorded · ${cameras.length} verified camera${cameras.length === 1 ? "" : "s"}</p>
      <div class="vision31-workspace"><article class="vision31-card"><h4>Where the dart actually landed</h4>${boardMarkup([], null, current?.target)}<p class="vision31-small">Click the exact entry point on the board. The yellow dot is your mark. Choose a clear scoring field, not a wire.</p></article>
        <article class="vision31-card"><h4>Current placement</h4><p>${current?.target ? `Actual hit: ${esc(current.target.code)} · ${current.target.x.toFixed(1)}, ${current.target.y.toFixed(1)} mm` : "Mark the actual hit on the board at left."}</p>
          <p>Wait for the dart to stop moving before capturing. Keep it in place until every tip is marked.</p><div class="vision31-actions">${button("Capture all camera photos", "capture-placed", "", "primary")}${current ? button("Discard this placement", "discard-placed") : ""}</div>
          ${current?.photos ? `<p class="vision31-small">${Object.values(current.photos).filter((item) => item.tip).length}/${cameras.length} camera tips marked</p><div class="vision31-actions">${button("Save this placement", "save-placed", "", "primary")}</div>` : ""}
          <p class="vision31-small">Recommended next area: ${["top", "right", "bottom", "left", "center"][session.entries.length % 5]}. You can add more placements if a camera needs wider coverage.</p></article></div>
      <h4 style="margin-top:1rem">Frozen camera photos</h4><div class="vision31-grid">${cameras.map(photoCard).join("")}</div>
      <div class="vision31-actions">${button("Analyze marked positions", "analyze-placed", "", "primary")}${button("Start over", "reset-placed")}</div>
      ${results ? `<div class="vision31-grid">${results.cameras.map((item) => `<article class="vision31-card"><h4>Camera ${item.camera_id} draft</h4><p>Marked-position error: ${item.before_error_mm} → ${item.after_error_mm} mm</p><p class="vision31-small">This is a fit to the same photos you marked. Check it on a new empty-board photo before saving.</p>${button("Open draft in calibration", "apply-placed", item.camera_id, "primary")}</article>`).join("")}</div>${results.errors.map((item) => `<p class="vision31-status warning">Camera ${item.camera_id}: ${esc(item.message)}</p>`).join("")}` : ""}
      <p class="vision31-small">The analysis makes a bounded draft for each camera. It does not save calibration. Remove all darts, capture a fresh empty-board photo, check wire alignment and printed numbering, then save each camera.</p>`;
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
    delete state.quality[id];
    await updateViews(id);
  }
  async function captureOne(id) {
    const shot = await api(`${cam(id)}/calibration/capture`, "POST");
    state.capture[id] = shot;
    resetReference(id);
    if (state.draft[id]) {
      delete state.draft[id].ai_predictions;
      delete state.draft[id].ai_used;
      delete state.draft[id].fallback_reason;
      state.draft[id].orientation_confirmed = false;
    }
    delete state.quality[id];
    delete state.views[id];
    renderCalibration();
    if (state.draft[id]?.points?.length) await updateViews(id);
    return shot;
  }
  async function fitOne(id, method) {
    const settings = state.ai?.settings;
    method ??= settings?.enabled && settings.calibration_model && settings.mode !== "opencv" ? "ai" : "auto";
    if (!state.capture[id]) await captureOne(id);
    const result = await api(`${cam(id)}/calibration/${method}?frame_id=${encodeURIComponent(state.capture[id].frame_id)}`, "POST");
    const proposal = result.proposal;
    if (!proposal?.points?.length) throw new Error("No board proposal was produced. Improve lighting or use manual points.");
    state.draft[id] = { ...proposal, orientation_confirmed: false };
    resetReference(id);
    state.quality[id] = proposal.quality || null;
    await updateViews(id);
    const fit = proposal.ai_used ? "AI landmark fit" : proposal.fallback_reason ? "OpenCV fallback" : "OpenCV fit";
    const review = proposal.fallback_reason || "Review the wires and printed sector direction before saving.";
    notice(`Camera ${id} · ${fit}. ${review}`, proposal.fallback_reason ? "info" : "success");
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
    if (!draft.frame_id) throw new Error("Capture a frozen empty-board photo before saving.");
    if (!draft.orientation_confirmed) throw new Error("Check a printed sector number against the grid, then tick the confirmation.");
    const quality = await checkOne(id);
    if (!quality.ok) throw new Error(`Camera ${id}: ${quality.reason}. Adjust the draft or retake the photo.`);
    const result = await api(`${cam(id)}/calibration`, "PUT", draft);
    state.savedCalibration[id] = structuredClone(result.calibration);
    state.draft[id] = { ...result.calibration, ai_predictions: state.draft[id]?.ai_predictions, orientation_confirmed: false };
    await refresh();
    notice(`Camera ${id} calibration saved and activated.`, "success");
  }
  async function placement(id) {
    if (!state.capture[id]) await captureOne(id);
    const result = await api(`${cam(id)}/calibration/placement?frame_id=${state.capture[id].frame_id}`);
    state.placement[id] = result;
    openDialog(`<h3>Camera ${id} placement</h3><p>${result.ready ? "This view is ready for a first calibration fit." : "Improve the failing checks and retake the photo."}</p>
      <ul class="vision31-checks">${result.checks.map((check) => `<li><strong>${esc(check.label)} · ${esc(check.level)}</strong><br>${esc(check.message)}</li>`).join("")}</ul>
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
    openDialog(`<h3>Camera ${id} settings</h3><p class="vision31-muted">Choose a supported capture mode. Rotation and flips affect calibration and scoring together; check the board again after changing them.</p>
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
      <div class="vision31-actions"><button class="btn btn-primary" type="submit">Apply</button>${button("Hardware controls", "hardware-controls", id)}${button("Cancel", "close-dialog")}</div></form>`);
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
  async function aiSettings() {
    const settings = state.ai.settings || {};
    const models = state.ai.models || [];
    const calibration = models.filter((item) => item.installed && item.task === "calibration");
    let calibrationHelp = "";
    if (!calibration.length) {
      calibrationHelp = "No local calibration model is installed.";
    } else if (calibration.every((item) => item.status === "runtime missing")) {
      calibrationHelp = "Calibration weights are installed. The Vision container needs the OpenVINO runtime.";
    }
    const modelOptions = (taskName) => [["", "None"], ...models.filter((item) => item.installed && item.task === taskName)
      .map((item) => [item.id, `${item.id} · ${item.status}`])];
    openDialog(`<h3>Local AI settings</h3><p>Calibration AI proposes landmarks; dart-tip AI helps locate a new tip. OpenCV still works without a model. Confidence is the minimum model certainty accepted for a prediction.</p>
      ${calibrationHelp ? `<p>${calibrationHelp} On a supported Linux host, run <code>bash scripts/pi/install-vision-ai.sh</code> from the app checkout.</p>` : ""}
      <form id="v31-ai-form"><label><input type="checkbox" name="enabled" ${settings.enabled ? "checked" : ""}> Enable local AI</label><label><input type="checkbox" name="comparison" ${settings.comparison ? "checked" : ""}> Compare AI and OpenCV predictions</label>
      ${select("mode", [["opencv", "OpenCV only"], ["hybrid", "Hybrid"], ["ai", "AI first"]], settings.mode, "Recognition mode")}
      ${select("calibration_model", modelOptions("calibration"), settings.calibration_model, "Calibration model")}
      ${select("tip_model", modelOptions("tip"), settings.tip_model, "Dart-tip model")}
      <label class="vision31-field">Minimum AI confidence<input name="confidence" type="number" min="0.05" max="0.95" step="0.05" value="${esc(settings.confidence || .45)}"></label>
      <div class="vision31-actions"><button class="btn btn-primary">Save AI settings</button>${button("Cancel", "close-dialog")}</div></form>`);
  }
  function openPrecisionEditor(id, index) {
    const source = state.capture[id]?.original;
    if (!source) throw new Error("Capture a frozen photo before editing a point.");
    const draft = state.draft[id];
    if (!draft?.points?.[index]) throw new Error("Choose a placed reference point.");
    state.precision = { id, index, zoom: 4, center: [...draft.points[index]], original: structuredClone(draft.points) };
    openDialog(`<h3>Adjust ${esc(draft.point_labels?.[index] || `point ${index + 1}`)}</h3>
      <p>Use the crosshair to place this landmark on the physical wire. Click the crop or use arrow keys for one-pixel steps. This edits only the selected point.</p>
      <canvas id="v31-precision-canvas" width="640" height="440" tabindex="0" aria-label="Magnified camera image; click or use arrow keys to move the selected landmark" style="width:100%;max-height:65vh;object-fit:contain;background:#080c11;cursor:crosshair"></canvas>
      <div class="vision31-actions"><label class="vision31-field">Zoom <input id="v31-precision-zoom" type="range" min="2" max="10" step="1" value="4"></label>
      <span id="v31-precision-position"></span>${button("Done", "precision-done", id, "primary")}${button("Undo", "precision-undo", id)}${button("Cancel", "precision-cancel", id)}</div>`);
    const image = new Image();
    image.onload = () => { if (state.precision?.id === id) { state.precision.image = image; drawPrecision(); $("precision-canvas").focus(); } };
    image.src = photo(source);
  }
  function drawPrecision() {
    const edit = state.precision;
    const canvas = $("precision-canvas");
    if (!edit?.image || !canvas) return;
    const { image, zoom, center } = edit;
    const context = canvas.getContext("2d");
    const sourceWidth = image.naturalWidth / zoom;
    const sourceHeight = image.naturalHeight / zoom;
    const left = Math.max(0, Math.min(image.naturalWidth - sourceWidth, center[0] * image.naturalWidth - sourceWidth / 2));
    const top = Math.max(0, Math.min(image.naturalHeight - sourceHeight, center[1] * image.naturalHeight - sourceHeight / 2));
    edit.crop = { left, top, sourceWidth, sourceHeight };
    context.drawImage(image, left, top, sourceWidth, sourceHeight, 0, 0, canvas.width, canvas.height);
    const [x, y] = state.draft[edit.id].points[edit.index];
    const px = (x * image.naturalWidth - left) / sourceWidth * canvas.width;
    const py = (y * image.naturalHeight - top) / sourceHeight * canvas.height;
    context.lineWidth = 2; context.strokeStyle = "#ffcc40";
    context.beginPath(); context.moveTo(px - 20, py); context.lineTo(px + 20, py);
    context.moveTo(px, py - 20); context.lineTo(px, py + 20); context.stroke();
    $("precision-position").textContent = `${Math.round(x * image.naturalWidth)}, ${Math.round(y * image.naturalHeight)} px`;
  }
  let precisionTimer = null;
  function movePrecision(x, y) {
    const edit = state.precision;
    if (!edit) return;
    state.draft[edit.id].points[edit.index] = [Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y))];
    state.draft[edit.id].orientation_confirmed = false;
    delete state.quality[edit.id];
    drawPrecision();
    clearTimeout(precisionTimer);
    precisionTimer = setTimeout(() => updateViews(edit.id).catch((error) => notice(error.message, "error")), 250);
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
      { title: "6 · Optimized preview", reason: "No optimized image belongs to this frozen capture. Run Auto optimize in Camera setup to compare a reversible trial." },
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
      { title: "6 · Final fused result", url: source("final"), reason: `${event.code || "No score"} · ${event.confidence || "uncertain"}. This camera did not contribute a final tip.` },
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
        if (state.tab === "test" && state.testMode === "review") renderTest();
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
  function announceTestDarts(status, live) {
    const darts = status.test_darts || [];
    const audible = announcedTurn !== null && live && status.running && state.tab === "test" &&
      state.testMode === "review" && !state.replayEvent && !document.hidden;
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
      announceTestDarts(status, true);
      if (state.tab === "test" && state.testMode === "review" && (force || changed)) renderTest();
    })();
    try { return await eventsRequest; } finally { eventsRequest = null; }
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
      announceTestDarts(status, command === "test/miss");
      notice(message, "success");
      await updateEvents(true);
    } catch (error) {
      await updateEvents(true).catch(() => {});
      throw error;
    } finally {
      testCommand = false;
      if (state.tab === "test" && state.testMode === "review") renderTest();
    }
  }
  async function handleAction(action, value, buttonNode) {
    const id = Number(value) || state.selectedCamera;
    switch (action) {
      case "goto-camera": state.selectedCamera = id; setTab("cameras"); break;
      case "goto-cameras": setTab("cameras"); break;
      case "goto-calibration": setTab("calibration"); break;
      case "open-calibration": await openCalibration(); break;
      case "close-calibration": $("calibration-dialog").close(); break;
      case "show-rectified": await showRectified(id); break;
      case "goto-test": await updateEvents(); setTab("test"); break;
      case "goto-diagnostics": setTab("diagnostics"); break;
      case "open-ai": await aiSettings(); break;
      case "camera-settings": await cameraSettings(id); break;
      case "hardware-controls": await hardwareControls(id); break;
      case "close-dialog": await cancelPreview(); if (state.optimization?.token) await api(`${cam(state.optimization.id)}/settings/cancel`, "POST", { token: state.optimization.token }); state.optimization = null; closeDialog(); break;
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
          notice(ready ? "Camera controls saved. The live picture is ready." : "Controls saved, but the camera is still reconnecting. Check its status in Camera setup.", ready ? "success" : "error");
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
      case "keep-optimization": await api(cam(id), "PUT", { preview_token: state.optimization.token }); state.optimization = null; closeDialog(); await refresh(); notice("Optimized control kept. Check calibration again.", "success"); break;
      case "revert-optimization": await api(`${cam(id)}/settings/cancel`, "POST", { token: state.optimization.token }); state.optimization = null; closeDialog(); notice("Camera setting reverted."); break;
      case "confirm-identity": await api(`${cam(id)}/identity/confirm`, "POST", { device_path: state.cameras.find((item) => item.id === id).device }); await refresh(); notice(`Camera ${id} identity confirmed. Calibration still needs independent validation.`, "success"); break;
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
        notice(errors.length ? errors.join(" ") : "Frozen photos captured for connected cameras.", errors.length ? "error" : "success"); break;
      }
      case "fit-one": await fitOne(id); break;
      case "fit-opencv": await fitOne(id, "auto"); break;
      case "fit-ai": await fitOne(id, "ai"); break;
      case "manual-fit": {
        if (!state.capture[id]) await captureOne(id);
        if (state.markField?.id === id) state.markField = null;
        state.manual = { id, points: [] };
        renderCalibration();
        notice("Click the double-ring outer wire at top, right, bottom, then left. You can adjust the markers afterward.");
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
      case "magnify": openPrecisionEditor(id, state.selectedPoints[id] ?? 0); break;
      case "precision-done": {
        if (state.precision) state.draft[id]._undo = state.precision.original;
        state.precision = null; closeDialog(); await updateViews(id); break;
      }
      case "precision-undo": {
        if (!state.precision) break;
        state.draft[id].points = structuredClone(state.precision.original);
        drawPrecision(); await updateViews(id); break;
      }
      case "precision-cancel": {
        if (state.precision) state.draft[id].points = structuredClone(state.precision.original);
        state.precision = null; closeDialog(); await updateViews(id); break;
      }
      case "mark-field": {
        if (state.markField?.id === id) {
          if (state.markField.pending) break;
          state.markField = null;
        } else {
          if (!state.capture[id] || !state.views[id]?.transforms || state.manual?.id === id)
            throw new Error("Capture and fit the board first.");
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
      case "record-miss": await changeTest("test/miss", "Miss recorded as zero points.", {
        turn_id: state.detection.turn_id, dart_ids: (state.detection.test_darts || []).map((dart) => dart.id)
      }); break;
      case "enable-test-audio": testAudioBlocked = false; playTestAudio(); renderTest(); break;
      case "replay-test": {
        const sessions = (await api("detection/sessions")).sessions;
        if (!sessions.length) throw new Error("No reviewed throw has been saved yet. Accept, correct, or reject a test throw first.");
        state.savedThrows = sessions;
        openDialog(`<h3>Replay a saved throw</h3><p>Inspect a previously reviewed result and its frozen camera images.</p>
          <div class="vision31-actions">${select("saved-throw", sessions.map((item) => [item.id, `${new Date(item.timestamp * 1000).toLocaleString()} · ${item.code || "No score"} · ${item.decision}`]), sessions[0].id, "Throw")}
          ${button("Replay", "select-replay", "", "primary")}${button("Cancel", "close-dialog")}</div>`); break;
      }
      case "select-replay": {
        const selected = $("dialog").querySelector('[name="saved-throw"]').value;
        state.replayEvent = state.savedThrows.find((item) => item.id === selected);
        clearTestAudio(); closeDialog(); renderTest(); break;
      }
      case "live-test": state.replayEvent = null; renderTest(); break;
      case "review-test": state.testMode = "review"; renderTest(); break;
      case "placed-test":
        if (state.detection?.running) { await api("detection/stop", "POST"); state.detection.running = false; }
        clearTestAudio();
        state.testMode = "refine"; renderTest();
        notice("Live detection paused. Place one dart and mark its actual position."); break;
      case "capture-placed": {
        const current = state.placedDarts.current;
        if (!current?.target) throw new Error("Mark the actual hit on the large board first.");
        const cameras = state.cameras.filter((camera) => camera.connected && camera.verification?.state === "verified");
        if (!cameras.length) throw new Error("At least one verified camera is needed. Complete camera setup first.");
        current.photos = {};
        const problems = [];
        for (const camera of cameras) {
          try { const shot = await api(`${cam(camera.id)}/calibration/capture`, "POST", undefined, 12000);
            current.photos[camera.id] = { frame_id: shot.frame_id }; }
          catch (error) { problems.push(`Camera ${camera.id}: ${error.message}`); }
        }
        storePlacedDarts(); renderTest();
        notice(problems.length ? `Some photos failed. ${problems.join(" ")}` : "Frozen photos captured. Mark the dart tip in every photo.", problems.length ? "error" : "success"); break;
      }
      case "discard-placed": state.placedDarts.current = null; storePlacedDarts(); renderTest(); break;
      case "save-placed": {
        const current = state.placedDarts.current;
        const cameras = state.cameras.filter((camera) => camera.connected && camera.verification?.state === "verified");
        if (!current?.photos || cameras.some((camera) => !current.photos[camera.id]?.tip))
          throw new Error("Mark the dart tip in each verified camera photo first.");
        state.placedDarts.entries.push(current); state.placedDarts.current = null; state.placedDarts.proposals = null;
        storePlacedDarts(); renderTest(); notice("Placement recorded. Remove this dart, then place one in a different part of the board.", "success"); break;
      }
      case "reset-placed": state.placedDarts = { entries: [], current: null, proposals: null }; storePlacedDarts(); renderTest(); break;
      case "analyze-placed": {
        if (state.placedDarts.entries.length < 5) throw new Error("Record at least five placements across top, right, bottom, left and center first.");
        const samples = state.placedDarts.entries.flatMap((entry) => Object.entries(entry.photos).map(([camera_id, item]) => ({
          camera_id: Number(camera_id), frame_id: item.frame_id, tip_x_px: item.tip[0], tip_y_px: item.tip[1],
          board_x_mm: entry.target.x, board_y_mm: entry.target.y })));
        state.placedDarts.proposals = await api("calibration/placed-darts/refine", "POST", { samples }, 20000);
        renderTest(); notice(state.placedDarts.proposals.cameras.length ? "Drafts ready. Review each camera result below." : "No safe draft found. Check the marked tips and board positions.", state.placedDarts.proposals.cameras.length ? "success" : "error"); break;
      }
      case "apply-placed": {
        const candidate = state.placedDarts.proposals?.cameras.find((item) => item.camera_id === id);
        if (!candidate) throw new Error("Analyze the marked positions again before opening a draft.");
        state.draft[id] = { ...candidate.proposal, orientation_confirmed: false };
        delete state.capture[id]; delete state.views[id]; delete state.quality[id];
        state.selectedCamera = id; setTab("calibration");
        notice(`Camera ${id} draft opened. Remove all darts, capture a new empty-board photo, check alignment and printed numbering, then save.`, "success"); break;
      }
      case "accept": case "reject": await api(`detection/events/${value}`, "POST", { action }); await updateEvents(true); break;
      case "correct": openDialog(`<h3>Choose the actual hit</h3><p>Click the dart's entry point on this front-facing board. The corrected score will be saved as test ground truth.</p>${boardMarkup()}<form id="v31-correct-form" data-event="${value}"><label class="vision31-field">X (mm)<input name="board_x_mm" type="number" step="0.1" required></label><label class="vision31-field">Y (mm)<input name="board_y_mm" type="number" step="0.1" required></label><div class="vision31-actions"><button class="btn btn-primary">Save actual hit</button>${button("Cancel", "close-dialog")}</div></form>`); break;
      case "tune": {
        if (!value) throw new Error("Throw a dart before tuning.");
        const reviews = [...root.querySelectorAll(".v31-camera-review")];
        const good = reviews.filter((item) => item.value === "correct").map((item) => Number(item.dataset.camera));
        const wrong = reviews.filter((item) => item.value === "wrong").map((item) => Number(item.dataset.camera));
        const result = await api("detection/tune", "POST", { reviews: [{ event_id: value, correct_camera_ids: good, adjust_camera_ids: wrong }] });
        $("test-feedback").innerHTML = `<pre>${esc(JSON.stringify(result, null, 2))}</pre>`; break;
      }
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
    if (event.target.id === "v31-precision-canvas" && state.precision?.crop) {
      const canvas = event.target;
      const rect = canvas.getBoundingClientRect();
      const sx = (event.clientX - rect.left) / rect.width;
      const sy = (event.clientY - rect.top) / rect.height;
      const { left, top, sourceWidth, sourceHeight } = state.precision.crop;
      movePrecision((left + sx * sourceWidth) / state.precision.image.naturalWidth,
        (top + sy * sourceHeight) / state.precision.image.naturalHeight);
      return;
    }
    const action = event.target.closest("[data-action]");
    if (action) {
      event.preventDefault();
      task(action, () => handleAction(action.dataset.action, action.dataset.value, action));
      return;
    }
    const tipPhoto = event.target.closest("img[data-placed-tip]");
    if (tipPhoto && state.testMode === "refine") {
      const sample = state.placedDarts.current?.photos?.[tipPhoto.dataset.placedTip];
      if (!sample || !tipPhoto.naturalWidth) return;
      const rect = tipPhoto.getBoundingClientRect();
      sample.width = tipPhoto.naturalWidth; sample.height = tipPhoto.naturalHeight;
      sample.tip = [(event.clientX - rect.left) / rect.width * sample.width,
        (event.clientY - rect.top) / rect.height * sample.height];
      storePlacedDarts(); renderTest(); return;
    }
    const board = event.target.closest(".vision31-board");
    if (board) {
      const point = board.createSVGPoint(); point.x = event.clientX; point.y = event.clientY;
      const local = point.matrixTransform(board.getScreenCTM().inverse());
      const x = local.x, y = local.y;
      const radius = state.geometry.double_outer_radius_mm;
      task(null, async () => {
        const x_mm = (x - 250) * radius / 210, y_mm = (y - 250) * radius / 210;
        const score = await api("board/score", "POST", { x_mm, y_mm, tolerance_mm: state.testMode === "refine" ? 3 : 1 });
        if (state.testMode === "refine" && !board.closest("dialog")) {
          if (score.uncertain || Math.hypot(x_mm, y_mm) > radius) throw new Error("Choose a point inside a scoring field, away from a wire.");
          state.placedDarts.current = { target: { x: x_mm, y: y_mm, code: score.code }, photos: null };
          storePlacedDarts(); renderTest(); notice(`Actual hit marked as ${score.code}. Capture the stationary dart photos.`, "success");
        } else if (board.closest("dialog")) {
          const form = $("correct-form"); form.elements.board_x_mm.value = x_mm.toFixed(1);
          form.elements.board_y_mm.value = y_mm.toFixed(1);
          notice(`Actual hit chosen: ${score.code}. Save the correction.`, "success");
        } else notice(`Manual test: ${score.code} · ${score.score} points${score.uncertain ? " · near a wire" : ""}. No throw was recorded.`, "success");
      });
      return;
    }
    const original = event.target.closest("#v31-original");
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
        task(null, async () => { await updateViews(manual.id); notice("Manual draft placed. Mark a printed reference number, then check alignment.", "success"); });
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
        await updateViews(id);
        notice(`Camera ${id}: ${sector} reference field placed. Check the highlighted grid against printed numbers.`, "success");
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
        notice(`Camera ${id} test: ${result.code} · ${result.score} points${result.uncertain ? " · near a wire" : ""}. No throw was recorded.`, "success");
      });
    }
  });
  root.addEventListener("change", (event) => {
    if (event.target.matches('#v31-controls-form [data-hardware-control]:not([type="range"])')) {
      queueHardwarePreview(event.target.name, event.target.type === "checkbox" ? Number(event.target.checked) : Number(event.target.value));
      return;
    }
    if (event.target.id === "v31-precision-zoom" && state.precision) {
      state.precision.zoom = Number(event.target.value);
      drawPrecision(); return;
    }
    if (event.target.id === "v31-diag-camera") {
      state.selectedCamera = Number(event.target.value);
      render();
    }
    if (event.target.id === "v31-reference-sector") {
      const id = state.selectedCamera, ref = reference(id);
      ref.selected = Number(event.target.value);
      if (state.markField?.id === id)
        $("reference-help").textContent = `Click inside the scoring field for printed number ${ref.selected}.`;
      refreshCalibrationOverlay(id);
    }
    if (event.target.matches('#v31-calibration-workspace [name="point-index"]')) {
      state.selectedPoints[state.selectedCamera] = Number(event.target.value);
      refreshCalibrationOverlay(state.selectedCamera);
    }
    if (event.target.id === "v31-show-ai") {
      state.showAI[state.selectedCamera] = event.target.checked;
      $("ai-legend").hidden = !event.target.checked;
      refreshCalibrationOverlay(state.selectedCamera);
    }
    if (event.target.id === "v31-confirm-orientation") {
      const id = state.selectedCamera;
      if (!state.draft[id]) state.draft[id] = structuredClone(currentDraft(id) || {});
      state.draft[id].orientation_confirmed = event.target.checked;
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
    if (event.target.id === "v31-precision-zoom" && state.precision) {
      state.precision.zoom = Number(event.target.value); drawPrecision();
    }
  });
  root.addEventListener("keydown", (event) => {
    if (!state.precision || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const edit = state.precision, [x, y] = state.draft[edit.id].points[edit.index];
    const step = event.shiftKey ? 5 : 1;
    movePrecision(x + (event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0) / edit.image.naturalWidth,
      y + (event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0) / edit.image.naturalHeight);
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
          notice(ready ? `Camera ${id} settings saved. Check calibration again.` : `Settings saved, but Camera ${id} is still reconnecting. Check its status in Camera setup.`, ready ? "success" : "error");
          refresh().catch((error) => notice(error.message, "error"));
        } finally { clearDialogBusy(); }
      } else if (form.id === "v31-ai-form") {
        const names = ["enabled", "comparison", "mode", "calibration_model", "tip_model", "confidence"];
        const values = Object.fromEntries(names.map((name) => [name, form.elements[name].type === "checkbox" ? form.elements[name].checked : form.elements[name].value]));
        values.confidence = Number(values.confidence);
        await api("ai", "PUT", values); closeDialog(); await refresh(); notice("AI settings saved. New tests use this mode.", "success");
      } else if (form.id === "v31-correct-form") {
        const correction = { board_x_mm: Number(form.elements.board_x_mm.value), board_y_mm: Number(form.elements.board_y_mm.value) };
        await api(`detection/events/${form.dataset.event}`, "POST", { action: "correct", correction });
        closeDialog(); await updateEvents(true);
      }
    });
  });
  let drag = null;
  root.addEventListener("pointerdown", (event) => {
    const marker = event.target.closest(".v31-edit-overlay circle[data-point]");
    if (!marker) return;
    const id = state.selectedCamera;
    const draft = state.draft[id];
    if (!draft) return;
    drag = { id, index: Number(marker.dataset.point), svg: marker.ownerSVGElement,
      before: structuredClone(draft.points), pointerId: event.pointerId };
    state.selectedPoints[id] = drag.index;
    drag.svg.querySelector(".v31-fit-point.selected")?.classList.remove("selected");
    marker.parentElement.classList.add("selected");
    const selector = $("calibration-workspace").querySelector('[name="point-index"]');
    if (selector) selector.value = drag.index;
    marker.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  root.addEventListener("pointermove", (event) => {
    if (drag?.pointerId !== event.pointerId || !drag.svg.isConnected) return;
    const point = drag.svg.createSVGPoint(); point.x = event.clientX; point.y = event.clientY;
    const local = point.matrixTransform(drag.svg.getScreenCTM().inverse());
    const box = drag.svg.viewBox.baseVal;
    const x = Math.max(0, Math.min(1, local.x / box.width));
    const y = Math.max(0, Math.min(1, local.y / box.height));
    state.draft[drag.id].points[drag.index] = [x, y];
    const marker = drag.svg.querySelector(`circle[data-point="${drag.index}"]`);
    marker.setAttribute("cx", x * box.width); marker.setAttribute("cy", y * box.height);
    marker.nextElementSibling.setAttribute("x", x * box.width + 10);
    marker.nextElementSibling.setAttribute("y", y * box.height - 9);
  });
  root.addEventListener("pointerup", (event) => {
    if (drag?.pointerId !== event.pointerId) return;
    const { id, before, index } = drag; drag = null;
    if (before[index].every((value, axis) => value === state.draft[id].points[index][axis])) return;
    state.draft[id].points = [...state.draft[id].points];
    state.draft[id]._undo = before;
    state.draft[id].orientation_confirmed = false;
    delete state.quality[id];
    task(null, () => updateViews(id));
  });
  root.addEventListener("pointercancel", (event) => {
    if (drag?.pointerId !== event.pointerId) return;
    const { id, before } = drag; drag = null;
    state.draft[id].points = before;
    refreshCalibrationOverlay(id);
  });
  $("calibration-dialog").addEventListener("close", () => {
    if ($("calibration-dialog").open) return;
    state.markField = null;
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
      const result = await api("vision", "PUT", { enabled: desired }, 15000);
      showPower(result.enabled);
      if (result.enabled) await refresh();
    } catch (error) {
      power.checked = visionEnabled;
      powerStatus.textContent = error.message;
    } finally {
      power.disabled = false;
    }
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
      if (state.precision) {
        const edit = state.precision;
        state.draft[edit.id].points = structuredClone(edit.original);
        state.precision = null;
        closeDialog(); await updateViews(edit.id); return;
      }
      await cancelPreview();
      if (state.optimization?.token) await api(`${cam(state.optimization.id)}/settings/cancel`, "POST", { token: state.optimization.token });
      state.optimization = null; closeDialog();
    });
  });
  setInterval(() => {
    if (!visionEnabled || document.hidden || !document.getElementById("pane-vision")?.classList.contains("active")) return;
    if (state.tab === "test" && state.testMode === "review" && !testCommand)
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
    } }
    catch (_) { /* Unconnected cameras can still appear in Overview. */ }
  })).then(render)).catch((error) => { powerStatus.textContent = error.message; notice(error.message, "error"); });
})();
