// Guided scoring check and bounded calibration proposals from frozen throws.
window.createVisionTune = ({ api, url, geometry, cameras, onSaved }) => {
  const $ = (name) => document.getElementById("vision-tune-" + name);
  const { escape, polar, draw } = window.VisionBoard;
  const colors = { 1: "#65b6ff", 2: "#ffca76", 3: "#b2eeaa" };
  const reviews = new Map();
  const drafts = new Map();
  const actualScores = new Map();
  const proposals = new Map();
  let events = [], selectedId = "", latestId = "", running = false, loading = false, active = false;
  const current = () => events.find((event) => event.id === selectedId);
  const setMessage = (message) => { $("message").textContent = message; };

  function board(event) {
    const geo = geometry();
    if (!geo) return;
    const scale = 420 / geo.double_outer_radius_mm;
    const project = (x, y) => [500 + x * scale, 500 + y * scale];
    const labels = geo.sector_order.map((value, index) => {
      const [x, y] = project(...polar(geo.double_outer_radius_mm * 1.12, index * geo.sector_angle_degrees));
      return `<text class="vision-grid-label" x="${x}" y="${y}">${value}</text>`;
    }).join("");
    const markers = (event?.camera_results || []).filter((item) => item.code).map((item) => {
      const [x, y] = project(item.board_x_mm, item.board_y_mm);
      return `<g><circle cx="${x}" cy="${y}" r="19" fill="${colors[item.camera_id]}" stroke="#101827" stroke-width="5"/>
        <text x="${x}" y="${y + 7}" text-anchor="middle" fill="#101827" font-size="22" font-weight="700">${item.camera_id}</text></g>`;
    }).join("");
    $("board").innerHTML = `<svg viewBox="0 0 1000 1000" role="img" aria-label="Camera guesses for the selected throw">${draw(geo, project, null, true)}${labels}${markers}</svg>`;
  }

  function render() {
    const event = current();
    board(event);
    $("start").textContent = running ? "Reset and start again" : "Start session";
    $("event").innerHTML = events.map((item) => `<option value="${item.id}">Throw ${item.throw_number} · ${escape(item.code || "No score")} · ${escape(item.confidence)}</option>`).join("");
    $("event").value = selectedId;
    const counts = Object.fromEntries([1, 2, 3].map((id) => [id, [...reviews.values()].filter((choice) =>
      choice[id] === "wrong" && Object.values(choice).includes("correct")).length]));
    $("progress").textContent = `${reviews.size} reviewed · trusted comparisons for correction: ` +
      [1, 2, 3].map((id) => `Camera ${id} ${counts[id]}/4`).join(" · ");
    $("propose").disabled = !Object.values(counts).some((count) => count >= 4);
    $("actual").value = event ? actualScores.get(event.id) || "" : "";
    if (!event) {
      $("cameras").innerHTML = cameras().map((camera) => `<article class="vision-tune-camera"><h4>Camera ${camera.id}</h4><p>Waiting for a throw</p></article>`).join("");
      return;
    }
    const selected = drafts.get(event.id) || reviews.get(event.id) || {};
    const actual = (actualScores.get(event.id) || "").trim().toUpperCase();
    $("cameras").innerHTML = cameras().map((camera) => {
      const result = event.camera_results.find((item) => item.camera_id === camera.id);
      const file = event.diagnostics?.[String(camera.id)]?.annotated;
      const image = file ? `<img src="${url(`detection/events/${event.id}/diagnostics/${file}`)}" alt="Camera ${camera.id} frozen throw image with detected tip">` :
        `<div class="vision-tune-empty">No frozen dart image</div>`;
      const chosen = selected[camera.id] || "skip";
      const comparison = actual && result?.code ? (result.code.toUpperCase() === actual ? "Score matches the entered hit." :
        `Score differs from the entered ${actual}.`) : "";
      const method = { ai: "AI tip", hybrid: "AI and OpenCV agreed", opencv: "OpenCV tip" }[result?.method] ||
        "Detection method unavailable";
      const disagreement = result?.tip_difference_px != null ?
        ` · AI/OpenCV tips ${Math.round(result.tip_difference_px)} px apart${result.ai_disagreement ? " (disagree)" : ""}` : "";
      return `<article class="vision-tune-camera" data-camera="${camera.id}"><div class="vision-setup-card-head"><h4>Camera ${camera.id}</h4>
        <strong style="color:${colors[camera.id]}">${escape(result?.code || "No detection")}</strong></div>${image}
        <p class="vision-tune-result">${escape(method + disagreement)}${result?.quality != null ? " · quality " + Math.round(result.quality * 100) + "%" : ""}</p>
        ${comparison ? `<p class="vision-tune-score-check" data-match="${result.code.toUpperCase() === actual}">${escape(comparison)}</p>` : ""}
        <p>${result?.code ? "Check the numbered marker against the real entry point and score. The red cross in the frozen image is the chosen tip." : "This camera did not detect this throw. It cannot be tuned from this image."}</p>
        <div class="vision-tune-choice">
          ${[["correct", "Correct"], ["wrong", "Wrong"], ["skip", "Skip"]].map(([value, label]) => `<label><input type="radio" name="tune-${camera.id}" value="${value}" ${chosen === value ? "checked" : ""} ${!result?.code ? "disabled" : ""}> ${label}</label>`).join("")}
        </div></article>`;
    }).join("");
  }

  async function refresh() {
    if (!active || loading) return;
    loading = true;
    try {
      const [state, list] = await Promise.all([api("detection"), api("detection/events")]);
      running = state.running;
      events = list.events.slice().reverse();
      if (!selectedId || selectedId === latestId || !events.some((item) => item.id === selectedId)) selectedId = events[0]?.id || "";
      latestId = events[0]?.id || "";
      render();
      if (state.last_error) setMessage(state.last_error);
      else if (running && !events.length) setMessage("Waiting for a dart. Throw in one area, then remove it or continue with a fresh clear board.");
    } catch (error) { setMessage(error.message); }
    finally { loading = false; }
  }

  $("start").addEventListener("click", async () => {
    try {
      const unready = cameras().filter((camera) => camera.verification?.state !== "verified");
      if (unready.length) return setMessage("Complete camera setup first. Camera " + unready.map((item) => item.id).join(", ") +
        " cannot score reliable tuning throws yet.");
      await api("detection/start", "POST");
      await api("detection/reset", "POST");
      reviews.clear(); drafts.clear(); actualScores.clear(); proposals.clear(); $("proposals").replaceChildren();
      selectedId = latestId = "";
      setMessage("Empty board captured. Throw a dart, then check each camera’s guess. Use different areas of the board.");
      await refresh();
    } catch (error) { setMessage(error.message); }
  });
  $("stop").addEventListener("click", async () => {
    try { await api("detection/stop", "POST"); running = false; setMessage("Detection stopped. Reviewed throws remain available until the service restarts."); render(); }
    catch (error) { setMessage(error.message); }
  });
  $("event").addEventListener("change", () => { selectedId = $("event").value; render(); });
  $("actual").addEventListener("input", () => {
    if (selectedId) actualScores.set(selectedId, $("actual").value.trim().toUpperCase());
  });
  $("actual").addEventListener("change", () => {
    if (!selectedId) return;
    actualScores.set(selectedId, $("actual").value.trim().toUpperCase());
    render();
  });
  $("cameras").addEventListener("change", (event) => {
    if (event.target.type !== "radio") return;
    const choices = { ...(drafts.get(selectedId) || reviews.get(selectedId) || {}) };
    choices[+event.target.closest("[data-camera]").dataset.camera] = event.target.value;
    drafts.set(selectedId, choices);
  });
  $("review").addEventListener("click", () => {
    const event = current();
    if (!event) return setMessage("Wait for a detected throw.");
    const choices = drafts.get(event.id) || reviews.get(event.id) || {};
    if (!Object.values(choices).some((value) => value === "correct" || value === "wrong"))
      return setMessage("Mark at least one camera Correct or Wrong. Skip cameras without a useful view.");
    const actual = (actualScores.get(event.id) || "").trim().toUpperCase();
    const inconsistent = event.camera_results.find((result) => choices[result.camera_id] === "correct" &&
      actual && result.code?.toUpperCase() !== actual);
    if (inconsistent) return setMessage(`Camera ${inconsistent.camera_id} is marked Correct, but its score differs from ${actual}. Recheck the dart or the camera choice.`);
    reviews.set(event.id, choices);
    proposals.clear(); $("proposals").replaceChildren();
    setMessage(`Throw ${event.throw_number} reviewed. ${Object.values(choices).includes("wrong") && !Object.values(choices).includes("correct") ?
      "No trusted camera is available for a correction from this throw." : "Try another part of the board."}`);
    render();
  });

  function reviewPayload() {
    return [...reviews].map(([event_id, choices]) => ({ event_id,
      correct_camera_ids: Object.entries(choices).filter(([, value]) => value === "correct").map(([id]) => +id),
      adjust_camera_ids: Object.entries(choices).filter(([, value]) => value === "wrong").map(([id]) => +id) }));
  }

  function renderProposals(errors = []) {
    $("proposals").innerHTML = [...proposals.values()].map((item) => `<article class="vision-tune-proposal" data-camera="${item.camera_id}">
      <h4>Camera ${item.camera_id} correction</h4><p>Mean position error ${item.before_error_mm} mm → ${item.after_error_mm} mm on the same saved throws.</p>
      <div class="vision-tune-replay">${item.replay.map((hit) => `<div><button type="button" class="btn btn-sm btn-outline-secondary" data-view-event="${hit.event_id}">View throw ${events.find((event) => event.id === hit.event_id)?.throw_number || ""}</button>
        Expected ${escape(hit.expected)} · Before ${escape(hit.before)} · After <strong>${escape(hit.after)}</strong>
        <span>${hit.before_error_mm} → ${hit.after_error_mm} mm</span></div>`).join("")}</div>
      <p>This correction adjusts Camera ${item.camera_id}'s saved board geometry using the frozen tip positions. It does not retrain or move the AI tip detector. Remove all darts; the clear board must pass the normal alignment check before saving.</p>
      <label class="form-check"><input class="form-check-input" type="checkbox" data-confirm> I checked the printed sector numbers</label>
      <button type="button" class="btn btn-primary" data-save>Check clear board and save Camera ${item.camera_id}</button>
      <p class="vision-tune-proposal-status" role="status"></p></article>`).join("") +
      errors.map((item) => `<div class="vision-feedback">Camera ${item.camera_id}: ${escape(item.message)}</div>`).join("");
  }

  $("propose").addEventListener("click", async () => {
    try {
      setMessage("Fitting the reviewed throws and replaying their frozen camera tips…");
      const result = await api("detection/tune", "POST", { reviews: reviewPayload() });
      proposals.clear();
      for (const item of result.cameras) proposals.set(item.camera_id, item);
      renderProposals(result.errors);
      setMessage(result.cameras.length ? "Review the replay. Remove every dart before saving a correction." :
        "No safe correction was found. Read the camera messages below or use camera setup.");
    } catch (error) { setMessage(error.message); }
  });

  $("proposals").addEventListener("click", async (event) => {
    const view = event.target.closest("[data-view-event]");
    if (view) {
      selectedId = view.dataset.viewEvent;
      render();
      $("cameras").scrollIntoView({ behavior: "smooth", block: "nearest" });
      return;
    }
    const button = event.target.closest("[data-save]");
    if (!button) return;
    const card = button.closest("[data-camera]");
    const id = +card.dataset.camera;
    const proposal = proposals.get(id);
    const message = card.querySelector(".vision-tune-proposal-status");
    if (!card.querySelector("[data-confirm]").checked) return message.textContent = "Check the sector numbering first.";
    button.disabled = true;
    try {
      message.textContent = "Capturing the empty board and checking wire alignment…";
      await api("detection/stop", "POST");
      const capture = await api(`cameras/${id}/calibration/capture`, "POST");
      const quality = await api(`cameras/${id}/calibration/quality`, "POST", { ...proposal.proposal, frame_id: capture.frame_id });
      if (!quality.ok) throw new Error("The clear-board wire check did not pass: " + quality.reason + ". Use camera setup for this camera.");
      await api(`cameras/${id}/calibration`, "PUT", { ...proposal.proposal,
        frame_id: capture.frame_id, connection: capture.connection, orientation_confirmed: true });
      message.textContent = "Saved. The same frozen throws improved and the clear-board alignment passed.";
      button.textContent = "Saved";
      proposals.delete(id);
      reviews.clear(); drafts.clear();
      await onSaved(id);
    } catch (error) { message.textContent = error.message; button.disabled = false; }
  });

  return { activate() { active = true; refresh(); }, deactivate() { active = false; }, refresh };
};
