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

/** Capture webcam frames, submit them to DeepDarts and display independent test rounds. */
import {cameraSetup, browserSetup} from "./camera-setup.js";
import {RoundTracker} from "./round.js";
import {createCaptureEditor} from "./capture.js";

// Only link to the scorer on the current origin, regardless of the incoming query.
if (location.pathname.startsWith("/vision3/")) {
  const back = document.createElement("a");
  back.href = "/settings.html#vision";
  back.textContent = "Vision settings";
  document.querySelector(".vision-nav").append(back);
}

const byId = id => document.getElementById(id);
const camera = byId("camera");
const setupPage = new URLSearchParams(location.search).has("setup");
if (setupPage) {
  document.title = "Vision 3 | Camera setup";
  document.querySelector(".vision-nav [aria-current]").removeAttribute("aria-current");
  document.querySelector(".setup-link").setAttribute("aria-current", "page");
} else if (location.pathname.startsWith("/vision3/")) {
  // Avoid briefly showing camera start controls while waiting for the worker.
  document.querySelector(".camera-controls").hidden = true;
  document.querySelector(".framing-controls").hidden = true;
}
const autoCamera = byId("auto-camera");
const modelSelect = byId("model-select");
const cameraButton = byId("camera-toggle");
const video = byId("video");
const overlay = byId("overlay");
const overlayContext = overlay.getContext("2d");
const calibrationToggle = byId("show-calibration");
const soundButton = byId("sound");
const stage = byId("stage");
const viewport = byId("viewport");
const digitalZoom = byId("digital-zoom");
const emptyButton = byId("empty-board");
const newDartsButton = byId("new-darts");
const capturePhotoButton = byId("capture-photo");
const captureStatus = byId("capture-status");
const captureEditor = createCaptureEditor(saved => {
  setText(captureStatus, "Photo and labels saved · " + saved.id);
  captureStatus.hidden = false;
});
const cropToggle = byId("manual-crop");
const cropBox = byId("crop-box");
const cropZoom = byId("crop-zoom");
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const slots = [...document.querySelectorAll(".throw")].map(row => ({
  row,
  segment: row.querySelector("[data-segment]"),
  score: row.querySelector("[data-score]"),
}));
const capture = document.createElement("canvas");
const captureContext = capture.getContext("2d");
const motion = document.createElement("canvas");
motion.width = 32;
motion.height = 24;
const motionContext = motion.getContext("2d", {willReadFrequently: true});
const referenceCanvas = document.createElement("canvas");
const referenceContext = referenceCanvas.getContext("2d", {willReadFrequently: true});

const serverPreview = byId("server-preview");
const applyCrop = byId("apply-crop");
const manualCalibration = byId("manual-calibration");
let serverCamera = false;
let landmarks = null;
const landmarkNames = ["5/20", "17/3", "8/11", "13/6"];
const cameraWidth = () => serverCamera ? serverPreview.naturalWidth : video.videoWidth;
const cameraHeight = () => serverCamera ? serverPreview.naturalHeight : video.videoHeight;
let stream = null;
let updateBrowserSetup;
let session = 0;
let request = null;
let detectionRevision = 0;
let cropCenter = [0.5, 0.5];
let cropDrag = null;
const modelOptions = new Map();
const testedModels = new Set();
let tracker = new RoundTracker();
let overlayResult = null;
let signature = null;
let soundOn = true;
let audio = null;
let audioOutput = null;
let lastMotionCheck = 0;
let reference = null;
let latestAnchors = null;

function setText(element, value) {
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

function showNotice(message = "") {
  setText(byId("notice"), message);
  byId("notice").hidden = !message;
}

function boardStatus(state, title, detail) {
  byId("board-state").dataset.state = state;
  setText(byId("board-label"), title);
  setText(byId("board-detail"), detail);
}

function segmentName(label) {
  if (label === "0") return "Outside scoring area";
  if (label === "DB") return "Double bull";
  if (label === "B") return "Outer bull";
  if (label.startsWith("T")) return `Triple ${label.slice(1)}`;
  if (label.startsWith("D")) return `Double ${label.slice(1)}`;
  return `Single ${label}`;
}

function renderScores() {
  for (const [index, slot] of slots.entries()) {
    const dart = tracker.darts[index];
    slot.row.classList.toggle("recorded", Boolean(dart));
    setText(slot.score, dart?.score ?? "—");
    setText(slot.segment, dart ? segmentName(dart.label) : "Awaiting dart");
  }
  setText(byId("throw-count"), `${tracker.darts.length} / 3 darts`);
  setText(byId("total-score"), tracker.darts.reduce((total, dart) => total + dart.score, 0));
  const lastRound = byId("last-round");
  lastRound.hidden = tracker.lastTotal === null;
  if (!lastRound.hidden) setText(lastRound, `Last round ${tracker.lastTotal}`);
}

async function unlockSound() {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!soundOn || !AudioContext) return;
  try {
    if (!audio) {
      audio = new AudioContext();
      audioOutput = audio.createGain();
      audioOutput.connect(audio.destination);
    }
    audioOutput.gain.value = 1;
    await audio.resume();
  } catch {
    // Audio can be unlocked on the next button press if the browser blocks it.
  }
}

function playCue(notes, offset = 0) {
  if (!soundOn || audio?.state !== "running") return;
  for (const [index, frequency] of notes.entries()) {
    const start = audio.currentTime + 0.015 + offset + index * 0.09;
    const oscillator = audio.createOscillator();
    const volume = audio.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = frequency;
    volume.gain.setValueAtTime(0.001, start);
    volume.gain.exponentialRampToValueAtTime(0.14, start + 0.015);
    volume.gain.exponentialRampToValueAtTime(0.001, start + 0.15);
    oscillator.connect(volume);
    volume.connect(audioOutput);
    oscillator.start(start);
    oscillator.stop(start + 0.155);
    oscillator.onended = () => {
      oscillator.disconnect();
      volume.disconnect();
    };
  }
}

/** Fit either the full source or the saved detector view without stretching a square crop. */
function previewLayout(bounds, view) {
  const scale = Math.min(bounds.width / view.width, bounds.height / view.height);
  const width = view.width * scale;
  const height = view.height * scale;
  return {scale, width, height, left: (bounds.width - width) / 2, top: (bounds.height - height) / 2};
}

function cropRect() {
  const width = cameraWidth();
  const height = cameraHeight();
  const size = Math.round(Math.min(width, height) / Number(cropZoom.value));
  const x = clamp(Math.round(cropCenter[0] * width - size / 2), 0, width - size);
  const y = clamp(Math.round(cropCenter[1] * height - size / 2), 0, height - size);
  return {x, y, size};
}

