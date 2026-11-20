// Three-camera setup. Every camera keeps its own frozen image and draft.
window.createVisionSetup = ({ api, cameras, geometry, openGuided, identify, onSaved }) => {
  const dialog = document.getElementById("vision-setup-dialog");
  const cards = document.getElementById("vision-setup-cards");
  const status = document.getElementById("vision-setup-status");
  const captureButton = document.getElementById("vision-setup-capture");
  const summary = document.getElementById("vision-setup-summary");
  const { escape, transform, orientLandmarks, drawReferenceField } = window.VisionBoard;
  const sessions = new Map();
  let summaryKey = "";
  const path = (id, suffix = "") => `cameras/${id}/calibration${suffix}`;
  const sectorOptions = () => [...geometry().sector_order].sort((a, b) => a - b)
    .map((value) => `<option value="${value}">${value}</option>`).join("");
  const qualityText = (quality) => quality?.ok ? "Alignment passed" :
    quality ? quality.reason || "Alignment needs adjustment" : "Choose a field, then check alignment";

  function updateSummary() {
    const key = JSON.stringify(cameras().map((camera) => [camera.id, camera.connected, camera.verification?.state, camera.verification?.reason]));
    if (key === summaryKey) return;
    summaryKey = key;
    summary.innerHTML = cameras().map((camera) => `<article class="vision-setup-summary-card">
      <strong>Camera ${camera.id}</strong><span class="vision-status ${camera.connected ? "connected" : ""}">${camera.connected ? "Connected" : "Disconnected"}</span>
      <p>${escape(camera.verification?.reason || "Waiting for camera")}</p></article>`).join("");
    if (dialog.open) render();
  }

  function drawCard(session) {
    const { camera, capture, draft, quality, saved } = session;
    let outline = "";
    if (capture && draft) {
      try {
        const project = transform(draft.points, draft.source_points_mm || geometry().board_corners_mm,
          geometry().double_outer_radius_mm);
        const scaled = (x, y) => project(x, y).map((value) => value * 1000);
        outline = drawReferenceField(geometry(), scaled, session.sector);
      } catch (_) { /* The capture remains usable for guided points. */ }
    }
    return `<article class="vision-setup-card" data-camera="${camera.id}">
      <div class="vision-setup-card-head"><h4>Camera ${camera.id}</h4><span class="vision-status ${camera.connected ? "connected" : ""}">${camera.connected ? "Connected" : "Disconnected"}</span></div>
      <p class="panel-hint">${escape(saved ? "Saved and verified" : session.error || (capture ? qualityText(quality) : "Waiting for a clear-board capture"))}</p>
      ${camera.verification?.state === "identification_required" ? `<p class="vision-setup-identity-hint">Confirm this camera’s identity before saving.</p>` : ""}
      <div class="vision-setup-image">${capture ? `<img src="data:image/jpeg;base64,${capture.original}" alt="Frozen view from Camera ${camera.id}">
        <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">${outline}</svg>` : `<span>Camera view appears after capture</span>`}</div>
      ${capture ? `<label>Visible numbered field <select class="form-select" data-sector="${camera.id}">${sectorOptions()}</select></label>
        <p class="panel-hint">Click inside that field on the camera image. The blue area must match the printed number.</p>
        <div class="vision-setup-card-actions"><button type="button" class="btn btn-outline-primary" data-action="check">Check alignment</button>
          <button type="button" class="btn btn-outline-secondary" data-action="identity">Camera identity</button>
          <button type="button" class="btn btn-outline-secondary" data-action="guided">Guided points</button></div>
        <label class="form-check"><input class="form-check-input" type="checkbox" data-confirm="${camera.id}" ${saved ? "checked disabled" : ""}> The blue field matches the printed number</label>
        <button type="button" class="btn btn-primary" data-action="save" ${!quality?.ok || !session.oriented || !session.confirmed || saved ? "disabled" : ""}>${saved ? "Saved" : "Save Camera " + camera.id}</button>` :
        `<div class="vision-setup-card-actions"><button type="button" class="btn btn-outline-secondary" data-action="identity">Camera identity</button></div>`}
    </article>`;
  }

  function render() {
    cards.innerHTML = cameras().map((camera) => {
      const session = sessions.get(camera.id) || { sector: 20 };
      session.camera = camera;
      return drawCard(session);
    }).join("");
    for (const session of sessions.values()) {
      const select = cards.querySelector(`[data-sector="${session.camera.id}"]`);
      if (select) select.value = session.sector;
      const confirm = cards.querySelector(`[data-confirm="${session.camera.id}"]`);
      if (confirm && !session.saved) confirm.checked = Boolean(session.confirmed);
    }
  }

  async function captureAll() {
    captureButton.disabled = true;
    sessions.clear();
    render();
    for (const camera of cameras()) {
      status.textContent = `Capturing Camera ${camera.id} of 3…`;
      const session = { camera, sector: 20, quality: null, oriented: false, confirmed: false, saved: false };
      sessions.set(camera.id, session);
      if (!camera.connected) { session.error = "Connect this camera before setup."; render(); continue; }
      try {
        const [current, capture] = await Promise.all([api(path(camera.id)), api(path(camera.id, "/capture"), "POST")]);
        session.capture = capture;
        session.draft = current.calibration;
        try {
          const { proposal } = await api(path(camera.id, "/auto?frame_id=" + encodeURIComponent(capture.frame_id)), "POST");
          session.draft = { ...session.draft, points: proposal.points,
            source_points_mm: proposal.source_points_mm, point_labels: proposal.point_labels };
        } catch (error) { session.error = "Automatic fit needs help. Choose a field or use Guided points. " + error.message; }
      } catch (error) { session.error = error.message; }
      render();
    }
    status.textContent = "Choose a visible field for each connected camera and click it in the matching image.";
    captureButton.disabled = false;
    captureButton.textContent = "Retake all views";
  }

  async function check(session) {
    if (!session.oriented) throw new Error("Choose a field and click it in this camera’s image first.");
    session.error = "Checking the frozen board image…"; render();
    const request = { ...session.draft, frame_id: session.capture.frame_id };
    let quality = await api(path(session.camera.id, "/quality"), "POST", request);
    if (!quality.ok) {
      const refined = await api(path(session.camera.id, "/refine"), "POST", request);
      if (refined.proposal) {
        session.draft = { ...session.draft, ...refined.proposal };
        quality = refined.quality;
      }
    }
    session.quality = quality;
    session.error = quality.ok ? "Alignment passed. Confirm the field and save this camera." :
      "Alignment needs more reference points. Choose Guided points.";
    render();
  }

  async function save(session) {
    if (!session.quality?.ok || !session.oriented || !session.confirmed) throw new Error("Check and confirm the field before saving.");
    session.error = "Checking the live board and saving…"; render();
    const { quality } = await api(path(session.camera.id), "PUT", { ...session.draft,
      frame_id: session.capture.frame_id, connection: session.capture.connection, orientation_confirmed: true });
    session.quality = quality;
    session.saved = true;
    session.error = "Saved and verified";
    render();
    await onSaved(session.camera.id);
    updateSummary();
  }

  captureButton.addEventListener("click", () => captureAll().catch((error) => {
    status.textContent = error.message; captureButton.disabled = false;
  }));
  cards.addEventListener("change", (event) => {
    const id = +(event.target.dataset.sector || event.target.dataset.confirm);
    const session = sessions.get(id);
    if (!session) return;
    if (event.target.dataset.sector) { session.sector = +event.target.value; session.oriented = false; session.confirmed = false; session.quality = null; render(); }
    else { session.confirmed = event.target.checked; render(); }
  });
  cards.addEventListener("click", async (event) => {
    const card = event.target.closest("[data-camera]");
    if (!card) return;
    const session = sessions.get(+card.dataset.camera);
    const action = event.target.closest("[data-action]")?.dataset.action;
    try {
      if (action === "identity") return identify(+card.dataset.camera);
      if (action === "guided") { dialog.close(); return openGuided(+card.dataset.camera); }
      if (!session?.capture) return;
      if (action === "check") return await check(session);
      if (action === "save") return await save(session);
      if (event.target.closest(".vision-setup-image")) {
        const image = card.querySelector(".vision-setup-image img");
        const bounds = image.getBoundingClientRect();
        const click = [(event.clientX - bounds.left) / bounds.width, (event.clientY - bounds.top) / bounds.height];
        const project = transform(session.draft.points, session.draft.source_points_mm || geometry().board_corners_mm,
          geometry().double_outer_radius_mm);
        const points = orientLandmarks(geometry(), project, click,
          session.draft.source_points_mm || geometry().board_corners_mm, session.sector);
        if (points) session.draft = { ...session.draft, points };
        session.oriented = true;
        session.confirmed = false;
        session.quality = null;
        session.error = `Check that the highlighted area is field ${session.sector}, then check alignment.`;
        render();
      }
    } catch (error) { if (session) { session.error = error.message; render(); } else status.textContent = error.message; }
  });
  document.getElementById("vision-setup-close").addEventListener("click", () => dialog.close());
  return { open() { updateSummary(); render(); dialog.showModal(); }, updateSummary };
};
