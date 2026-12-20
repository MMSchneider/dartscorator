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

/** Compose two host or simulated camera sources and the selected board's score feed. */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const t = window.DartScoratorLanguage.text;
  const channel = window.DartScoratorChannel;
  const editing = new URLSearchParams(location.search).get("setup") === "1";
  const key = "dartscorator.dual.v1." + channel.channel;
  const cameras = ["board", "player"];
  const ranges = { zoom: ["Zoom", 100, 300], x: ["Horizontal", -100, 100], y: ["Vertical", -100, 100] };

  /** Draw a regulation pattern in board millimetres, with the 20 centered at twelve o'clock. */
  function drawBoard() {
    const ctx = $("board").firstElementChild.getContext("2d");
    ctx.translate(800, 800);
    ctx.scale(3.2, 3.2);
    const numbers = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
    const half = Math.PI / 20;
    ctx.lineWidth = 0.9;
    ctx.strokeStyle = "#b5b6ab";
    /** Paint one closed circular region or a scoring wedge behind the smaller rings. */
    function paint(radius, color, angle) {
      ctx.beginPath();
      if (angle == null) ctx.arc(0, 0, radius, 0, Math.PI * 2);
      else {
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, radius, angle - half, angle + half);
        ctx.closePath();
      }
      ctx.fillStyle = color;
      ctx.fill();
      ctx.stroke();
    }
    paint(239, "#12212d");
    paint(225, "#15171a");
    ctx.font = "500 32px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    numbers.forEach((value, i) => {
      const angle = i * 2 * half - Math.PI / 2;
      const single = i % 2 ? "#eddcb9" : "#1d1e20";
      const multiple = i % 2 ? "#008763" : "#d3373e";
      paint(170, multiple, angle);
      paint(162, single, angle);
      paint(107, multiple, angle);
      paint(99, single, angle);
      ctx.fillStyle = "#fff8ea";
      ctx.fillText(value, 197 * Math.cos(angle), 197 * Math.sin(angle));
    });
    paint(15.9, "#008763");
    paint(6.35, "#d3373e");
  }

  /** Clamp both slider edits and stored percentages before applying a crop. */
  function bounded(field, value) {
    const [, min, max] = ranges[field];
    const n = Number.isFinite(value) ? Math.round(value) : field === "zoom" ? 100 : 0;
    return Math.max(min, Math.min(max, n));
  }

  /** Ignore incompatible or unavailable storage and keep the preview usable. */
  function readFrames(saved) {
    if (!saved) {
      try { saved = JSON.parse(localStorage.getItem(key)); } catch { saved = null; }
    }
    const result = {};
    for (const id of cameras) {
      result[id] = {};
      for (const field of Object.keys(ranges)) result[id][field] = bounded(field, saved?.[id]?.[field]);
    }
    return result;
  }

  let frames = readFrames();

  /** Map normalized pan to the available travel while preserving the source aspect ratio. */
  function frame(id) {
    const pane = $(id);
    const source = pane.querySelector(".feed") || pane.firstElementChild;
    const { zoom, x, y } = frames[id];
    const width = pane.clientWidth;
    const height = pane.clientHeight;
    const ratio = source.naturalWidth ? source.naturalWidth / source.naturalHeight : 1;
    const base = id === "board" ? Math.min(width / ratio, height) : Math.max(width / ratio, height);
    const size = base * zoom / 100;
    // A fitted board can move within its margins. A zoomed pane pans through the clipped area.
    const dx = Math.abs(size * ratio - width) / 2;
    const dy = Math.abs(size - height) / 2;
    source.style.width = size * ratio + "px";
    source.style.height = size + "px";
    source.style.transform = `translate(calc(-50% + ${dx * x / 100}px), calc(-50% + ${dy * y / 100}px))`;
    if (editing) {
      for (const field of Object.keys(ranges)) {
        const input = $(id + "-" + field);
        input.value = frames[id][field];
        input.nextElementSibling.value = input.value + "%";
        input.disabled = (field === "x" && !dx) || (field === "y" && !dy);
      }
    }
    return { dx, dy };
  }

  /** Save only presentation preferences. Never change camera calibration or detector framing. */
  function adjust(id, changes) {
    for (const [field, value] of Object.entries(changes)) frames[id][field] = bounded(field, value);
    frame(id);
    changed();
    try { localStorage.setItem(key, JSON.stringify(frames)); }
    catch { $("warning").textContent = t("Changes could not be saved in this browser."); }
  }

  /** Provide equivalent slider, keyboard and pointer controls for a single pane. */
  function setup(id) {
    const pane = $(id);
    const title = t(id === "board" ? "Board camera" : "Player camera");
    pane.tabIndex = 0;
    pane.setAttribute("aria-label", title);
    const section = document.createElement("section");
    section.className = "framing";
    section.id = id + "-panel";
    section.innerHTML = `<div class="bar"><strong>${title}</strong><button type="button">${t("Reset")}</button></div>`;
    section.querySelector("button").onclick = () => adjust(id, { zoom: 100, x: 0, y: 0 });
    for (const [field, [label, min, max]] of Object.entries(ranges)) {
      const row = document.createElement("label");
      row.innerHTML = `<span>${t(label)}</span><input id="${id}-${field}" type="range" min="${min}" max="${max}"><output></output>`;
      row.querySelector("input").oninput = event => adjust(id, { [field]: event.target.valueAsNumber });
      section.append(row);
    }
    $("controls").append(section);
    let drag;
    pane.onpointerdown = event => {
      if (!event.isPrimary || event.button !== 0) return;
      pane.setPointerCapture(event.pointerId);
      drag = { startX: event.clientX, startY: event.clientY, ...frames[id], ...frame(id) };
    };
    pane.onpointermove = event => {
      if (!drag || !pane.hasPointerCapture(event.pointerId)) return;
      adjust(id, {
        x: drag.dx ? drag.x + (event.clientX - drag.startX) * 100 / drag.dx : drag.x,
        y: drag.dy ? drag.y + (event.clientY - drag.startY) * 100 / drag.dy : drag.y,
      });
    };
    pane.onlostpointercapture = () => { drag = null; };
    pane.onkeydown = event => {
      const step = { ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, -2], ArrowDown: [0, 2] }[event.key];
      if (!step) return;
      event.preventDefault();
      adjust(id, { x: frames[id].x + step[0], y: frames[id].y + step[1] });
    };
  }

  const stage = $("screen");
  const panelIds = ["scores", "left-scores"];
  let moving = null;

  /** Store scale in percent and position in thousandths of the usable stage travel. */
  function defaultOverlays() {
    return { scores: { scale: 100, x: 965, y: 945 }, "left-scores": { scale: 100, x: 35, y: 945 } };
  }
  let overlays = defaultOverlays();

  /** Keep each panel fully visible as the row count, aspect ratio or viewport changes. */
  function positionPanels() {
    const split = !!$("left-scores");
    $("left-size").hidden = !split;
    $("size-label").textContent = t(split ? "Second panel" : "Size");
    for (const id of panelIds) {
      const panel = $(id);
      if (!panel) continue;
      const { scale, x, y } = overlays[id];
      const factor = Math.min(scale / 100, stage.clientWidth / panel.offsetWidth, stage.clientHeight / panel.offsetHeight);
      const dx = Math.max(0, stage.clientWidth - panel.offsetWidth * factor);
      const dy = Math.max(0, stage.clientHeight - panel.offsetHeight * factor);
      // The unedited portrait layout stacks the two views vertically.
      const portrait = !editing && stage.clientHeight > stage.clientWidth && x === 35 && y === 945;
      panel.style.transform = "translate(" + dx * x / 1000 + "px," +
        (portrait ? Math.max(0, dy - stage.clientHeight * .52) : dy * y / 1000) + "px) scale(" + factor + ")";
      if (!editing) continue;
      panel.tabIndex = 0;
      panel.classList.toggle("moving", moving?.id === id);
      const slider = $(id + "-scale");
      slider.value = scale;
      slider.nextElementSibling.textContent = scale + "%";
    }
  }

  /** Convert a proposed top-left point in screen pixels into a resolution-independent position. */
  function movePanel(panel, left, top) {
    const bounds = stage.getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    const ratio = (distance, travel) => travel <= 0 ? 0 : Math.round(1000 * Math.min(1, Math.max(0, distance / travel)));
    overlays[panel.id].x = ratio(left - bounds.left, bounds.width - box.width);
    overlays[panel.id].y = ratio(top - bounds.top, bounds.height - box.height);
    positionPanels();
    changed();
  }

  /** Capture on the stable stage because a live throw can rebuild the first panel mid-drag. */
  function setupOverlays() {
    for (const id of panelIds) {
      $(id + "-scale").oninput = event => {
        overlays[id].scale = Number(event.target.value);
        positionPanels();
        changed();
      };
    }
    $("reset-overlays").onclick = () => {
      overlays = defaultOverlays();
      positionPanels();
      changed();
    };
    stage.addEventListener("pointerdown", event => {
      const panel = event.target.closest("aside");
      if (!panel || event.button !== 0 || moving) return;
      event.preventDefault();
      const box = panel.getBoundingClientRect();
      moving = { id: panel.id, pointer: event.pointerId, x: event.clientX - box.left, y: event.clientY - box.top };
      stage.setPointerCapture(event.pointerId);
      panel.classList.add("moving");
    });
    stage.addEventListener("pointermove", event => {
      if (moving?.pointer !== event.pointerId) return;
      const panel = $(moving.id);
      if (panel) movePanel(panel, event.clientX - moving.x, event.clientY - moving.y);
    });
    stage.addEventListener("lostpointercapture", event => {
      if (moving?.pointer !== event.pointerId) return;
      moving = null;
      positionPanels();
    });
    stage.addEventListener("keydown", event => {
      const panel = event.target.closest("aside");
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (!panel || !step) return;
      event.preventDefault();
      const box = panel.getBoundingClientRect();
      const pixels = event.shiftKey ? 10 : 2;
      movePanel(panel, box.left + pixels * step[0], box.top + pixels * step[1]);
    });
  }

  /** Paint actual darts separately from advice. A zero is a miss, never an empty slot. */
  function renderDarts(player, x01, finished, winner) {
    const darts = player.throws || [];
    const busted = darts.some(dart => dart.busted);
    const box = (value, kind) => {
      const cell = document.createElement("span");
      cell.className = kind;
      cell.textContent = value;
      return cell;
    };
    $("visit").replaceChildren(...Array.from({ length: 3 }, (_, i) => {
      const dart = darts[i];
      if (dart?.text == null || dart.text === "") return box("–", "empty");
      return box(dart.text, dart.busted ? "busted" : "thrown");
    }));
    $("cue").textContent = t(finished ? "Winner" : busted ? "Bust" : x01 ? "Checkout" : "Target");
    if (finished || busted || !x01 || !player.finish) {
      $("route").textContent = finished ? winner : busted ? player.name : player.finish || "—";
      return;
    }
    $("route").replaceChildren(...String(player.finish).split(",").map(dart => box(dart.trim(), "suggested")));
  }

  let latest = {};
  window.DartScoratorLiveState = () => $("scores").classList.contains("idle") ? null : latest;
  /** Show the current board, reserving sample scores for idle setup only. */
  function render(snapshot) {
    latest = snapshot;
    $("left-scores")?.remove();
    const fresh = !snapshot.updated_at || snapshot.server_time - snapshot.updated_at <= 21600;
    const { game, players, winner, finished } = snapshot;
    const live = Boolean(snapshot.active && fresh && game && Array.isArray(players) && players.length);
    $("signal").classList.remove("offline");
    $("signal").textContent = live ? t("Live") : "";
    $("scores").classList.toggle("idle", !live);
    if (!live && editing) {
      // Preview only in setup. A real game always replaces the sample immediately.
      const count = $("split").checked ? 6 : 2;
      $("scores").classList.remove("idle", "alternate");
      $("format").textContent = t("Sample scores");
      $("signal").textContent = "";
      renderDarts({ throws: [{ text: "T20" }], finish: "T20,Bull" }, true, false);
      document.querySelector(".labels span:last-child").textContent = t("Left");
      drawRows(Array.from({ length: count }, (_, i) => ({
        name: t("Player") + " " + (i + 1), active: i === 0, score: 110 + i * 31, game_average: 73.5, leg_average: 82.0,
      })), 0);
      return;
    }
    if (!live) {
      $("format").textContent = t("Waiting for a game");
      $("rows").replaceChildren();
      $("visit").textContent = $("cue").textContent = $("route").textContent = "";
      positionPanels();
      return;
    }
    // Other game modes publish points or progress and targets instead of X01 checkout metrics.
    const x01 = /^\d+$/.test(game.type);
    $("scores").classList.toggle("alternate", !x01);
    document.querySelector(".labels span:last-child").textContent = t(x01 ? "Left" : "Score");
    const index = Math.max(0, players.findIndex(p => p.active));
    const current = players[index];

    const format = x01 ? [game.type, t(game.checkout + " out"), t("Leg") + " " + game.leg] : [game.type];
    if (players.length > 2) format.push((index + 1) + "/" + players.length);
    $("format").textContent = format.join("  ·  ");
    renderDarts(current, x01, finished, winner);
    drawRows(players, index);
  }

  /** Split consecutive seats evenly, keeping the odd seat on the left. Larger games rotate. */
  function drawRows(players, index) {
    const split = $("split").checked && players.length >= 3 && players.length <= 6;
    const visible = !split && players.length > 2 ? [players[index], players[(index + 1) % players.length]] : players;
    const rows = visible.map(p => {
      const row = document.createElement("div");
      row.className = "line" + (p.active ? " active" : "");
      const values = [(p.active ? "▶ " : "") + p.name, Number(p.game_average || 0).toFixed(1),
        Number(p.leg_average || 0).toFixed(1),
        p.checkout_opportunities ? Math.round(p.checkout_quote) + "%" : "—", p.sets || 0, p.legs || 0, p.score];
      for (const value of values) {
        const span = document.createElement("span");
        span.textContent = value;
        row.append(span);
      }
      return row;
    });

    $("rows").replaceChildren();
    // The visit and checkout belong to the thrower's panel. Reset before cloning
    // because the original panel survives turn changes and switching out of split mode.
    const footer = $("scores").querySelector(".footer");
    footer.hidden = false;
    if (split) {
      const left = $("scores").cloneNode(true);
      left.id = "left-scores";
      const boundary = Math.ceil(players.length / 2);
      left.querySelector("#rows").replaceChildren(...rows.splice(0, boundary));
      left.querySelector(".footer").hidden = index >= boundary;
      footer.hidden = index < boundary;
      left.querySelectorAll("[id]").forEach(node => node.removeAttribute("id"));
      $("screen").append(left);
    }
    $("rows").replaceChildren(...rows);
    positionPanels();
  }

  /** Follow the standard display cursor, retaining the last score during a network interruption. */
  async function follow() {
    let version = -1;
    for (;;) {
      try {
        const state = await window.DartScoratorApi.requestJson(`live-state?since=${version}${channel.param("&")}`, 20000);
        render(state);
        window.dispatchEvent(new CustomEvent("dart-state"));
        version = state.version;
      } catch {
        $("signal").textContent = t("Offline");
        $("signal").classList.add("offline");
        await window.DartScoratorApi.waitForReconnect(2000);
      }
    }
  }

  /** Keep controls out of the picture until the viewer moves a pointer or uses the keyboard. */
  function audienceControls() {
    const nav = $("audience");
    nav.hidden = false;
    $("edit").href = "?setup=1" + channel.param("&");
    const button = $("fullscreen");
    button.hidden = !document.fullscreenEnabled;
    button.onclick = async () => {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    };
    document.onfullscreenchange = () => {
      button.textContent = t(document.fullscreenElement ? "Exit fullscreen" : "Fullscreen");
      button.blur();
    };
    let timer;
    document.onpointermove = document.onpointerdown = () => {
      nav.classList.add("visible");
      clearTimeout(timer);
      timer = setTimeout(() => nav.classList.remove("visible"), 2500);
    };
  }

  document.body.classList.toggle("editing", editing);
  $("tools").hidden = $("setup").hidden = !editing;
  $("open").href = "dual-camera.html" + channel.param("?");
  drawBoard();
  if (editing) cameras.forEach(setup);
  else if (window.self === window.top) audienceControls();
  const endpoint = "./api/dual-camera/layout/" + channel.channel;
  const headers = { "X-DartScorator-Camera": "1" };
  let revision = 0;
  let timer;
  let pending = false;
  let writing = false;
  let migrationTried = false;
  const sources = window.setupCameraSources({ editing, channel, frame, changed });

  /** Coalesce drag events and flush the last position on navigation. */
  function changed() {
    revision++;
    pending = true;
    clearTimeout(timer);
    timer = setTimeout(save, 180);
  }

  /** Serialize writes so a slow request cannot overwrite a later adjustment. */
  async function save(initialize = false) {
    if (writing || !pending) return;
    pending = false;
    writing = true;
    try {
      const body = JSON.stringify({ sources: sources.selection(), frames, overlays, split: $("split").checked, initialize });
      const response = await fetch(endpoint, { method: "POST", headers, body, keepalive: true });
      if (!response.ok && response.status !== 409) throw new Error();
      $("warning").textContent = "";
    } catch {
      $("warning").textContent = t("Camera layout could not be saved.");
    } finally {
      writing = false;
      if (pending) save();
    }
  }

  /** Only a browser with existing camera choices or explicit setup edits can seed an empty host. */
  async function sync() {
    if (pending || writing) return;
    const before = revision;
    try {
      const controller = new AbortController();
      const deadline = setTimeout(() => controller.abort(), 3500);
      const response = await fetch(endpoint, { headers, cache: "no-store", signal: controller.signal })
        .finally(() => clearTimeout(deadline));
      if (!response.ok) return;
      const layout = await response.json();
      if (before !== revision || pending || writing) return;
      if (!layout) {
        if (migrationTried) return;
        migrationTried = true;
        if (Object.values(sources.selection()).some(Boolean) || (editing && localStorage.getItem(key))) {
          pending = true;
          save(true);
        }
        return;
      }
      sources.restore(layout.sources);
      const saved = layout.overlays || defaultOverlays();
      if (JSON.stringify(overlays) !== JSON.stringify(saved)) {
        overlays = saved;
        positionPanels();
      }
      if (JSON.stringify(frames) !== JSON.stringify(layout.frames) || $("split").checked !== layout.split) {
        frames = readFrames(layout.frames);
        $("split").checked = layout.split;
        cameras.forEach(frame);
        render(latest);
      }
    } catch { /* Keep the last working setup during an outage. */ }
  }
  if (editing) setupOverlays();
  new ResizeObserver(positionPanels).observe(stage);
  $("split").onchange = () => { changed(); render(latest); };
  window.addEventListener("pagehide", () => { if (pending) save(); });
  sync().finally(sources.start);
  setInterval(sync, 4000);
  cameras.forEach(frame);
  window.addEventListener("resize", () => cameras.forEach(frame));
  window.addEventListener("storage", event => {
    if (event.key !== key) return;
    frames = readFrames();
    cameras.forEach(frame);
  });
  render({});
  follow();
})();