function zoomRect() {
  const zoom = Number(digitalZoom.value);
  const width = Math.round(cameraWidth() / zoom);
  const height = Math.round(cameraHeight() / zoom);
  return {
    x: Math.floor((cameraWidth() - width) / 2),
    y: Math.floor((cameraHeight() - height) / 2),
    width, height,
  };
}

/** A manual square takes precedence over centered digital zoom for inference. */
function cameraView() {
  if (!cropToggle.checked) return zoomRect();
  const crop = cropRect();
  return {...crop, width: crop.size, height: crop.size};
}

function openCapture() {
  if (captureEditor.isOpen || (serverCamera ? !serverPreview.naturalWidth : !stream || video.readyState < 2)) return;
  const view = cameraView();
  const photo = document.createElement("canvas");
  photo.width = view.width;
  photo.height = view.height;
  photo.getContext("2d").drawImage(
    serverCamera ? serverPreview : video, view.x, view.y, view.width, view.height, 0, 0, view.width, view.height,
  );
  const suggested = overlayResult?.board?.anchors?.map(([nx, ny]) => {
    const x = (nx * cameraWidth() - view.x) / view.width;
    const y = (ny * cameraHeight() - view.y) / view.height;
    return x > 0 && x < 1 && y > 0 && y < 1 ? [x, y] : null;
  });
  detectionRevision++;
  request?.abort();
  captureEditor.open(photo, suggested);
}

/** Keep the editor movable in source coordinates while Live throw displays the final crop. */
function layoutViewport() {
  if (!cameraWidth() || !cameraHeight()) return null;
  const view = serverCamera && !setupPage ? cameraView() : zoomRect();
  const layout = previewLayout({width: stage.clientWidth, height: stage.clientHeight}, view);
  const scaleX = layout.width / view.width;
  const scaleY = layout.height / view.height;
  Object.assign(viewport.style, {
    left: `${layout.left}px`, top: `${layout.top}px`,
    width: `${layout.width}px`, height: `${layout.height}px`,
  });
  Object.assign((serverCamera ? serverPreview : video).style, {
    left: `${-view.x * scaleX}px`, top: `${-view.y * scaleY}px`,
    width: `${cameraWidth() * scaleX}px`, height: `${cameraHeight() * scaleY}px`,
  });
  return {
    ...layout, scale: scaleX, left: -view.x * scaleX, top: -view.y * scaleY,
    width: cameraWidth() * scaleX, height: cameraHeight() * scaleY,
  };
}

/** Show drag handles only on an editable preview. */
function drawCrop(layout) {
  const visible = Boolean(layout && (serverCamera ? setupPage && !serverPreview.hidden : stream && !video.hidden) && cropToggle.checked && !landmarks);
  cropBox.hidden = !visible;
  if (!visible) return;
  const {x, y, size} = cropRect();
  cropBox.style.left = `${layout.left + x * layout.scale}px`;
  cropBox.style.top = `${layout.top + y * layout.scale}px`;
  cropBox.style.width = cropBox.style.height = `${size * layout.scale}px`;
}

function invalidateFraming() {
  if (serverCamera) { drawOverlay(); return; }
  detectionRevision++;
  request?.abort();
  overlayResult = null;
  signature = null;
  tracker.update({board: null, darts: []}, performance.now());
  if (stream) {
    boardStatus("searching", "Finding board", cropToggle.checked
      ? "Fit the whole double ring inside the crop." : "Keep the whole double ring in view.");
  }
  drawOverlay();
}

function moveCrop(x, y) {
  if (!cameraWidth() || !cameraHeight()) return;
  const {size} = cropRect();
  const halfX = size / (2 * cameraWidth());
  const halfY = size / (2 * cameraHeight());
  cropCenter = [clamp(x, halfX, 1 - halfX), clamp(y, halfY, 1 - halfY)];
  invalidateFraming();
}

