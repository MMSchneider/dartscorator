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

/** Select Linux host cameras independently of Vision and apply driver-reported controls. */
window.setupCameraSources = function setupCameraSources(options) {
  "use strict";
  const { editing, channel, frame } = options;
  const $ = id => document.getElementById(id);
  const t = window.DartScoratorLanguage.text;
  const slots = ["board", "player"];
  const key = "dartscorator.sources.v1." + channel.channel;
  const base = "./api/dual-camera";
  const headers = { "X-DartScorator-Camera": "1" };
  const sessions = new Map();
  let devices = [];
  let chosen = read();
  const groups = [
    ["Image", { brightness: "Brightness", contrast: "Contrast", saturation: "Saturation",
      sharpness: "Sharpness", hue: "Hue", gamma: "Gamma", backlight_compensation: "Backlight compensation" }],
    ["Exposure", { auto_exposure: "Exposure mode", exposure_time_absolute: "Exposure time", gain: "Gain",
      exposure_dynamic_framerate: "Adaptive frame rate", power_line_frequency: "Anti-flicker" }],
    ["White balance", { white_balance_automatic: "Auto white balance", white_balance_temperature: "Temperature" }],
    ["Lens", { focus_automatic_continuous: "Autofocus", focus_absolute: "Focus", zoom_absolute: "Device zoom",
      pan_absolute: "Pan", tilt_absolute: "Tilt" }],
  ];

  /** Missing assignments default to the simulation. Never open a replacement device silently. */
  function read() {
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      return Object.fromEntries(slots.map(id => [id, /^[a-f0-9]{20}$/.test(saved?.[id]) ? saved[id] : ""]));
    } catch { return { board: "", player: "" }; }
  }

  /** Return status as JSON or the latest JPEG. A new camera needs a few frames to warm up. */
  async function request(path, signal, data) {
    const response = await fetch(base + path, { signal, cache: "no-store", headers,
      ...(data ? { method: "POST", body: JSON.stringify(data) } : {}) });
    if (response.status === 204) return response.headers.has("X-Camera-Frame") ? { unchanged: true } : null;
    if (!response.ok) {
      const problem = await response.json().catch(() => ({}));
      throw Object.assign(new Error(problem.error || "Camera unavailable"), { status: response.status });
    }
    return response.headers.get("content-type")?.startsWith("image/") ? { image: await response.blob(), stamp: response.headers.get("X-Camera-Frame") } : response.json();
  }

  /** Bound both download and decode time. A failed decoder must never replace the displayed frame. */
  async function nextFrame(device, stamp, signal) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener("abort", abort);
    const timer = setTimeout(abort, 5000);
    let url;
    try {
      const next = await request("/" + device.id + "/frame?after=" + stamp, controller.signal);
      if (!next || next.unchanged) return next;
      const image = new Image();
      image.className = "feed";
      image.alt = device.label;
      url = URL.createObjectURL(next.image);
      image.src = url;
      // Image.decode has no AbortSignal and may never settle on a stalled browser.
      await Promise.race([image.decode(), new Promise((_, reject) => {
        if (controller.signal.aborted) reject(controller.signal.reason);
        else controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true });
      })]);
      return { image, url, stamp: next.stamp };
    } catch (error) {
      if (url) URL.revokeObjectURL(url);
      throw error;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    }
  }

  /** Decode one image at a time and discard old URLs, keeping memory bounded on TVs. */
  async function preview(id, device, signal) {
    const pane = $(id);
    let image = new Image();
    image.hidden = true;
    image.className = "feed";
    image.alt = device.label;
    pane.append(image);
    const status = document.createElement("span");
    status.className = "feed-status";
    status.textContent = t("Starting camera…");
    pane.append(status);
    let lastSize = "";
    let url;
    signal.addEventListener("abort", () => {
      if (url) URL.revokeObjectURL(url);
      image.remove();
      status.remove();
    });
    let failures = 0;
    let count = 0;
    let since = 0;
    let stamp = "";
    while (!signal.aborted) {
      const start = performance.now();
      let delay = 50;
      try {
        const next = await nextFrame(device, stamp, signal);
        if (signal.aborted) {
          if (next?.url) URL.revokeObjectURL(next.url);
          break;
        }
        if (next?.unchanged) delay = 15;
        else if (next) {
          next.image.style.cssText = image.style.cssText;
          image.replaceWith(next.image);
          image = next.image;
          if (url) URL.revokeObjectURL(url);
          url = next.url;
          stamp = next.stamp;
          failures = 0;
          status.hidden = true;
          const size = image.naturalWidth + " × " + image.naturalHeight;
          if (lastSize !== size) {
            lastSize = size;
            frame(id);
            if (editing) $(id + "-rate").textContent = size;
          }
          const now = performance.now();
          if (!since) since = now;
          else count++;
          if (editing && now - since >= 1500) {
            $(id + "-rate").textContent = size + " · " + (1000 * count / (now - since)).toFixed(1) + " fps";
            count = 0;
            since = now;
          }
        } else {
          stamp = "";
          delay = 150;
          since = count = 0;
          image.hidden = true;
          status.hidden = false;
          status.textContent = t("Starting camera…");
        }
      } catch (error) {
        if (signal.aborted) break;
        since = count = 0;
        // Request a full frame after a failure, even if the server still has the same timestamp.
        stamp = "";
        failures++;
        delay = Math.min(2000, 100 * 2 ** Math.min(failures - 1, 5));
        if (failures >= 3 || error.status || performance.now() - start >= 1000) {
          if (editing) $(id + "-rate").textContent = "";
          image.hidden = true;
          status.hidden = false;
          status.textContent = t(error.status ? error.message : "Reconnecting camera…");
        }
        // A server restart drops the discovery cache. Never substitute another USB identity.
        if (error.status === 404) {
          delay = 2000;
          await scan();
        }
      }
      await new Promise(resolve => setTimeout(resolve, Math.max(0, delay - (performance.now() - start))));
    }
  }

  /** Build a labelled range, toggle or driver menu, with values in the camera's native units. */
  function controlRow(spec, title, change, signal) {
    const row = document.createElement("label");
    const text = document.createElement("span");
    text.textContent = t(title);
    const input = document.createElement(spec.type === "menu" ? "select" : "input");
    input.name = spec.name;
    const output = document.createElement("output");
    row.append(text, input, output);
    if (spec.type === "menu") {
      for (const [value, label] of Object.entries(spec.options)) input.add(new Option(t(label), value));
      if (!Object.hasOwn(spec.options, spec.value)) input.add(new Option(String(spec.value), spec.value));
    } else {
      input.type = spec.type === "bool" || (spec.min === 0 && spec.max === 1) ? "checkbox" : "range";
      Object.assign(input, { min: spec.min, max: spec.max, step: spec.step });
    }
    const toggle = input.type === "checkbox";
    let timer;
    /** Keep numeric feedback immediate while coalescing rapid slider changes. */
    function display(value) {
      if (input.type !== "range") return;
      output.textContent = spec.name === "exposure_time_absolute" ? (value / 10).toFixed(1) + " ms"
        : value + (spec.name === "white_balance_temperature" ? " K" : "");
    }
    input.oninput = () => {
      const value = toggle ? Number(input.checked) : Number(input.value);
      display(value);
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        if (!signal.aborted) change({ action: "set", name: spec.name, value });
      }, input.type === "range" ? 140 : 0);
    };
    return {
      row,
      /** Reconcile an acknowledged value without interrupting an active drag. */
      update(current) {
        input.disabled = current.inactive;
        row.classList.toggle("locked", current.inactive);
        if (timer || input.matches(":active")) return;
        if (toggle) input.checked = !!current.value;
        else input.value = current.value;
        display(current.value);
      },
    };
  }

  /** Serialize changes and reconcile driver readback, including manual locks after an auto switch. */
  function hardware(id, device, signal) {
    const root = $(id + "-hardware");
    const mode = document.createElement("select");
    mode.setAttribute("aria-label", t("Resolution and frame rate"));
    mode.disabled = true;
    for (const value of device.modes) mode.add(new Option(value.replace("x", " × ").replace("@", " · ") + " fps", value));
    const message = document.createElement("small");
    message.setAttribute("role", "status");
    const widgets = new Map();
    const reset = document.createElement("button");
    reset.textContent = t("Restore camera defaults");
    let queue = Promise.resolve();
    /** Refresh device readings after writes without replacing a focused slider. */
    function change(command) {
      queue = queue.then(async () => {
        if (signal.aborted) return;
        message.classList.remove("cam-error");
        message.textContent = t("Reading camera…");
        try {
          const result = await request("/" + device.id + "/controls", signal, command);
          if (signal.aborted) return;
          mode.value = result.mode;
          mode.disabled = false;
          const specs = new Map(result.controls.map(c => [c.name, c]));
          if (!widgets.size) {
            for (const [label, fields] of groups) {
              const panel = document.createElement("details");
              const summary = document.createElement("summary");
              summary.textContent = t(label);
              panel.append(summary);
              for (const [name, title] of Object.entries(fields)) {
                if (!specs.has(name)) continue;
                const widget = controlRow(specs.get(name), title, change, signal);
                widgets.set(name, widget);
                panel.append(widget.row);
              }
              if (panel.childElementCount > 1) root.insertBefore(panel, reset);
            }
          }
          for (const [name, widget] of widgets) if (specs.has(name)) widget.update(specs.get(name));
          message.textContent = command.action === "read" ? "" : t("Saved on host");
        } catch (error) {
          message.classList.add("cam-error");
          if (!signal.aborted) message.textContent = t(error.message);
        }
      });
    }
    mode.onchange = () => change({ action: "mode", mode: mode.value });
    reset.onclick = () => {
      if (confirm(t("Restore hardware defaults for this camera?"))) change({ action: "reset" });
    };
    root.append(mode, message, reset);
    change({ action: "read" });
  }

  /** Switch only the changed source. A missing assignment stays visibly offline. */
  function activate(id) {
    const pane = $(id);
    const selected = chosen[id];
    const device = devices.find(item => item.id === selected);
    const other = chosen[id === "board" ? "player" : "board"];
    if (editing) {
      const select = $(id + "-device");
      select.replaceChildren(new Option(t("Simulation"), ""));
      for (const item of devices) {
        const option = new Option(item.label, item.id);
        option.disabled = item.id === other;
        select.add(option);
      }
      if (selected && !device) select.add(new Option(t("Camera unavailable"), selected));
      select.value = selected;
    }
    const old = sessions.get(id);
    if (old && old.device === device && old.selected === selected) return;
    old?.controller.abort();
    const controller = new AbortController();
    sessions.set(id, { device, selected, controller });
    pane.firstElementChild.hidden = !!selected;
    pane.classList.toggle("missing", !!selected && !device);
    pane.dataset.missing = t("Camera unavailable");
    if (editing) {
      $(id + "-hardware").replaceChildren();
      $(id + "-rate").textContent = "";
    }
    if (device) {
      preview(id, device, controller.signal);
      if (editing) hardware(id, device, controller.signal);
    }
    frame(id);
  }

  /** Apply both selections together so swapping does not duplicate a camera. */
  function apply(save) {
    if (chosen.board && chosen.board === chosen.player) chosen.player = "";
    if (save) {
      options.changed();
      try { localStorage.setItem(key, JSON.stringify(chosen)); }
      catch { $("warning").textContent = t("Changes could not be saved in this browser."); }
    }
    const count = slots.filter(id => chosen[id]).length;
    $("badge").hidden = count === 2;
    $("badge").textContent = t(!count ? "Simulated cameras" : chosen.board ? "Simulated player" : "Simulated dartboard");
    slots.forEach(activate);
  }

  /** Refresh USB identities without guessing a role from device index or enumeration order. */
  async function scan() {
    try {
      const result = await request("");
      devices = result.cameras;
      if (editing) $("availability").textContent = result.enabled
        ? t("Host cameras") + " · " + devices.length : t("Host cameras disabled");
    } catch {
      if (editing) $("availability").textContent = t("Camera service unavailable");
    }
    apply(false);
    clearTimeout(rescan);
    if (slots.some(id => chosen[id] && !devices.some(device => device.id === chosen[id]))) {
      rescan = setTimeout(scan, 5000);
    }
  }

  let rescan;
  if (editing) {
    for (const id of slots) {
      const panel = $(id + "-panel");
      const select = document.createElement("select");
      select.id = id + "-device";
      select.setAttribute("aria-label", t(id === "board" ? "Board camera" : "Player camera"));
      select.onchange = () => { chosen[id] = select.value; apply(true); };
      const rate = document.createElement("small");
      rate.id = id + "-rate";
      const hardwarePanel = document.createElement("div");
      hardwarePanel.className = "hardware";
      hardwarePanel.id = id + "-hardware";
      panel.querySelector(".bar").after(select, rate);
      panel.append(hardwarePanel);
    }
    $("refresh").onclick = scan;
    $("stop").onclick = () => { chosen = { board: "", player: "" }; apply(true); };
    $("swap").onclick = () => { chosen = { board: chosen.player, player: chosen.board }; apply(true); };
  }
  window.addEventListener("storage", event => {
    if (event.key !== key) return;
    chosen = read();
    scan();
  });
  let started = false;
  return {
    /** Resolve the shared layout before opening any browser-cached USB device. */
    start() {
      started = true;
      if (editing || chosen.board || chosen.player) scan();
    },
    selection: () => ({ ...chosen }),
    /** A layout arriving from another browser never writes itself back. */
    restore(sources) {
      if (slots.every(id => chosen[id] === sources[id])) return;
      chosen = { ...sources };
      apply(false);
      if (started && slots.some(id => chosen[id] && !devices.some(device => device.id === chosen[id]))) scan();
    },
  };
};
