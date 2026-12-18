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

/** Shared camera editor for the host preview and standalone browser video tracks. */

/** Pair a convenient slider with an exact driver value. OpenCV reports no portable limits,
 * so only browser-reported ranges constrain the number field. Blank means no override. */
function hardwareControl(name, setup) {
  const title = name[0].toUpperCase() + name.slice(1).replace(/[A-Z]/g, letter => " " + letter.toLowerCase());
  const row = document.createElement("div");
  row.className = "hardware-row";
  const label = document.createElement("label");
  label.htmlFor = "value-" + name;
  label.textContent = title;
  const number = document.createElement("input");
  Object.assign(number, {id: label.htmlFor, name, type: "number", step: "any", min: -65535, max: 65535,
    value: setup.controls[name] ?? "", placeholder: String(setup.values[name] ?? "Auto")});
  const slider = document.createElement("input");
  slider.type = "range";
  slider.setAttribute("aria-label", title + " slider");
  const actual = setup.values[name] ?? 0;
  const range = setup.ranges?.[name];
  if (range) {
    number.min = range.min;
    number.max = range.max;
    number.step = range.step || "any";
  }
  const normalized = !Number.isInteger(actual) && Math.abs(actual) <= 1;
  const low = name === "exposure" ? -15 : name === "brightness" ? -64 : 0;
  const high = name === "exposure" && actual < 0 ? 0 : name === "gamma" ? 500 : 255;
  /** Extend the suggested range if the driver or an exact edit falls outside it. */
  function sync() {
    const value = number.value === "" ? actual : number.valueAsNumber;
    if (!Number.isFinite(value)) return;
    slider.min = range?.min ?? Math.min(normalized ? -1 : low, value);
    slider.max = range?.max ?? Math.max(normalized ? 1 : high, value);
    slider.step = range?.step || (normalized ? .01 : 1);
    slider.value = value;
    row.classList.toggle("overridden", number.value !== "");
  }
  slider.oninput = () => {
    number.value = slider.value;
    row.classList.add("overridden");
  };
  number.oninput = sync;
  sync();
  row.append(label, slider, number);
  return row;
}

/** Mount once and return a preview listener. Polling preserves unsaved edits. */
export function cameraSetup(anchor, api, applyTrack) {
  const panel = document.createElement("section");
  panel.className = "panel hardware-panel";
  panel.innerHTML = `
    <h2>Camera settings</h2>
    <p role="status"></p>
    <fieldset>
      <label>Resolution<select></select></label>
      <div class="hardware-grid"></div>
      <small>Enter an exact value or use the slider. Leave a field blank for camera control. Automatic exposure and focus can override edits.</small>
      <div class="hardware-actions">
        <button type="button" class="button primary">Apply settings</button>
        <button type="button" class="button secondary">Clear overrides</button>
      </div>
    </fieldset>
    <small role="alert"></small>`;
  anchor.after(panel);
  const fields = panel.querySelector("fieldset");
  const grid = fields.querySelector("div");
  const select = fields.querySelector("select");
  const [apply, clear] = fields.querySelectorAll("button");
  const status = panel.querySelector("p");
  const feedback = panel.querySelector("[role=alert]");
  let key, id, busy = false;

  clear.onclick = () => {
    select.value = "";
    for (const input of grid.querySelectorAll("input[name]")) {
      input.value = "";
      input.oninput();
    }
    feedback.textContent = "Apply to stop requesting these values. The camera may retain its last settings.";
  };
  apply.onclick = async () => {
    const controls = {};
    for (const input of grid.querySelectorAll("input[name]")) {
      if (!input.reportValidity()) return;
      if (input.value !== "") controls[input.name] = input.valueAsNumber;
    }
    busy = fields.disabled = true;
    feedback.textContent = "Applying…";
    try {
      if (applyTrack) {
        await applyTrack(select.value, controls);
        feedback.textContent = "Applied for this session. Check the preview and recapture the empty board.";
        return;
      }
      const response = await fetch(api + "camera-setup", {
        method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({cameraId: id, size: select.value, controls}),
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) throw new Error((await response.json()).error);
      feedback.textContent = "Saved. Check the preview and recapture the empty board.";
    } catch (error) {
      feedback.textContent = error.message;
    } finally {
      busy = fields.disabled = false;
    }
  };

  return frame => {
    const setup = frame.cameraSetup;
    if (busy && !applyTrack) return;
    fields.hidden = !setup || frame.cameraId == null;
    if (fields.hidden) {
      key = id = undefined;
      feedback.textContent = "";
      status.textContent = "Start a camera to adjust its settings.";
      return;
    }
    // Rebuild slider ranges when the driver reports its starting values after a reconnect.
    const next = JSON.stringify([frame.cameraId, setup.size, setup.controls, setup.names, setup.values]);
    if (next !== key) {
      if (id !== frame.cameraId) feedback.textContent = "";
      id = frame.cameraId;
      key = next;
      select.replaceChildren(new Option("Startup default", ""));
      for (const size of setup.sizes) select.add(new Option(size.replace("x", " × "), size));
      select.value = setup.size;
      grid.replaceChildren(...setup.names.map(name => hardwareControl(name, setup)));
    }
    const actual = frame.resolution?.join("x");
    status.textContent = "Camera " + id + " · " + (actual ? actual.replace("x", " × ") +
      (setup.size && actual !== setup.size ? " (requested " + setup.size + ")" : "") : "Waiting for frames") +
      (setup.rejected.length ? " · Unsupported or adjusted: " + setup.rejected.map(name =>
        name + " (" + (setup.values[name] ?? "unknown") + ")").join(", ") : "");
  };
}

/** Adapt browser capabilities to the shared editor. Only request properties exposed by this track. */
export function browserSetup(anchor, sizes, invalidate) {
  let track;
  const render = cameraSetup(anchor, null, async (size, controls) => {
    const active = track;
    const [width, height] = (size || "1920x1080").split("x").map(Number);
    await active.applyConstraints({width: {ideal: width}, height: {ideal: height}, advanced: [controls]});
    if (track !== active) throw new Error("Camera changed. Try again.");
    invalidate();
    show(size, controls);
  });

  /** Read back actual values because browsers may silently skip advanced constraints. */
  function show(size, controls) {
    const ranges = track.getCapabilities?.() ?? {};
    const values = track.getSettings();
    const names = ["brightness", "contrast", "saturation", "sharpness", "exposureTime", "focusDistance"]
      .filter(name => ranges[name]?.min < ranges[name]?.max);
    render({cameraId: track.label || "webcam", resolution: [values.width, values.height],
      cameraSetup: {size, sizes, names, controls, ranges, values,
        rejected: Object.keys(controls).filter(name => values[name] !== controls[name])}});
  }

  return active => {
    track = active;
    if (track) show("", {});
    else render({});
  };
}