function drawOverlay() {
  const layout = layoutViewport();
  const bounds = overlay.getBoundingClientRect();
  const pixelRatio = window.devicePixelRatio || 1;
  const width = Math.round(bounds.width * pixelRatio);
  const height = Math.round(bounds.height * pixelRatio);
  if (overlay.width !== width || overlay.height !== height) {
    overlay.width = width;
    overlay.height = height;
  }
  const ctx = overlayContext;
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  ctx.clearRect(0, 0, bounds.width, bounds.height);
  drawCrop(layout);
  if (!layout) return;

  // Events stay in normalized camera coordinates. Project the overlay only for corrected video.
  const toScreen = (x, y) => {
    if (projection) {
      const [u, v, depth] = projection.map(row => row[0] * x + row[1] * y + row[2]);
      x = u / depth;
      y = v / depth;
    }
    return [layout.left + x * layout.width, layout.top + y * layout.height];
  };
  if (landmarks) {
    ctx.fillStyle = "#d5f780";
    for (const point of landmarks) {
      const [x, y] = toScreen(...point);
      ctx.fillRect(x - 4, y - 4, 8, 8);
    }
    return;
  }
  if (!overlayResult) return;
  if (calibrationToggle.checked && overlayResult.board) {
    const {anchors, ring} = overlayResult.board;
    ctx.beginPath();
    for (const [index, [x, y]] of ring.entries()) {
      const [px, py] = toScreen(x, y);
      if (index === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.setLineDash([5, 5]);
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#0e1e1b";
    ctx.stroke();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = "#90e2d1";
    ctx.stroke();
    ctx.setLineDash([]);
    for (const point of anchors) {
      const [x, y] = toScreen(...point);
      ctx.fillStyle = "#90e2d1";
      ctx.strokeStyle = "#162421";
      ctx.lineWidth = 2;
      ctx.fillRect(x - 3.5, y - 3.5, 7, 7);
      ctx.strokeRect(x - 3.5, y - 3.5, 7, 7);
    }
  }

  for (const dart of overlayResult.darts) {
    const [x, y] = toScreen(dart.x, dart.y);
    const color = "#d5f780";
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, Math.PI * 2);
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#131a11";
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 2, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();

    const tracked = tracker.darts[dart.slot];
    const label = tracked ? `${dart.slot + 1} · ${tracked.label === "0" ? "Miss" : tracked.label}` : "Tip";
    ctx.font = "600 12px system-ui";
    const labelWidth = Math.ceil(ctx.measureText(label).width) + 12;
    const labelX = x + labelWidth + 12 > bounds.width ? x - labelWidth - 10 : x + 10;
    const labelY = Math.max(2, y - 22);
    ctx.fillStyle = "#172018";
    ctx.fillRect(labelX, labelY, labelWidth, 20);
    ctx.fillStyle = color;
    ctx.fillText(label, labelX + 6, labelY + 14);
  }
}

function referenceFrame() {
  const width = Math.min(640, video.videoWidth);
  const height = Math.round(width * video.videoHeight / video.videoWidth);
  if (referenceCanvas.width !== width || referenceCanvas.height !== height) {
    referenceCanvas.width = width;
    referenceCanvas.height = height;
  }
  referenceContext.drawImage(video, 0, 0, width, height);
  return referenceContext.getImageData(0, 0, width, height);
}

function looksUnchanged(baseline, frame, dart) {
  if (baseline.width !== frame.width || baseline.height !== frame.height) return false;
  const x = Math.round(dart.x * frame.width);
  const y = Math.round(dart.y * frame.height);
  const radius = Math.max(4, Math.round(frame.width * 0.012));
  let changed = 0;
  let samples = 0;
  for (let row = Math.max(0, y - radius); row < Math.min(frame.height, y + radius + 1); row++) {
    for (let col = Math.max(0, x - radius); col < Math.min(frame.width, x + radius + 1); col++) {
      const offset = (row * frame.width + col) * 4;
      const delta = Math.abs(baseline.data[offset] - frame.data[offset])
        + Math.abs(baseline.data[offset + 1] - frame.data[offset + 1])
        + Math.abs(baseline.data[offset + 2] - frame.data[offset + 2]);
      if (delta > 60) changed++;
      samples++;
    }
  }
  return samples > 0 && changed / samples < 0.07;
}

function showRoundFeedback(message) {
  const element = byId("round-feedback");
  setText(element, message);
  element.hidden = !message;
}

function resetRound(empty) {
  if (!stream || video.readyState < 2) return;
  detectionRevision++;
  request?.abort();
  reference = {frame: referenceFrame(), anchors: latestAnchors};
  tracker.reset();
  overlayResult = null;
  if (latestAnchors) {
    boardStatus("empty", empty ? "Board marked empty" : "Ready for new darts",
      "Waiting for a change on the board.");
  }
  renderScores();
  drawOverlay();
  showRoundFeedback(empty ? "Empty board saved. Unchanged areas will be ignored." :
    "Round reset. Darts already in view will be ignored until the image changes.");
}

function frameSignature(source) {
  motionContext.drawImage(source, 0, 0, motion.width, motion.height);
  return motionContext.getImageData(0, 0, motion.width, motion.height).data;
}

function sceneChanged(reference) {
  const current = frameSignature(video);
  let difference = 0;
  for (let i = 0; i < reference.length; i += 4) {
    difference += Math.abs(current[i + 1] - reference[i + 1]);
  }
  return difference / (motion.width * motion.height) > 15;
}

function watchMotion(activeSession, now) {
  if (activeSession !== session || !stream) return;
  if (overlayResult && now - lastMotionCheck > 85 && video.readyState >= 2) {
    lastMotionCheck = now;
    if (sceneChanged(signature)) {
      overlayResult = null;
      drawOverlay();
    }
  }
  requestAnimationFrame(time => watchMotion(activeSession, time));
}

async function refreshCameras(selected = camera.value) {
  if (serverCamera || !navigator.mediaDevices?.enumerateDevices) return;
  try {
    const cameras = (await navigator.mediaDevices.enumerateDevices()).filter(device => device.kind === "videoinput");
    camera.replaceChildren(new Option("Default camera", ""));
    const listed = new Set();
    for (const [index, device] of cameras.entries()) {
      if (!device.deviceId || listed.has(device.deviceId)) continue;
      listed.add(device.deviceId);
      camera.add(new Option(device.label || `Camera ${index + 1}`, device.deviceId));
    }
    camera.value = listed.has(selected) ? selected : "";
  } catch {
    // Starting the default camera can still prompt for permission.
  }
}

function setCameraUI(live) {
  cameraButton.classList.toggle("running", live);
  setText(byId("camera-action"), live ? "Stop camera" : "Start camera");
  const feedStatus = byId("feed-status");
  feedStatus.dataset.live = live;
  feedStatus.lastChild.nodeValue = live ? "Live" : "Camera off";
  byId("placeholder").hidden = live;
  video.hidden = !live;
  viewport.hidden = !live;
  digitalZoom.disabled = !live;
  emptyButton.disabled = newDartsButton.disabled = !live;
  capturePhotoButton.disabled = !live;
  cropToggle.disabled = !live;
  byId("crop-controls").hidden = !live || !cropToggle.checked;
  drawOverlay();
}

/** Release every webcam track and invalidate in-flight inference for this session. */
function stopCamera() {
  session++;
  cropDrag = null;
  request?.abort();
  request = null;
  for (const track of stream?.getTracks() ?? []) track.stop();
  stream = null;
  updateBrowserSetup?.(null);
  video.srcObject = null;
  overlayResult = null;
  signature = null;
  reference = null;
  latestAnchors = null;
  showRoundFeedback("");
  setCameraUI(false);
  setText(byId("feed-details"), "Calibration runs automatically");
  showNotice();
  boardStatus("idle", "Waiting for camera", "The board calibrates as soon as it’s in view.");
  drawOverlay();
}

function cameraError(error) {
  if (error.name === "NotAllowedError") return "Camera permission is blocked. Allow camera access for this page and try again.";
  if (error.name === "NotFoundError") return "No camera was found. Connect a webcam and try again.";
  if (error.name === "NotReadableError") return "The camera could not be opened. Check whether another app is using it.";
  if (error.name === "OverconstrainedError") return "The selected camera is unavailable. Try the default camera.";
  return error.message || "The camera could not be started.";
}

/** Acquire the selected browser camera only while the worker is enabled. */
async function startCamera(deviceId) {
  stopCamera();
  if (!navigator.mediaDevices?.getUserMedia) {
    showNotice("Camera access requires localhost or HTTPS in a supported browser.");
    return;
  }
  const activeSession = session;
  cameraButton.disabled = true;
  camera.disabled = true;
  setText(byId("camera-action"), "Opening…");
  try {
    const power = await fetch("./api/vision", {cache: "no-store", signal: AbortSignal.timeout(3000)});
    if (!power.ok || !(await power.json()).enabled) throw new Error("Enable Vision 3 in Vision settings first.");
    const acquired = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        ...(deviceId ? {deviceId: {exact: deviceId}} : {}),
        width: {ideal: 1920},
        height: {ideal: 1080},
      },
    });
    if (activeSession !== session) {
      acquired.getTracks().forEach(track => track.stop());
      return;
    }
    stream = acquired;
    video.srcObject = stream;
    await video.play();
    if (activeSession !== session) return;
    tracker = new RoundTracker();
    renderScores();
    setCameraUI(true);
    boardStatus("searching", "Finding board", "Keep the whole double ring in view.");
    const track = acquired.getVideoTracks()[0];
    updateBrowserSetup?.(track);
    track.addEventListener("ended", () => {
      if (activeSession === session) {
        stopCamera();
        showNotice("Camera disconnected. Select a camera and start again.");
      }
    });
    void refreshCameras(deviceId || track.getSettings().deviceId);
    void detectContinuously(activeSession);
    requestAnimationFrame(time => watchMotion(activeSession, time));
  } catch (error) {
    if (activeSession === session) {
      stopCamera();
      showNotice(cameraError(error));
    }
  } finally {
    camera.disabled = false;
    cameraButton.disabled = false;
  }
}

