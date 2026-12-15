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

/* Vision 2 page: camera selection, board crop editor, live detection overlay and recognised throws.
   All URLs are relative so the page also works behind a path prefix.  Overlay coordinates from the
   service are fractions (0..1) of the full camera frame. */
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const stage = $("stage");
  const canvas = $("overlay");
  const ctx = canvas.getContext("2d");
  const preview = $("preview");

  const app = {
    status: null,
    overlay: { darts: [], calibration: { ok: false, points: [], overlay: null } },
    roi: { cx: 0.5, cy: 0.5, size: 1 },
    frame: { width: 16, height: 9 },
    adjusting: false,
    drag: null,
    previewOn: false,
    throws: [],
    history: [],
    camerasLoaded: false,
  };

  /** Call the JSON API; resolves with the parsed body and rejects with a readable Error. */
  async function api(path, options = {}) {
    const init = { method: options.method || "GET", headers: {} };
    if (options.body !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }
    const response = await fetch("api/" + path, init);
    if (!response.ok) {
      let detail = response.statusText;
      try { detail = (await response.json()).detail || detail; } catch (_) { /* keep status text */ }
      throw new Error(detail);
    }
    return response.json();
  }

  function showNotice(text, kind) {
    const notice = $("notice");
    notice.hidden = !text;
    notice.textContent = text || "";
    notice.dataset.kind = kind || "warn";
  }

  // ---- status, chips and controls ------------------------------------------------------------

  function fillSelect(select, items, selected) {
    const current = select.value;
    select.replaceChildren(...items.map((item) => {
      const option = document.createElement("option");
      option.value = item.value;
      option.textContent = item.label;
      return option;
    }));
    select.value = selected !== undefined && items.some((i) => i.value === selected) ? selected : current;
  }

  async function loadCameras() {
    const data = await api("cameras");
    const selected = app.status && app.status.camera.id;
    const items = data.cameras.map((c) => ({ value: c.id, label: c.name }));
    if (selected && !items.some((i) => i.value === selected)) items.unshift({ value: selected, label: "Not connected" });
    if (!items.length) items.push({ value: "", label: "No camera found" });
    fillSelect($("camera"), items, selected || items[0].value);
    fillSelect($("resolution"), data.resolutions.map((r) => ({ value: r.width + "x" + r.height, label: r.width + " × " + r.height })),
      app.status ? app.status.camera.requested_width + "x" + app.status.camera.requested_height : "1280x720");
    $("btn-start").disabled = !$("camera").value;
    app.camerasLoaded = true;
  }

  function applyStatus(status) {
    app.status = status;
    const camera = status.camera;
    const chip = $("chip-camera");
    const labels = { running: "Camera " + camera.fps + " fps", starting: "Camera starting…", error: "Camera error", stopped: "Camera off" };
    chip.textContent = labels[camera.status] || camera.status;
    chip.dataset.state = { running: "ok", starting: "warn", error: "bad" }[camera.status] || "off";
    const modelChip = $("chip-model");
    modelChip.textContent = status.model.error ? "Model missing" : "Model " + status.model.name.replace("deepdarts_", "");
    modelChip.dataset.state = status.model.error ? "bad" : "ok";

    if (status.model.error) showNotice(status.model.error, "bad");
    else if (camera.status === "error") showNotice(camera.message, "bad");
    else showNotice("");

    if (camera.width && camera.height) app.frame = { width: camera.width, height: camera.height };
    stage.style.aspectRatio = app.frame.width + " / " + app.frame.height;
    stage.style.setProperty("--ar", String(app.frame.width / app.frame.height));
    setPreview(camera.status === "running");
    $("stage-empty").textContent = { stopped: "Select a camera to start", starting: "Starting camera…", error: "Camera not available" }[camera.status] || "";

    if (!app.drag) {
      app.roi = { cx: status.roi.cx, cy: status.roi.cy, size: status.roi.size };
      syncCropControls();
    }
    fillSelect($("model"), status.model.available.length
      ? status.model.available.map((m) => ({ value: m, label: m.replace(/^deepdarts_/, "DeepDarts ").replace(/ d(\d)$/, " D$1") }))
      : [{ value: "", label: "No model found" }], status.model.name);
    if (document.activeElement !== $("rate")) {
      $("rate").value = Math.round(status.inference.max_fps);
      $("rate-out").textContent = $("rate").value + " / s";
    }
    $("stats").textContent = camera.status === "running"
      ? camera.width + "×" + camera.height + " · analysing " + status.inference.fps + " / s · " + status.inference.ms + " ms per image"
      : "–";
    $("round").textContent = "Round " + status.round;
    $("btn-stop").disabled = camera.status === "stopped";
    draw();
  }

  function setPreview(running) {
    if (running === app.previewOn) return;
    app.previewOn = running;
    preview.hidden = !running;
    $("stage-empty").hidden = running;
    if (running) preview.src = "api/preview.mjpg?t=" + Date.now();
    else preview.removeAttribute("src");
  }

  preview.addEventListener("error", () => {
    // The stream ended (service restart, camera change): reconnect shortly if the camera still runs.
    if (!app.previewOn) return;
    app.previewOn = false;
    setTimeout(() => app.status && setPreview(app.status.camera.status === "running"), 1500);
  });

  function syncCropControls() {
    const percent = Math.round(app.roi.size * 100);
    if (document.activeElement !== $("crop-size")) $("crop-size").value = percent;
    $("crop-size-out").textContent = percent + "%";
  }

  async function refreshStatus() {
    try {
      const status = await api("status");
      if (!app.camerasLoaded) await loadCameras();
      applyStatus(status);
    } catch (error) {
      const off = /^Vision 2 is off/.test(error.message);
      $("chip-camera").textContent = off ? "Vision 2 is off" : "Service offline";
      $("chip-camera").dataset.state = off ? "off" : "bad";
      if (off) showNotice(error.message, "warn");
    }
  }

  // ---- throws ---------------------------------------------------------------------------------

  function renderDarts() {
    const slots = [];
    for (let i = 0; i < 3; i += 1) {
      const throwItem = app.throws[i];
      const li = document.createElement("li");
      li.className = "v2-dart" + (throwItem ? "" : " is-empty") + (throwItem && throwItem.fresh ? " is-new" : "");
      const title = document.createElement("small");
      title.textContent = "Dart " + (i + 1);
      const label = document.createElement("strong");
      label.textContent = throwItem ? throwItem.label : "–";
      const points = document.createElement("span");
      points.textContent = throwItem ? throwItem.score + " pts" : "\u00a0";
      li.append(title, label, points);
      slots.push(li);
      if (throwItem) throwItem.fresh = false;
    }
    $("darts").replaceChildren(...slots);
    $("total").textContent = app.throws.reduce((sum, t) => sum + t.score, 0);
  }

  function renderHistory() {
    const list = $("history");
    if (!app.history.length) {
      list.innerHTML = '<li class="v2-muted">No throws yet</li>';
      return;
    }
    list.replaceChildren(...app.history.map((entry) => {
      const li = document.createElement("li");
      const left = document.createElement("span");
      const right = document.createElement("span");
      left.textContent = entry.text;
      right.textContent = entry.time;
      right.className = "v2-muted";
      li.append(left, right);
      return li;
    }));
  }

  function pushHistory(text, time) {
    app.history.unshift({ text, time: new Date(time * 1000).toLocaleTimeString() });
    app.history.length = Math.min(app.history.length, 40);
    renderHistory();
  }

  function onThrow(event, fresh) {
    if (app.throws.some((t) => t.seq === event.seq)) return;
    app.throws.push({ seq: event.seq, label: event.label, score: event.score, fresh });
    if (fresh) pushHistory("Round " + event.round + " · dart " + event.dart + ": " + event.label + " (" + event.score + ")", event.time);
    renderDarts();
  }

  function onRoundCleared(event) {
    app.throws = [];
    pushHistory("Round " + event.round + " finished (" + event.reason.replace(/_/g, " ") + ")", event.time);
    renderDarts();
  }

  async function resyncThrows() {
    try {
      const data = await api("throws");
      app.throws = [];
      data.throws.forEach((t) => onThrow(t, false));
      if (!app.history.length) {
        // First load: show what already happened, newest first.
        data.events.forEach((event) => {
          if (event.type === "throw") pushHistory("Round " + event.round + " · dart " + event.dart + ": " + event.label + " (" + event.score + ")", event.time);
          else if (event.type === "round_cleared") pushHistory("Round " + event.round + " finished (" + event.reason.replace(/_/g, " ") + ")", event.time);
        });
      }
      renderDarts();
    } catch (_) { /* the next reconnect retries */ }
  }

  function connectEvents() {
    const source = new EventSource("api/events");
    source.addEventListener("open", resyncThrows);
    source.addEventListener("state", (message) => {
      app.overlay = JSON.parse(message.data);
      if (app.overlay.frame) app.frame = app.overlay.frame;
      draw();
    });
    source.addEventListener("throw", (message) => onThrow(JSON.parse(message.data), true));
    source.addEventListener("round_cleared", (message) => onRoundCleared(JSON.parse(message.data)));
  }

  // ---- overlay drawing ------------------------------------------------------------------------

  /** Crop square in frame fractions, mirroring the service's clamping. */
  function roiRect(roi) {
    const { width, height } = app.frame;
    const side = Math.max(8, roi.size * Math.min(width, height));
    const x0 = Math.min(Math.max(roi.cx * width - side / 2, 0), width - side);
    const y0 = Math.min(Math.max(roi.cy * height - side / 2, 0), height - side);
    return { x: x0 / width, y: y0 / height, w: side / width, h: side / height };
  }

  function resizeCanvas() {
    const rect = stage.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(rect.width * ratio);
    const height = Math.round(rect.height * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    return { width: rect.width, height: rect.height, ratio };
  }

  function polyline(points, W, H, close) {
    ctx.beginPath();
    points.forEach((p, i) => (i ? ctx.lineTo(p[0] * W, p[1] * H) : ctx.moveTo(p[0] * W, p[1] * H)));
    if (close) ctx.closePath();
    ctx.stroke();
  }

  function chip(text, x, y, color) {
    ctx.font = "600 13px system-ui, sans-serif";
    const width = ctx.measureText(text).width + 12;
    ctx.fillStyle = "rgba(14,17,22,0.85)";
    ctx.fillRect(x, y - 11, width, 22);
    ctx.fillStyle = color;
    ctx.fillText(text, x + 6, y + 4);
  }

  function draw() {
    const { width: W, height: H, ratio } = resizeCanvas();
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (!app.previewOn) return;

    const crop = roiRect(app.roi);
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.rect(crop.x * W, crop.y * H, crop.w * W, crop.h * H);
    ctx.fill("evenodd");
    ctx.lineWidth = app.adjusting ? 3 : 2;
    ctx.strokeStyle = "#4c9aff";
    ctx.setLineDash(app.adjusting ? [] : [8, 6]);
    ctx.strokeRect(crop.x * W, crop.y * H, crop.w * W, crop.h * H);
    ctx.setLineDash([]);
    if (app.adjusting) {
      ctx.fillStyle = "#4c9aff";
      ctx.beginPath();
      ctx.arc((crop.x + crop.w) * W, (crop.y + crop.h) * H, 11, 0, Math.PI * 2);
      ctx.fill();
    }

    const calibration = app.overlay.calibration || {};
    if (calibration.overlay) {
      ctx.lineWidth = 1;
      ctx.strokeStyle = "rgba(255,255,255,0.25)";
      calibration.overlay.spokes.forEach((spoke) => polyline(spoke, W, H, false));
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "rgba(255,255,255,0.85)";
      polyline(calibration.overlay.rings.double, W, H, true);
      ctx.strokeStyle = "rgba(255,255,255,0.6)";
      polyline(calibration.overlay.rings.treble, W, H, true);
      polyline(calibration.overlay.rings.outer_bull, W, H, true);
    }
    (calibration.points || []).forEach((point, i) => {
      if (!point) return;
      ctx.lineWidth = 2;
      ctx.strokeStyle = i === calibration.estimated ? "#ffb74d" : "#3ddc84";
      ctx.beginPath();
      ctx.arc(point[0] * W, point[1] * H, 6, 0, Math.PI * 2);
      ctx.stroke();
    });
    (app.overlay.darts || []).forEach((dart) => {
      const x = dart.x * W;
      const y = dart.y * H;
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#4dd0ff";
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.moveTo(x - 12, y);
      ctx.lineTo(x + 12, y);
      ctx.moveTo(x, y - 12);
      ctx.lineTo(x, y + 12);
      ctx.stroke();
      if (dart.label) chip(dart.label, x + 12, y - 14, "#4dd0ff");
    });
    if (!calibration.ok && app.status && app.status.camera.status === "running") {
      chip("Board not found – adjust the crop", crop.x * W + 10, crop.y * H + 20, "#ffb74d");
    }
  }

  window.addEventListener("resize", draw);

  // ---- crop editing ---------------------------------------------------------------------------

  function saveRoi() {
    api("roi", { method: "PUT", body: app.roi }).catch((error) => showNotice(error.message, "bad"));
  }

  function pointerPosition(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top, W: rect.width, H: rect.height };
  }

  canvas.addEventListener("pointerdown", (event) => {
    if (!app.adjusting) return;
    const p = pointerPosition(event);
    const crop = roiRect(app.roi);
    const handle = Math.hypot(p.x - (crop.x + crop.w) * p.W, p.y - (crop.y + crop.h) * p.H) < 22;
    const inside = p.x >= crop.x * p.W && p.x <= (crop.x + crop.w) * p.W && p.y >= crop.y * p.H && p.y <= (crop.y + crop.h) * p.H;
    if (!handle && !inside) return;
    app.drag = { mode: handle ? "resize" : "move", last: p, crop };
    canvas.setPointerCapture(event.pointerId);
    event.preventDefault();
  });

  canvas.addEventListener("pointermove", (event) => {
    if (!app.drag) return;
    const p = pointerPosition(event);
    const { width, height } = app.frame;
    if (app.drag.mode === "move") {
      app.roi.cx = Math.min(Math.max(app.roi.cx + (p.x - app.drag.last.x) / p.W, 0), 1);
      app.roi.cy = Math.min(Math.max(app.roi.cy + (p.y - app.drag.last.y) / p.H, 0), 1);
    } else {
      // Keep the centre fixed; the corner handle follows the pointer.
      const half = Math.max(Math.abs(p.x - app.roi.cx * p.W), Math.abs(p.y - app.roi.cy * p.H));
      app.roi.size = Math.min(Math.max((2 * half) / p.W * width / Math.min(width, height), 0.1), 1);
    }
    app.drag.last = p;
    syncCropControls();
    draw();
  });

  const endDrag = () => {
    if (!app.drag) return;
    app.drag = null;
    saveRoi();
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);

  $("btn-adjust").addEventListener("click", () => {
    app.adjusting = !app.adjusting;
    stage.classList.toggle("is-adjusting", app.adjusting);
    $("btn-adjust").setAttribute("aria-pressed", String(app.adjusting));
    draw();
  });

  $("crop-size").addEventListener("input", (event) => {
    app.roi.size = Number(event.target.value) / 100;
    $("crop-size-out").textContent = event.target.value + "%";
    draw();
  });
  $("crop-size").addEventListener("change", saveRoi);
  $("btn-fit").addEventListener("click", () => {
    app.roi = { cx: 0.5, cy: 0.5, size: 1 };
    syncCropControls();
    draw();
    saveRoi();
  });

  // ---- camera / detection controls ------------------------------------------------------------

  $("btn-refresh").addEventListener("click", () => loadCameras().catch((error) => showNotice(error.message, "bad")));
  $("camera").addEventListener("change", () => { $("btn-start").disabled = !$("camera").value; });

  $("btn-start").addEventListener("click", async () => {
    const [width, height] = $("resolution").value.split("x").map(Number);
    try {
      applyStatus(await api("camera", { method: "POST", body: { id: $("camera").value, width, height } }));
    } catch (error) {
      showNotice(error.message, "bad");
    }
  });

  $("btn-stop").addEventListener("click", async () => {
    try { applyStatus(await api("camera", { method: "DELETE" })); } catch (error) { showNotice(error.message, "bad"); }
  });

  $("model").addEventListener("change", async (event) => {
    try { applyStatus(await api("model", { method: "PUT", body: { name: event.target.value } })); } catch (error) { showNotice(error.message, "bad"); }
  });

  $("rate").addEventListener("input", (event) => { $("rate-out").textContent = event.target.value + " / s"; });
  $("rate").addEventListener("change", async (event) => {
    try { applyStatus(await api("rate", { method: "PUT", body: { max_fps: Number(event.target.value) } })); } catch (error) { showNotice(error.message, "bad"); }
  });

  $("btn-reset").addEventListener("click", async () => {
    try { await api("round/reset", { method: "POST" }); } catch (error) { showNotice(error.message, "bad"); }
  });

  // ---- start ----------------------------------------------------------------------------------

  (function initBackLink() {
    const target = new URLSearchParams(location.search).get("back");
    if (!target) return;
    try {
      const url = new URL(target);
      if (url.protocol === "http:" || url.protocol === "https:") {
        const link = $("back-link");
        link.href = url.href;
        link.hidden = false;
      }
    } catch (_) { /* ignore malformed addresses */ }
  })();

  renderDarts();
  refreshStatus();
  setInterval(refreshStatus, 2000);
  connectEvents();
})();
