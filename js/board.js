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

// Board page of a tournament (board.html?t=1&board=2): the start of every scoring device. It shows the matches that can be played on
// this board, opens the scoring page (game.html) for one of them, and shows how the keypad of this board is paired.
// The data comes from php/tournament.php and is refreshed every few seconds.
(function () {
  "use strict";

  const API = "./php/tournament.php";
  const V = window.TournamentView;
  const esc = V.esc;
  /** Translate a board label and escape it for the HTML templates. */
  const localizedText = (source) => esc(window.DartScoratorLanguage?.text(source) ?? source);
  const host = window.DartScoratorHost;
  const device = window.DartScoratorDevice;
  const root = document.getElementById("b-root");
  const params = new URLSearchParams(location.search);
  const tid = Number(params.get("t"));
  let board = Number(params.get("board")) || null;
  const POLL_MS = 4000;
  const PING_MS = 15000;

  let data = null;
  let boards = [];
  let lastHtml = {};
  let keypadKey = "";

  // ---------- server ----------
  async function api(query, body) {
    const response = await fetch(body ? API : `${API}?${query}`, {
      ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: tid, ...body }) } : {}),
      cache: "no-store",
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(json.error || `Server error ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return json;
  }

  // Replaces the content of a part of the page only when it changed (no flicker, QR codes and inputs stay)
  function setHtml(id, html) {
    const el = document.getElementById(id);
    if (!el || lastHtml[id] === html) return;
    lastHtml[id] = html;
    el.innerHTML = html;
  }

  // ---------- which board? ----------
  /** Offer each distinct board pair once alongside the single-board scoring links. */
  function renderChooser() {
    const t = data.tournament;
    document.getElementById("b-heading").textContent = t.name;
    const cards = Array.from({ length: t.boards }, (_, i) => {
      const info = boards[i] || {};
      const running = data.matches.find((m) => m.status === "running" && m.board === i + 1);
      return `<a class="b-board" href="board.html?t=${tid}&board=${i + 1}">
        <span class="b-board-no">${i + 1}</span>
        <span class="b-board-text"><strong>Board ${i + 1}</strong>
          <small>${running ? "Match in progress" : "Free"}${info.keypads && info.keypads.length ? ` · ${info.keypads.length} keypad${info.keypads.length > 1 ? "s" : ""}` : ""}</small></span>
        <i class="fas fa-chevron-right"></i></a>`;
    }).join("");
    root.innerHTML = `<section class="panel">
      <div class="panel-head"><h2 class="panel-title">Which board is this device for?</h2></div>
      <p class="text-muted">This device will score the matches of the board you choose.</p>
      <div class="b-boards">${cards}</div>
      ${t.boards >= 2 ? `<h2 class="panel-title mt-4">Two-board theme</h2>
      <div class="d-flex flex-wrap gap-2">${boards.flatMap(({board:a}) => boards.filter(({board:b}) => b > a)
        .map(({board:b}) => `<a class="btn btn-primary" href="board.html?t=${tid}&split=${a},${b}">Boards ${a} + ${b}</a>`)).join("")}</div>` : ""}</section>`;
  }

  // ---------- matches ----------
  /** Offer the scoring link if this board can start, resume or take over the match. */
  function matchAction(m) {
    const t = data.tournament;
    const boardBusy = data.matches.some((o) => o.id !== m.id && o.status === "running" && o.board === board && o.claim_active);
    const link = (label, cls, icon) => `<a class="btn btn-sm ${cls}" href="game.html?t=${tid}&m=${m.id}&board=${board}"><i class="fas ${icon} me-1"></i>${label}</a>`;
    const off = (label, icon = "fa-ban") => `<span class="btn btn-sm btn-outline-secondary disabled"><i class="fas ${icon} me-1"></i>${esc(label)}</span>`;
    if (t.status !== "running") return "";
    if (m.board && m.board !== board) return off(`Board ${m.board}`, "fa-bullseye");
    if (m.status === "ready") return boardBusy ? off("Board in use") : link("Start", "btn-success", "fa-play");
    if (m.status === "running") {
      if (m.claim_active && m.claimed_by !== device.id) return link(`Take over${m.claim_label ? ` from ${esc(m.claim_label)}` : ""}`, "btn-outline-warning", "fa-right-left");
      return link("Resume", "btn-primary", "fa-rotate-right");
    }
    return "";
  }

  function renderMatches() {
    const t = data.tournament;
    const box = document.getElementById("b-matches");
    if (!box) return;
    let html;
    if (t.status === "setup") html = `<div class="t-empty">The tournament has not been started yet.</div>`;
    else if (t.status !== "running") html = `<div class="t-empty">The tournament is over. <a href="tournament.html?id=${tid}">See the result</a></div>`;
    else {
      const playable = data.matches.filter((m) => (m.status === "ready" || m.status === "running") && (!m.board || m.board === board));
      if (!playable.length) html = `<div class="t-empty">No match is ready for this board. The next ones start when earlier matches are finished.</div>`;
      else html = null;
    }
    if (html !== null) {
      setHtml("b-matches", html);
      return;
    }
    const holder = document.createElement("div");
    V.renderMatchList(holder, data, {
      filter: (m) => (m.status === "ready" || m.status === "running") && (!m.board || m.board === board),
      actions: matchAction,
    });
    setHtml("b-matches", holder.innerHTML);
  }

  // ---------- keypad, display ----------
  const dot = (online) => `<i class="b-dot ${online ? "on" : "off"}" aria-label="${online ? "online" : "offline"}"></i>`;

  /** Refresh connected-device labels without rebuilding pairing controls. */
  function renderDevices() {
    const info = boards[board - 1] || { keypads: [], scorers: [] };
    const list = (items, icon, empty) =>
      items.length
        ? items.map((d) => `<li>${dot(d.online)}<i class="fas ${icon} me-2"></i>${esc(d.label || "Device")}${d.client_id === device.id ? " <small>(this device)</small>" : ""}</li>`).join("")
        : `<li class="text-muted">${empty}</li>`;
    setHtml(
      "b-devices",
      `<div class="b-device-col"><h3>Scoring</h3><ul>${list(info.scorers, "fa-tablet-screen-button", "No other scoring device")}</ul></div>
       <div class="b-device-col"><h3>Keypads</h3><ul>${list(info.keypads, "fa-keyboard", "No keypad paired yet")}</ul></div>`
    );
  }

  /** Respect the tournament pairing policy in both the board page and the split keypad dialog. */
  async function renderKeypad() {
    const mode = data.tournament.keypad_pairing;
    const key = `${mode}`;
    if (key === keypadKey) return;
    keypadKey = key;
    const entries = [];
    if (mode !== "chooser") entries.push({ title: `Keypad for board ${board}`, text: "Scan with the phone or tablet that is the keypad of this board. It will only work for this board.", query: `?t=${tid}&board=${board}&via=qr` });
    if (mode !== "qr") entries.push({ title: "Keypad with board choice", text: "Open this address on a keypad and choose the board there.", query: `?t=${tid}&via=chooser` });
    const parts = [];
    for (const [i, entry] of entries.entries()) {
      const { urls, warning } = await host.addresses("keypad.html", entry.query);
      parts.push(`<div class="b-keypad">
        <div class="b-qr" id="b-qr-${i}"></div>
        <div class="b-keypad-text"><h3>${esc(entry.title)}</h3><p class="text-muted">${esc(entry.text)}</p>
          <code class="b-url" id="b-url-${i}">${esc(urls[0])}</code>
          <div class="b-keypad-buttons"><button class="btn btn-sm btn-outline-secondary" data-copy="${i}"><i class="fas fa-copy me-1"></i>Copy</button>
            <a class="btn btn-sm btn-outline-primary" href="${esc(urls[0])}" target="_blank" rel="noopener"><i class="fas fa-up-right-from-square me-1"></i>Open</a></div>
          ${warning ? `<p class="small text-warning mt-2 mb-0">This address only works on this device. Open the app through the network address of the computer to get a code that other devices can use.</p>` : ""}
        </div></div>`);
      entry.url = urls[0];
    }
    document.getElementById("b-keypads").innerHTML = parts.join("");
    entries.forEach((entry, i) => host.drawQr(document.getElementById(`b-qr-${i}`), entry.url, 4));
    document.querySelectorAll("[data-copy]").forEach((button) =>
      button.addEventListener("click", async () => {
        await host.copy(entries[Number(button.dataset.copy)].url);
        button.innerHTML = '<i class="fas fa-check me-1"></i>Copied';
        setTimeout(() => (button.innerHTML = '<i class="fas fa-copy me-1"></i>Copy'), 1500);
      })
    );
  }

  // ---------- page ----------
  /** Build the board controls once, then update matches, devices and keypad information in place. */
  function renderBoard() {
    const t = data.tournament;
    document.getElementById("b-heading").textContent = t.name;
    if (!document.getElementById("b-matches")) {
      root.innerHTML = `
        <section class="panel b-hero">
          <div class="b-hero-main"><span class="b-board-no big">${board}</span>
            <div><h2 class="t-title">Board ${board}</h2>
              <div class="t-meta"><span><i class="fas fa-sitemap me-1"></i>${esc(t.name)}</span><span id="b-status"></span></div></div></div>
          <label class="b-device"><span>This device is called</span>
            <input class="form-control" id="b-label" maxlength="40" value="${esc(device.label())}" aria-label="Name of this device" /></label>
        </section>
        <section class="panel"><div class="panel-head"><h2 class="panel-title">Matches</h2>
            <a class="btn btn-sm btn-outline-primary" href="tournament.html?id=${tid}"><i class="fas fa-sitemap me-1"></i>Whole tournament</a></div>
          <div id="b-matches"></div></section>
        <section class="panel"><div class="panel-head"><h2 class="panel-title">Keypad</h2></div>
          <div id="b-keypads" class="b-keypads"></div>
          <div id="b-devices" class="b-devices"></div></section>
        <section class="panel"><div class="panel-head"><h2 class="panel-title">${localizedText("Display")}</h2></div>
          <div class="b-options">
            <a class="btn btn-outline-primary" target="_blank" rel="noopener" href="display.html?t=${tid}&board=${board}"><i class="fas fa-tower-broadcast me-2"></i>Open the display of board ${board}</a>
          </div></section>`;
      document.getElementById("b-label").addEventListener("change", (event) => {
        device.setLabel(event.target.value);
        join();
      });
      lastHtml = {};
      keypadKey = "";
    }
    document.getElementById("b-status").innerHTML = `<span class="t-badge ${t.status}">${esc({ setup: "Not started", running: "Running", finished: "Finished", aborted: "Aborted" }[t.status] || t.status)}</span>`;
    renderMatches();
    renderDevices();
    renderKeypad();
  }

  /** Keep each embedded scorer on its assigned board, including after match completion. */
  function render() {
    if (!data) return;
    if (params.has("split") && window.SplitBoard.mount(data)) return;
    if (window.DartScoratorChannel.splitLane && board <= data.tournament.boards) {
      window.SplitBoard.queue(data, board, renderKeypad, renderDevices);
      return;
    }
    if (!board || board > data.tournament.boards) renderChooser();
    else renderBoard();
  }

  // ---------- connection ----------
  async function join() {
    if (!board || !data) return;
    try {
      await api("", { action: "board_join", board, role: "scorer", client_id: device.id, label: device.label() });
    } catch (error) {
      // presence is a nice to have
    }
  }

  async function refresh() {
    try {
      const fresh = await api(`action=get&id=${tid}${data ? `&since=${data.tournament.version}` : ""}`);
      if (!fresh.unchanged) data = fresh;
      boards = (await api(`action=boards&id=${tid}`)).boards;
      render();
    } catch (error) {
      if (!data) {
        root.innerHTML = `<div class="t-empty"><i class="fas fa-circle-exclamation fa-2x mb-3 d-block"></i>${esc(error.status === 404 ? "This tournament does not exist (any more)." : error.message)}<div class="mt-3"><a class="btn btn-outline-primary" href="index.html">Back to the start page</a></div></div>`;
      }
    }
  }

  /** A split host owns no scoring claim or polling timer. Its two board pages do. */
  async function start() {
    if (!tid) {
      root.innerHTML = `<div class="t-empty">No tournament selected.<div class="mt-3"><a class="btn btn-outline-primary" href="index.html">Back</a></div></div>`;
      return;
    }
    document.getElementById("b-back").href = `tournament.html?id=${tid}`;
    await refresh();
    if (document.body.classList.contains("split-host")) return;
    join();
    setInterval(refresh, POLL_MS);
    setInterval(() => board && api("", { action: "board_ping", board, role: "scorer", client_id: device.id }).catch((error) => error.status === 403 && join()), PING_MS);
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && refresh());
  }

  start();
})();