function renderDetection(result, frameTime) {
  const {newDarts, cleared} = tracker.update(result, frameTime);
  for (let index = 0; index < newDarts; index++) playCue([710, 990], index * 0.22);
  if (cleared) playCue([540, 365]);
  if (result.board) {
    if (result.darts.length) {
      const detail = tracker.darts.length === 3 ? "Remove all darts to begin the next round." : "Tracking dart tips in the scoring area.";
      boardStatus("calibrated", "Board calibrated", detail);
    } else if (tracker.empty) {
      boardStatus("empty", "Board empty", "Ready for the next throw.");
    } else {
      boardStatus("checking", "Checking board", "Confirming the board is clear.");
    }
  } else {
    const detail = tracker.darts.length ? "Scoring paused while the board is located." :
      cropToggle.checked ? "Fit the whole double ring inside the crop." : "Keep the whole double ring in view.";
    boardStatus("searching", "Finding board", detail);
  }
  renderScores();
}

async function detectContinuously(activeSession) {
  let region = null;
  let scan = 0;
  let previousResultTime = 0;
  let activeRevision = -1;
  while (activeSession === session && stream) {
    const model = modelSelect.value;
    if (!modelOptions.has(model) || video.readyState < 2 || cropDrag || captureEditor.isOpen) {
      await new Promise(resolve => setTimeout(resolve, 100));
      continue;
    }
    if (activeRevision !== detectionRevision) {
      activeRevision = detectionRevision;
      region = null;
      scan = 0;
      previousResultTime = 0;
    }
    const started = performance.now();
    const controller = new AbortController();
    request = controller;
    const timeout = setTimeout(() => controller.abort(), testedModels.has(model) ? 10000 : 45000);
    let wait = 100;
    try {
      const crop = cropToggle.checked;
      const view = cameraView();
      const videoWidth = video.videoWidth;
      const videoHeight = video.videoHeight;
      const sourceWidth = view.width;
      const sourceHeight = view.height;
      const ratio = Math.min(1, 1280 / Math.max(sourceWidth, sourceHeight));
      const width = Math.round(sourceWidth * ratio);
      const height = Math.round(sourceHeight * ratio);
      if (capture.width !== width || capture.height !== height) {
        capture.width = width;
        capture.height = height;
        region = null;
        scan = 0;
      }
      captureContext.drawImage(video, view.x, view.y, sourceWidth, sourceHeight, 0, 0, width, height);
      const sampledFrame = frameSignature(video);
      const comparison = reference ? referenceFrame() : null;
      const jpeg = await new Promise(resolve => capture.toBlob(resolve, "image/jpeg", 0.9));
      if (activeSession !== session) return;
      if (activeRevision !== detectionRevision) continue;
      if (!jpeg) throw new Error("Could not read the camera frame.");
      const params = new URLSearchParams({scan, model});
      if (crop) params.set("crop", "1");
      else if (region) params.set("region", region.join(","));
      const response = await fetch(`./api/detect?${params}`, {
        method: "POST",
        headers: {"Content-Type": "image/jpeg"},
        body: jpeg,
        signal: controller.signal,
      });
      const result = await response.json();
      if (activeSession !== session) return;
      if (activeRevision !== detectionRevision) continue;
      if (response.status === 409) {
        stopCamera();
        showNotice("Vision 3 is off. Enable it in Vision settings.");
        return;
      }
      if (!response.ok) throw new Error(result.error || "Model inference is unavailable.");
      testedModels.add(model);
      showNotice();
      if (sourceWidth !== videoWidth || sourceHeight !== videoHeight) {
        const x = value => (view.x + value * sourceWidth) / videoWidth;
        const y = value => (view.y + value * sourceHeight) / videoHeight;
        if (result.board) {
          result.board.anchors = result.board.anchors.map(([px, py]) => [x(px), y(py)]);
          result.board.ring = result.board.ring.map(([px, py]) => [x(px), y(py)]);
        }
        for (const dart of result.darts) {
          dart.x = x(dart.x);
          dart.y = y(dart.y);
        }
      }
      if (result.board) latestAnchors = result.board.anchors;
      if (reference && comparison) {
        if (result.board) reference.anchors ??= latestAnchors;
        const moved = result.board && latestAnchors.some(([x, y], i) => {
          const [oldX, oldY] = reference.anchors[i];
          return Math.hypot(x - oldX, y - oldY) > 0.025;
        });
        if (moved) {
          reference = null;
          showRoundFeedback("Board position changed. Confirm an empty board again if needed.");
        } else {
          result.darts = result.darts.filter(dart => !looksUnchanged(reference.frame, comparison, dart));
        }
      }
      if (result.board) {
        region = result.board.region;
        scan = 0;
      } else {
        scan++;
      }
      renderDetection(result, started);
      overlayResult = video.readyState >= 2 && !sceneChanged(sampledFrame) ? result : null;
      signature = sampledFrame;
      drawOverlay();
      const finished = performance.now();
      const rate = previousResultTime ? ` · ${(1000 / (finished - previousResultTime)).toFixed(1)} detections/s` : "";
      const dimensions = crop ? `${view.width} × ${view.height} crop` : `${videoWidth} × ${videoHeight}`;
      setText(byId("feed-details"), `${dimensions}${rate}`);
      previousResultTime = finished;
      wait = Math.max(0, 120 - (finished - started));
    } catch (error) {
      if (activeSession !== session) return;
      if (activeRevision !== detectionRevision) continue;
      overlayResult = null;
      drawOverlay();
      tracker.update({board: null, darts: []}, performance.now());
      showNotice(error.name === "AbortError" ? "Inference timed out. Retrying…" : `${error.message} Retrying…`);
      boardStatus("searching", "Detection paused", "Waiting for the local model to respond.");
      wait = 1000;
    } finally {
      clearTimeout(timeout);
      if (request === controller) request = null;
    }
    await new Promise(resolve => setTimeout(resolve, wait));
  }
}

