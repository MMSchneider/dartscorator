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

/** Mount once and return a preview listener. Polling must preserve unsaved edits. */
export function cameraSetup(anchor, api, applyTrack) {
  const panel = document.createElement("details");
  panel.style.margin = "12px";
  panel.innerHTML = `
    <summary style="cursor:pointer">Camera setup</summary>
    <p style="font-size:small;margin:8px 0" role="status"></p>
    <fieldset style="border:0;padding:0;min-width:0">
      <label>Resolution<select class="form-select"></select></label>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:10px;margin:12px 0"></div>
      <small>Use camera units. Blank fields leave control to the driver. Auto exposure or autofocus may override manual values.</small>
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px">
        <button type="button" class="button primary btn btn-primary">Apply settings</button>
        <button type="button" class="button secondary btn btn-outline-secondary">Clear overrides</button>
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
    for (const input of grid.querySelectorAll("input")) input.value = "";
    feedback.textContent = "Apply to stop requesting these values. The camera may retain its last settings.";
  };
  apply.onclick = async () => {
    const controls = {};
    for (const input of grid.querySelectorAll("input")) {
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
    // Driver readings can change during reconnects without changing the saved request.
    const next = JSON.stringify([frame.cameraId, setup.size, setup.controls, setup.names]);
    if (next !== key) {
      if (id !== frame.cameraId) feedback.textContent = "";
      id = frame.cameraId;
      key = next;
      select.replaceChildren(new Option("Startup default", ""));
      for (const size of setup.sizes) select.add(new Option(size.replace("x", " × "), size));
      select.value = setup.size;
      grid.replaceChildren();
      for (const name of setup.names) {
        const label = document.createElement("label");
        label.textContent = name[0].toUpperCase() + name.slice(1).replace(/[A-Z]/g, letter => " " + letter.toLowerCase());
        const input = document.createElement("input");
        Object.assign(input, {name, type: "number", step: "any", min: -65535, max: 65535,
          className: "form-control",
          value: setup.controls[name] ?? ""});
        const range = setup.ranges?.[name];
        if (range) {
          input.min = range.min;
          input.max = range.max;
          input.step = range.step || "any";
          input.title = range.min + " to " + range.max;
        }
        input.style.cssText = "display:block;width:100%;padding:6px;border:1px solid #8888;border-radius:6px;color:inherit;background:transparent";
        label.append(input);
        grid.append(label);
      }
    }
    for (const input of grid.querySelectorAll("input")) {
      input.placeholder = String(setup.values[input.name] ?? "Auto");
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
