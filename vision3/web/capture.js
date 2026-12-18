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

/** Collect labeled board and dart coordinates for an explicitly saved camera frame. */
const ANCHORS = ["5/20", "17/3", "8/11", "13/6"];
const SPECIAL_SEGMENTS = [["B", "25"], ["DB", "50"], ["0", "Miss"]];

function score(segment) {
  if (!segment || segment === "0") return 0;
  if (segment === "B") return 25;
  if (segment === "DB") return 50;
  return {S: 1, D: 2, T: 3}[segment[0]] * Number(segment.slice(1));
}

function jpegBase64(photo) {
  return new Promise((resolve, reject) => {
    photo.toBlob(blob => {
      if (!blob) {
        reject(new Error("Could not encode the captured photo."));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(",")[1]);
      reader.onerror = () => reject(new Error("Could not read the captured photo."));
      reader.readAsDataURL(blob);
    }, "image/jpeg", 0.95);
  });
}

export function createCaptureEditor(onSaved) {
  const byId = id => document.getElementById(id);
  const dialog = byId("capture-editor");
  const preview = byId("capture-preview");
  const context = preview.getContext("2d");
  const confirmAnchors = byId("confirm-anchors");
  const empty = byId("capture-empty");
  const save = byId("save-capture");
  const remove = byId("remove-capture-dart");
  const cancel = byId("cancel-capture");
  const multipliers = [...dialog.querySelectorAll("[data-multiplier]")];
  let photo;
  let id;
  let anchors;
  let darts;
  let mode;
  let activeDart;
  let activeAnchor;
  let multiplier;
  let saving = false;

  function button(text, onClick) {
    const key = document.createElement("button");
    key.type = "button";
    key.className = "button secondary";
    key.textContent = text;
    key.addEventListener("click", onClick);
    return key;
  }

  const anchorKeys = ANCHORS.map((label, index) => {
    const key = button(label, () => {
      activeAnchor = index;
      render();
    });
    byId("anchor-buttons").append(key);
    return key;
  });
  const segmentKeys = Array.from({length: 20}, (_, index) => button(String(index + 1), () => {
    setSegment(multiplier + (index + 1));
  }));
  for (const [segment, label] of SPECIAL_SEGMENTS) {
    const key = button(label, () => setSegment(segment));
    if (segment !== "0") key.classList.add("wide-key");
    segmentKeys.push(key);
  }
  byId("segment-keypad").append(...segmentKeys);

  function setSegment(segment) {
    if (saving || activeDart < 0 || !darts[activeDart]) return;
    darts[activeDart].segment = segment;
    activeDart = -1;
    render();
  }

  function draw() {
    context.drawImage(photo, 0, 0);
    const radius = Math.max(5, preview.width * 0.007);
    function marker([x, y], label, color, selected) {
      const px = x * preview.width;
      const py = y * preview.height;
      context.font = "600 " + Math.round(radius * 1.65) + "px system-ui";
      const width = context.measureText(label).width + radius * 1.3;
      const labelX = px + radius * 1.4 + width > preview.width
        ? px - width - radius * 1.4 : px + radius * 1.4;
      const labelY = Math.max(0, Math.min(preview.height - radius * 2.2, py - radius * 1.1));
      context.beginPath();
      context.arc(px, py, radius, 0, Math.PI * 2);
      context.lineWidth = radius * 0.65;
      context.strokeStyle = "#18201b";
      context.stroke();
      context.lineWidth = radius * (selected ? 0.38 : 0.2);
      context.strokeStyle = color;
      context.stroke();
      context.fillStyle = "#18201b";
      context.fillRect(labelX, labelY, width, radius * 2.2);
      context.fillStyle = color;
      context.fillText(label, labelX + radius * 0.65, labelY + radius * 1.7);
    }

    anchors.forEach((point, index) => {
      if (point) marker(point, ANCHORS[index], "#90e2d1", mode === "board" && activeAnchor === index);
    });
    darts.forEach(({xy, segment}, index) => {
      marker(xy, segment ? (index + 1) + " · " + (segment === "0" ? "Miss" : segment) : String(index + 1),
        "#d5f780", mode === "darts" && activeDart === index);
    });
  }

  function render() {
    draw();
    const boardMode = mode === "board";
    const allAnchors = anchors.every(Boolean);
    const selected = darts[activeDart];
    byId("label-board").setAttribute("aria-pressed", boardMode);
    byId("label-darts").setAttribute("aria-pressed", !boardMode);
    byId("board-points").hidden = !boardMode;
    byId("dart-labels").hidden = boardMode;
    preview.setAttribute("aria-disabled", saving);
    anchorKeys.forEach((key, index) => {
      key.setAttribute("aria-pressed", index === activeAnchor);
      key.textContent = ANCHORS[index] + (anchors[index] ? " ✓" : "");
      key.disabled = saving;
    });
    byId("capture-darts").replaceChildren(...darts.map(({segment}, index) => {
      const key = button((index + 1) + " · " + (segment === "0" ? "Miss" : segment || "Choose score"), () => {
        activeDart = activeDart === index ? -1 : index;
        if (darts[index].segment && /^[SDT]/.test(darts[index].segment)) multiplier = darts[index].segment[0];
        render();
      });
      key.setAttribute("aria-pressed", activeDart === index);
      key.disabled = saving;
      return key;
    }));
    remove.disabled = saving || !selected;
    for (const key of segmentKeys) key.disabled = saving || !selected;
    for (const key of multipliers) {
      key.disabled = saving || !selected;
      key.setAttribute("aria-pressed", key.dataset.multiplier === multiplier);
    }
    empty.disabled = saving || darts.length > 0;
    confirmAnchors.disabled = saving || !allAnchors;
    cancel.disabled = saving;
    save.disabled = saving || !confirmAnchors.checked || (!empty.checked && (!darts.length || darts.some(dart => !dart.segment)));
    byId("capture-total").textContent = String(darts.reduce((total, dart) => total + score(dart.segment), 0));
    let instruction = "Click the tip of a visible dart, then choose its score.";
    if (boardMode) instruction = "Click the " + ANCHORS[activeAnchor] + " wire at the outside of the double ring.";
    else if (empty.checked) instruction = "Empty board marked. Check the four board points before saving.";
    else if (selected) instruction = "Choose a score for dart " + (activeDart + 1) + ", or click the photo to move it.";
    else if (darts.length === 3) instruction = "Select a dart above the keypad to edit or remove it.";
    byId("capture-instruction").textContent = instruction;
  }

  for (const kind of ["darts", "board"]) {
    byId("label-" + kind).addEventListener("click", () => {
      if (saving) return;
      mode = kind;
      render();
    });
  }
  for (const key of multipliers) {
    key.addEventListener("click", () => {
      multiplier = key.dataset.multiplier;
      render();
    });
  }
  confirmAnchors.addEventListener("change", render);
  empty.addEventListener("change", render);
  remove.addEventListener("click", () => {
    if (activeDart < 0) return;
    darts.splice(activeDart, 1);
    activeDart = -1;
    render();
  });
  preview.addEventListener("click", event => {
    if (saving) return;
    const box = preview.getBoundingClientRect();
    const inside = value => Math.max(0.0001, Math.min(0.9999, value));
    const xy = [inside((event.clientX - box.left) / box.width), inside((event.clientY - box.top) / box.height)];
    if (mode === "board") {
      anchors[activeAnchor] = xy;
      confirmAnchors.checked = false;
      const missing = anchors.findIndex(point => !point);
      if (missing < 0) mode = "darts";
      else activeAnchor = missing;
    } else if (activeDart >= 0) {
      darts[activeDart].xy = xy;
    } else if (!empty.checked && darts.length < 3) {
      activeDart = darts.push({xy, segment: null}) - 1;
      multiplier = "S";
    }
    render();
  });
  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", event => {
    if (saving) event.preventDefault();
  });
  dialog.addEventListener("close", () => { photo = null; });
  save.addEventListener("click", async () => {
    saving = true;
    const errorText = byId("capture-error");
    errorText.hidden = true;
    save.textContent = "Saving…";
    render();
    try {
      const image = await jpegBase64(photo);
      const response = await fetch("./api/captures", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({id, image, calibration: anchors, darts, empty: empty.checked}),
      });
      const saved = await response.json();
      if (!response.ok) throw new Error(saved.error || "Could not save the capture.");
      dialog.close();
      onSaved(saved);
    } catch (error) {
      errorText.textContent = error.message;
      errorText.hidden = false;
    } finally {
      saving = false;
      save.textContent = "Save photo and labels";
      if (dialog.open) render();
    }
  });

  return {
    get isOpen() { return dialog.open; },
    open(image, suggestedAnchors) {
      photo = image;
      id = crypto.randomUUID();
      anchors = ANCHORS.map((_, index) => suggestedAnchors?.[index] ?? null);
      darts = [];
      activeDart = -1;
      const missing = anchors.findIndex(point => !point);
      activeAnchor = Math.max(0, missing);
      mode = missing < 0 ? "darts" : "board";
      multiplier = "S";
      confirmAnchors.checked = empty.checked = false;
      byId("capture-error").hidden = true;
      preview.width = image.width;
      preview.height = image.height;
      dialog.showModal();
      render();
    },
  };
}
