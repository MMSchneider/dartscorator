// Guided calibration uses one capture for orientation, reference marks and review.
window.createVisionCalibrationWizard = (api, onFinish, onClose) => {
  "use strict";
  const { clamp, polar, transform, orientLandmarks, draw, drawReferenceField, referenceFieldPath,
    drawAlignmentIssues } = window.VisionBoard;
  const $ = (name) => document.getElementById("vision-wizard-" + name);
  const dialog = $("dialog");
  const canvas = $("canvas");
  const ctx = canvas.getContext("2d");
  let run = null;
  let drag = false;

  const path = (session, suffix = "") => "cameras/" + session.camera.id + "/calibration" + suffix;
  const active = (session) => run === session && dialog.open;
  const projection = (session, draft = session.seed) => transform(
    draft.points, draft.source_points_mm || session.geo.board_corners_mm, session.geo.double_outer_radius_mm);
  const requestDraft = (session, draft = session.candidate) => ({ ...draft, frame_id: session.capture.frame_id });

  function feedback(message = "") {
    $("feedback").textContent = message;
    $("feedback").hidden = !message;
  }

  function setControls(session) {
    const { step, busy, saving, quality, oriented, index, targets } = session;
    $("back").hidden = step === "ready";
    $("back").disabled = busy;
    $("retake").hidden = step !== "placement" && (step !== "review" || quality?.ok);
    $("retake").disabled = busy;
    $("close").disabled = saving;
    $("next").disabled = busy ||
      (step === "ready" && !session.camera.connected) ||
      (step === "orient" && !oriented) ||
      (step === "review" && (!quality?.ok || !$("confirm").checked));
    $("secondary").disabled = busy;
    $("sector").disabled = busy;
    $("zoom").disabled = busy;
    $("confirm").disabled = busy;
    $("next").textContent = saving ? "Saving…" : {
      ready: session.initialCapture ? "Use checked image" : "Capture and check view", placement: "Continue to field check", orient: "Check alignment",
      mark: index === targets.length - 1 ? "Fit reference points" : "Next point",
      review: "Save calibration"
    }[step];
  }

  function render(session) {
    const { step, camera, quality, index, targets } = session;
    $("step").textContent = "Camera " + camera.id + " · Step " + ({ ready: 1, placement: 2, orient: 3, mark: 3, review: 4 }[step]) + " of 4";
    $("orientation").hidden = step !== "orient";
    $("magnification").hidden = step !== "mark";
    $("position").hidden = step !== "mark";
    $("image").hidden = step !== "placement" && step !== "orient" && step !== "mark";
    $("image").classList.toggle("marking", step === "mark");
    $("target").hidden = step !== "mark";
    $("review").hidden = step !== "review" || !session.rectified;
    $("confirmation").hidden = step !== "review" || !quality?.ok;
    $("secondary").hidden = true;
    if (step === "ready") {
      $("title").textContent = "Prepare the board";
      $("guide").textContent = session.initialCapture ?
        "This uses the same frozen camera image and draft from the three-camera setup. Continue to confirm its direction and wire fit." :
        "Remove all darts and make sure the bull and outer scoring band are visible. The wizard takes a still image and starts with an automatic fit.";
      if (!camera.connected) feedback("Reconnect this camera, then reopen the wizard.");
    } else if (step === "placement") {
      $("title").textContent = "Check camera placement";
      $("guide").textContent = session.placement.ready ?
        "This image can be fitted. Review any framing warnings, or retake after moving the camera." :
        "The camera view needs attention. Reposition or adjust lighting and retake. You can still try guided reference points if the board is visible to you.";
      const checks = session.placement.checks.map((item) => item.label + ": " + item.message);
      checks.push("AI: " + session.placement.ai.message);
      feedback(checks.join("\n"));
      drawImage(session, true);
    } else if (step === "orient") {
      $("title").textContent = "Tell Vision which way the board faces";
      $("guide").textContent = "Choose any number you can see clearly. Click inside its scoring wedge, near the middle. The blue highlight shows the selected wedge.";
      drawImage(session, true);
    } else if (step === "mark") {
      const target = targets[index];
      $("title").textContent = "Point " + (index + 1) + " of " + targets.length + " · " + target.label;
      $("guide").textContent = target.radius
        ? "Put the crosshair where the " + target.divider + " divider meets the outer edge of the " + target.ring +
          " scoring band. The blue crosshair starts at the automatic estimate. Click, drag or use the arrow keys."
        : "Put the crosshair in the center of the inner bull. Click, drag or use the arrow keys.";
      if (target.radius) {
        $("secondary").textContent = "Use nearby divider";
        $("secondary").hidden = false;
      }
      drawImage(session, true);
      drawTarget(session, target);
    } else {
      $("title").textContent = "Review the fit";
      $("guide").textContent = (session.fitMethod ? session.fitMethod + " fit. " : "") + (quality.ok
        ? "Check that the blue field and its neighbors match the printed numbers. Confirm the numbering to save this camera’s calibration."
        : session.targets.length >= 9
          ? "Some wires are still outside tolerance. Use Back to review your marks. If the same wires are off, check whether they are blurred, hidden or curved by lens distortion."
          : session.targets.length
            ? "The five reference points have been fitted. Add triple-ring marks to guide the fit inside the scoring area."
            : "Mark the bull and four known intersections so Vision can fit them together.");
      if (!quality.ok) {
        $("secondary").textContent = session.targets.length >= 9 ? "Open draft in editor" :
          session.targets.length ? "Add triple-ring points" : "Mark reference points";
        $("secondary").hidden = false;
      }
      drawReview(session);
    }
    setControls(session);
  }

  function drawImage(session, recenter = false) {
    const { capture, image, step, targets, index } = session;
    if (!image) return;
    const { width, height } = capture;
    const zoom = step === "mark" && $("zoom").value !== "fit" ? Number($("zoom").value) : null;
    const point = step === "mark" ? targets[index].imagePoint : null;
    const fit = Math.min(canvas.width / width, canvas.height / height);
    if (recenter || !session.view) {
      session.view = zoom && point
        ? { scale: fit * zoom, left: canvas.width / 2 - point[0] * width * fit * zoom,
          top: canvas.height / 2 - point[1] * height * fit * zoom }
        : { scale: fit, left: (canvas.width - width * fit) / 2, top: (canvas.height - height * fit) / 2 };
    }
    const { left, top, scale } = session.view;
    ctx.fillStyle = "#07090c";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, left, top, width * scale, height * scale);
    if (step === "orient" && session.oriented) {
      const project = projection(session, session.oriented);
      const toCanvas = (x, y) => {
        const [u, v] = project(x, y);
        return [left + u * width * scale, top + v * height * scale];
      };
      const outline = new Path2D(referenceFieldPath(session.geo, toCanvas, +$("sector").value));
      ctx.fillStyle = "rgba(35, 150, 250, .25)";
      ctx.fill(outline);
      ctx.strokeStyle = "#9ce4ff";
      ctx.lineWidth = 2;
      ctx.stroke(outline);
    }
    if (!point) return;
    const x = left + point[0] * width * scale, y = top + point[1] * height * scale;
    ctx.strokeStyle = "#9ce4ff";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x - 19, y); ctx.lineTo(x - 4, y);
    ctx.moveTo(x + 4, y); ctx.lineTo(x + 19, y);
    ctx.moveTo(x, y - 19); ctx.lineTo(x, y - 4);
    ctx.moveTo(x, y + 4); ctx.lineTo(x, y + 19);
    ctx.stroke();
    $("position").textContent = "Image position " + Math.round(point[0] * width) + ", " + Math.round(point[1] * height) + " px";
  }

  function drawReview(session) {
    const { geo, quality } = session;
    if (session.rectified) {
      $("rectified").src = "data:image/jpeg;base64," + session.rectified;
      const scale = 1000 * (.5 - geo.rectified_margin) / geo.double_outer_radius_mm;
      const project = (x, y) => [500 + x * scale, 500 + y * scale];
      const sector = +$("sector").value;
      const labels = geo.sector_order.map((number, i) => {
        const [x, y] = project(...polar(geo.double_inner_radius_mm * .92, i * geo.sector_angle_degrees));
        return '<text class="vision-grid-label' + (number === sector ? " vision-reference-label" : "") +
          '" x="' + x + '" y="' + y + '">' + number + "</text>";
      }).join("");
      $("grid").innerHTML = drawReferenceField(geo, project, sector) + draw(geo, project) + labels +
        drawAlignmentIssues(geo, project, quality.checks.filter((check) => !check.ok));
    }
    const failed = quality.checks.filter((check) => !check.ok);
    feedback(failed.length ? "Still off: " + failed.map((item) => item.label + " (" + item.value + " " + item.unit + ")").join(", ") + "." :
      "The board alignment checks passed.");
  }

  function drawTarget(session, target) {
    const { geo } = session;
    const scale = 410 / geo.double_outer_radius_mm;
    const project = (x, y) => [500 + x * scale, 500 + y * scale];
    const labels = geo.sector_order.map((number, index) => {
      const [x, y] = project(...polar(geo.double_outer_radius_mm * 1.14, index * geo.sector_angle_degrees));
      return '<text class="vision-grid-label" x="' + x + '" y="' + y + '">' + number + "</text>";
    }).join("");
    const [x, y] = project(...target.point);
    $("target-grid").innerHTML = draw(geo, project, null, true) + labels +
      '<circle cx="' + x + '" cy="' + y + '" r="25" fill="#092b46" stroke="#9ce4ff" stroke-width="12"/>';
  }

  function updateNeighbours(session) {
    const { sector_order: order } = session.geo;
    const index = order.indexOf(+$("sector").value);
    $("neighbours").textContent = order[index] + " is between " + order.at(index - 1) + " and " + order[(index + 1) % order.length] + ".";
  }

  async function captureBoard(session) {
    feedback("Taking a sharp image and checking camera placement…");
    const capture = session.initialCapture || await api(path(session, "/capture"), "POST");
    const image = new Image();
    image.src = "data:image/jpeg;base64," + capture.original;
    await image.decode();
    if (!active(session)) return;
    const placement = session.initialPlacement || await api(path(session, "/placement?frame_id=" + encodeURIComponent(capture.frame_id)));
    if (!active(session)) return;
    Object.assign(session, { capture, image, placement, step: "placement", targets: [], index: 0 });
    session.initialPlacement = null;
  }

  async function estimateBoard(session) {
    feedback("Estimating the board geometry from this checked image…");
    const capture = session.capture;
    let seed = session.initialSeed || session.seed || session.draft;
    let fallback = "";
    if (!session.initialSeed && !session.seed) {
      try {
        const useAI = session.placement.ai.status === "ready";
        let proposal;
        try {
          ({ proposal } = await api(path(session, (useAI ? "/ai" : "/auto") + "?frame_id=" + encodeURIComponent(capture.frame_id)), "POST"));
        } catch (error) {
          if (!useAI) throw error;
          ({ proposal } = await api(path(session, "/auto?frame_id=" + encodeURIComponent(capture.frame_id)), "POST"));
          fallback = "AI fit was unavailable; using OpenCV. " + error.message;
        }
        seed = { ...session.draft, points: proposal.points, source_points_mm: proposal.source_points_mm, point_labels: proposal.point_labels };
        session.fitMethod = useAI && proposal.ai_used ? "AI + OpenCV" : "OpenCV";
      } catch (error) {
        fallback = "Using the current outline as a starting point. " + error.message;
      }
    }
    if (!active(session)) return;
    Object.assign(session, { seed, oriented: null, step: "orient", targets: [], index: 0 });
    session.initialCapture = session.initialSeed = null;
    updateNeighbours(session);
    feedback(fallback);
  }

  function newTarget(session, index) {
    const { points, labels } = session.landmarks;
    const point = points[index];
    const radius = Math.hypot(...point);
    const angle = Math.atan2(point[0], -point[1]) * 180 / Math.PI;
    const imagePoint = projection(session, session.candidate)(...point).map(clamp);
    return { point, imagePoint, radius, angle, startAngle: angle,
      label: labels[index], divider: labels[index].split(" ")[0], ring: index < 6 ? "double" : "triple" };
  }

  function beginMarks(session) {
    const extra = session.targets.length > 0;
    const indices = extra ? [6, 7, 8, 9] : [0, 1, 2, 3, 4];
    session.index = session.targets.length;
    session.targets.push(...indices.map((index) => newTarget(session, index)));
    session.step = "mark";
    $("zoom").value = "4";
    feedback();
    render(session);
    canvas.focus();
  }

  function nextDivider(session) {
    const target = session.targets[session.index];
    const { sector_order: order, sector_angle_degrees: interval } = session.geo;
    const currentOffset = Math.round((target.angle - target.startAngle) / interval);
    const offset = currentOffset === 0 ? 1 : currentOffset === 1 ? -1 : 0;
    target.angle = target.startAngle + offset * interval;
    const index = (Math.round(target.angle / interval + .5) + order.length) % order.length;
    target.divider = order.at(index - 1) + "/" + order[index];
    target.label = target.divider + " outer " + target.ring;
    target.point = polar(target.radius, target.angle);
    target.imagePoint = projection(session, session.candidate)(...target.point).map(clamp);
    render(session);
    canvas.focus();
  }

  async function reviewFit(session, fromMarks) {
    feedback(fromMarks ? "Fitting all reference points together…" : "Checking the bull, rings and sector dividers…");
    let candidate = fromMarks ? {
      ...session.oriented,
      points: session.targets.map((target) => target.imagePoint),
      source_points_mm: session.targets.map((target) => target.point),
      point_labels: session.targets.map((target) => target.label)
    } : session.oriented;
    let quality = await api(path(session, "/quality"), "POST", requestDraft(session, candidate));
    if (!active(session)) return;
    if (!quality.ok && !fromMarks) {
      const refit = await api(path(session, "/refine"), "POST", requestDraft(session, candidate));
      if (!active(session)) return;
      if (refit.proposal) {
        candidate = { ...candidate, ...refit.proposal };
        quality = refit.quality;
      }
    }
    const view = await api(path(session, "/views"), "POST", requestDraft(session, candidate));
    if (!active(session)) return;
    Object.assign(session, { candidate, quality, rectified: view.rectified, step: "review" });
    if (!view.rectified && quality.ok) {
      session.step = fromMarks ? "mark" : "orient";
      throw new Error(view.rectified_error || "The rectified preview is unavailable.");
    }
    $("confirm").checked = false;
  }

  async function save(session) {
    if (!session.quality.ok || !$("confirm").checked) return;
    if (session.draft.reference && !window.confirm("Replace the saved calibration for Camera " + session.camera.id + "?")) return;
    session.saving = true;
    setControls(session);
    feedback("Checking the live camera and saving calibration…");
    const { calibration, quality } = await api(path(session), "PUT", {
      ...requestDraft(session), connection: session.capture.connection, orientation_confirmed: true
    });
    if (!active(session)) return;
    dialog.close();
    onFinish(session.camera.id, session.capture, calibration, quality, +$("sector").value, true);
  }

  async function next() {
    const session = run;
    if (!session || session.busy) return;
    session.busy = true;
    setControls(session);
    try {
      if (session.step === "ready") await captureBoard(session);
      else if (session.step === "placement") await estimateBoard(session);
      else if (session.step === "orient" && session.oriented) await reviewFit(session, false);
      else if (session.step === "mark") {
        if (session.index + 1 === session.targets.length) await reviewFit(session, true);
        else {
          session.index++;
          feedback();
        }
      } else if (session.step === "review") await save(session);
      if (active(session)) render(session);
    } catch (error) {
      if (active(session)) {
        if (error.quality && session.step === "review") session.quality = error.quality;
        render(session);
        feedback(error.message);
      }
    } finally {
      if (active(session)) {
        session.busy = session.saving = false;
        setControls(session);
      }
    }
  }

  $("next").addEventListener("click", next);
  $("confirm").addEventListener("change", () => { if (run) setControls(run); });
  $("retake").addEventListener("click", () => {
    if (!run || run.busy) return;
    if (run.targets.length && !window.confirm("Replace the image and discard the reference marks from this wizard?")) return;
    run.initialCapture = run.initialSeed = run.initialPlacement = run.seed = null;
    run.fitMethod = "";
    run.step = "ready";
    render(run);
    next();
  });
  $("back").addEventListener("click", () => {
    const session = run;
    if (!session || session.busy) return;
    if (session.step === "mark" && session.index) session.index--;
    else if (session.step === "review" && session.targets.length) {
      session.step = "mark";
      session.index = session.targets.length - 1;
    } else if (session.step === "orient") session.step = "placement";
    else if (session.step === "placement") { session.step = "ready"; session.seed = null; session.fitMethod = ""; }
    else session.step = "orient";
    feedback();
    render(session);
  });
  $("secondary").addEventListener("click", () => {
    const session = run;
    if (!session || session.busy) return;
    if (session.step === "mark") {
      nextDivider(session);
    } else if (session.targets.length >= 9) {
      dialog.close();
      onFinish(session.camera.id, session.capture, session.candidate, session.quality, +$("sector").value, false);
    } else {
      beginMarks(session);
    }
  });
  $("sector").addEventListener("change", () => {
    if (!run) return;
    run.oriented = null;
    run.targets = [];
    updateNeighbours(run);
    render(run);
  });
  $("zoom").addEventListener("change", () => { if (run) drawImage(run, true); });

  function imagePoint(event, session) {
    const { left, top, scale } = session.view;
    const bounds = canvas.getBoundingClientRect();
    return [
      (event.clientX - bounds.left) * canvas.width / bounds.width - left,
      (event.clientY - bounds.top) * canvas.height / bounds.height - top
    ].map((value, index) => value / (scale * [session.capture.width, session.capture.height][index]));
  }
  canvas.addEventListener("pointerdown", (event) => {
    const session = run;
    if (!session || session.busy || event.button !== 0) return;
    const point = imagePoint(event, session);
    if (point.some((value) => value < 0 || value > 1)) return;
    if (session.step === "orient") {
      try {
        const source = session.seed.source_points_mm || session.geo.board_corners_mm;
        const points = orientLandmarks(session.geo, projection(session), point, source, +$("sector").value);
        session.oriented = { ...session.seed, points: points || session.seed.points };
        session.targets = [];
        feedback("Check the blue wedge against the number on the physical board.");
        render(session);
      } catch (error) {
        feedback(error.message);
      }
    } else if (session.step === "mark") {
      drag = true;
      canvas.setPointerCapture(event.pointerId);
      session.targets[session.index].imagePoint = point;
      drawImage(session);
    }
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!drag || !run || run.busy || run.step !== "mark") return;
    run.targets[run.index].imagePoint = imagePoint(event, run).map(clamp);
    drawImage(run);
  });
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) canvas.addEventListener(event, () => { drag = false; });
  canvas.addEventListener("keydown", (event) => {
    if (!run || run.busy || run.step !== "mark") return;
    const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!direction) return;
    event.preventDefault();
    const target = run.targets[run.index];
    target.imagePoint = target.imagePoint.map((value, i) => clamp(value + direction[i] / [run.capture.width, run.capture.height][i]));
    drawImage(run, true);
  });

  $("close").addEventListener("click", () => { if (!run?.saving) dialog.close(); });
  dialog.addEventListener("cancel", (event) => { if (run?.saving) event.preventDefault(); });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    run = null;
    drag = false;
    $("rectified").removeAttribute("src");
    onClose();
  });
  return ({ camera, draft, geo, landmarks, sector, capture = null, seed = null, placement = null, fitMethod = "" }) => {
    if (dialog.open) return;
    run = { camera, draft: structuredClone(draft), geo, landmarks, initialCapture: capture,
      initialSeed: seed ? structuredClone(seed) : null, initialPlacement: placement, fitMethod,
      step: "ready", targets: [], index: 0 };
    $("sector").innerHTML = [...geo.sector_order].sort((a, b) => a - b).map((value) =>
      '<option value="' + value + '">' + value + "</option>").join("");
    $("sector").value = sector;
    $("confirm").checked = false;
    feedback();
    render(run);
    dialog.showModal();
  };
};