cameraButton.addEventListener("click", () => {
  if (serverCamera) {
    void changeHostCamera();
    return;
  }
  if (stream) {
    stopCamera();
  } else {
    void unlockSound();
    void startCamera(camera.value);
  }
});
camera.addEventListener("change", () => {
  if (serverCamera) {
    updateHostButton();
    if (autoCamera.checked && camera.value !== "configured") void changeHostCamera("auto");
  } else if (stream) void startCamera(camera.value);
});
modelSelect.addEventListener("change", () => {
  detectionRevision++;
  request?.abort();
  tracker = new RoundTracker();
  overlayResult = null;
  signature = null;
  renderScores();
  drawOverlay();
  showNotice();
  if (stream) {
    const model = modelOptions.get(modelSelect.value);
    boardStatus("searching", "Switching model", `Waiting for ${model.name} to analyze the feed.`);
    setText(byId("feed-details"), "Calibration runs automatically");
  }
});
soundButton.addEventListener("click", () => {
  soundOn = !soundOn;
  soundButton.setAttribute("aria-pressed", soundOn);
  setText(byId("sound-label"), soundOn ? "Sound on" : "Sound off");
  if (soundOn) void unlockSound();
  else if (audioOutput) audioOutput.gain.value = 0;
});
calibrationToggle.addEventListener("change", drawOverlay);
video.addEventListener("resize", invalidateFraming);
cropToggle.addEventListener("change", () => {
  byId("crop-controls").hidden = !cropToggle.checked;
  invalidateFraming();
});
digitalZoom.addEventListener("input", () => {
  setText(byId("digital-zoom-value"), `${digitalZoom.value}×`);
  invalidateFraming();
});
emptyButton.addEventListener("click", async () => {
  if (!serverCamera) return resetRound(true);
  emptyButton.disabled = true;
  try {
    await updateVision("reference", {cameraId: framingCamera, corrected: correctedRevision || null});
    showNotice();
    byId("reference-status").textContent = "Waiting for a stable, clear board…";
  } catch (error) {
    showNotice(error.message);
    byId("reference-status").textContent = error.message;
  }
});
newDartsButton.addEventListener("click", () => resetRound(false));
capturePhotoButton.addEventListener("click", openCapture);
cropZoom.addEventListener("input", () => {
  setText(byId("zoom-value"), `${cropZoom.value}×`);
  moveCrop(...cropCenter);
});
byId("reset-crop").addEventListener("click", () => {
  cropZoom.value = "1";
  setText(byId("zoom-value"), "1×");
  moveCrop(0.5, 0.5);
});
cropBox.addEventListener("pointerdown", event => {
  if (event.button !== 0 || cropDrag) return;
  const {x, y, size} = cropRect();
  cropDrag = {
    id: event.pointerId, x: event.clientX, y: event.clientY,
    centerX: (x + size / 2) / cameraWidth(), centerY: (y + size / 2) / cameraHeight(),
  };
  cropBox.setPointerCapture(event.pointerId);
  invalidateFraming();
});
cropBox.addEventListener("pointermove", event => {
  if (cropDrag?.id !== event.pointerId) return;
  const layout = layoutViewport();
  moveCrop(cropDrag.centerX + (event.clientX - cropDrag.x) / layout.width,
           cropDrag.centerY + (event.clientY - cropDrag.y) / layout.height);
});
cropBox.addEventListener("lostpointercapture", event => {
  if (cropDrag?.id === event.pointerId) cropDrag = null;
});
cropBox.addEventListener("keydown", event => {
  const directions = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]};
  const direction = directions[event.key];
  if (!direction) return;
  event.preventDefault();
  const {x, y, size} = cropRect();
  moveCrop((x + size / 2) / cameraWidth() + direction[0] * 0.02,
           (y + size / 2) / cameraHeight() + direction[1] * 0.02);
});
new ResizeObserver(drawOverlay).observe(stage);
navigator.mediaDevices?.addEventListener("devicechange", () => void refreshCameras());
window.addEventListener("pagehide", stopCamera);

// The browser owns its webcam tracks. Release them if Settings disables Vision 3
// in another tab or the local service becomes unavailable.
setInterval(async () => {
  if (!stream) return;
  try {
    const response = await fetch("./api/vision", {cache: "no-store", signal: AbortSignal.timeout(3000)});
    if (response.ok && (await response.json()).enabled) return;
  } catch { /* Fail closed when the worker goes away. */ }
  stopCamera();
  showNotice("Vision 3 is off or unavailable. Check Vision settings.");
}, 1500);
void fetch("./api/model")
  .then(response => {
    if (!response.ok) throw new Error("Model unavailable");
    return response.json();
  })
  .then(({models, default: defaultModel}) => {
    modelSelect.replaceChildren();
    for (const model of models) {
      modelOptions.set(model.id, model);
      const option = new Option(model.name, model.id);
      option.title = `${model.checkpoint} · ${model.inputSize} × ${model.inputSize}`;
      modelSelect.add(option);
    }
    modelSelect.value = defaultModel;
    modelSelect.disabled = serverCamera || models.length < 2;
  })
  .catch(() => {
    modelSelect.replaceChildren(new Option("Models unavailable"));
    showNotice("Could not load the model list. Check the local server and reload this page.");
  });

