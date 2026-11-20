// Vision administration on the existing Settings page.
(() => {
  "use strict";

  const $ = (id) => document.getElementById("vision-" + id);
  const pane = document.getElementById("pane-vision");
  if (!pane) return;
  const { clamp, escape, polar, transform, draw, alignmentIssuePaths, drawAlignmentIssues,
    orientLandmarks, drawReferenceField } = window.VisionBoard;
  const proxyPath = window.DartScoratorConfig?.visionProxyPath;
  const base = new URL(proxyPath || "/api/", location.href);
  if (!proxyPath) base.port = window.DartScoratorConfig?.visionPort || 8001;
  const url = (path) => new URL(path, base).href;
  const stream = (id) => url("cameras/" + id + "/stream?session=" + Date.now());
  const jpeg = (data) => "data:image/jpeg;base64," + data;
  const btn = (label, action, value) =>
    '<button type="button" class="btn btn-sm btn-outline-secondary" data-' + action + '="' + escape(value) + '">' + escape(label) + "</button>";
  const options = (items, selected) => items.map(([value, label]) =>
    '<option value="' + escape(value) + '"' + (String(value) === String(selected) ? " selected" : "") + ">" + escape(label) + "</option>").join("");

  async function api(path, method = "GET", body) {
    const response = await fetch(url(path), { method, cache: "no-store",
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
    const data = await response.json();
    if (!response.ok) {
      const detail = data.detail;
      const message = Array.isArray(detail) ? detail.map((item) => item.msg).join(". ") : detail?.message || detail;
      const error = new Error(message || "Vision service returned " + response.status);
      error.quality = detail?.quality;
      throw error;
    }
    return data;
  }

  function notice(message = "", kind = "danger") {
    $("message").hidden = !message;
    $("message").className = "alert alert-" + kind;
    $("message").textContent = message;
  }

  function bind(id, handler, event = "click", error = (message) => notice(message)) {
    $(id).addEventListener(event, async (e) => {
      try { await handler(e); }
      catch (problem) { error(problem.message); }
    });
  }

  const states = {
    verified: ["✓", "Verified"], matching: ["…", "Matching Camera"],
    recalibration_required: ["!", "Recalibration Required"]
  };
  const state = (camera) => camera?.verification || { state: "matching", reason: "Waiting for camera status" };
  const stateLabel = (camera) => states[state(camera).state].join(" ");
  function badge(camera) {
    const check = state(camera);
    return '<span class="vision-badge ' + check.state + '">' + stateLabel(camera) + '</span><span class="vision-reason">' + escape(check.reason) + "</span>";
  }

  let cameras = [];
  let devices = [];
  let geometry, landmarks, defaults;
  let section = "calibration";
  let setup, tune, returnToSetup = false;
  let aiState = null, aiCalibrationAvailable = false;
  let selected = 1;
  let visible = false;
  let polling = false;
  let socket;
  let draft, connection, frameId, draftChanged = false, landmarkIndex = 0, orienting = false;
  let placedReference = null;
  let aiResult = null;
  let alignmentIssues = [];
  let width = 0, height = 0, selectionVersion = 0, viewVersion = 0, viewTimer, viewsRequest, lastView = 0;
  let testHit = null;
  let turn, activeHit, selectedHit, cleared = new Set();
  let hitRenderKey;
  const undo = [];
  const history = new Map();
  const getCamera = (id) => cameras.find((camera) => camera.id === id);
  const getDevice = (path) => devices.find((device) => device.path === path || device.aliases?.includes(path));
  const cameraOptions = (id) => options(cameras.map((camera) => [camera.id, "Camera " + camera.id + " · " + stateLabel(camera)]), id);
  const rectified = (x, y) => {
    const scale = (.5 - geometry.rectified_margin) / geometry.double_outer_radius_mm;
    return [.5 + x * scale, .5 + y * scale];
  };
  const draftApi = (operation = "") => "cameras/" + selected + "/calibration" + operation;
  const project = () => transform(draft.points, draft.source_points_mm || geometry.board_corners_mm, geometry.double_outer_radius_mm);

  async function refresh() {
    if (polling) return;
    polling = true;
    try {
      const [cameraData, inventory, detection] = await Promise.all([api("cameras"), api("devices"), api("detection")]);
      cameras = cameraData.cameras;
      devices = inventory.devices;
      const camera = getCamera(selected);
      if (connection && (!camera?.connected || camera.connection !== connection)) {
        connection = frameId = null;
        viewVersion++;
        $("calibration-image").removeAttribute("src");
        $("rectified-image").removeAttribute("src");
        $("confirm-orientation").checked = false;
        placedReference = null;
        setOrientationMode(false);
        showPreviewStatus("Camera connection changed. Check the new image before saving.");
        queueViews(0);
      }
      if (!geometry) {
        [geometry, landmarks, { calibration: defaults }] = await Promise.all([api("geometry"), api("calibration/landmarks"), api("cameras/1/calibration/reset", "POST")]);
        $("reference-sector").innerHTML = options([...geometry.sector_order].sort((a, b) => a - b).map((sector) => [sector, sector]), 20);
      }
      if (!aiState) await refreshAI();
      for (const [id, current] of [["camera-select", selected], ["debug-camera", +$("debug-camera").value || selected]]) {
        const html = cameraOptions(current);
        if ($(id).dataset.options !== html) {
          $(id).innerHTML = html;
          $(id).dataset.options = html;
        }
      }
      $("camera-verification").innerHTML = badge(getCamera(selected));
      $("camera-verification").title = state(getCamera(selected)).reason;
      if (section === "cameras") renderCards();
      if (!draft) await loadCalibration(selected);
      setup?.updateSummary();
      updateDetection(detection);
      if (section === "tune") await tune?.refresh();
      if (section === "diagnostics") await refreshDiagnostics();
    } catch (error) {
      if (!geometry) notice(error.message + ". Check that the Vision service is running.");
      else notice(error.message);
    } finally {
      polling = false;
    }
  }

  async function switchSection(next) {
    section = next;
    for (const name of ["calibration", "tune", "cameras", "ai", "diagnostics"]) $(name).hidden = name !== section;
    pane.querySelectorAll("[data-vision-section]").forEach((button) => {
      const active = button.dataset.visionSection === section;
      button.classList.toggle("btn-primary", active);
      button.classList.toggle("btn-outline-primary", !active);
      button.setAttribute("aria-pressed", String(active));
    });
    if (section === "cameras") renderCards();
    else $("cameras").replaceChildren();
    if (section === "calibration") queueViews(0);
    if (section === "tune") tune?.activate();
    else tune?.deactivate();
    if (section === "diagnostics") await refreshDiagnostics();
    if (section === "ai") await refreshAI();
    notice();
  }

  pane.querySelectorAll("[data-vision-section]").forEach((button) => button.addEventListener("click", () =>
    switchSection(button.dataset.visionSection).catch((error) => notice(error.message))));
  bind("refresh", refresh);
  bind("camera-select", (e) => loadCalibration(+e.target.value, true), "change");

  async function refreshAI() {
    const { settings, models, metrics } = await api("ai");
    aiState = settings;
    aiCalibrationAvailable = Boolean(settings.enabled && settings.mode !== "opencv" && settings.calibration_model &&
      models.some((item) => item.id === settings.calibration_model && item.status === "ready"));
    $("ai-auto").disabled = !aiCalibrationAvailable;
    $("ai-auto").title = aiCalibrationAvailable ? "Capture and compare AI and OpenCV board fits" :
      "Enable AI, choose Hybrid or AI mode, and select a ready calibration model in AI Settings";
    const form = $("ai-form");
    form.elements.enabled.checked = settings.enabled;
    form.elements.comparison.checked = settings.comparison;
    form.elements.mode.value = settings.mode;
    form.elements.confidence.value = settings.confidence;
    form.elements.input_width.value = settings.input_width;
    form.elements.cpu_threads.value = settings.cpu_threads;
    for (const [field, task] of [["calibration_model", "calibration"], ["tip_model", "tip"]]) {
      form.elements[field].innerHTML = options([["", "No model selected"], ...models.filter((item) => item.task === task && item.installed)
        .map((item) => [item.id, item.id + " · " + item.status])], settings[field]);
    }
    $("ai-models").innerHTML = models.length ? models.map((item) => "<p><strong>" + escape(item.id) + "</strong> · " +
      escape(item.task) + " · " + escape(item.version) + " · " + escape(item.status) + " · " + escape(item.license) + "</p>").join("") :
      "No local AI models are registered. Place a model and manifest in the Vision model directory. OpenCV remains available.";
    $("ai-metrics").innerHTML = Object.entries(metrics).map(([name, metric]) => "<p><strong>" + escape(name) + "</strong> · " +
      escape(metric.error || ((metric.inference_ms ?? "—") + " ms inference · " + (metric.load_ms ?? "—") + " ms load")) + "</p>").join("") ||
      "Inference metrics appear after a model runs.";
    $("ai-message").textContent = !settings.enabled ? "AI is off. Setup and throws use OpenCV." :
      "Calibration: " + (aiCalibrationAvailable ? settings.calibration_model : "OpenCV (select a ready calibration model and Hybrid or AI mode for AI fit)") +
      ". Throws: " + (settings.tip_model ? settings.tip_model + (settings.mode === "opencv" && !settings.comparison ? " selected but unused in OpenCV mode" : " active when a dart settles") :
        "OpenCV only until a dart-tip model is selected") + ".";
  }
  bind("ai-form", async (event) => {
    event.preventDefault();
    const form = event.currentTarget.elements;
    const result = await api("ai", "PUT", { enabled: form.enabled.checked, comparison: form.comparison.checked, mode: form.mode.value,
      calibration_model: form.calibration_model.value, tip_model: form.tip_model.value,
      confidence: +form.confidence.value, input_width: +form.input_width.value, cpu_threads: +form.cpu_threads.value });
    await refreshAI();
  }, "submit", (message) => { $("ai-message").textContent = message; });

  function renderCards() {
    for (const camera of cameras) {
      let card = $("cameras").querySelector('[data-camera="' + camera.id + '"]');
      if (!card) {
        card = document.createElement("article");
        card.className = "vision-camera-card";
        card.dataset.camera = camera.id;
        card.innerHTML = '<div class="vision-camera-head"><h3>Camera ' + camera.id + '</h3></div><img class="vision-stream" alt="Live camera ' + camera.id +
          '"><div class="vision-card-details"></div><div class="vision-camera-actions">' + btn("Settings", "camera-action", "settings") +
          btn("Snapshot", "camera-action", "snapshot") + btn("Reconnect", "camera-action", "reconnect") + "</div>";
        $("cameras").append(card);
      }
      const image = card.querySelector("img");
      if (camera.connected && image.dataset.connection !== camera.connection) {
        image.src = stream(camera.id);
        image.dataset.connection = camera.connection;
      } else if (!camera.connected) {
        image.removeAttribute("src");
        delete image.dataset.connection;
      }
      const detail = getDevice(camera.device);
      card.querySelector(".vision-card-details").innerHTML =
        '<div class="vision-verification">' + badge(camera) + "</div><p>" + escape(detail?.name || camera.error || camera.status) +
        " · " + camera.width + " × " + camera.height + " · " + camera.measured_fps + " FPS</p>";
    }
  }

  bind("cameras", async (e) => {
    const button = e.target.closest("[data-camera-action]");
    if (!button) return;
    const id = +button.closest("[data-camera]").dataset.camera;
    const action = button.dataset.cameraAction;
    if (action === "settings") await openSettings(id);
    if (action === "reconnect") {
      await api("cameras/" + id + "/reconnect", "POST");
      await refresh();
    }
    if (action === "snapshot") {
      const snapshot = await api("cameras/" + id + "/snapshot", "POST");
      const link = document.createElement("a");
      link.href = new URL(snapshot.url, base).href;
      link.click();
    }
  });

  function pushUndo() {
    undo.push({ draft: structuredClone(draft), index: landmarkIndex, orientation: $("confirm-orientation").checked, changed: draftChanged });
    if (undo.length > 40) undo.shift();
    $("undo").disabled = false;
  }

  function changeDraft(schedule = true) {
    draftChanged = true;
    viewVersion++;
    $("confirm-orientation").checked = false;
    placedReference = null;
    setOrientationMode(false);
    $("draft-state").textContent = "Unsaved changes";
    $("calibration-quality").hidden = true;
    if (testHit) clearTest();
    renderCalibration();
    if (schedule) queueViews(65);
  }

  async function loadCalibration(id, checkDraft = false) {
    if (checkDraft && draftChanged && !confirm("Discard unsaved calibration changes?")) {
      $("camera-select").value = selected;
      return;
    }
    const version = ++selectionVersion;
    const data = await api("cameras/" + id + "/calibration");
    if (version !== selectionVersion) return;
    selected = id;
    aiResult = null;
    $("camera-select").value = id;
    $("camera-verification").innerHTML = badge(getCamera(id));
    draft = { ...data.calibration, ...data.lens };
    placedReference = null;
    alignmentIssues = [];
    setOrientationMode(false);
    connection = frameId = null;
    width = height = 0;
    viewVersion++;
    $("calibration-image").removeAttribute("src");
    $("rectified-image").removeAttribute("src");
    $("confirm-orientation").checked = false;
    $("tolerance").value = draft.tolerance_mm;
    $("zoom").value = Math.min(4, getCamera(id)?.display_zoom || 1);
    applyZoom(getCamera(id)?.display_pan);
    draftChanged = false;
    landmarkIndex = 0;
    undo.length = 0;
    $("undo").disabled = true;
    $("draft-state").textContent = draft.reference ? "Saved calibration loaded" : "No verified calibration saved";
    $("calibration-quality").hidden = true;
    showPreviewStatus();
    clearTest();
    updateLandmarks();
    renderCalibration();
    queueViews(0);
  }

  const landmarkName = (index) => draft.point_labels?.[index] || "Point " + (index + 1);

  function updateLandmarks() {
    $("landmark").innerHTML = options(draft.points.map((_, i) => [i, (i + 1) + ". " + landmarkName(i)]), landmarkIndex);
    $("extra-points").disabled = (draft.point_labels || []).includes(landmarks.labels[6]);
  }

  function renderCalibration() {
    if (!draft || !geometry || !width || !height) return;
    const original = $("calibration-overlay");
    $("landmark-guide").textContent = "Numbered circles are movable landmarks. Selected " + (landmarkIndex + 1) + ". " + landmarkName(landmarkIndex) + ".";
    original.setAttribute("viewBox", "0 0 " + width + " " + height);
    const pixels = width / (original.clientWidth || width);
    const markers = draft.points.map(([u, v], i) => {
      const x = u * width, y = v * height;
      const circle = (name, radius) => '<circle class="' + name + '" cx="' + x + '" cy="' + y + '" r="' + radius * pixels + '"/>';
      return '<g data-landmark="' + i + '" class="vision-landmark' + (i === landmarkIndex ? " selected" : "") + '">' +
        circle("vision-landmark-hit", 15) + circle("vision-landmark-marker", i === landmarkIndex ? 10 : 9) +
        '<text x="' + x + '" y="' + y + '" font-size="' + 11 * pixels + '">' + (i + 1) + "</text><title>" +
        escape(draft.point_labels?.[i]) + "</title></g>";
    }).join("");
    const cameraMark = testHit && testHit.camera === selected ? hitMark(testHit.camera_x * 1000 / width, testHit.camera_y * 1000 / height, "test") : "";
    let highlight = "";
    if (cameraMark || alignmentIssues.length || placedReference !== null) {
      try {
        const projection = project();
        const toOriginal = (x, y) => projection(x, y).map((value, i) => value * [width, height][i]);
        if (placedReference !== null) highlight = drawReferenceField(geometry, toOriginal, placedReference);
        highlight += drawAlignmentIssues(geometry, toOriginal, alignmentIssues);
        if (cameraMark) highlight += draw(geometry, toOriginal, testHit.code, false, false);
      } catch (_) { /* The draft may be temporarily singular during point editing. */ }
    }
    const aiMarks = aiResult && $("show-ai-points").checked ? (aiResult.ai_predictions || []).map((point) =>
      '<circle class="vision-ai-point" cx="' + point.x + '" cy="' + point.y + '" r="' + 6 * pixels + '"><title>' +
      escape(point.class) + ' · ' + Math.round(point.confidence * 100) + '%</title></circle>').join("") : "";
    const opencvMarks = aiResult && $("show-opencv-points").checked ? (aiResult.opencv_points || []).map(([x, y]) =>
      '<circle class="vision-opencv-point" cx="' + x * width + '" cy="' + y * height + '" r="' + 6 * pixels + '"/>').join("") : "";
    original.innerHTML = highlight + aiMarks + opencvMarks + markers + (cameraMark ? '<svg viewBox="0 0 1000 1000" width="' + width + '" height="' + height + '" preserveAspectRatio="none">' + cameraMark + "</svg>" : "");
    if (!$("show-rectified").checked) return;
    const overlay = $("rectified-overlay");
    overlay.setAttribute("viewBox", "0 0 1000 1000");
    const rectProject = (x, y) => rectified(x, y).map((value) => value * 1000);
    const score = testHit?.camera === selected ? testHit : null;
    const labels = geometry.sector_order.map((number, i) => {
      const [x, y] = rectProject(...polar(geometry.double_inner_radius_mm * .93, i * geometry.sector_angle_degrees));
      return '<text class="vision-grid-label' + (number === referenceSector() ? " vision-reference-label" : "") +
        '" x="' + x + '" y="' + y + '">' + number + "</text>";
    }).join("");
    overlay.innerHTML = (placedReference !== null ? drawReferenceField(geometry, rectProject, placedReference) : "") +
      ($("grid").checked ? draw(geometry, rectProject, score?.code) + labels : "") +
      drawAlignmentIssues(geometry, rectProject, alignmentIssues) +
      (score ? hitMark(...rectProject(score.board_x_mm, score.board_y_mm), "test") : "");
  }

  function queueViews(delay = 65) {
    clearTimeout(viewTimer);
    if (!visible || section !== "calibration" || !$("advanced-editor").open || !draft) return;
    viewTimer = setTimeout(loadViews, delay);
  }

  function showPreviewStatus(text = "") {
    $("preview-status").textContent = text;
    $("preview-status").hidden = !text;
  }

  function loadViews() {
    if (!visible || section !== "calibration" || !$("advanced-editor").open || !draft || $("wizard-dialog").open) return;
    if (!getCamera(selected)?.connected) {
      showPreviewStatus("Camera " + selected + " is disconnected. Reconnect it or choose another camera.");
      return;
    }
    if (frameId && !$("show-rectified").checked) return;
    if (!viewsRequest) viewsRequest = updateViews();
    return viewsRequest;
  }

  async function updateViews() {
    const id = selected, version = viewVersion;
    const showRectified = $("show-rectified").checked;
    try {
      const views = await api(draftApi("/views?include_rectified=" + showRectified), "POST", { ...draft, frame_id: frameId });
      if (selected !== id || version !== viewVersion || section !== "calibration" || !$("advanced-editor").open || !visible) return;
      width = views.width;
      height = views.height;
      if (connection && connection !== views.connection) $("confirm-orientation").checked = false;
      connection = views.connection;
      if (views.original) $("calibration-image").src = jpeg(views.original);
      if (views.rectified && $("show-rectified").checked) $("rectified-image").src = jpeg(views.rectified);
      else $("rectified-image").removeAttribute("src");
      showPreviewStatus(views.rectified_error || (frameId ? "Editing a frozen camera image. Capture another image to refresh it." : ""));
      renderCalibration();
    } catch (error) {
      if (id === selected && version === viewVersion) showPreviewStatus(error.message);
    } finally {
      viewsRequest = null;
      lastView = Date.now();
      if (id !== selected || version !== viewVersion || showRectified !== $("show-rectified").checked) queueViews();
    }
  }
  $("advanced-editor").addEventListener("toggle", () => {
    if ($("advanced-editor").open) queueViews(0);
    else clearTimeout(viewTimer);
  });

  function applyZoom(pan) {
    const scroll = $("calibration-scroll");
    const zoom = +$("zoom").value;
    const oldX = scroll.scrollWidth > scroll.clientWidth ? scroll.scrollLeft / (scroll.scrollWidth - scroll.clientWidth) : .5;
    const oldY = scroll.scrollHeight > scroll.clientHeight ? scroll.scrollTop / (scroll.scrollHeight - scroll.clientHeight) : .5;
    $("calibration-stage").style.width = zoom * 100 + "%";
    scroll.scrollLeft = (scroll.scrollWidth - scroll.clientWidth) * (pan?.[0] ?? oldX);
    scroll.scrollTop = (scroll.scrollHeight - scroll.clientHeight) * (pan?.[1] ?? oldY);
  }

  bind("zoom", () => applyZoom(), "input");
  bind("grid", renderCalibration, "change");
  bind("show-ai-points", renderCalibration, "change");
  bind("show-opencv-points", renderCalibration, "change");
  bind("show-rectified", (event) => {
    const show = event.target.checked;
    $("rectified-view").hidden = !show;
    $("calibration-workspace").classList.toggle("original-only", !show);
    if (show) queueViews(0);
    renderCalibration();
  }, "change");
  new ResizeObserver(renderCalibration).observe($("calibration-overlay"));
  bind("landmark", (event) => {
    landmarkIndex = +event.target.value;
    renderCalibration();
  }, "change");
  bind("tolerance", (e) => {
    if (e.target.validity.valid) {
      pushUndo();
      draft.tolerance_mm = +e.target.value;
      changeDraft();
    }
  }, "change");
  bind("undo", () => {
    const previous = undo.pop();
    if (!previous) return;
    draft = previous.draft;
    landmarkIndex = previous.index;
    changeDraft();
    draftChanged = previous.changed;
    $("draft-state").textContent = draftChanged ? "Unsaved changes" : (draft.reference ? "Saved calibration loaded" : "No verified calibration saved");
    $("confirm-orientation").checked = previous.orientation;
    $("tolerance").value = draft.tolerance_mm;
    $("undo").disabled = !undo.length;
    updateLandmarks();
  });

  bind("reset", () => {
    if (!draft) return;
    pushUndo();
    for (const key of ["points", "source_points_mm", "point_labels", "tolerance_mm"]) draft[key] = structuredClone(defaults[key]);
    $("tolerance").value = draft.tolerance_mm;
    landmarkIndex = 0;
    updateLandmarks();
    changeDraft();
  });
  bind("load", () => loadCalibration(selected, true));
  bind("manual", () => {
    const placement = project();
    const sector = referenceSector();
    const angle = geometry.sector_order.indexOf(sector) * geometry.sector_angle_degrees;
    pushUndo();
    draft.source_points_mm = [...landmarks.points.slice(0, 5), polar(geometry.double_outer_radius_mm, angle)];
    draft.point_labels = [...landmarks.labels.slice(0, 5), sector + " outer double center"];
    draft.points = draft.source_points_mm.map(([x, y]) => placement(x, y).map(clamp));
    landmarkIndex = 0;
    updateLandmarks();
    changeDraft();
    notice("Select a landmark, then click its position in the original view. Magnify to adjust by one pixel.", "info");
  });
  bind("extra-points", () => {
    const placement = project();
    pushUndo();
    const extra = landmarks.points.slice(6);
    draft.source_points_mm = draft.source_points_mm.concat(extra);
    draft.point_labels = (draft.point_labels || draft.points.map((_, i) => "Point " + (i + 1))).concat(landmarks.labels.slice(6));
    draft.points = draft.points.concat(extra.map(([x, y]) => placement(x, y).map(clamp)));
    landmarkIndex = draft.points.length - extra.length;
    updateLandmarks();
    changeDraft();
  });
  function setOrientationMode(active, message = "") {
    orienting = active;
    $("orient").setAttribute("aria-pressed", String(active));
    $("orient").textContent = active ? "Cancel placement" : "Place reference field";
    pane.classList.toggle("vision-orienting", active);
    $("orientation-hint").textContent = message;
    $("orientation-hint").hidden = !message;
  }

  const referenceSector = () => Number($("reference-sector").value);
  function sectorNeighbours(sector) {
    const order = geometry.sector_order;
    const index = order.indexOf(sector);
    return [order.at(index - 1), order[(index + 1) % order.length]].join(" and ");
  }
  function orientationInstruction() {
    const sector = referenceSector();
    return "Click inside field " + sector + ", near the middle of the wedge. On the board it sits between " +
      sectorNeighbours(sector) + ".";
  }
  bind("orient", () => {
    if (orienting) return setOrientationMode(false);
    if (!connection || !width) throw new Error("Wait for the camera image before placing a reference.");
    $("test-mode").checked = false;
    pane.classList.remove("vision-testing");
    clearTest();
    setOrientationMode(true, orientationInstruction());
    $("orientation-hint").scrollIntoView({ block: "nearest" });
  });
  bind("reference-sector", () => {
    placedReference = null;
    if (orienting) setOrientationMode(true, orientationInstruction());
    else setOrientationMode(false);
    renderCalibration();
  }, "change");

  async function captureDraftImage() {
    if (!draft) throw new Error("Wait for calibration to load.");
    const id = selected, version = viewVersion;
    const image = await api(draftApi("/capture"), "POST");
    if (id !== selected || version !== viewVersion || section !== "calibration" || !visible) return false;
    width = image.width;
    height = image.height;
    connection = image.connection;
    frameId = image.frame_id;
    placedReference = null;
    aiResult = null;
    alignmentIssues = [];
    setOrientationMode(false);
    viewVersion++;
    $("confirm-orientation").checked = false;
    $("calibration-quality").hidden = true;
    $("calibration-image").src = jpeg(image.original);
    clearTest();
    queueViews(0);
    return true;
  }

  async function withCalibrationCapture(action) {
    $("auto").disabled = $("ai-auto").disabled = $("capture").disabled = true;
    showPreviewStatus("Sampling fresh camera frames…");
    try {
      if (await captureDraftImage()) await action();
    } catch (error) {
      showPreviewStatus(frameId ? "Editing a frozen camera image." : "");
      throw error;
    } finally {
      $("auto").disabled = $("capture").disabled = false;
      $("ai-auto").disabled = !aiCalibrationAvailable;
    }
  }

  bind("capture", () => withCalibrationCapture(() => notice()));
  const startWizard = window.createVisionCalibrationWizard(api, finishWizard, () => {
    queueViews(0);
    if (returnToSetup) { returnToSetup = false; setup.open(); }
  });
  setup = window.createVisionSetup({ api, cameras: () => cameras, geometry: () => geometry,
    openGuided: async (id, session) => {
      await loadCalibration(id);
      returnToSetup = true;
      startWizard({ camera: getCamera(id), draft: session?.draft || draft, geo: geometry, landmarks,
        sector: session?.sector || $("reference-sector").value,
        capture: session?.capture, seed: session?.fitted ? session.draft : null,
        placement: session?.placement, fitMethod: session?.fitMethod });
    },
    onDraft: (session) => {
      if (session.quality && session.camera.id === selected)
        finishWizard(session.camera.id, session.capture, session.draft, session.quality, session.sector, false);
    },
    onSaved: async (id) => { if (id === selected) await loadCalibration(id); await refresh(); }
  });
  tune = window.createVisionTune({ api, url, geometry: () => geometry, cameras: () => cameras,
    onSaved: async (id) => { if (id === selected) await loadCalibration(id); await refresh(); }
  });
  bind("setup-open", () => { if (!geometry) throw new Error("Wait for camera status to load."); setup.open(); });
  bind("start-wizard", () => {
    if (!draft || !getCamera(selected)) throw new Error("Wait for the selected camera to load.");
    startWizard({ camera: getCamera(selected), draft, geo: geometry, landmarks, sector: $("reference-sector").value });
  });

  function finishWizard(id, capture, result, quality, sector, saved) {
    if (returnToSetup) setup.applyGuidedResult(id, capture, result, quality, sector, saved);
    if (id !== selected) return;
    if (saved) {
      undo.length = 0;
      $("undo").disabled = true;
    } else {
      pushUndo();
    }
    draft = { ...draft, ...result };
    aiResult = null;
    connection = capture.connection;
    frameId = capture.frame_id;
    width = capture.width;
    height = capture.height;
    landmarkIndex = 0;
    $("calibration-image").src = jpeg(capture.original);
    $("reference-sector").value = sector;
    updateLandmarks();
    changeDraft();
    if (saved) {
      draftChanged = false;
      $("draft-state").textContent = "Saved";
      $("confirm-orientation").checked = true;
      notice("Camera " + id + " calibration saved.", "success");
      refresh();
    }
    showQuality(quality);
  }
  bind("auto", async () => {
    await withCalibrationCapture(async () => {
      const id = selected, version = viewVersion;
      const { proposal } = await api(draftApi("/auto?frame_id=" + encodeURIComponent(frameId)), "POST");
      if (id !== selected || version !== viewVersion) return;
      pushUndo();
      Object.assign(draft, { points: proposal.points, source_points_mm: proposal.source_points_mm, point_labels: proposal.point_labels });
      landmarkIndex = 0;
      updateLandmarks();
      changeDraft();
      showQuality(proposal.quality, "Proposal · ellipse fit " + Math.round(proposal.confidence * 100) + "%");
      setOrientationMode(false, "Choose a clearly visible reference field to confirm the numbering.");
    });
  });
  bind("ai-auto", async () => {
    await withCalibrationCapture(async () => {
      const id = selected, version = viewVersion;
      const { proposal, model } = await api(draftApi("/ai?frame_id=" + encodeURIComponent(frameId)), "POST");
      if (id !== selected || version !== viewVersion) return;
      pushUndo();
      aiResult = proposal;
      Object.assign(draft, { points: proposal.points, source_points_mm: proposal.source_points_mm, point_labels: proposal.point_labels });
      landmarkIndex = 0;
      updateLandmarks();
      changeDraft();
      showQuality(proposal.quality, (proposal.ai_used ? "AI + OpenCV" : "OpenCV") + " proposal · " + model);
      setOrientationMode(false, "Review the model points, then choose a visible reference field to confirm numbering.");
    });
  });

  function showQuality(quality, label = "Alignment") {
    const panel = $("calibration-quality");
    alignmentIssues = (quality.checks || []).filter((check) => !check.ok);
    panel.hidden = false;
    panel.dataset.failed = String(!quality.ok);
    const heading = quality.ok ? "Wires aligned" : "Alignment needs adjustment";
    const results = alignmentIssues.map((check, index) => {
      const name = escape(check.label);
      const action = check.adjustments?.length
        ? '<button type="button" class="btn btn-sm btn-outline-primary vision-adjustment-button" data-adjustment="' + index +
          '">Adjust <span class="visually-hidden">' + name + "</span></button>" : "";
      return "<li><strong>" + name + "</strong> · " + check.value + " " + escape(check.unit) +
        " off (limit " + check.limit + " " + escape(check.unit) + ")" + action + "</li>";
    }).join("");
    panel.innerHTML = "<strong>" + escape(label) + " · " + heading + "</strong>" +
      (results ? '<ul class="vision-alignment-results">' + results + "</ul>" : "<p>" + escape(quality.reason) + "</p>") +
      (alignmentIssues.some((check) => check.adjustments?.length) ? "<p>Choose Adjust to open a zoomed view with instructions.</p>" : "") +
      (alignmentIssues.some((check) => check.unit === "mm") ? "<p>Amber outlines mark the wires to check.</p>" : "");
    renderCalibration();
  }

  async function checkAlignment() {
    const id = selected, version = viewVersion;
    const quality = await api(draftApi("/quality"), "POST", { ...draft, frame_id: frameId });
    if (id === selected && version === viewVersion) showQuality(quality);
  }
  bind("check", checkAlignment);
  bind("refine", async () => {
    if (!draft) throw new Error("Wait for calibration to load.");
    const id = selected, version = viewVersion;
    const button = $("refine");
    button.disabled = true;
    button.textContent = "Refining…";
    try {
      const { proposal, quality } = await api(draftApi("/refine"), "POST", { ...draft, frame_id: frameId });
      if (id !== selected || version !== viewVersion) return;
      if (proposal) {
        pushUndo();
        Object.assign(draft, { points: proposal.points, source_points_mm: proposal.source_points_mm });
        changeDraft();
      }
      showQuality(quality, proposal ? "Whole-board refinement" : "Current alignment");
      if (!proposal && !quality.ok) {
        notice("The current image did not yield a better whole-board fit. Check focus, lighting and lens correction before moving more landmarks.", "info");
      } else {
        notice();
      }
    } finally {
      button.textContent = "Refine all wires";
      button.disabled = false;
    }
  });
  bind("calibration-quality", (event) => {
    const button = event.target.closest("[data-adjustment]");
    if (button) openAdjustment(alignmentIssues[+button.dataset.adjustment]);
  });
  bind("save", async () => {
    if (!draft) throw new Error("Wait for calibration to load.");
    if (!$("confirm-orientation").checked) throw new Error("Check the sector numbering in the rectified view and tick the confirmation.");
    if (draft.reference && !confirm("Replace the saved calibration with this draft?")) return;
    const id = selected, version = viewVersion;
    $("save").disabled = true;
    try {
      if (!connection) {
        await loadViews();
        if (!connection && id === selected && version === viewVersion) await loadViews();
      }
      if (id !== selected || version !== viewVersion) return;
      if (!connection) throw new Error("No current camera image is available. Check the camera connection.");
      if (!$("confirm-orientation").checked) throw new Error("Check the sector numbering in the rectified view and tick the confirmation.");
      const saved = await api(draftApi(), "PUT", { ...draft, connection, frame_id: frameId, orientation_confirmed: true });
      if (id === selected && version === viewVersion) {
        draft = saved.calibration;
        draftChanged = false;
        $("draft-state").textContent = "Saved";
        showQuality(saved.quality);
        notice("Camera " + id + " calibration saved.", "success");
      }
      await refresh();
    } catch (error) {
      if (!error.quality) throw error;
      if (id !== selected || version !== viewVersion) return;
      notice();
      showQuality(error.quality, "Calibration not saved");
      $("calibration-quality").scrollIntoView({ block: "nearest" });
    } finally {
      $("save").disabled = false;
    }
  });


  function normalized(event, target) {
    const rect = target.getBoundingClientRect();
    return [clamp((event.clientX - rect.left) / rect.width), clamp((event.clientY - rect.top) / rect.height)];
  }

  let pointer = null;
  const original = $("calibration-overlay");
  original.addEventListener("pointerdown", (event) => {
    if (!width || !draft || $("test-mode").checked || event.button !== 0) return;
    if (orienting) {
      try {
        const sector = referenceSector();
        const points = orientLandmarks(geometry, project(), normalized(event, original),
          draft.source_points_mm || geometry.board_corners_mm, sector);
        if (points) {
          pushUndo();
          draft.points = points;
          changeDraft();
        }
        placedReference = sector;
        $("confirm-orientation").checked = false;
        setOrientationMode(false, "Check that the blue " + sector + " field is between " + sectorNeighbours(sector) + " on the physical board.");
        renderCalibration();
      } catch (error) {
        setOrientationMode(true, error.message + " " + orientationInstruction());
      }
      return;
    }
    const handle = event.target.closest("[data-landmark]");
    if (handle) {
      const [u, v] = normalized(event, original);
      const distance = ([x, y]) => Math.hypot((x - u) * width, (y - v) * height);
      landmarkIndex = draft.points.reduce((closest, point, index) =>
        distance(point) < distance(draft.points[closest]) ? index : closest, +handle.dataset.landmark);
      $("landmark").value = landmarkIndex;
      renderCalibration();
    }
    const scroller = $("calibration-scroll");
    pointer = { handle: Boolean(handle), x: event.clientX, y: event.clientY,
      left: scroller.scrollLeft, top: scroller.scrollTop, moved: false };
    original.setPointerCapture(event.pointerId);
  });
  original.addEventListener("pointermove", (event) => {
    if (!pointer) return;
    const dx = event.clientX - pointer.x, dy = event.clientY - pointer.y;
    if (!pointer.moved && Math.hypot(dx, dy) < 4) return;
    if (pointer.handle) {
      if (!pointer.moved) pushUndo();
      draft.points[landmarkIndex] = normalized(event, original);
      changeDraft();
    } else {
      $("calibration-scroll").scrollLeft = pointer.left - dx;
      $("calibration-scroll").scrollTop = pointer.top - dy;
    }
    pointer.moved = true;
  });
  original.addEventListener("pointerup", (event) => {
    if (!pointer) return;
    if (!pointer.moved && !pointer.handle) {
      pushUndo();
      draft.points[landmarkIndex] = normalized(event, original);
      changeDraft();
    }
    pointer = null;
  });
  original.addEventListener("pointercancel", () => { pointer = null; });
  original.addEventListener("dblclick", () => { if (!$("test-mode").checked) openCrop(); });

  const crop = $("point-crop");
  let cropView;
  let cropDragging = false;
  let adjustment = null;
  const cropPoint = () => adjustment ? adjustment.pending : draft.points[landmarkIndex];
  function renderCrop(preserve = false) {
    const image = adjustment?.image || $("calibration-image");
    if (!$("point-dialog").open || !(image.naturalWidth || image.width) || !width) return;
    const [x, y] = cropPoint().map((value, i) => value * [width, height][i]);
    const zoom = +$("point-zoom").value;
    if (!preserve || !cropView) {
      cropView = { x: x - crop.width / (2 * zoom), y: y - crop.height / (2 * zoom), zoom };
    }
    const context = crop.getContext("2d");
    context.fillStyle = "#07090c";
    context.fillRect(0, 0, crop.width, crop.height);
    context.imageSmoothingEnabled = false;
    context.drawImage(image, cropView.x, cropView.y, crop.width / zoom, crop.height / zoom, 0, 0, crop.width, crop.height);
    if (adjustment) {
      const toCrop = (x, y) => {
        const [u, v] = adjustment.projection(x, y);
        return [(u * width - cropView.x) * zoom, (v * height - cropView.y) * zoom];
      };
      context.strokeStyle = "#ffbc53";
      context.lineWidth = 1.5;
      context.setLineDash([4, 4]);
      for (const outline of alignmentIssuePaths(geometry, toCrop, adjustment.check)) {
        context.stroke(new Path2D(outline));
      }
      context.setLineDash([]);
    }
    const u = (x - cropView.x) * zoom, v = (y - cropView.y) * zoom;
    context.strokeStyle = adjustment ? "#a7ecff" : "#ffbc53";
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(u - 16, v); context.lineTo(u - 4, v);
    context.moveTo(u + 4, v); context.lineTo(u + 16, v);
    context.moveTo(u, v - 16); context.lineTo(u, v - 4);
    context.moveTo(u, v + 4); context.lineTo(u, v + 16);
    context.stroke();
    $("point-position").textContent = "(" + x.toFixed(1) + ", " + y.toFixed(1) + ") px";
  }
  function openCrop() {
    if (!width || !$("calibration-image").naturalWidth || $("point-dialog").open) return;
    $("point-title").textContent = draft.point_labels?.[landmarkIndex] || "Point " + (landmarkIndex + 1);
    $("point-dialog").showModal();
    renderCrop();
    crop.focus();
  }

  function setAdjustmentError(message = "") {
    $("adjustment-error").textContent = message;
    $("adjustment-error").hidden = !message;
  }

  function selectAdjustmentTarget(index) {
    const target = adjustment.targets[index];
    adjustment.target = target;
    adjustment.origin = target.index >= 0 ? draft.points[target.index] : adjustment.projection(...target.point_mm).map(clamp);
    adjustment.pending = [...adjustment.origin];
    $("adjustment-apply").disabled = true;
    const { check } = adjustment;
    let instruction;
    if (check.unit === "px") {
      instruction = "Move the blue crosshair onto the physical point named “" + target.label + "”.";
    } else if (check.radius_mm <= geometry.outer_bull_radius_mm) {
      instruction = "Center the blue crosshair on the bull. The dashed amber circle shows the current " +
        check.label.toLowerCase() + " fit. If the bull is already centered, check the double rings for a scale or perspective mismatch.";
    } else {
      const wire = Number.isFinite(check.radius_mm) ? check.label.toLowerCase() : "triple ring outer wire";
      instruction = "Move the blue crosshair to the intersection of the physical " + wire + " and the " +
        target.label + ". The dashed amber line shows the current fit.";
      if (check.radius_mm === geometry.double_inner_radius_mm) {
        instruction += " Use the edge of the outer scoring band closest to the bull.";
      }
      if (check.radius_mm === geometry.double_outer_radius_mm) {
        instruction += " Use the edge of the outer scoring band closest to the printed numbers.";
      }
    }
    $("point-guide").textContent = instruction +
      " Drag or click to move it. Use the arrow keys for one-pixel steps. If the target is obscured, choose another intersection when available.";
    setAdjustmentError();
    renderCrop();
    crop.focus();
  }

  function openAdjustment(check) {
    const image = $("calibration-image");
    if (!check || $("point-dialog").open) return;
    if (!connection || !width || !image.naturalWidth) throw new Error("Wait for the camera image before adjusting a wire.");
    const source = draft.source_points_mm || geometry.board_corners_mm;
    const targets = check.adjustments.map((target) => {
      const index = target.landmark_index ?? source.findIndex(([x, y]) =>
        Math.hypot(x - target.point_mm[0], y - target.point_mm[1]) < .05);
      return { ...target, index, label: target.label || landmarkName(index) };
    }).filter((target) => target.index >= 0 || source.length < 20);
    if (!targets.length) throw new Error("This draft has 20 landmarks. Use Magnify to move an existing landmark on this wire.");
    const still = document.createElement("canvas");
    still.width = image.naturalWidth;
    still.height = image.naturalHeight;
    still.getContext("2d").drawImage(image, 0, 0);
    adjustment = { check, targets, source, image: still, projection: project(), connection, version: viewVersion };
    $("point-title").textContent = "Adjust " + check.label.toLowerCase();
    $("point-guide").hidden = false;
    $("adjustment-location").hidden = targets.length < 2;
    $("adjustment-target").innerHTML = options(targets.map((target, index) => [index, target.label]), 0);
    $("point-done").hidden = true;
    $("adjustment-apply").hidden = $("adjustment-cancel").hidden = false;
    $("point-dialog").showModal();
    selectAdjustmentTarget(0);
  }

  bind("adjustment-target", (event) => selectAdjustmentTarget(+event.target.value), "change");
  bind("adjustment-apply", async () => {
    const current = adjustment;
    if (!current || current.version !== viewVersion || current.connection !== connection) {
      setAdjustmentError("The camera image changed. Close this window and check alignment again.");
      return;
    }
    const { target, pending, source, check } = current;
    const candidate = { ...draft, frame_id: frameId, points: [...draft.points] };
    let nextLandmark = target.index;
    if (target.index >= 0) {
      candidate.points[target.index] = pending;
    } else {
      nextLandmark = draft.points.length;
      const labels = draft.points.map((_, index) => landmarkName(index));
      candidate.points.push(pending);
      candidate.source_points_mm = [...source, target.point_mm];
      const wire = Number.isFinite(check.radius_mm) ? check.label : "Triple ring outer wire";
      candidate.point_labels = [...labels, target.label === "Bull center" ? target.label : wire + " at " + target.label];
    }
    const button = $("adjustment-apply");
    current.checking = true;
    button.disabled = $("adjustment-target").disabled = true;
    setAdjustmentError("Checking the whole board…");
    try {
      const result = await api(draftApi("/compare"), "POST", { before: { ...draft, frame_id: frameId }, candidate });
      if (adjustment !== current) return;
      if (current.version !== viewVersion || current.connection !== connection) {
        setAdjustmentError("The camera image changed. Close this window and check alignment again.");
        return;
      }
      if (!result.improved) {
        setAdjustmentError(result.regressions.length
          ? "This move would put these checks out of tolerance: " + result.regressions.join(", ") + ". Try a smaller move or use Refine all wires."
          : "This move did not improve the full-board fit. Try another intersection or use Refine all wires.");
        return;
      }
      pushUndo();
      landmarkIndex = nextLandmark;
      Object.assign(draft, { points: candidate.points, source_points_mm: candidate.source_points_mm, point_labels: candidate.point_labels });
      $("point-dialog").close();
      updateLandmarks();
      changeDraft();
      showQuality(result.quality);
      notice();
    } catch (error) {
      if (adjustment === current) setAdjustmentError(error.message);
    } finally {
      if (adjustment === current) {
        current.checking = false;
        button.disabled = $("adjustment-target").disabled = false;
      }
    }
  });

  $("point-dialog").addEventListener("close", () => {
    adjustment = null;
    cropDragging = false;
    cropView = null;
    $("point-guide").hidden = $("adjustment-location").hidden = true;
    $("adjustment-apply").hidden = $("adjustment-cancel").hidden = true;
    $("point-done").hidden = false;
    $("adjustment-target").disabled = false;
    setAdjustmentError();
  });

  function moveCropPoint(point, preserve = false) {
    if (adjustment) {
      if (adjustment.checking) return;
      adjustment.pending = point;
      $("adjustment-apply").disabled = point.every((value, index) => value === adjustment.origin[index]);
    } else {
      draft.points[landmarkIndex] = point;
      changeDraft();
    }
    renderCrop(preserve);
  }
  bind("magnify", openCrop);
  bind("point-zoom", () => renderCrop(), "input");
  $("calibration-image").addEventListener("load", () => renderCrop(cropDragging));
  crop.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !cropView) return;
    if (!adjustment) pushUndo();
    cropDragging = true;
    crop.setPointerCapture(event.pointerId);
    moveCrop(event);
  });
  function moveCrop(event) {
    if (!cropDragging) return;
    const [u, v] = normalized(event, crop);
    moveCropPoint([clamp((cropView.x + u * crop.width / cropView.zoom) / width),
      clamp((cropView.y + v * crop.height / cropView.zoom) / height)], true);
  }
  crop.addEventListener("pointermove", moveCrop);
  crop.addEventListener("pointerup", () => { cropDragging = false; renderCrop(); });
  crop.addEventListener("pointercancel", () => { cropDragging = false; });
  crop.addEventListener("keydown", (event) => {
    const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!direction) return;
    event.preventDefault();
    if (!adjustment && !event.repeat) pushUndo();
    moveCropPoint(cropPoint().map((value, i) => clamp(value + direction[i] / [width, height][i])));
  });

  let testRequest = 0;
  async function testPoint(event, corrected = false) {
    if (!$("test-mode").checked || !width || !connection) return;
    const [u, v] = normalized(event, event.currentTarget);
    const id = selected, version = viewVersion, request = ++testRequest;
    const hit = await api("cameras/" + id + "/score", "POST", {
      x: corrected ? u : u * width, y: corrected ? v : v * height, space: corrected ? "rectified" : "camera",
      width, height, points: draft.points, source_points_mm: draft.source_points_mm, tolerance_mm: draft.tolerance_mm });
    if (id !== selected || version !== viewVersion || request !== testRequest) return;
    testHit = { ...hit, camera: id, id: "test" };
    $("test-result").hidden = false;
    $("test-result").textContent = hit.code + " · " + hit.score + " points · board (" + hit.board_x_mm + ", " + hit.board_y_mm +
      ") mm · camera (" + hit.camera_x + ", " + hit.camera_y + ") px · " + hit.boundary_mm + " mm to wire" + (hit.uncertain ? " · near a wire" : "");
    renderCalibration();
    selectedHit = "test";
    renderHits();
  }
  bind("calibration-overlay", testPoint);
  bind("rectified-overlay", (event) => testPoint(event, true));
  bind("test-mode", () => {
    pane.classList.toggle("vision-testing", $("test-mode").checked);
    if ($("test-mode").checked && orienting) setOrientationMode(false);
    if (!$("test-mode").checked) clearTest();
  }, "change");
  function clearTest() {
    testRequest++;
    testHit = null;
    if (selectedHit === "test") selectedHit = null;
    $("test-result").hidden = true;
    renderCalibration();
    renderHits();
  }

  function hitMark(x, y, kind, label = "", id = "") {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return "";
    const point = ' transform="translate(' + x + ' ' + y + ')"';
    return '<g class="vision-hit ' + kind + '"' + point + (id ? ' data-hit="' + escape(id) + '"' : "") +
      '><circle r="19"/><text y="1">' + escape(label) + "</text></g>";
  }

  function renderHits() {
    if (!geometry) return;
    const hits = [...history.values()].filter((hit) => hit.turn_id === turn && !cleared.has(hit.id) && hit.decision !== "reject")
      .sort((a, b) => a.throw_number - b.throw_number).slice(-3);
    if (testHit) hits.push(testHit);
    const chosen = hits.find((hit) => hit.id === selectedHit) || hits.find((hit) => hit.id === activeHit) || hits.at(-1);
    const renderKey = JSON.stringify([hits, chosen?.id]);
    if (renderKey === hitRenderKey) return;
    hitRenderKey = renderKey;
    const position = (hit) => hit.correction || hit;
    const kind = (hit) => hit.id === "test" ? "test" : hit.decision === "pending" ? "proposed" : "confirmed";
    const map = (x, y) => [500 + x * 420 / geometry.double_outer_radius_mm, 500 + y * 420 / geometry.double_outer_radius_mm];
    const labels = geometry.sector_order.map((sector, i) => {
      const [x, y] = map(...polar(geometry.double_outer_radius_mm * 1.11, i * geometry.sector_angle_degrees));
      return '<text class="vision-hit-sector" x="' + x + '" y="' + y + '">' + sector + "</text>";
    }).join("");
    const markers = hits.map((hit) => {
      const hitPoint = position(hit);
      const [x, y] = map(hitPoint.board_x_mm, hitPoint.board_y_mm).map((v) => Math.min(975, Math.max(25, v)));
      return hitMark(x, y, kind(hit), hit.id === "test" ? "×" : hit.throw_number, hit.id);
    }).join("");
    $("detection-board").innerHTML = '<svg viewBox="0 0 1000 1000" aria-label="Dartboard scoring regions and hits">' +
      draw(geometry, map, position(chosen || {}).code, true) + labels + markers + "</svg>";
    $("hit-list").innerHTML = hits.map((hit) => btn((hit.id === "test" ? "Test" : "#" + hit.throw_number + " " + kind(hit)) +
      " · " + position(hit).code, "hit", hit.id)).join("");
    if (!chosen) {
      $("detection-latest").textContent = "Waiting for a test click or a detection.";
      return;
    }
    const hit = position(chosen);
    const cameraLinks = Object.entries(chosen.diagnostics || {}).map(([camera, files]) =>
      '<li>Camera ' + escape(camera) + " · " + Object.entries(files).map(([stage, file]) => '<a href="' +
        escape(url("detection/events/" + encodeURIComponent(chosen.id) + "/diagnostics/" + encodeURIComponent(file))) + '" target="_blank" rel="noopener">' +
        escape({ before: "Before", after: "After", mask: "Mask", annotated: "Tip comparison" }[stage]) + "</a>").join(" · ") + "</li>").join("");
    const evidence = (chosen.camera_results || []).map((result) =>
      "Camera " + result.camera_id + " " + (result.code || result.rejected) + " (" + Math.round(result.quality * 100) + "%)" +
      (result.method ? " · " + result.method : "") + (result.tip_difference_px != null ? " · AI/OpenCV " + result.tip_difference_px + " px apart" : "") +
      (result.ai_missed ? " · AI missed" : "")).join(" · ");
    $("detection-latest").innerHTML = "<strong>" + escape(hit.code) + " · " + hit.score + " points</strong><p>" +
      escape(kind(chosen)) + " · (" + hit.board_x_mm + ", " + hit.board_y_mm + ") mm" + (hit.uncertain ? " · near a wire" : "") + "</p>" +
      (chosen.confidence ? "<p>" + escape(chosen.confidence) + " camera agreement · " + Math.round(chosen.quality * 100) + "% detection quality · " + escape(evidence) + "</p>" : "") +
      (chosen.decision === "pending" ? '<div class="vision-toolbar">' + btn("Accept", "decision", "accept") + btn("Correct", "decision", "correct") +
        btn("Reject", "decision", "reject") + "</div>" : "") + (cameraLinks ? "<ul>" + cameraLinks + "</ul>" : "");
    $("detection-latest").dataset.hit = chosen.id;
  }

  function selectHit(event) {
    const marker = event.target.closest("[data-hit]");
    if (marker) {
      selectedHit = marker.dataset.hit;
      renderHits();
    }
  }
  bind("hit-list", selectHit);
  bind("detection-board", selectHit);
  bind("clear-hits", () => { cleared = new Set(history.keys()); activeHit = selectedHit = null; clearTest(); });
  bind("detection-reset", async () => { updateDetection(await api("detection/reset", "POST")); clearTest(); });
  bind("detection-start", async () => { await updateDetectionSettings(); updateDetection(await api("detection/start", "POST")); });
  bind("detection-stop", async () => updateDetection(await api("detection/stop", "POST")));

  function addHit(hit) {
    if (hit.turn_id !== turn) return;
    const previous = history.get(hit.id);
    if (previous && previous.decision !== "pending" && hit.decision === "pending") return;
    history.set(hit.id, hit);
    if (!previous) {
      activeHit = hit.id;
      if (history.size > 20) history.delete(history.keys().next().value);
    }
  }

  function updateDetection(data) {
    if (data.turn_id !== turn) {
      turn = data.turn_id;
      history.clear();
      cleared.clear();
      activeHit = selectedHit = null;
    }
    if (data.latest) addHit(data.latest);
    const verified = data.cameras?.filter((camera) => state(camera).state === "verified").length || 0;
    $("detection-status").textContent = data.running ? "Running · " + (verified ? verified + " verified cameras" : "no verified cameras") : "Stopped";
    $("detection-status").classList.toggle("connected", data.running);
    if (!$("detection-debug").dataset.initialized) {
      $("detection-debug").checked = data.settings.debug;
      $("detection-record").checked = data.settings.record_dataset;
      $("detection-sensitivity").value = data.settings.sensitivity;
      $("detection-stabilization").value = data.settings.stabilization_seconds;
      $("detection-debug").dataset.initialized = "true";
    }
    renderHits();
  }
  async function updateDetectionSettings() {
    await api("detection/settings", "PUT", { debug: $("detection-debug").checked, record_dataset: $("detection-record").checked,
      sensitivity: +$("detection-sensitivity").value, stabilization_seconds: +$("detection-stabilization").value });
  }

  async function review(id, action, correction) {
    const data = await api("detection/events/" + encodeURIComponent(id), "POST", { action, correction });
    addHit(data.event);
    renderHits();
  }
  bind("detection-latest", async (event) => {
    const button = event.target.closest("[data-decision]");
    if (!button) return;
    const hit = history.get($("detection-latest").dataset.hit);
    if (!hit) return;
    if (button.dataset.decision === "correct") {
      $("correct-dialog").dataset.hit = hit.id;
      $("correct-x").value = Number(hit.board_x_mm).toFixed(1);
      $("correct-y").value = Number(hit.board_y_mm).toFixed(1);
      $("correct-error").textContent = "";
      $("correct-dialog").showModal();
    } else {
      button.disabled = true;
      try { await review(hit.id, button.dataset.decision); }
      finally { button.disabled = false; }
    }
  });
  bind("correct-form", async (event) => {
    event.preventDefault();
    await review($("correct-dialog").dataset.hit, "correct", { board_x_mm: +$("correct-x").value, board_y_mm: +$("correct-y").value });
    $("correct-dialog").close();
  }, "submit", (message) => { $("correct-error").textContent = message; });


  let settings = null;
  let previewQueue = Promise.resolve();
  let previewTimer, pendingSlider;
  const settingsMessage = (message) => { $("settings-message").textContent = message; };
  const settingField = (name) => $("settings-fields").querySelector('[name="' + name + '"]');
  const settingValue = (name) => settingField(name).value;
  const selectField = (name, label, values, current, className = "") =>
    '<label class="' + className + '">' + label + '<select class="form-select" name="' + name + '">' + options(values, current) + "</select></label>";
  const numberField = (name, label, value, minimum, maximum, step) =>
    '<label>' + label + '<input class="form-control" type="number" name="' + name + '" value="' + escape(value) + '" min="' + minimum +
      '" max="' + maximum + '" step="' + step + '" required></label>';
  const checkField = (name, label, checked) =>
    '<label class="form-check"><input class="form-check-input" type="checkbox" name="' + name + '"' + (checked ? " checked" : "") + "> " + label + "</label>";

  async function openSettings(id) {
    const camera = getCamera(id);
    if (!camera || $("settings-dialog").open) return;
    const [{ lens }, capability] = await Promise.all([api("cameras/" + id + "/calibration"), api("cameras/" + id + "/capabilities")]);
    if ($("settings-dialog").open) return;
    settings = { id, camera, token: null, available: capability, ready: true, counter: 0 };
    $("settings-title").textContent = "Camera " + id + " settings";
    const selections = [["auto", "Automatic assignment"], ["disabled", "Unassigned"], ...devices.map((device) =>
      [device.path, device.name + (device.usb ? " · " + device.usb.topology : "") + (device.duplicate_identity ? " · duplicate identity" : "")])];
    if (!selections.some(([path]) => path === camera.configured_device)) selections.push([camera.configured_device, camera.configured_device + " (unavailable)"]);
    $("settings-fields").innerHTML = selectField("device", "Capture device", selections, camera.configured_device, "vision-device-field") +
      '<div class="vision-camera-form vision-device-field" id="vision-capture-fields"></div>' +
      selectField("rotation", "Rotation", [0, 90, 180, 270].map((value) => [value, value + "°"]), camera.rotation) +
      checkField("flip_horizontal", "Flip horizontally", camera.flip_horizontal) + checkField("flip_vertical", "Flip vertically", camera.flip_vertical) +
      numberField("display_zoom", "Software display zoom", camera.display_zoom, 1, 4, .1) +
      numberField("pan_x", "Horizontal display pan", camera.display_pan[0], 0, 1, .01) +
      numberField("pan_y", "Vertical display pan", camera.display_pan[1], 0, 1, .01) +
      '<details class="vision-device-field"><summary>Lens correction</summary><div class="vision-camera-form">' +
      numberField("distortion_k1", "Lens K1", lens.distortion_k1, -1, 1, .001) + numberField("distortion_k2", "Lens K2", lens.distortion_k2, -1, 1, .001) +
      '<label class="vision-device-field">Optional 3 × 3 intrinsics (JSON)<input class="form-control" name="lens_matrix" value="' +
      escape(lens.lens_matrix ? JSON.stringify(lens.lens_matrix) : "") + '"></label>' +
      '<label class="vision-device-field">Optional OpenCV distortion coefficients (JSON)<input class="form-control" name="lens_coefficients" value="' +
      escape(lens.lens_coefficients ? JSON.stringify(lens.lens_coefficients) : "") + '"></label></div></details>';
    const image = $("settings-preview");
    image.hidden = !camera.connected;
    if (camera.connected) image.src = stream(id);
    renderModes(camera.pixel_format, camera.requested_width || camera.width, camera.requested_height || camera.height, camera.configured_fps);
    renderControls(capability.controls);
    settingsMessage("Image controls preview live. Apply saves changes. Cancel restores the previous camera controls.");
    $("settings-dialog").showModal();
  }

  function renderModes(format, width, height, fps) {
    const modes = settings.available.modes;
    const formats = [...new Set(modes.map((item) => item.pixel_format))];
    if (!formats.length) {
      $("capture-fields").innerHTML = settings.camera.simulation ?
        numberField("width", "Width", width, 160, 7680, 1) + numberField("height", "Height", height, 120, 4320, 1) + numberField("fps", "Frame rate", fps, 1, 120, .001) : "";
      return;
    }
    if (!formats.includes(format)) format = formats.includes("MJPG") ? "MJPG" : formats[0];
    const sizes = modes.filter((item) => item.pixel_format === format);
    const size = sizes.find((item) => item.width === width && item.height === height) || sizes[0];
    const rates = size.fps;
    if (rates.length && !rates.some((rate) => Math.abs(rate - fps) < .01)) fps = rates[0];
    $("capture-fields").innerHTML = selectField("pixel_format", "Pixel format", formats.map((value) => [value, value]), format) +
      selectField("resolution", "Resolution", sizes.map(({ width, height }) => [width + "x" + height, width + " × " + height]), size.width + "x" + size.height) +
      (rates.length ? selectField("fps", "Frame rate", rates.map((rate) => [rate, rate + " FPS"]), fps) : numberField("fps", "Frame rate", fps, 1, 240, .001));
  }

  const controlsPath = (session) => "cameras/" + session.id + "/settings/";
  const controlLabels = {
    exposure_auto: "Exposure mode", auto_exposure: "Exposure mode", exposure_absolute: "Exposure time",
    exposure_time_absolute: "Exposure time", exposure_dynamic_framerate: "Dynamic frame rate",
    white_balance_automatic: "Automatic white balance", white_balance_temperature_auto: "Automatic white balance",
    focus_absolute: "Hardware focus", focus_automatic_continuous: "Continuous autofocus", zoom_absolute: "Hardware zoom"
  };
  function renderControls(controls) {
    settings.controls = controls;
    $("settings-defaults").disabled = !Object.keys(controls).length;
    $("image-controls").innerHTML = Object.entries(controls).map(([name, control]) => {
      const caption = escape(controlLabels[name] || name.replaceAll("_", " ").replace(/^\w/, (char) => char.toUpperCase()));
      const disabled = control.inactive ? ' disabled title="Adjust the corresponding automatic mode first"' : "";
      const attributes = ' data-control="' + escape(name) + '"' + disabled;
      if (Object.keys(control.options).length) return '<label>' + caption + '<select class="form-select"' + attributes + '>' +
        options(Object.entries(control.options), control.value) + "</select></label>";
      if (control.type === "bool") return '<label class="form-check"><input class="form-check-input" type="checkbox"' + attributes +
        (control.value ? " checked" : "") + "> " + caption + "</label>";
      return '<label>' + caption + ' <output>' + control.value + '</output><input type="range" min="' + control.min + '" max="' + control.max +
        '" step="' + (control.step || 1) + '" value="' + control.value + '"' + attributes + "></label>";
    }).join("") || '<p class="panel-hint vision-device-field">No adjustable image controls for the current selection.</p>';
  }

  function previewValues(values, replace = true) {
    const session = settings;
    const request = ++settings.counter;
    previewQueue = previewQueue.catch(() => {}).then(async () => {
      if (settings !== session) return;
      if (!session.token) {
        const { token } = await api(controlsPath(session) + "preview", "POST");
        session.token = token;
      }
      const { controls } = await api(controlsPath(session) + "preview", "PUT", { token: session.token, values });
      if (request === session.counter && replace) renderControls(controls);
    });
    previewQueue.catch((error) => settingsMessage(error.message));
    return previewQueue;
  }

  function flushSlider() {
    clearTimeout(previewTimer);
    if (!pendingSlider) return previewQueue;
    const values = pendingSlider;
    pendingSlider = null;
    return previewValues(values, false);
  }

  bind("image-controls", (event) => {
    const slider = event.target;
    if (slider.type !== "range") return;
    slider.previousElementSibling.value = slider.value;
    pendingSlider = { ...pendingSlider, [slider.dataset.control]: +slider.value };
    clearTimeout(previewTimer);
    previewTimer = setTimeout(flushSlider, 160);
  }, "input", settingsMessage);
  bind("image-controls", async (event) => {
    const field = event.target;
    if (!field.dataset.control) return;
    if (field.type === "range") return flushSlider();
    await flushSlider();
    const value = field.type === "checkbox" ? Number(field.checked) : +field.value;
    await previewValues({ [field.dataset.control]: value });
    settingsMessage("Previewing camera controls. Apply saves the current values.");
  }, "change", settingsMessage);
  bind("settings-defaults", async () => {
    if (!settings) return;
    await flushSlider();
    await previewValues(Object.fromEntries(Object.entries(settings.controls).filter(([, control]) => control.default !== undefined)
      .map(([name, control]) => [name, control.default])));
    settingsMessage("Previewing device defaults. Apply saves them, and Cancel restores your previous settings.");
  }, "click", settingsMessage);

  bind("settings-fields", async (event) => {
    if (!settings) return;
    const name = event.target.name;
    if (name === "device") {
      const session = settings;
      const path = event.target.value;
      session.ready = false;
      try {
        await flushSlider().catch(() => {});
        if (session.token) {
          await api(controlsPath(session) + "cancel", "POST", { token: session.token });
          session.token = null;
        }
        const capability = path === "disabled" ? { modes: [], controls: {} } :
          await api("cameras/" + session.id + "/capabilities" + (path === "auto" ? "" : "?device=" + encodeURIComponent(path)));
        if (settings !== session || path !== settingValue("device")) return;
        session.available = capability;
        renderModes(session.camera.pixel_format, session.camera.requested_width, session.camera.requested_height, session.camera.configured_fps);
        const sameDevice = path === "auto" || getDevice(path) === getDevice(session.camera.device);
        renderControls(sameDevice ? capability.controls : {});
        settingsMessage(sameDevice ? "Image controls preview live." : "Apply the device assignment to open its live preview and image controls.");
        session.ready = true;
      } catch (error) {
        settingsMessage(error.message);
      }
    } else if (name === "pixel_format" || name === "resolution") {
      const [width, height] = settingValue("resolution").split("x").map(Number);
      renderModes(settingValue("pixel_format"), width, height, +settingValue("fps"));
    }
  }, "change", settingsMessage);

  bind("settings-form", async (event) => {
    event.preventDefault();
    if (!settings?.ready) throw new Error("Wait for the selected camera capabilities.");
    const session = settings;
    const button = event.submitter;
    button.disabled = true;
    try {
      await flushSlider();
      const matrix = settingValue("lens_matrix");
      const coefficients = settingValue("lens_coefficients");
      const fields = {
        device: settingValue("device"), rotation: +settingValue("rotation"), flip_horizontal: settingField("flip_horizontal").checked,
        flip_vertical: settingField("flip_vertical").checked, display_zoom: +settingValue("display_zoom"), display_pan: [+settingValue("pan_x"), +settingValue("pan_y")],
        lens: { distortion_k1: +settingValue("distortion_k1"), distortion_k2: +settingValue("distortion_k2"),
          lens_matrix: matrix ? JSON.parse(matrix) : null, lens_coefficients: coefficients ? JSON.parse(coefficients) : null },
        preview_token: session.token
      };
      if (settingField("resolution")) {
        [fields.width, fields.height] = settingValue("resolution").split("x").map(Number);
        fields.pixel_format = settingValue("pixel_format");
      } else if (settingField("width")) {
        fields.width = +settingValue("width");
        fields.height = +settingValue("height");
      }
      if (settingField("fps")) fields.fps = +settingValue("fps");
      const geometryChanged = Object.keys(fields.lens).some((key) => JSON.stringify(fields.lens[key]) !== JSON.stringify(draft?.[key]));
      await api("cameras/" + session.id, "PUT", fields);
      session.token = null;
      $("settings-dialog").close();
      await refresh();
      if (selected === session.id && geometryChanged && !draftChanged) await loadCalibration(selected);
      if (selected === session.id && geometryChanged && draftChanged) {
        Object.assign(draft, fields.lens);
        changeDraft();
      }
      notice("Camera " + session.id + " settings saved.", "success");
    } finally {
      button.disabled = false;
    }
  }, "submit", settingsMessage);

  $("settings-dialog").addEventListener("close", async () => {
    const session = settings;
    clearTimeout(previewTimer);
    pendingSlider = null;
    $("settings-preview").removeAttribute("src");
    await previewQueue.catch(() => {});
    if (session?.token) {
      try { await api("cameras/" + session.id + "/settings/cancel", "POST", { token: session.token }); }
      catch (error) { notice(error.message); }
    }
    if (settings === session) settings = null;
  });
  pane.querySelectorAll("[data-close-dialog]").forEach((button) => button.addEventListener("click", () => button.closest("dialog").close()));


  const diagnosticStages = [
    ["raw", "Raw capture"], ["corrected", "Lens and orientation correction"], ["grayscale", "Grayscale"],
    ["canny", "Canny edges"], ["threshold", "Binary threshold"], ["contours", "Detected contours"],
    ["ellipses", "Fitted ellipses"], ["landmarks", "Calibration landmarks"], ["before", "Before / reference"],
    ["after", "After / last processed frame"], ["motion", "Motion difference"], ["mask", "Detection mask"],
    ["tip", "Dart shaft and estimated tip"], ["rectified", "Perspective-rectified board"]
  ];
  $("debug-stage").innerHTML = options(diagnosticStages, "raw");
  $("log-download").href = url("diagnostics/logs?download=true");
  let diagnosticBusy = false, diagnosticVersion = 0, debugImageUrl, debugImageFilename;
  let frozen = false, logPaused = false, logCutoff = "", logs = [];

  async function refreshDiagnosticFrame() {
    if (diagnosticBusy || frozen || !visible || section !== "diagnostics") return;
    if (!$("detection-debug").checked) {
      $("debug-image").hidden = true;
      $("debug-download").disabled = true;
      $("debug-message").textContent = "Enable Debug Mode to view processing stages.";
      return;
    }
    const camera = +$("debug-camera").value;
    if (!camera) return;
    const stage = $("debug-stage").value;
    diagnosticBusy = true;
    const version = diagnosticVersion;
    try {
      const response = await fetch(url("cameras/" + camera + "/diagnostics/" + stage), { cache: "no-store" });
      if (!response.ok) throw new Error((await response.json()).detail);
      const data = await response.blob();
      if (version !== diagnosticVersion || frozen || !visible || section !== "diagnostics") return;
      if (debugImageUrl) URL.revokeObjectURL(debugImageUrl);
      debugImageUrl = URL.createObjectURL(data);
      debugImageFilename = "camera-" + camera + "-" + stage + ".jpg";
      $("debug-image").src = debugImageUrl;
      $("debug-image").hidden = false;
      $("debug-message").textContent = "";
      $("debug-download").disabled = false;
    } catch (error) {
      if (version === diagnosticVersion) {
        $("debug-message").textContent = error.message;
        $("debug-image").hidden = true;
        $("debug-download").disabled = true;
      }
    } finally {
      diagnosticBusy = false;
    }
  }

  async function refreshDiagnostics() {
    if (!visible || section !== "diagnostics") return;
    const [info, logData] = await Promise.all([api("diagnostics"), logPaused ? null : api("diagnostics/logs")]);
    if (!visible || section !== "diagnostics") return;
    const metrics = info.detection;
    const cpu = info.cpu;
    $("metrics").innerHTML = '<p><strong>Detection</strong> · ' + metrics.processing_fps + " processed frames/s · " + metrics.latency_ms +
      " ms processing · CPU " + cpu.cores + " cores" + (cpu.load_average ? " · load " + cpu.load_average[0].toFixed(2) : "") +
      (cpu.memory_rss_mb ? " · Vision memory " + cpu.memory_rss_mb + " MB" : "") +
      (metrics.latest?.confidence ? " · last camera agreement " + escape(metrics.latest.confidence) : "") +
      "</p>" + metrics.cameras.map((camera) => "<p>Camera " + camera.id + " · " + camera.measured_fps + " capture FPS · " +
        camera.dropped_frames + " read failures · " + escape(camera.capture_format || "format unavailable") + " · " + stateLabel(camera) +
        " · " + escape(state(camera).reason) + "</p>").join("");
    $("usb-devices").textContent = info.devices.map((device) => [
      device.name + (device.duplicate_identity ? " [duplicate USB identity]" : device.duplicate_serial ? " [shared USB serial]" : ""), "Capture path " + device.path,
      "Video nodes " + (device.aliases || [device.real_path]).join(", "),
      device.usb && JSON.stringify(device.usb, null, 2), device.v4l2
    ].filter(Boolean).join("\n")).join("\n\n") || "No USB capture endpoints detected.";
    if (logData && !logPaused) {
      logs = logData.entries;
      renderLogs();
    }
    await refreshDiagnosticFrame();
  }

  function renderLogs() {
    const stage = $("log-stage").value;
    const components = [...new Set(logs.map((entry) => entry.stage))].sort();
    const choices = options([["", "All"], ...components.map((name) => [name, name])], stage);
    if ($("log-stage").dataset.options !== choices) {
      $("log-stage").innerHTML = choices;
      $("log-stage").dataset.options = choices;
    }
    const level = $("log-level").value, camera = $("log-camera").value;
    const search = $("log-search").value.trim().toLowerCase();
    const entries = logs.filter((item) => item.timestamp > logCutoff && (!level || item.severity === level) &&
      (!stage || item.stage === stage) && (!camera || String(item.camera_id ?? "service") === camera) &&
      JSON.stringify(item).toLowerCase().includes(search));
    $("log-entries").textContent = entries.map((entry) => new Date(entry.timestamp).toLocaleString() + "  " + entry.severity + "  " +
      (entry.camera_id ? "Camera " + entry.camera_id + "  " : "") + entry.stage + "  " + entry.message +
      (Object.keys(entry.details).length ? "  " + JSON.stringify(entry.details) : "")).join("\n") || "No entries match the current filters.";
  }
  for (const input of ["log-search", "log-level", "log-camera", "log-stage"]) bind(input, renderLogs, "input");
  bind("log-pause", () => { logPaused = !logPaused; $("log-pause").textContent = logPaused ? "Resume" : "Pause"; });
  bind("log-clear", () => { logCutoff = logs.at(-1)?.timestamp || new Date().toISOString(); renderLogs(); });
  bind("freeze", () => {
    frozen = !frozen;
    $("freeze").textContent = frozen ? "Resume frames" : "Freeze frame";
    if (!frozen) refreshDiagnosticFrame();
  });
  bind("debug-download", () => {
    if (!debugImageUrl) return;
    const link = document.createElement("a");
    link.href = debugImageUrl;
    link.download = debugImageFilename;
    link.click();
  });
  for (const id of ["debug-camera", "debug-stage"]) bind(id, () => {
    diagnosticVersion++;
    frozen = false;
    $("freeze").textContent = "Freeze frame";
    return refreshDiagnosticFrame();
  }, "change");
  for (const id of ["detection-debug", "detection-record", "detection-sensitivity", "detection-stabilization"]) bind(id, async () => {
    await updateDetectionSettings();
    if (id === "detection-debug") {
      diagnosticVersion++;
      frozen = false;
      $("freeze").textContent = "Freeze frame";
      await refreshDiagnosticFrame();
    }
  }, "change");

  async function loadHitHistory() {
    const { events } = await api("detection/events");
    for (const event of events) addHit(event);
    renderHits();
  }

  function connectEvents() {
    if (socket && socket.readyState < WebSocket.CLOSING) return;
    const target = new URL("detection/ws", base);
    target.protocol = base.protocol === "https:" ? "wss:" : "ws:";
    socket = new WebSocket(target);
    socket.addEventListener("message", async (message) => {
      try {
        const event = JSON.parse(message.data);
        if (event.type === "status") { updateDetection(event.data); await loadHitHistory(); }
        if (event.type === "detection") {
          if (event.data.turn_id !== turn) updateDetection(await api("detection"));
          addHit(event.data);
          renderHits();
        }
      } catch (error) { notice(error.message); }
    });
  }

  async function activate() {
    visible = true;
    await refresh();
    if (!visible || !geometry) return;
    connectEvents();
    queueViews(0);
  }

  function deactivate() {
    visible = false;
    tune?.deactivate();
    socket?.close();
    clearTimeout(viewTimer);
    $("cameras").replaceChildren();
    for (const dialog of pane.querySelectorAll("dialog[open]")) dialog.close();
  }

  const tab = document.getElementById("tab-vision");
  tab.addEventListener("shown.bs.tab", activate);
  tab.addEventListener("hide.bs.tab", deactivate);
  if (pane.classList.contains("active")) activate();
  setInterval(() => {
    if (visible && !document.hidden) {
      refresh();
      if (geometry) connectEvents();
    }
  }, 2500);
  setInterval(() => {
    if (!visible || document.hidden) return;
    if (section === "calibration" && $("advanced-editor").open && !frameId && Date.now() - lastView > 650) loadViews();
    if (section === "diagnostics") refreshDiagnosticFrame();
  }, 650);
})();
