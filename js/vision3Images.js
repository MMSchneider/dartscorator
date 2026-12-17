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

/** Review X01 photos individually or in page-sized selections using revision-checked writes. */
(() => {
  const get = name => document.getElementById("v3-" + name);
  const panel = get("images");
  const gallery = get("gallery");
  const review = get("review");
  const filter = get("filter");
  const status = get("gallery-status");
  const dialog = get("photo-dialog");
  const warning = get("photo-warning");
  const eligible = get("eligible");
  const remove = get("delete");
  const endpoint = "/vision3/api/v1/captures";
  let page = 0;
  let selection;
  let request = 0;
  let saving = false;
  let archive, confirmation;
  const reset = get("reset");
  const resetDialog = get("reset-dialog");
  const typed = get("reset-text");
  const confirm = get("reset-confirm");

  /** Fetch only from the same-origin worker and surface conflicts or disabled services. */
  async function json(url, method = "GET", data) {
    const response = await fetch(url, {method, cache: "no-store", signal: AbortSignal.timeout(10000),
      headers: {"Content-Type": "application/json"}, body: JSON.stringify(data)});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || result.detail || "The gallery is unavailable.");
    return result;
  }

  const imageURL = (item, original = false) => endpoint + "/image?id=" + encodeURIComponent(item.id) +
    (original ? "" : "&view=framed");
  const title = item => item.labels[0] === "EMPTY_BOARD" ? "Empty board" : item.labels.join(" · ");
  const date = item => new Date(item.captured * 1000).toLocaleString();
  /** Distinguish eligibility from whether training has run yet. */
  function state(item) {
    if (!item.compatible) return "Different detector version";
    if (item.reason === "near duplicate") return "Needs review · Near duplicate";
    if (item.reason) return item.reason;
    if (item.split === "validation") return "Approved for validation";
    return item.trained ? "Used for training" : "Approved for training";
  }

  let proposed = null;
  let dragging = null;

  /** Measure the fitted photo including CSS zoom, excluding the black letterbox. */
  function photoBounds() {
    const photo = get("photo");
    const box = photo.getBoundingClientRect();
    const scale = Math.min(box.width / photo.naturalWidth, box.height / photo.naturalHeight);
    const width = photo.naturalWidth * scale, height = photo.naturalHeight * scale;
    return {width, height, left: box.left + (box.width - width) / 2, top: box.top + (box.height - height) / 2};
  }

  /** Zoom about the marked point without changing the saved camera framing. */
  function zoomTip() {
    const photo = get("photo");
    const tip = selection.tips[Number(get("step").value) - 1];
    const [x, y] = proposed || (get("original").checked ? tip?.original : tip?.framed) || [.5, .5];
    const scale = Math.min(photo.clientWidth / photo.naturalWidth, photo.clientHeight / photo.naturalHeight);
    const layer = photo.parentElement;
    layer.style.transformOrigin = (photo.clientWidth / 2 + (x - .5) * photo.naturalWidth * scale) + "px " +
      (photo.clientHeight / 2 + (y - .5) * photo.naturalHeight * scale) + "px";
    get("tip-marker").style.transform = "translate(-50%, -50%) scale(" + (1 / Number(get("tip-zoom").value)) + ")";
    layer.style.transform = "scale(" + get("tip-zoom").value + ")";
  }
  get("tip-zoom").onchange = zoomTip;

  /** Move a draft point with a mouse or finger. A separate confirmation saves it. */
  function moveTip(event) {
    if (dragging !== event.pointerId) return;
    const box = photoBounds();
    const x = (event.clientX - box.left) / box.width, y = (event.clientY - box.top) / box.height;
    if (!(x > 0 && x < 1 && y > 0 && y < 1)) return;
    proposed = [x, y];
    get("marker-option").hidden = false;
    get("show-marker").checked = true;
    get("tip-status").textContent = "Unsaved position · Entered " + selection.labels[Number(get("step").value) - 1];
    get("tip-confirm").disabled = selection.labels[Number(get("step").value) - 1] === "0";
    positionTip();
  }
  get("photo").ondragstart = () => false;
  get("photo").onpointerdown = event => {
    if (!event.currentTarget.classList.contains("placing") || !event.currentTarget.naturalWidth) return;
    dragging = event.pointerId;
    event.currentTarget.setPointerCapture(dragging);
    moveTip(event);
  };
  get("photo").onpointermove = moveTip;
  get("photo").onlostpointercapture = () => dragging = null;
  get("tip-move").onclick = () => {
    if (get("photo").classList.toggle("placing")) {
      get("tip-move").textContent = "Cancel move";
      get("tip-note").textContent = "Tap or drag to the point where the dart enters the board. Zoom in to refine it.";
    } else showPhoto();
  };

  /** Save against both the score revision and the independent tip-review revision. */
  async function reviewTip(decision) {
    if (saving) return;
    const step = Number(get("step").value);
    const singleDart = step === 1 && decision === "confirm";
    if (singleDart && !window.confirm("Is exactly one dart visible, with the marker at its entry point? This can make the photo eligible for detector training.")) return;
    saving = true;
    dialog.inert = true;
    try {
      const result = await json(endpoint, "POST", {action: "tip", id: selection.id, step, decision,
        revision: selection.revision, tipRevision: selection.tipRevision, singleDart,
        point: proposed, framed: !get("original").checked});
      Object.assign(selection, result);
      warning.textContent = "";
      showPhoto();
      await refresh("Tip review saved.", true);
    } catch (error) {
      warning.textContent = error.message;
    } finally {
      dialog.inert = false;
      saving = false;
    }
  }
  get("tip-confirm").onclick = () => reviewTip("confirm");
  get("tip-reject").onclick = () => reviewTip("reject");

  /** Follow the displayed image through resizing, letterboxing and full-camera toggles. */
  function positionTip() {
    const photo = get("photo");
    const marker = get("tip-marker");
    const index = Number(get("step").value) - 1;
    const tip = selection?.tips?.[index];
    marker.hidden = true;
    if ((!tip && !proposed) || !get("show-marker").checked || !photo.complete || !photo.naturalWidth) return;
    const [x, y] = proposed || (get("original").checked ? tip.original : tip.framed);
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return;
    const scale = Math.min(photo.clientWidth / photo.naturalWidth, photo.clientHeight / photo.naturalHeight);
    marker.style.left = (photo.clientWidth / 2 + (x - .5) * photo.naturalWidth * scale) + "px";
    marker.style.top = (photo.clientHeight / 2 + (y - .5) * photo.naturalHeight * scale) + "px";
    marker.classList.toggle("draft", Boolean(proposed));
    marker.classList.toggle("disagree", tip?.field !== selection.labels[index]);
    marker.hidden = false;
  }
  get("photo").onload = positionTip;
  get("show-marker").onchange = positionTip;
  new ResizeObserver(positionTip).observe(get("photo"));

  /** Use the saved detector view by default and request the full archive only on demand. */
  function showPhoto() {
    proposed = dragging = null;
    get("photo").classList.remove("placing");
    get("photo").parentElement.style.transform = "";
    get("tip-marker").style.transform = "";
    get("tip-zoom").value = "1";
    const original = get("original").checked;
    get("photo").alt = original ? "Full camera image" : "Learning view";
    const step = Number(get("step").value);
    get("photo").src = imageURL(selection, original) + "&step=" + step;
    const tip = selection.tips?.[step - 1];
    const label = selection.labels[step - 1];
    const reviewed = selection.reviews?.[step - 1];
    get("tip-tools").hidden = !step || !editable(selection) || !selection.sequence?.length;
    get("tip-move").textContent = tip ? "Move tip" : "Place tip";
    get("tip-confirm").disabled = !tip || tip.field !== label || label === "0";
    get("tip-reject").disabled = reviewed === "reject";
    get("tip-eligibility").textContent = !step ? "Verify that the starting board is empty." :
      reviewed === "reject" ? "Rejected · Excluded from detector training." :
      !selection.compatible ? "Different detector version · Review unavailable." :
      selection.split === "validation" ? "Validation only · Never used for training." :
      selection.reason ? "Visit excluded or awaiting approval." :
      step !== 1 ? "Review only · The detector trains on single-dart photos." :
      selection.detectorMethod ? "Eligible · " + (selection.detectorMethod === "confirmed" ? "Tip confirmed" : "Detector and shaft agree") +
        ". Enable X01 photos in Detector training to include it." :
      label === "0" ? "Miss · Excluded from detector training." : "Needs review · Check the entry point before confirming.";
    get("marker-option").hidden = !tip;
    get("tip-status").textContent = !step ? "Starting board" : !tip
      ? "No reliable proposal · Entered " + label
      : (tip.field === label ? "Field matches" : "Different field") +
        " · Proposed " + tip.field + " · Entered " + label;
    if (reviewed === "confirm" && tip?.field === label) get("tip-status").textContent = "Confirmed · " + get("tip-status").textContent;
    get("tip-note").textContent = tip?.source === "manual" ? "Position set manually" : tip
      ? (tip.source === "shaft" ? "Estimated from the change between throws" :
        "Detector confidence " + Math.round(tip.confidence * 100) + "%") +
        " · A field match does not verify the exact tip position."
      : step ? "This frame is saved without a tip label." : "Check that the board is clear.";
    positionTip();
  }
  get("original").onchange = showPhoto;
  get("step").onchange = showPhoto;

  /** Reset the view and pending delete confirmation when opening a different visit. */
  function inspect(item) {
    selection = item;
    get("sequence").hidden = !item.sequence?.length;
    get("step").value = item.sequence?.length && filter.value === "tips" ? "1" : "3";
    delete remove.dataset.confirm;
    get("photo-title").textContent = title(item);
    get("photo-detail").textContent = date(item) + " · " + state(item);
    get("original-option").hidden = !item.framed;
    get("original").checked = false;
    showPhoto();
    eligible.hidden = !editable(item);
    eligible.textContent = item.reason ? (item.split === "validation" ? "Use for validation" : "Use for training") :
      "Exclude from learning";
    warning.textContent = eligible.hidden ? "This image cannot be approved with the current labels or detector." :
      item.reason ? "Check that the image matches the label before approving it." : "";
    remove.textContent = "Delete image";
    dialog.showModal();
  }

  // Keep the exact revision the reviewer saw. Never carry selection into a different page.
  const selected = new Set();
  const selectPage = get("select-page");
  const approve = get("approve-selected");
  const discard = get("delete-selected");
  const editable = item => item.compatible && !["conflict", "cancelled"].includes(item.reason);
  const pending = () => [...selected].filter(item => item.reason && editable(item));
  let items = [];

  /** Mirror the selection in the cards and count only valid approvals in mixed selections. */
  function syncSelection() {
    const count = selected.size;
    const available = pending().length;
    selectPage.checked = count > 0 && count === items.length;
    selectPage.indeterminate = count > 0 && count < items.length;
    const approved = [...selected].filter(item => editable(item) && !item.reason).length;
    const blocked = count - available - approved;
    const details = [count + " selected"];
    if (approved) details.push(approved + " already approved");
    if (blocked) details.push(blocked + " unavailable due to labels or detector version");
    get("count").textContent = details.join(" · ");
    approve.disabled = !available;
    approve.textContent = available ? "Approve (" + available + ")" :
      !count ? "Approve selected" : approved === count ? "Already approved" : "Cannot approve";
    discard.disabled = !count;
    items.forEach((item, index) => {
      const card = gallery.children[index];
      card.classList.toggle("selected", selected.has(item));
      card.querySelector("input").checked = selected.has(item);
    });
  }

  selectPage.onchange = () => {
    selected.clear();
    if (selectPage.checked) items.forEach(item => selected.add(item));
    syncSelection();
  };
  approve.onclick = () => save("approve", pending());
  discard.onclick = () => save("delete", [...selected]);

  /** Keep selection and quick actions independent of the full-size photo button. */
  function makeCard(item) {
    const card = document.createElement("article");
    const open = document.createElement("button");
    open.type = "button";
    open.className = "v3-inspect";
    const photo = document.createElement("img");
    photo.alt = "";
    photo.loading = "lazy";
    photo.src = imageURL(item) + "&size=thumb";
    const scores = document.createElement("strong");
    scores.textContent = title(item);
    const label = document.createElement("span");
    label.textContent = state(item);
    label.className = item.reason || !item.compatible ? "held" : "";
    const time = document.createElement("small");
    time.textContent = date(item) + (item.sequence?.length ? " · 4 frames" : "");
    open.append(photo, scores, label, time);
    open.onclick = () => inspect(item);

    const actions = document.createElement("div");
    actions.className = "v3-card-actions";
    const box = document.createElement("input");
    box.type = "checkbox";
    const description = title(item) + " · " + date(item);
    box.setAttribute("aria-label", "Select " + description);
    box.onchange = () => {
      if (box.checked) selected.add(item);
      else selected.delete(item);
      syncSelection();
    };
    const target = document.createElement("label");
    target.append(box);
    actions.append(target);
    const actionButton = (text, action, color) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn btn-sm btn-outline-" + color;
      button.textContent = text;
      button.setAttribute("aria-label", text + " " + description);
      button.onclick = () => save(action, [item]);
      actions.append(button);
    };
    if (editable(item)) {
      if (item.reason) actionButton("Approve", "approve", "success");
      else actionButton("Exclude", "exclude", "secondary");
    }
    actionButton("Delete", "delete", "danger");
    if (item.sequence?.length && item.split === "train" && !item.reason && item.compatible) {
      const note = document.createElement("small");
      note.textContent = item.detectorMethod ? "First dart · Eligible" :
        item.reviews?.[0] === "reject" || item.labels[0] === "0" ? "First dart · Excluded" : "First dart · Review tip";
      open.append(note);
    }
    card.append(open, actions);
    return card;
  }

  /** Refresh a page and preserve untouched selections only when the revision still matches. */
  async function refresh(message = "", keep = false) {
    const token = ++request;
    status.textContent = "Loading captures…";
    reset.disabled = true;
    gallery.inert = true;
    get("bulk").hidden = true;
    try {
      const result = await json(endpoint + "?" + new URLSearchParams({page, group: filter.value}));
      if (token !== request) return;
      page = result.page;
      archive = result.archive;
      reset.disabled = !archive;
      reset.textContent = archive ? "Delete all captures (" + archive.count + ")…" : "Delete all captures…";
      review.checked = result.review;
      review.disabled = false;
      const previous = new Map([...selected].map(item => [item.id, item.revision]));
      selected.clear();
      items = result.items;
      if (keep) items.forEach(item => {
        if (previous.get(item.id) === item.revision) selected.add(item);
      });
      gallery.replaceChildren(...items.map(makeCard));
      syncSelection();
      get("bulk").hidden = !items.length;
      status.textContent = message || (result.total ? result.total + (result.total === 1 ? " image" : " images") +
        (result.review ? " · New captures wait for approval." : " · Eligible captures are approved automatically.") +
        (filter.value === "review" ? " Check for duplicates before approving." :
          " Choose “Needs review or excluded” to find photos you can approve.") : filter.value === "all" ?
        "No images yet. Enable Save visit images in Local learning and play X01." : "No images match this filter.");
      get("pages").hidden = result.total <= 12;
      get("prev").disabled = page === 0;
      get("next").disabled = (page + 1) * 12 >= result.total;
      get("page").textContent = "Page " + (page + 1) + " of " + Math.ceil(result.total / 12);
    } catch (error) {
      if (token !== request) return;
      gallery.replaceChildren();
      get("pages").hidden = review.disabled = true;
      status.textContent = (message ? message + " " : "") + error.message;
    } finally {
      if (token === request) gallery.inert = false;
    }
  }

  /** Submit one revision at a time. Stop on conflict and report only confirmed changes. */
  async function save(action, batch = [selection]) {
    if (saving || !batch.length) return;
    const inDialog = dialog.open;
    if (action === "delete" && !inDialog && !window.confirm("Permanently delete " +
        (batch.length === 1 ? "this image and its learning sample" : batch.length + " images and their learning samples") +
        "? This cannot be undone. Match scores are unchanged.")) return;
    saving = true;
    panel.inert = true;
    remove.disabled = eligible.disabled = get("close").disabled = true;
    let done = 0;
    let message;
    try {
      for (const item of batch) {
        status.textContent = "Updating " + (done + 1) + " of " + batch.length + "…";
        await json(endpoint, "POST", {id: item.id, revision: item.revision, action});
        selected.delete(item);
        done++;
      }
      message = done + (done === 1 ? " image " : " images ") +
        {approve: "approved.", exclude: "excluded.", delete: "deleted."}[action];
    } catch (error) {
      message = done + " of " + batch.length + " changes confirmed. " + error.message;
    } finally {
      if (inDialog) dialog.close();
      await refresh(message, true);
      saving = panel.inert = false;
      remove.disabled = eligible.disabled = get("close").disabled = false;
    }
  }

  // Freeze the exact archive shown at confirmation even if another tab refreshes the gallery.
  reset.onclick = () => {
    confirmation = archive;
    typed.value = "";
    confirm.disabled = true;
    get("reset-summary").textContent = "Permanently delete all " + confirmation.count +
      " X01 captures across every page, filter and camera, including empty boards and validation photos. " +
      "This also clears learned score models and training progress. This cannot be undone.";
    resetDialog.showModal();
    typed.focus();
  };
  typed.oninput = () => { confirm.disabled = typed.value !== "DELETE"; };
  get("reset-cancel").onclick = () => resetDialog.close();
  confirm.onclick = async () => {
    if (saving || typed.value !== "DELETE") return;
    saving = panel.inert = true;
    resetDialog.close();
    let message;
    try {
      const result = await json(endpoint, "POST", {
        action: "reset", revision: confirmation.revision, confirm: typed.value,
      });
      page = 0;
      filter.value = "all";
      message = result.deleted + " captures deleted. X01 learning has been reset.";
    } catch (error) {
      message = "Could not confirm reset. " + error.message;
    } finally {
      await refresh(message);
      saving = panel.inert = false;
    }
  };

  review.onchange = async () => {
    review.disabled = true;
    try {
      await json("/vision3/api/learning", "PUT", {review: review.checked});
      status.textContent = review.checked ? "New images will wait for approval." :
        "New eligible images will be used automatically. Existing decisions are unchanged.";
    } catch (error) {
      review.checked = !review.checked;
      status.textContent = error.message;
    } finally {
      review.disabled = false;
    }
  };
  eligible.onclick = () => save(selection.reason ? "approve" : "exclude");
  remove.onclick = () => {
    if (remove.dataset.confirm === "yes") return save("delete");
    remove.dataset.confirm = "yes";
    warning.textContent = "Permanently delete this image and its learning sample? This cannot be undone. Match scores are unchanged.";
    remove.textContent = "Confirm deletion";
  };
  dialog.oncancel = event => { if (saving) event.preventDefault(); };
  dialog.onclose = () => {
    delete remove.dataset.confirm;
    get("photo").removeAttribute("src");
  };
  get("close").onclick = () => dialog.close();
  filter.onchange = () => { page = 0; refresh(); };
  get("reload").onclick = () => refresh();
  get("prev").onclick = () => { page = Math.max(0, page - 1); refresh(); };
  get("next").onclick = () => { page++; refresh(); };
  panel.addEventListener("v3-show", () => { if (!saving) refresh(); });
})();