async function updateVision(endpoint, payload) {
  const response = await fetch(`./api/v1/${endpoint}`, {
    method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(payload),
    signal: AbortSignal.timeout(6000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

// Shared host framing is polled alongside each frame. Ignore unchanged records during edits.
let framingCamera = null;
let framingKey = "";

/** Restore controls when the camera or its saved framing changes on either page. */
function syncFraming(frame) {
  const key = JSON.stringify([frame.cameraId, frame.region, frame.zoom]);
  if (key === framingKey) return;
  framingKey = key;
  framingCamera = frame.cameraId;
  cropToggle.checked = Boolean(frame.region);
  byId("crop-controls").hidden = !cropToggle.checked;
  cropCenter = frame.region?.slice(0, 2) ?? [0.5, 0.5];
  cropZoom.value = frame.region ? 1 / frame.region[2] : 1;
  digitalZoom.value = frame.zoom ?? 1;
  setText(byId("zoom-value"), cropZoom.value + "×");
  setText(byId("digital-zoom-value"), digitalZoom.value + "×");
}

applyCrop.addEventListener("click", async () => {
  // Keep the normalized center precise across different preview and camera resolutions.
  const region = [...cropCenter, 1 / Number(cropZoom.value)];
  applyCrop.disabled = true;
  try {
    const saved = await updateVision("framing", {region: cropToggle.checked ? region : null,
      zoom: Number(digitalZoom.value), cameraId: framingCamera});
    showNotice(saved.referenceReady ? "Framing saved." :
      "Framing saved. Clear the board, then capture a new empty reference.");
  } catch (error) {
    showNotice(error.message);
  } finally {
    applyCrop.disabled = false;
  }
});

manualCalibration.addEventListener("click", () => {
  landmarks = landmarks ? null : [];
  manualCalibration.textContent = landmarks ? "Cancel landmarks" : "Set board landmarks";
  showNotice(landmarks ? "Clear the board. Click the 5/20 wire at the outside edge of the double ring." : "");
  drawOverlay();
});
viewport.addEventListener("click", async event => {
  if (!landmarks) return;
  const layout = layoutViewport();
  if (!layout) return;
  const bounds = viewport.getBoundingClientRect();
  const point = [(event.clientX - bounds.left - layout.left) / layout.width,
                 (event.clientY - bounds.top - layout.top) / layout.height];
  if (point.some(value => value <= 0 || value >= 1)) return;
  landmarks.push(point);
  drawOverlay();
  if (landmarks.length < 4) {
    showNotice(`Click the ${landmarkNames[landmarks.length]} wire at the outside edge of the double ring.`);
    return;
  }
  const anchors = landmarks;
  landmarks = null;
  manualCalibration.textContent = "Set board landmarks";
  try {
    await updateVision("reference", {anchors, cameraId: framingCamera, corrected: null});
    showNotice("Waiting for the empty board to settle.");
  } catch (error) {
    showNotice(error.message);
  }
  drawOverlay();
});

let hostId = null;
let switching = false;

/** Display the action for the shared device, including a selection made in another tab. */
function updateHostButton() {
  autoCamera.disabled = switching || camera.value === "configured";
  const hardware = document.querySelector(".hardware-panel");
  if (hardware) hardware.inert = hostId !== null && camera.value !== hostId;
  const running = hostId !== null;
  const stop = running && camera.value === hostId;
  cameraButton.classList.toggle("running", stop);
  setText(byId("camera-action"), stop ? "Stop camera" : running ? "Switch camera" : "Start camera");
}

/** Switch the shared camera. Only an explicit X01 opt-in may also enable visit storage. */
async function changeHostCamera(policy, saveVisits = false) {
  if (switching) return;
  switching = autoCamera.disabled = cameraButton.disabled = camera.disabled = true;
  try {
    const mode = policy ?? (camera.value === hostId ? "off" : camera.value === "configured" ? "configured" : "manual");
    await updateVision("cameras", {mode, index: Number(camera.value), saveVisits});
    showNotice();
  } catch (error) {
    showNotice(error.message);
  } finally {
    switching = cameraButton.disabled = camera.disabled = false;
    updateHostButton();
  }
}

/** Refresh device names without changing the user’s selected source or opening a camera. */
async function listHostCameras(selected) {
  const list = await fetch("./api/v1/cameras", {signal: AbortSignal.timeout(9000)});
  if (!list.ok) throw new Error("Cannot list host cameras.");
  const {devices, preferred, configured} = await list.json();
  camera.replaceChildren();
  if (configured) camera.add(new Option("Startup camera", "configured"));
  for (const id of new Set([...Object.keys(devices), String(preferred), "0", "1", "2", "3"])) {
    camera.add(new Option(devices[id] ? devices[id] + " (" + id + ")" : "Camera " + id + " (manual index)", id));
  }
  camera.value = selected && [...camera.options].some(option => option.value === selected) ? selected : String(preferred);
  camera.disabled = cameraButton.disabled = false;
  updateHostButton();
}

/** A background Settings tab still has a visible document, but its frame has no layout. */
function previewHidden() {
  return document.hidden || (window.frameElement && !window.frameElement.getClientRects().length);
}

/** Compare the same camera instant on both sides. A new calibration supersedes older requests. */
function perspectiveSetup() {
  const panel = byId("perspective-panel");
  const toggle = byId("perspective");
  const hint = byId("perspective-hint");
  const pair = byId("perspective-pair");
  const refresh = byId("perspective-refresh");
  let current, revision, saving = false;
  panel.hidden = false;

  /** Fetch one matched pair on calibration or explicit refresh, never on every status poll. */
  async function compare() {
    const requested = revision;
    if (!requested) return;
    refresh.disabled = true;
    setText(hint, "Preparing comparison…");
    try {
      const response = await fetch("./api/v1/perspective?reference=" + encodeURIComponent(requested),
        {cache: "no-store", signal: AbortSignal.timeout(6000)});
      const views = await response.json();
      if (requested !== revision) return;
      if (!response.ok) throw new Error(views.error);
      for (const name of ["original", "corrected"]) {
        byId("perspective-" + name).src = "data:image/jpeg;base64," + views[name];
      }
      pair.hidden = false;
      setText(hint, "Check that the corrected double ring is round and fully visible.");
    } catch (error) {
      if (requested === revision) setText(hint, "Comparison unavailable. Refresh to try again.");
    } finally {
      if (requested === revision) refresh.disabled = false;
    }
  }

  refresh.onclick = compare;
  toggle.onchange = async () => {
    const before = current;
    saving = toggle.disabled = true;
    setText(byId("perspective-state"), "Saving…");
    try {
      await updateVision("perspective", {enabled: toggle.checked, cameraId: before.cameraId,
        reference: before.learningReference});
      showNotice();
    } catch (error) {
      toggle.checked = before.perspective;
      showNotice(error.message);
    } finally {
      saving = false;
    }
  };

  byId("perspective-history").ontoggle = async event => {
    if (!event.target.open) return;
    const results = byId("perspective-results");
    setText(results, "Checking saved visits…");
    try {
      const response = await fetch("./api/v1/camera-accuracy", {cache: "no-store", signal: AbortSignal.timeout(6000)});
      if (!response.ok) throw new Error();
      const metrics = await response.json();
      results.replaceChildren(...metrics.map(metric => {
        const row = document.createElement("div");
        const value = document.createElement("strong");
        value.textContent = metric.fields + " / " + metric.entered + " darts · " +
          metric.matches + " / " + metric.total + " visits";
        row.append("Camera " + metric.camera + (metric.corrected ? " · Corrected" : " · Original"), value);
        return row;
      }));
      if (!metrics.length) setText(results, "Play X01 to see results here.");
    } catch {
      setText(results, "Learning history is unavailable.");
    }
  };

  return frame => {
    if (saving) return;
    if (typeof frame.perspective !== "boolean") {
      setText(hint, "Restart the updated Vision 3 service to use perspective correction.");
      return;
    }
    current = frame;
    const next = frame.cameraReady && frame.perspectiveAvailable ? frame.previewReference : null;
    const active = frame.perspective && Boolean(next);
    toggle.checked = frame.perspective;
    toggle.disabled = !frame.cameraReady || frame.capturePending || (!next && !frame.perspective) ||
      switching || camera.value !== hostId;
    setText(byId("perspective-state"), active ? "On" : frame.perspective ? "Waiting" : "Off");
    setText(byId("perspective-choice"), next ?
      "Camera " + frame.cameraId + " uses the " + (active ? "corrected" : "original") + " view" : "");
    pair.firstElementChild.classList.toggle("active", !active);
    pair.lastElementChild.classList.toggle("active", active);
    if (revision !== next) {
      revision = next;
      pair.hidden = true;
      refresh.hidden = !next;
      if (next) void compare();
    }
    if (!next) setText(hint, !frame.cameraReady ? "Start a camera to compare views." :
      frame.capturePending ? "Waiting for a stable board…" : frame.learningReference ?
      "Fit the entire double ring inside the crop, then set the board landmarks again." :
      "Save your framing and capture an empty board to unlock the comparison.");
  };
}

// Use the same projection in Camera setup and Live throw, including during reference capture.
let correctedRevision = "";
let projection = null;
let previewActive = false;
let previewSequence = "";
let previewGeneration = 0;
let lastPreviewAt = 0;

/** Reject a late JPEG from the previous camera, even when both devices have the same size. */
function resetPreview() {
  previewGeneration++;
  previewSequence = "";
  lastPreviewAt = 0;
}

/** Fetch at most one full-size JPEG at a time, skipping stale frames on slow clients. */
async function previewLoop() {
  while (serverCamera) {
    if (!previewActive || previewHidden()) {
      await new Promise(resolve => setTimeout(resolve, 150));
      continue;
    }
    const start = performance.now();
    const generation = previewGeneration;
    try {
      const correction = correctedRevision ? "&corrected=" + encodeURIComponent(correctedRevision) : "";
      const response = await fetch("./api/v1/preview.jpg?after=" + previewSequence + correction,
        {cache: "no-store", signal: AbortSignal.timeout(4000)});
      if (!response.ok) throw new Error("Preview unavailable");
      if (response.status === 200) {
        const blob = await response.blob();
        if (generation !== previewGeneration) continue;
        const url = URL.createObjectURL(blob);
        try {
          const oldWidth = serverPreview.naturalWidth;
          const oldHeight = serverPreview.naturalHeight;
          serverPreview.src = url;
          await serverPreview.decode();
          if (generation !== previewGeneration) continue;
          // The sequence only avoids duplicate downloads. A proxy may omit this header.
          lastPreviewAt = performance.now();
          previewSequence = response.headers.get("X-Frame-Sequence") || "";
          if (oldWidth !== serverPreview.naturalWidth || oldHeight !== serverPreview.naturalHeight) drawOverlay();
        } finally {
          URL.revokeObjectURL(url);
        }
      }
    } catch {
      previewSequence = "";
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    await new Promise(resolve => setTimeout(resolve, Math.max(0, 50 - (performance.now() - start))));
  }
}

/** Managed pages always follow the worker. Standalone use retains browser capture. */
async function watchServerCamera() {
  let response = await fetch("./api/v1/status", {signal: AbortSignal.timeout(5000)});
  if (!response.ok) throw new Error("Cannot read Vision 3 status.");
  const initial = await response.json();
  if (!setupPage && !location.pathname.startsWith("/vision3/") && !initial.cameraConfigured) {
    camera.disabled = cameraButton.disabled = false;
    updateBrowserSetup = browserSetup(camera.closest(".camera-controls"), initial.cameraSetup.sizes, () => {
      reference = null;
      latestAnchors = null;
      invalidateFraming();
    });
    updateBrowserSetup(null);
    await refreshCameras();
    return;
  }
  serverCamera = true;
  stopCamera();
  modelSelect.disabled = true;
  byId("camera-guide").textContent =
    "Test throws with the shared camera. Match scores stay unchanged.";
  byId("reference-action").append(emptyButton);
  emptyButton.className = "button primary";
  emptyButton.textContent = "Capture empty board";
  newDartsButton.hidden = true;
  byId("round-feedback").hidden = false;
  byId("round-feedback").textContent = "Remove all darts to begin a new round.";
  let updateSetup, updatePerspective;
  document.querySelector(".model").hidden = true;
  document.querySelector(".camera-controls").hidden = !setupPage;
  document.querySelector(".framing-controls").hidden = !setupPage;
  byId("reference-panel").hidden = !setupPage;
  document.querySelector("#placeholder p").textContent = setupPage ?
    "Select a camera above to preview the board." : "Choose and start a camera in Camera setup.";
  if (setupPage) {
    document.body.classList.add("setup-page");
    document.querySelector("h1").textContent = "Camera setup";
    byId("camera-guide").textContent = "Choose one camera for Live throw, diagnostics and X01 learning.";
    document.querySelector(".round-panel").hidden = true;
    document.querySelector(".topbar").hidden = true;
    capturePhotoButton.hidden = true;
    byId("host-policy").hidden = false;
    applyCrop.hidden = manualCalibration.hidden = false;
    updatePerspective = perspectiveSetup();
    updateSetup = cameraSetup(document.querySelector(".board-panel"), "./api/v1/");
    autoCamera.onchange = () => changeHostCamera(autoCamera.checked ? "auto" : "off", autoCamera.checked);
    byId("rescan").onclick = () => listHostCameras(camera.value).catch(error => showNotice(error.message));
    void listHostCameras(initial.cameraMode === "configured" ? "configured" : String(initial.preferredCamera))
      .catch(error => showNotice(error.message));
  }
  let capturePending = false, previousPreferred = initial.preferredCamera;
  void previewLoop();
  while (true) {
    if (previewHidden()) {
      previewActive = false;
      await new Promise(resolve => setTimeout(resolve, 200));
      continue;
    }
    try {
      response = await fetch("./api/v1/preview?images=0", {signal: AbortSignal.timeout(5000)});
      if (!response.ok) throw new Error("Server camera status unavailable.");
      const frame = await response.json();
      previewActive = frame.cameraConfigured;
      if (!frame.cameraConfigured && lastPreviewAt) resetPreview();
      const current = frame.cameraMode === "configured" ? "configured" : frame.cameraId;
      if (current !== hostId || frame.preferredCamera !== previousPreferred) {
        const selected = current ?? String(frame.preferredCamera);
        if (![...camera.options].some(option => option.value === selected)) {
          camera.add(new Option("Camera " + selected, selected));
        }
        camera.value = selected;
        previousPreferred = frame.preferredCamera;
        hostId = current;
        resetPreview();
        if (!switching) showNotice();
      }
      if (setupPage && !switching) {
        autoCamera.checked = frame.cameraMode === "auto";
        setText(byId("camera-policy"), camera.value !== hostId && hostId !== null ?
          "Switch camera to edit the selected device." : autoCamera.checked ?
          !frame.saveVisits ? "Paused. Enable Save visit images in Local learning to resume." :
          frame.cameraConfigured ? "X01 game in progress. Camera running." : "Waiting for an X01 game." :
          camera.value === "configured" ? "Select a numbered device for automatic start." :
          frame.cameraConfigured ? "Shared across all tabs until stopped." : "Automatic start is off.");
        updateHostButton();
        updateSetup(frame);
        updatePerspective(frame);
      }
      const corrected = frame.cameraReady && frame.projection ? (frame.previewReference || frame.learningReference) : "";
      if (correctedRevision !== corrected) {
        correctedRevision = corrected;
        if (setupPage) {
          // A square corrected image is already framed. Never apply zoom a second time
          // or allow coordinates from it to replace the original camera calibration.
          landmarks = null;
          manualCalibration.textContent = "Set board landmarks";
          manualCalibration.hidden = Boolean(corrected);
          document.querySelector(".framing-controls").hidden = Boolean(corrected);
          setText(emptyButton, corrected ? "Capture corrected empty board" : "Capture empty board");
          setText(byId("perspective-guide"), corrected ?
            "The preview, empty board and new learning images use the corrected view. Turn correction off to edit zoom, crop or landmarks." :
            "For angled cameras, straighten the board before detection and learning.");
        }
        resetPreview();
      }
      projection = corrected ? frame.projection : null;
      syncFraming(projection ? {...frame, region: null, zoom: 1} : frame);
      // Tolerate a dropped request, but never leave a frozen preview marked live.
      const live = frame.cameraReady && lastPreviewAt > 0 && performance.now() - lastPreviewAt < 5000;
      serverPreview.hidden = viewport.hidden = !live;
      byId("placeholder").hidden = live;
      capturePhotoButton.disabled = applyCrop.disabled = cropToggle.disabled = digitalZoom.disabled = manualCalibration.disabled = !live;
      const feedStatus = byId("feed-status");
      feedStatus.dataset.live = live;
      const waiting = !frame.cameraConfigured && frame.cameraMode === "auto" && frame.saveVisits;
      const feedLabel = live ? "Live" : frame.cameraConfigured ? "Connecting" : waiting ? "Standby" : "Camera off";
      feedStatus.lastChild.nodeValue = feedLabel;
      if (setupPage) {
        setText(document.querySelector("#placeholder p"), frame.cameraConfigured ?
          frame.cameraReady ? "Camera is running. Reconnecting to the live preview…" :
          "Waiting for camera " + frame.cameraId + ". Retrying automatically. After reconnecting USB, refresh cameras and check the device number." :
          waiting ?
          "Starts automatically with X01. Starting manually switches off automatic start." :
          "Select a camera above to preview the board.");
      }
      const size = projection ? [frame.correctedSize, frame.correctedSize] : frame.resolution;
      setText(byId("feed-details"), live ? (projection ? "Corrected · " : "Host · ") +
        size.join(" × ") : "Shared host camera");
      emptyButton.disabled = !live || frame.capturePending || switching || (setupPage && camera.value !== hostId);
      byId("reference-status").textContent = !live ? (frame.cameraConfigured ? "Waiting for live video…" : "Start the host camera first.") :
        frame.capturePending ? "Waiting for a stable, clear board…" :
        frame.message || (frame.referenceReady ? "Reference ready" : "No matching reference yet.");
      const darts = frame.acceptedDarts ?? [];
      if (!setupPage && live && frame.state === "Empty board" && tracker.darts.length) {
        tracker.lastTotal = tracker.darts.reduce((total, dart) => total + dart.score, 0);
        playCue([540, 365]);
      }
      if (!setupPage && live && darts.length > tracker.darts.length) playCue([710, 990]);
      tracker.darts = live ? darts : [];
      overlayResult = live ? {board: frame.board, darts: darts.map((dart, slot) => ({...dart, slot}))} : null;
      if (capturePending && !frame.capturePending && frame.message) showNotice(frame.referenceReady ? "" : frame.message);
      capturePending = frame.capturePending;
      renderScores();
      drawOverlay();
      let detail = frame.comparison;
      if (!live) {
        detail = frame.cameraConfigured ? "Waiting for frames. Check camera access." :
          setupPage ? "Select a camera above." : "Start the shared feed in Camera setup.";
      } else if (!frame.referenceReady) {
        detail = !setupPage ? "Capture an empty board in Camera setup." : frame.landmarksDetected ?
          "Board detected. Clear the board and capture an empty reference." :
          "Check the framing or set board landmarks manually.";
      } else if (!frame.landmarksDetected) {
        detail = "Using saved calibration · " + (detail || "Landmarks not visible");
      }
      boardStatus(frame.referenceReady ? "empty" : "searching", live ? frame.state : feedLabel,
        waiting ? "Waiting for an X01 game." : detail || "");
    } catch (error) {
      previewActive = false;
      resetPreview();
      byId("placeholder").hidden = false;
      setText(document.querySelector("#placeholder p"), "Waiting for the camera service. Retrying…");
      emptyButton.disabled = true;
      serverPreview.hidden = viewport.hidden = true;
      boardStatus("searching", "Camera unavailable", error.message);
    }
    await new Promise(resolve => setTimeout(resolve, 350));
  }
}

void watchServerCamera().catch(error => showNotice(error.message));


// Show the independent whole-board estimate without assigning any score to a tip.
setInterval(async () => {
  if (setupPage || previewHidden()) return;
  const line = byId("learned-combination");
  try {
    const response = await fetch("./api/learning/estimate", {cache: "no-store", signal: AbortSignal.timeout(900)});
    const estimate = response.ok && await response.json();
    line.hidden = !estimate || (estimate.emptyProbability < .5 && estimate.scores.length !== 3);
    if (!line.hidden) {
      line.textContent = estimate.emptyProbability >= .5 ? "Learned estimate · empty board" :
        "Learned combination · " + estimate.scores.join(" · ");
    }
  } catch {
    line.hidden = true;
  }
}, 1200);
