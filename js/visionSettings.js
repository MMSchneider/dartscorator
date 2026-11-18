// Three-camera live view, configuration, perspective calibration and score testing.
(function () {
  "use strict";

  const root = document.getElementById("vision-cameras");
  if (!root) return;
  const configuredPort = window.DartScoratorConfig?.visionPort || 8001;
  const service = new URL(location.href);
  service.port = configuredPort;
  service.pathname = "/api/";
  service.search = "";
  service.hash = "";
  const apiBase = service.href;
  const message = document.getElementById("vision-message");
  const calibrationPanel = document.getElementById("vision-calibration-panel");
  const stage = document.getElementById("vision-calibration-stage");
  const image = document.getElementById("vision-calibration-image");
  const overlay = document.getElementById("vision-calibration-overlay");
  const resultBox = document.getElementById("vision-test-result");
  const defaultCalibration = {
    points: [[0.18, 0.12], [0.82, 0.12], [0.82, 0.88], [0.18, 0.88]],
    source_points_mm: [[-170, -170], [170, -170], [170, 170], [-170, 170]],
    point_labels: ["TL", "TR", "BR", "BL"], opacity: 0.72, tolerance_mm: 1,
    distortion_k1: 0, distortion_k2: 0
  };
  const canonicalGridPoints = [[0.08, 0.08], [0.92, 0.08], [0.92, 0.92], [0.08, 0.92]];
  let devices = [];
  let cameras = [];
  let geometry = null;
  let activeCamera = null;
  let calibration = structuredClone(defaultCalibration);
  let transformBase = null;
  let drag = null;
  let pollTimer = null;
  let detectionSocket = null;
  let detectionPollTimer = null;
  let detectionReconnectTimer = null;
  let lastDetectionLog = "";
  let calibrationDirty = false;
  let rectifiedDrag = null;
  let rectificationBase = null;
  let rectifiedGridPoints = null;

  function detectionLog(text) {
    const log = document.getElementById("vision-detection-log");
    if (!log) return;
    const line = document.createElement("div");
    line.className = "vision-detection-log-entry";
    line.textContent = `${new Date().toLocaleTimeString()}  ${text}`;
    log.appendChild(line);
    while (log.children.length > 100) log.firstElementChild.remove();
    log.scrollTop = log.scrollHeight;
  }

  function setCalibrationDirty(dirty) {
    calibrationDirty = dirty;
    const state = document.getElementById("vision-calibration-save-state");
    if (!state) return;
    state.textContent = dirty ? "Unsaved changes" : "Saved";
    state.classList.toggle("is-dirty", dirty);
    state.classList.toggle("is-saved", !dirty);
  }

  function renderHitBoard(event) {
    const board = document.getElementById("vision-detection-board");
    if (!board) return;
    const valid = (event?.camera_results || []).filter((item) => Number.isFinite(Number(item.board_x_mm)) && Number.isFinite(Number(item.board_y_mm)));
    if (!valid.length) { board.innerHTML = ""; return; }
    const cx = 150, cy = 150, scale = 125 / 170;
    const rings = [6.35, 15.9, 99, 107, 162, 170].map((radius) => `<circle class="vision-board-wire" cx="${cx}" cy="${cy}" r="${radius * scale}" />`).join("");
    const spokes = Array.from({ length: 20 }, (_, index) => {
      const angle = index * Math.PI / 10;
      return `<line class="vision-board-wire" x1="${cx}" y1="${cy}" x2="${cx + Math.sin(angle) * 125}" y2="${cy - Math.cos(angle) * 125}" />`;
    }).join("");
    const labels = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5].map((sector, index) => {
      const angle = index * Math.PI / 10;
      return `<text class="vision-board-label" x="${cx + Math.sin(angle) * 140}" y="${cy - Math.cos(angle) * 140}">${sector}</text>`;
    }).join("");
    const colors = ["#ff5c5c", "#56a8ff", "#ffc857"];
    const hits = valid.map((item, index) => `<circle class="vision-board-hit" fill="${colors[index % colors.length]}" cx="${cx + Number(item.board_x_mm) * scale}" cy="${cy + Number(item.board_y_mm) * scale}" r="6"><title>Camera ${item.camera_id}: ${item.code || "unknown"}</title></circle>`).join("");
    const legend = valid.map((item, index) => `<span style="color:${colors[index % colors.length]}">● Camera ${item.camera_id}: ${escapeHtml(item.code || "unknown")}</span>`).join(" · ");
    board.innerHTML = `<svg viewBox="0 0 300 300" role="img" aria-label="Detected dartboard positions"><circle class="vision-board-ring" cx="150" cy="150" r="125" />${rings}${spokes}${labels}${hits}</svg><div class="vision-board-legend">${legend}</div>`;
  }

  function renderLiveDebug(data) {
    const panel = document.getElementById("vision-detection-debug-panel");
    const live = document.getElementById("vision-detection-debug-live");
    const enabled = document.getElementById("vision-detection-debug")?.checked;
    if (!panel || !live) return;
    panel.classList.toggle("d-none", !enabled);
    if (!enabled) { live.innerHTML = ""; return; }
    if (!live.children.length) {
      live.innerHTML = [1, 2, 3].map((cameraId) => `<article class="vision-debug-live-card" data-debug-camera="${cameraId}"><img src="${new URL(`detection/debug/${cameraId}/stream?session=${Date.now()}`, apiBase).href}" alt="Live detection diagnostics for camera ${cameraId}" /><div class="vision-debug-live-state">Camera ${cameraId}: waiting for debug frame…</div></article>`).join("");
    }
    const statuses = new Map((data.debug_cameras || []).map((item) => [Number(item.camera_id), item]));
    [1, 2, 3].forEach((cameraId) => {
      const state = live.querySelector(`[data-debug-camera="${cameraId}"] .vision-debug-live-state`);
      const item = statuses.get(cameraId);
      if (!state || !item) return;
      state.textContent = `Camera ${cameraId}: ${item.candidate ? "candidate detected" : "no candidate"} · reference ${(item.reference_motion * 100).toFixed(2)}% · live ${(item.live_motion * 100).toFixed(2)}% · ${item.contours} contours`;
      state.classList.toggle("has-candidate", item.candidate);
    });
  }

  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character])
  );

  function showMessage(text, type = "danger") {
    message.textContent = text;
    message.className = `alert alert-${type}`;
  }

  function clearMessage() {
    message.className = "alert d-none";
    message.textContent = "";
  }

  function renderDetection(data) {
    const status = document.getElementById("vision-detection-status");
    const latest = document.getElementById("vision-detection-latest");
    const results = document.getElementById("vision-detection-results");
    const debugPanel = document.getElementById("vision-detection-debug-panel");
    const debugEvents = document.getElementById("vision-detection-debug-events");
    if (!status || !latest || !results) return;
    status.textContent = data.running ? "Running" : "Stopped";
    status.classList.toggle("connected", data.running);
    const cameraSummary = (data.cameras || []).map((camera) => `C${camera.id}:${camera.connected ? "connected" : "offline"}`).join(" ");
    const heartbeat = data.last_cycle ? new Date(data.last_cycle * 1000).toLocaleTimeString() : "never";
    const diagnostic = `${data.running ? "running" : "stopped"}; cameras ${cameraSummary || "unknown"}; refs ${(data.references || []).join(",") || "none"}; frames ${data.frames_processed ?? 0}; motion ${data.last_motion ?? 0}; last cycle ${heartbeat}`;
    if (diagnostic !== lastDetectionLog) { detectionLog(diagnostic); lastDetectionLog = diagnostic; }
    if (data.last_error) detectionLog(`ERROR: ${data.last_error}`);
    renderLiveDebug(data);
    const event = data.latest;
    if (!event) { latest.textContent = "No detection yet."; if (debugEvents) debugEvents.innerHTML = ""; renderHitBoard(null); return; }
    latest.innerHTML = `<strong>${escapeHtml(event.code)} = ${event.score}</strong> · ${escapeHtml(event.confidence)} · quality ${Math.round(Number(event.quality || 0) * 100)}% <button type="button" class="btn btn-sm btn-success ms-2" data-detection-decision="accept">Accept</button><button type="button" class="btn btn-sm btn-outline-secondary ms-1" data-detection-decision="correct">Correct</button><button type="button" class="btn btn-sm btn-outline-danger ms-1" data-detection-decision="reject">Reject</button>`;
    results.innerHTML = (event.camera_results || []).map((item) => `<span class="vision-detection-result">Camera ${item.camera_id}: <strong>${escapeHtml(item.code || "Rejected")}</strong>${item.rejected ? ` — ${escapeHtml(item.rejected)}` : ` · ${Math.round(Number(item.quality || 0) * 100)}%`}</span>`).join("");
    renderHitBoard(event);
    const showDebug = document.getElementById("vision-detection-debug")?.checked && event.diagnostics;
    if (!showDebug) { if (debugEvents) debugEvents.innerHTML = ""; return; }
    debugEvents.innerHTML = (event.camera_results || []).map((item) => {
      const files = event.diagnostics[String(item.camera_id)];
      if (!files) return "";
      const image = (filename) => new URL(`detection/events/${event.id}/diagnostics/${filename}`, apiBase).href;
      const coordinates = item.tip ? `Pixel (${item.tip[0]}, ${item.tip[1]}) · Board (${item.board_x_mm ?? "?"}, ${item.board_y_mm ?? "?"}) mm · ${item.code || "rejected"}` : "No tip estimated";
      return `<article class="vision-debug-camera"><strong>Camera ${item.camera_id} · ${escapeHtml(item.code || "Rejected")}</strong><div class="vision-debug-images"><figure><img src="${escapeHtml(image(files.before))}" alt="Camera ${item.camera_id} before detection" loading="lazy" /><figcaption>Before</figcaption></figure><figure><img src="${escapeHtml(image(files.after))}" alt="Camera ${item.camera_id} after detection" loading="lazy" /><figcaption>After</figcaption></figure><figure><img src="${escapeHtml(image(files.mask))}" alt="Camera ${item.camera_id} difference mask" loading="lazy" /><figcaption>Difference mask</figcaption></figure><figure><img src="${escapeHtml(image(files.annotated))}" alt="Camera ${item.camera_id} annotated detection" loading="lazy" /><figcaption>Tip and shaft</figcaption></figure></div><div class="vision-debug-coordinates">${escapeHtml(coordinates)} · <a href="${escapeHtml(image(files.annotated))}" download>Download annotated image</a></div></article>`;
    }).join("");
  }

  async function loadDetection() {
    try { renderDetection(await api("detection")); }
    catch (error) { detectionLog(`ERROR: unable to read detection status: ${error.message}`); }
  }

  async function detectionAction(action) {
    detectionLog(`Requesting ${action}…`);
    const data = await api(`detection/${action}`, { method: "POST" });
    renderDetection(data);
    detectionLog(`${action} completed`);
  }

  async function updateDetectionSettings() {
    const data = await api("detection/settings", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sensitivity: Number(document.getElementById("vision-detection-sensitivity").value),
        stabilization_seconds: Number(document.getElementById("vision-detection-stabilization").value),
        debug: document.getElementById("vision-detection-debug").checked,
        record_dataset: document.getElementById("vision-detection-record").checked
      })
    });
    detectionLog(`Settings updated: sensitivity ${data.settings.sensitivity}, stabilization ${data.settings.stabilization_seconds}s`);
    return data.settings;
  }

  function connectDetectionSocket() {
    const protocol = service.protocol === "https:" ? "wss:" : "ws:";
    detectionSocket = new WebSocket(`${protocol}//${service.host}/api/detection/ws`);
    detectionSocket.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.type === "status") renderDetection(message.data);
      if (message.type === "detection") { detectionLog(`Detection event: ${message.data.code} = ${message.data.score} (${message.data.confidence})`); renderDetection({ ...message.data, running: true, latest: message.data }); }
    };
    detectionSocket.onerror = () => {
      // Older deployments may not have a WebSocket backend installed.
      // Polling keeps detection usable while the service is upgraded.
      detectionLog("WebSocket connection failed; switching to polling");
      detectionSocket?.close();
    };
    detectionSocket.onclose = () => {
      detectionSocket = null;
      detectionLog("WebSocket disconnected; using status polling");
      if (!detectionReconnectTimer) detectionReconnectTimer = setTimeout(() => {
        detectionReconnectTimer = null;
        connectDetectionSocket();
      }, 10000);
    };
  }

  async function api(path, options = {}) {
    const response = await fetch(new URL(path, apiBase), { cache: "no-store", ...options });
    const text = await response.text();
    let body = {};
    try { body = text ? JSON.parse(text) : {}; } catch (_) { throw new Error(`Vision service returned an invalid response (${response.status})`); }
    if (!response.ok) throw new Error(body.detail || body.error || `Vision service error ${response.status}`);
    return body;
  }

  function streamUrl(id) {
    return new URL(`cameras/${id}/stream?session=${Date.now()}`, apiBase).href;
  }

  function rectifiedStreamUrl(id) {
    const base = rectificationBase || calibration;
    const url = new URL(`cameras/${id}/rectified-stream`, apiBase);
    url.searchParams.set("image_points", JSON.stringify(base.points));
    url.searchParams.set("board_points", JSON.stringify(base.source_points_mm || geometry.board_corners_mm));
    url.searchParams.set("session", Date.now());
    return url.href;
  }

  function deviceOptions(selected) {
    const options = [{ path: "auto", name: "Automatic assignment" }, ...devices];
    if (selected && !options.some((item) => item.path === selected)) options.push({ path: selected, name: `${selected} (unavailable)` });
    return options.map((item) => `<option value="${escapeHtml(item.path)}" ${item.path === selected ? "selected" : ""}>${escapeHtml(item.name || item.path)}</option>`).join("");
  }

  function renderCards() {
    root.innerHTML = cameras.map((camera) => `
      <article class="vision-camera-card" data-camera="${camera.id}">
        <div class="vision-camera-head"><h3>Camera ${camera.id}</h3><span class="vision-status ${camera.connected ? "connected" : ""}" data-role="status">${escapeHtml(camera.status)}</span></div>
        <img class="vision-stream" data-role="stream" src="${streamUrl(camera.id)}" alt="Live stream from camera ${camera.id}" />
        <div class="vision-camera-meta"><span data-role="resolution">${camera.width} × ${camera.height}</span><span data-role="fps">${camera.measured_fps || 0} FPS</span></div>
        <div class="vision-camera-form">
          <label class="vision-device-field">Device<select class="form-select" data-field="device">${deviceOptions(camera.configured_device || "auto")}</select></label>
          <label>Width<input class="form-control" type="number" min="160" max="7680" data-field="width" value="${camera.width || 1280}" /></label>
          <label>Height<input class="form-control" type="number" min="120" max="4320" data-field="height" value="${camera.height || 720}" /></label>
          <label>Requested FPS<input class="form-control" type="number" min="1" max="120" data-field="fps" value="${camera.configured_fps || 30}" /></label>
          <label>Exposure<input class="form-control" type="number" step="1" data-field="exposure" value="${camera.exposure ?? ""}" placeholder="Auto" /></label>
          <label>Rotation<select class="form-select" data-field="rotation">${[0, 90, 180, 270].map((value) => `<option value="${value}" ${Number(camera.rotation || 0) === value ? "selected" : ""}>${value}°</option>`).join("")}</select></label>
          <label class="form-check mt-4"><input class="form-check-input" type="checkbox" data-field="flip_horizontal" ${camera.flip_horizontal ? "checked" : ""} /> Flip horizontally</label>
          <label class="form-check mt-4"><input class="form-check-input" type="checkbox" data-field="flip_vertical" ${camera.flip_vertical ? "checked" : ""} /> Flip vertically</label>
        </div>
        <div class="vision-camera-actions">
          <span class="vision-save-state is-saved" data-role="save-state" aria-live="polite">Saved</span>
          <button class="btn btn-outline-secondary" data-action="save" disabled><i class="fas fa-floppy-disk me-1"></i>Save</button>
          <button class="btn btn-outline-secondary" data-action="snapshot"><i class="fas fa-camera me-1"></i>Snapshot</button>
          <button class="btn btn-primary" data-action="calibrate"><i class="fas fa-crosshairs me-1"></i>Calibrate</button>
        </div>
      </article>`).join("");
    root.querySelectorAll("[data-camera]").forEach((card) => rememberSavedState(card));
  }

  function cardValues(card) {
    const field = (name) => card.querySelector(`[data-field="${name}"]`).value;
    return {
      device: field("device"), width: Number(field("width")), height: Number(field("height")),
      fps: Number(field("fps")), exposure: field("exposure") === "" ? null : Number(field("exposure")),
      rotation: Number(field("rotation")), flip_horizontal: card.querySelector('[data-field="flip_horizontal"]').checked,
      flip_vertical: card.querySelector('[data-field="flip_vertical"]').checked
    };
  }

  function setSavedState(card, dirty) {
    card.classList.toggle("is-dirty", dirty);
    const state = card.querySelector('[data-role="save-state"]');
    const save = card.querySelector('[data-action="save"]');
    state.textContent = dirty ? "Unsaved changes" : "Saved";
    state.classList.toggle("is-dirty", dirty);
    state.classList.toggle("is-saved", !dirty);
    save.disabled = !dirty;
    save.setAttribute("aria-disabled", String(!dirty));
  }

  function rememberSavedState(card) {
    card.dataset.savedSettings = JSON.stringify(cardValues(card));
    setSavedState(card, false);
  }

  function markDirty(card) {
    if (!card) return;
    setSavedState(card, card.dataset.savedSettings !== JSON.stringify(cardValues(card)));
  }

  function updateCards(previous = cameras) {
    const previousCameras = new Map(previous.map((camera) => [camera.id, camera]));
    cameras.forEach((camera) => {
      const card = root.querySelector(`[data-camera="${camera.id}"]`);
      if (!card) return;
      const previous = previousCameras.get(camera.id);
      const status = card.querySelector('[data-role="status"]');
      status.textContent = camera.error || camera.status;
      status.classList.toggle("connected", camera.connected);
      card.querySelector('[data-role="resolution"]').textContent = `${camera.width} × ${camera.height}`;
      card.querySelector('[data-role="fps"]').textContent = `${Number(camera.measured_fps || 0).toFixed(1)} FPS`;
      if (previous && previous.connected !== camera.connected) {
        card.querySelector('[data-role="stream"]').src = streamUrl(camera.id);
      }
    });
  }

  function cameraConfigurationChanged(previous, current) {
    if (previous.length !== current.length) return true;
    return current.some((camera) => {
      const old = previous.find((item) => item.id === camera.id);
      return !old || ["configured_device", "configured_fps", "width", "height", "exposure", "rotation", "flip_horizontal", "flip_vertical"].some((key) => old[key] !== camera[key]);
    });
  }

  function deviceListChanged(previous, current) {
    if (previous.length !== current.length) return true;
    return current.some((device, index) => {
      const old = previous[index];
      return !old || old.path !== device.path || old.name !== device.name;
    });
  }

  function hasDirtyCards() {
    return [...root.querySelectorAll("[data-camera].is-dirty")].length > 0;
  }

  function refreshDeviceSelectors() {
    root.querySelectorAll('[data-field="device"]').forEach((select) => {
      const selected = select.value;
      select.innerHTML = deviceOptions(selected);
    });
  }

  async function load(render = false) {
    try {
      const previousCameras = cameras;
      const previousDevices = devices;
      const [cameraData, deviceData, geometryData] = await Promise.all([
        api("cameras"), api("devices"), geometry ? Promise.resolve(geometry) : api("geometry")
      ]);
      cameras = cameraData.cameras;
      devices = deviceData.devices;
      geometry = geometryData;
      clearMessage();
      const dataChanged = cameraConfigurationChanged(previousCameras, cameras) || deviceListChanged(previousDevices, devices);
      const needsRender = render || !root.children.length ||
        dataChanged && !hasDirtyCards();
      if (dataChanged && hasDirtyCards()) refreshDeviceSelectors();
      if (needsRender) renderCards(); else updateCards(previousCameras);
    } catch (error) {
      showMessage(`${error.message}. Start the Vision service or enable simulation mode.`);
    }
  }

  async function saveCamera(card) {
    const id = Number(card.dataset.camera);
    const payload = cardValues(card);
    await api(`cameras/${id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    rememberSavedState(card);
    const stream = card.querySelector('[data-role="stream"]');
    stream.src = streamUrl(id);
    showMessage(`Camera ${id} settings saved.`, "success");
    await load(false);
  }

  async function snapshot(id) {
    const data = await api(`cameras/${id}/snapshot`, { method: "POST" });
    const url = new URL(data.url, service.origin).href;
    window.open(url, "_blank", "noopener");
    showMessage(`Snapshot captured for Camera ${id}.`, "success");
  }

  // Solve the eight homography coefficients for board millimetres -> normalized image coordinates.
  function solveHomography(points, sourcePoints = null) {
    const source = sourcePoints || calibration.source_points_mm || geometry.board_corners_mm;
    if (source.length !== points.length || points.length < 4) throw new Error("Calibration needs matching board and image points");
    const rows = [], targets = [];
    source.forEach(([x, y], index) => {
      const [u, v] = points[index];
      rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); targets.push(u);
      rows.push([0, 0, 0, x, y, 1, -v * x, -v * y]); targets.push(v);
    });
    const matrix = Array.from({ length: 8 }, (_, row) => [
      ...Array.from({ length: 8 }, (_, column) => rows.reduce((sum, values) => sum + values[row] * values[column], 0)),
      rows.reduce((sum, values, index) => sum + values[row] * targets[index], 0)
    ]);
    for (let column = 0; column < 8; column += 1) {
      let pivot = column;
      for (let row = column + 1; row < 8; row += 1) if (Math.abs(matrix[row][column]) > Math.abs(matrix[pivot][column])) pivot = row;
      [matrix[column], matrix[pivot]] = [matrix[pivot], matrix[column]];
      const divisor = matrix[column][column];
      if (Math.abs(divisor) < 1e-12) throw new Error("The calibration points form an invalid perspective");
      for (let item = column; item < 9; item += 1) matrix[column][item] /= divisor;
      for (let row = 0; row < 8; row += 1) {
        if (row === column) continue;
        const factor = matrix[row][column];
        for (let item = column; item < 9; item += 1) matrix[row][item] -= factor * matrix[column][item];
      }
    }
    return [...matrix.map((row) => row[8]), 1];
  }

  function projector(points = calibration.points, sourcePoints = null) {
    const h = solveHomography(points, sourcePoints);
    return (x, y) => {
      const denominator = h[6] * x + h[7] * y + h[8];
      return [(h[0] * x + h[1] * y + h[2]) / denominator, (h[3] * x + h[4] * y + h[5]) / denominator];
    };
  }

  const pointString = (points) => points.map(([x, y]) => `${x.toFixed(6)},${y.toFixed(6)}`).join(" ");
  function polar(radius, angleDegrees) {
    const angle = angleDegrees * Math.PI / 180;
    return [Math.sin(angle) * radius, -Math.cos(angle) * radius];
  }
  const wireAnchors = [
    ["20/1", 9], ["18/4", 45], ["13/6", 81], ["10/15", 117], ["2/17", 153],
    ["3/19", 189], ["7/16", 225], ["8/11", 261], ["14/9", 297], ["12/5", 333]
  ];
  const fourWireAnchors = [["20/1", 9], ["6/10", 99], ["3/19", 189], ["11/14", 279]];
  function arc(radius, start, end, steps = 8) {
    return Array.from({ length: steps + 1 }, (_, index) => polar(radius, start + (end - start) * index / steps));
  }
  function ringSector(project, inner, outer, center) {
    return [...arc(outer, center - 9, center + 9), ...arc(inner, center + 9, center - 9)].map(([x, y]) => project(x, y));
  }
  function circle(project, radius, steps = 120) {
    return arc(radius, 0, 360, steps).map(([x, y]) => project(x, y));
  }

  function renderOverlay() {
    if (!geometry) return;
    let project;
    try { project = projector(); } catch (error) { showMessage(error.message); return; }
    const order = geometry.sector_order;
    const rings = [geometry.inner_bull_radius_mm, geometry.outer_bull_radius_mm, geometry.triple_inner_radius_mm,
      geometry.triple_outer_radius_mm, geometry.double_inner_radius_mm, geometry.double_outer_radius_mm];
    const hits = [];
    order.forEach((sector, index) => {
      const center = index * 18;
      hits.push(`<polygon class="vision-sector-hit" data-score="S${sector}" points="${pointString(ringSector(project, geometry.outer_bull_radius_mm, geometry.triple_inner_radius_mm, center))}" />`);
      hits.push(`<polygon class="vision-sector-hit" data-score="T${sector}" points="${pointString(ringSector(project, geometry.triple_inner_radius_mm, geometry.triple_outer_radius_mm, center))}" />`);
      hits.push(`<polygon class="vision-sector-hit" data-score="S${sector}" points="${pointString(ringSector(project, geometry.triple_outer_radius_mm, geometry.double_inner_radius_mm, center))}" />`);
      hits.push(`<polygon class="vision-sector-hit" data-score="D${sector}" points="${pointString(ringSector(project, geometry.double_inner_radius_mm, geometry.double_outer_radius_mm, center))}" />`);
    });
    hits.push(`<polygon class="vision-sector-hit" data-score="Outer Bull" points="${pointString(circle(project, geometry.outer_bull_radius_mm))}" />`);
    hits.push(`<polygon class="vision-sector-hit" data-score="Bull" points="${pointString(circle(project, geometry.inner_bull_radius_mm))}" />`);
    const wires = rings.map((radius) => `<polyline class="vision-wire" points="${pointString(circle(project, radius))}" />`);
    order.forEach((sector, index) => {
      const angle = index * 18 - 9;
      wires.push(`<polyline class="vision-wire" points="${pointString([project(...polar(geometry.outer_bull_radius_mm, angle)), project(...polar(geometry.double_outer_radius_mm, angle))])}" />`);
      const [x, y] = project(...polar(145, index * 18));
      wires.push(`<text x="${x}" y="${y}" fill="#fff" font-size="0.023" text-anchor="middle" dominant-baseline="central" pointer-events="none">${sector}</text>`);
    });
    const handleNames = calibration.point_labels || (calibration.points.length === 4 ? defaultCalibration.point_labels : calibration.points.map((_, index) => String(index + 1)));
    const handles = calibration.points.map(([x, y], index) => `<g><circle class="vision-handle" data-handle="${index}" cx="${x}" cy="${y}" r="0.012" /><text class="vision-handle-label" x="${x}" y="${y - 0.022}">${escapeHtml(handleNames[index] || String(index + 1))}</text></g>`);
    overlay.setAttribute("viewBox", "0 0 1 1");
    overlay.setAttribute("preserveAspectRatio", "none");
    overlay.style.opacity = calibration.opacity;
    overlay.innerHTML = `${hits.join("")}<g>${wires.join("")}</g>${handles.join("")}`;
  }

  function canonicalProject(x, y) {
    const scale = 0.42 / geometry.double_outer_radius_mm;
    return [0.5 + x * scale, 0.5 + y * scale];
  }

  function renderRectifiedOverlay() {
    const rectifiedOverlay = document.getElementById("vision-rectified-overlay");
    if (!geometry || !calibration || !rectifiedOverlay || !rectifiedGridPoints) return;
    const gridProject = projector(rectifiedGridPoints, geometry.board_corners_mm);
    const rings = [geometry.inner_bull_radius_mm, geometry.outer_bull_radius_mm, geometry.triple_inner_radius_mm,
      geometry.triple_outer_radius_mm, geometry.double_inner_radius_mm, geometry.double_outer_radius_mm]
      .map((radius) => `<polyline class="vision-wire" points="${pointString(circle(gridProject, radius))}" />`);
    geometry.sector_order.forEach((sector, index) => {
      const angle = index * 18 - 9;
      rings.push(`<polyline class="vision-wire" points="${pointString([gridProject(...polar(geometry.outer_bull_radius_mm, angle)), gridProject(...polar(geometry.double_outer_radius_mm, angle))])}" />`);
      const [x, y] = gridProject(...polar(190, index * 18));
      rings.push(`<text x="${x}" y="${y}" fill="#fff" font-size="0.025" text-anchor="middle" dominant-baseline="central" pointer-events="none">${sector}</text>`);
    });
    const labels = ["TL", "TR", "BR", "BL"];
    const handles = rectifiedGridPoints.map(([u, v], index) => `<g><circle class="vision-rectified-handle" data-rectified-handle="${index}" cx="${u}" cy="${v}" r="0.014" /><text class="vision-handle-label" x="${u}" y="${v - 0.023}">${labels[index]}</text></g>`);
    rectifiedOverlay.setAttribute("viewBox", "0 0 1 1");
    rectifiedOverlay.setAttribute("preserveAspectRatio", "none");
    rectifiedOverlay.innerHTML = `${rings.join("")}${handles.join("")}`;
  }

  function refreshRectifiedPreview(reloadVideo = false) {
    const panel = document.getElementById("vision-rectified-panel");
    if (panel.classList.contains("d-none")) return;
    renderRectifiedOverlay();
    const preview = document.getElementById("vision-rectified-image");
    if (reloadVideo || !preview.getAttribute("src")) preview.src = rectifiedStreamUrl(activeCamera);
  }

  function resetTransformControls() {
    transformBase = calibration.points.map((point) => [...point]);
    document.getElementById("vision-scale").value = 100;
    document.getElementById("vision-rotate").value = 0;
  }

  async function openCalibration(id) {
    activeCamera = id;
    const data = await api(`cameras/${id}/calibration`);
    calibration = structuredClone(data.calibration);
    setCalibrationDirty(false);
    document.getElementById("vision-calibration-title").textContent = `Camera ${id} calibration`;
    document.getElementById("vision-opacity").value = Math.round(calibration.opacity * 100);
    document.getElementById("vision-tolerance").value = calibration.tolerance_mm;
    document.getElementById("vision-distortion-k1").value = Math.round(Number(calibration.distortion_k1 || 0) * 100);
    document.getElementById("vision-distortion-k2").value = Math.round(Number(calibration.distortion_k2 || 0) * 100);
    document.getElementById("vision-zoom").value = 100;
    document.getElementById("vision-test-mode").checked = false;
    resultBox.textContent = "Enable click-to-test to verify scoring.";
    resultBox.classList.remove("has-score");
    stage.style.width = "100%";
    image.src = streamUrl(id);
    document.getElementById("vision-rectified-panel").classList.add("d-none");
    document.getElementById("vision-rectified-image").removeAttribute("src");
    rectificationBase = null;
    rectifiedGridPoints = null;
    calibrationPanel.classList.remove("d-none");
    resetTransformControls();
    renderOverlay();
    calibrationPanel.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function useWireAnchors(anchors) {
    const project = projector();
    const source = anchors.map(([, angle]) => polar(geometry.double_outer_radius_mm, angle));
    calibration.points = source.map(([x, y]) => project(x, y));
    calibration.source_points_mm = source;
    calibration.point_labels = anchors.map(([label]) => label);
    resetTransformControls();
    setCalibrationDirty(true);
    renderOverlay();
    refreshRectifiedPreview();
    showMessage(`${anchors.length} outer-double wire points are active. Drag every labelled point onto its exact wire intersection, then save.`, "success");
  }

  async function saveCalibration() {
    calibration.tolerance_mm = Number(document.getElementById("vision-tolerance").value);
    await api(`cameras/${activeCamera}/calibration`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(calibration) });
    setCalibrationDirty(false);
    image.src = streamUrl(activeCamera);
    showMessage(`Camera ${activeCamera} calibration saved.`, "success");
  }

  function showRectifiedPreview() {
    // Freeze an independent copy for the video warp. Subsequent grid edits
    // update `calibration`, never this base or the video stream URL.
    rectificationBase = structuredClone(calibration);
    rectifiedGridPoints = structuredClone(canonicalGridPoints);
    document.getElementById("vision-rectified-panel").classList.remove("d-none");
    refreshRectifiedPreview(true);
    showMessage("Straight-on preview opened without saving. Move only the grid, then use Save calibration when satisfied.", "success");
  }

  function normalizedPointer(event) {
    const rectangle = overlay.getBoundingClientRect();
    return [(event.clientX - rectangle.left) / rectangle.width, (event.clientY - rectangle.top) / rectangle.height];
  }
  const clamp = (value) => Math.max(0, Math.min(1, value));

  overlay.addEventListener("pointerdown", (event) => {
    if (document.getElementById("vision-test-mode").checked) return;
    const handle = event.target.closest("[data-handle]");
    drag = { kind: handle ? "handle" : "move", index: handle ? Number(handle.dataset.handle) : -1, start: normalizedPointer(event), points: calibration.points.map((point) => [...point]) };
    overlay.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  overlay.addEventListener("pointermove", (event) => {
    if (!drag) return;
    const current = normalizedPointer(event);
    const dx = current[0] - drag.start[0], dy = current[1] - drag.start[1];
    if (drag.kind === "handle") calibration.points[drag.index] = [clamp(drag.points[drag.index][0] + dx), clamp(drag.points[drag.index][1] + dy)];
    else calibration.points = drag.points.map(([x, y]) => [clamp(x + dx), clamp(y + dy)]);
    setCalibrationDirty(true);
    renderOverlay();
  });
  overlay.addEventListener("pointerup", () => { if (drag) { resetTransformControls(); refreshRectifiedPreview(); } drag = null; });

  const rectifiedOverlay = document.getElementById("vision-rectified-overlay");
  const normalizedRectifiedPointer = (event) => {
    const rectangle = rectifiedOverlay.getBoundingClientRect();
    return [clamp((event.clientX - rectangle.left) / rectangle.width), clamp((event.clientY - rectangle.top) / rectangle.height)];
  };
  function applyRectifiedGridToOriginal() {
    if (!rectificationBase || !rectifiedGridPoints) return;
    const gridProject = projector(rectifiedGridPoints, geometry.board_corners_mm);
    const baseProject = projector(rectificationBase.points, rectificationBase.source_points_mm || geometry.board_corners_mm);
    const canonicalScale = 0.42 / geometry.double_outer_radius_mm;
    const source = calibration.source_points_mm || geometry.board_corners_mm;
    calibration.points = source.map(([x, y]) => {
      const [u, v] = gridProject(x, y);
      const rectifiedBoardPoint = [(u - 0.5) / canonicalScale, (v - 0.5) / canonicalScale];
      const [originalX, originalY] = baseProject(...rectifiedBoardPoint);
      return [clamp(originalX), clamp(originalY)];
    });
    resetTransformControls();
    setCalibrationDirty(true);
    renderOverlay();
  }
  rectifiedOverlay.addEventListener("pointerdown", (event) => {
    const handle = event.target.closest("[data-rectified-handle]");
    rectifiedDrag = {
      kind: handle ? "handle" : "move",
      index: handle ? Number(handle.dataset.rectifiedHandle) : -1,
      start: normalizedRectifiedPointer(event),
      points: rectifiedGridPoints.map((point) => [...point])
    };
    rectifiedOverlay.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  rectifiedOverlay.addEventListener("pointermove", (event) => {
    if (!rectifiedDrag) return;
    const current = normalizedRectifiedPointer(event);
    const dx = current[0] - rectifiedDrag.start[0], dy = current[1] - rectifiedDrag.start[1];
    if (rectifiedDrag.kind === "handle") {
      rectifiedGridPoints[rectifiedDrag.index] = [clamp(rectifiedDrag.points[rectifiedDrag.index][0] + dx), clamp(rectifiedDrag.points[rectifiedDrag.index][1] + dy)];
    } else {
      rectifiedGridPoints = rectifiedDrag.points.map(([x, y]) => [clamp(x + dx), clamp(y + dy)]);
    }
    renderRectifiedOverlay();
    applyRectifiedGridToOriginal();
  });
  rectifiedOverlay.addEventListener("pointerup", () => {
    if (!rectifiedDrag) return;
    rectifiedDrag = null;
  });

  function applyScaleRotation() {
    if (!transformBase) return;
    const scale = Number(document.getElementById("vision-scale").value) / 100;
    const angle = Number(document.getElementById("vision-rotate").value) * Math.PI / 180;
    const center = transformBase.reduce((sum, point) => [sum[0] + point[0] / 4, sum[1] + point[1] / 4], [0, 0]);
    calibration.points = transformBase.map(([x, y]) => {
      const dx = (x - center[0]) * scale, dy = (y - center[1]) * scale;
      return [clamp(center[0] + dx * Math.cos(angle) - dy * Math.sin(angle)), clamp(center[1] + dx * Math.sin(angle) + dy * Math.cos(angle))];
    });
    setCalibrationDirty(true);
    renderOverlay();
  }

  async function testPoint(event) {
    if (!activeCamera || !document.getElementById("vision-test-mode").checked) return;
    const rectangle = image.getBoundingClientRect();
    const x = (event.clientX - rectangle.left) / rectangle.width * image.naturalWidth;
    const y = (event.clientY - rectangle.top) / rectangle.height * image.naturalHeight;
    const result = await api(`cameras/${activeCamera}/score`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        x, y, width: image.naturalWidth, height: image.naturalHeight,
        points: calibration.points,
        source_points_mm: calibration.source_points_mm,
        tolerance_mm: Number(document.getElementById("vision-tolerance").value)
      })
    });
    overlay.querySelectorAll(".highlight").forEach((item) => item.classList.remove("highlight"));
    overlay.querySelectorAll(`[data-score="${CSS.escape(result.code)}"]`).forEach((item) => item.classList.add("highlight"));
    resultBox.textContent = `${result.code} = ${result.score} — pixel (${result.camera_x}, ${result.camera_y}), board (${result.board_x_mm}, ${result.board_y_mm}) mm${result.uncertain ? " — near a wire" : ""}`;
    resultBox.classList.add("has-score");
  }

  root.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const card = button.closest("[data-camera]");
    try {
      button.disabled = true;
      if (button.dataset.action === "save") await saveCamera(card);
      if (button.dataset.action === "snapshot") await snapshot(Number(card.dataset.camera));
      if (button.dataset.action === "calibrate") await openCalibration(Number(card.dataset.camera));
    } catch (error) { showMessage(error.message); }
    finally {
      if (button.dataset.action === "save") markDirty(card);
      else button.disabled = false;
    }
  });

  const markFieldChange = (event) => {
    const field = event.target.closest("[data-field]");
    if (field) markDirty(field.closest("[data-camera]"));
  };
  root.addEventListener("input", markFieldChange);
  root.addEventListener("change", markFieldChange);

  document.getElementById("vision-refresh").addEventListener("click", () => load(true));
  document.getElementById("vision-calibration-close").addEventListener("click", () => calibrationPanel.classList.add("d-none"));
  document.getElementById("vision-scale").addEventListener("input", applyScaleRotation);
  document.getElementById("vision-rotate").addEventListener("input", applyScaleRotation);
  document.getElementById("vision-tolerance").addEventListener("input", () => setCalibrationDirty(true));
  document.getElementById("vision-distortion-k1").addEventListener("input", (event) => { calibration.distortion_k1 = Number(event.target.value) / 100; setCalibrationDirty(true); });
  document.getElementById("vision-distortion-k2").addEventListener("input", (event) => { calibration.distortion_k2 = Number(event.target.value) / 100; setCalibrationDirty(true); });
  document.getElementById("vision-opacity").addEventListener("input", (event) => { calibration.opacity = Number(event.target.value) / 100; setCalibrationDirty(true); overlay.style.opacity = calibration.opacity; });
  document.getElementById("vision-zoom").addEventListener("input", (event) => { stage.style.width = `${event.target.value}%`; });
  overlay.addEventListener("click", (event) => testPoint(event).catch((error) => showMessage(error.message)));
  document.getElementById("vision-calibration-reset").addEventListener("click", () => {
    calibration = structuredClone(defaultCalibration);
    setCalibrationDirty(true);
    document.getElementById("vision-opacity").value = 72;
    document.getElementById("vision-tolerance").value = 1;
    resetTransformControls(); renderOverlay();
  });
  document.getElementById("vision-calibration-four-wire-points").addEventListener("click", () => { try { useWireAnchors(fourWireAnchors); } catch (error) { showMessage(error.message); } });
  document.getElementById("vision-calibration-wire-points").addEventListener("click", () => { try { useWireAnchors(wireAnchors); } catch (error) { showMessage(error.message); } });
  document.getElementById("vision-calibration-load").addEventListener("click", () => openCalibration(activeCamera).catch((error) => showMessage(error.message)));
  document.getElementById("vision-calibration-save").addEventListener("click", () => saveCalibration().catch((error) => showMessage(error.message)));
  document.getElementById("vision-calibration-preview").addEventListener("click", () => { try { showRectifiedPreview(); } catch (error) { showMessage(error.message); } });

  document.getElementById("vision-detection-start").addEventListener("click", async () => {
    try { await updateDetectionSettings(); await detectionAction("start"); } catch (error) { showMessage(error.message); }
  });
  document.getElementById("vision-detection-stop").addEventListener("click", () => detectionAction("stop").catch((error) => showMessage(error.message)));
  document.getElementById("vision-detection-reset").addEventListener("click", () => detectionAction("reset").catch((error) => showMessage(error.message)));
  document.getElementById("vision-detection-latest").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-detection-decision]");
    if (!button) return;
    try {
      const current = (await api("detection")).latest;
      if (current) {
        const response = await api(`detection/events/${current.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: button.dataset.detectionDecision }) });
        renderDetection({ running: true, latest: response.event });
      }
    } catch (error) { showMessage(error.message); }
  });
  ["vision-detection-sensitivity", "vision-detection-stabilization", "vision-detection-debug", "vision-detection-record"].forEach((id) => {
    document.getElementById(id).addEventListener("change", () => {
      updateDetectionSettings().then(() => loadDetection()).catch((error) => showMessage(error.message));
    });
  });

  load(true);
  loadDetection();
  pollTimer = setInterval(() => load(false), 3000);
  detectionPollTimer = setInterval(loadDetection, 3000);
  connectDetectionSocket();
  window.addEventListener("beforeunload", () => {
    clearInterval(pollTimer);
    if (detectionPollTimer) clearInterval(detectionPollTimer);
    if (detectionReconnectTimer) clearTimeout(detectionReconnectTimer);
    detectionSocket?.close();
  });
})();
