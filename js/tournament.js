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

// Tournament page (tournament.html?id=N): bracket / table, matches, players, admin actions. The data comes from php/tournament.php
// and is refreshed every few seconds. Changing a tournament needs the admin PIN (set in the setup).
(function () {
  "use strict";

  const API = "./php/tournament.php";
  const V = window.TournamentView;
  const esc = V.esc;
  const root = document.getElementById("t-root");
  const id = Number(new URLSearchParams(location.search).get("id"));

  const TOKEN_KEY = `dartscorator.tournament.${id}.token`;
  const VIEW_KEY = "dartscorator.tournament.view";
  const FORMAT = V.FORMAT;
  const STATUS_TEXT = { setup: "Not started", running: "Running", finished: "Finished", aborted: "Aborted" };

  let data = null;
  let view = localStorage.getItem(VIEW_KEY) || (window.innerWidth < 768 ? "list" : "bracket");
  let message = null;
  let messageTimer = null;
  let pinResolver = null;
  let boardsInfo = []; // devices and running match per board (php/tournament.php?action=boards)
  let boardsSignature = "";
  let stats = null; // statistics of the tournament (php/tournament.php?action=stats)
  let statsVersion = null;
  let liveBoards = {};
  let bracketScoresPending = false;

  // ---------- admin token ----------
  function token() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(TOKEN_KEY));
      return saved && saved.expires > Date.now() ? saved.token : null;
    } catch (error) {
      return null;
    }
  }
  function storeToken(value, seconds = 1800) {
    if (value) sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ token: value, expires: Date.now() + (seconds - 30) * 1000 }));
    else sessionStorage.removeItem(TOKEN_KEY);
  }
  const isAdmin = () => Boolean(token());

  // ---------- server ----------
  async function request(body, admin = false) {
    const options = body
      ? { method: "POST", headers: { "Content-Type": "application/json", ...(admin ? { "X-Admin-Token": token() || "" } : {}) }, body: JSON.stringify({ id, ...body }) }
      : {};
    const response = await fetch(body ? API : `${API}?action=get&id=${id}${data ? `&since=${data.tournament.version}` : ""}`, { ...options, cache: "no-store" });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(json.error || `Server error ${response.status}`);
      error.status = response.status;
      throw error;
    }
    if (json.token) storeToken(json.token);
    return json;
  }

  // An admin action: asks for the PIN first when needed, and again when the token ran out
  async function adminAction(body) {
    if (!isAdmin() && !(await askPin())) return null;
    try {
      return await request(body, true);
    } catch (error) {
      if (error.status === 401) {
        storeToken(null);
        if (await askPin()) return request(body, true);
        return null;
      }
      throw error;
    }
  }

  function askPin() {
    return new Promise((resolve) => {
      const modalEl = document.getElementById("pinModal");
      const input = document.getElementById("pin-input");
      const error = document.getElementById("pin-error");
      input.value = "";
      error.classList.add("d-none");
      pinResolver = resolve;
      const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
      modalEl.addEventListener("shown.bs.modal", () => input.focus(), { once: true });
      modalEl.addEventListener(
        "hidden.bs.modal",
        () => {
          if (pinResolver) {
            pinResolver(false);
            pinResolver = null;
          }
        },
        { once: true }
      );
      modal.show();
    });
  }

  document.getElementById("pin-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const error = document.getElementById("pin-error");
    try {
      const result = await request({ action: "unlock", pin: document.getElementById("pin-input").value });
      storeToken(result.token, result.expires_in);
      const resolve = pinResolver;
      pinResolver = null;
      bootstrap.Modal.getInstance(document.getElementById("pinModal")).hide();
      if (resolve) resolve(true);
      render();
    } catch (err) {
      error.textContent = err.message;
      error.classList.remove("d-none");
      document.getElementById("pin-input").select();
    }
  });

  function notify(text, type = "success") {
    message = { text, type };
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => {
      message = null;
      render();
    }, 6000);
    render();
  }

  // ---------- rendering ----------
  const when = (value) => (value ? new Date(value.replace(" ", "T")).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "");

  function heroHtml() {
    const t = data.tournament;
    const pct = t.progress.total ? Math.round((t.progress.done / t.progress.total) * 100) : 0;
    const admin = isAdmin();
    const buttons = [];
    if (t.status === "running" && t.boards >= 2) buttons.push(`<a class="btn btn-outline-primary" href="board.html?t=${id}&split=1,2"><i class="fas fa-columns me-2"></i>Two-board theme</a>`);
    if (t.status === "running") buttons.push(`<a class="btn btn-primary" href="board.html?t=${id}"><i class="fas fa-bullseye me-2"></i>Score a match</a>`);
    if (t.status !== "setup" && t.status !== "aborted") buttons.push(`<a class="btn btn-outline-secondary" target="_blank" rel="noopener" href="display.html?t=${id}" title="Display of all boards, bracket and table"><i class="fas fa-tower-broadcast me-2"></i>Display</a>`);
    if (admin && t.status === "setup") buttons.push(`<a class="btn btn-outline-primary" href="index.html?edit=${id}#tournament" title="Change name, players, seeding, format and match settings"><i class="fas fa-pen me-2"></i>Edit</a>`);
    if (admin && t.status === "setup") buttons.push(`<button class="btn btn-success" data-action="start"><i class="fas fa-play me-2"></i>Start tournament</button>`);
    if (admin && t.status === "running") buttons.push(`<button class="btn btn-outline-danger" data-action="abort"><i class="fas fa-ban me-2"></i>Abort</button>`);
    if (admin && t.status === "finished") buttons.push(`<button class="btn btn-outline-primary" data-action="email"><i class="fas fa-envelope me-2"></i>E-mail result</button>`);
    if (admin) buttons.push(`<button class="btn btn-outline-danger" data-action="delete"><i class="fas fa-trash me-2"></i>Delete</button>`);
    buttons.push(
      admin
        ? `<button class="btn btn-outline-secondary" data-action="lock" title="Lock the admin functions"><i class="fas fa-lock-open me-2 t-lock open"></i>Admin unlocked</button>`
        : `<button class="btn btn-outline-primary" data-action="unlock"><i class="fas fa-lock me-2"></i>Admin</button>`
    );
    const double = t.settings && t.settings.double_round ? " (two rounds)" : t.format === "swiss" && t.settings ? ` (${t.settings.swiss_rounds} rounds)` : "";
    return `
      <section class="panel t-hero">
        <div class="t-hero-top">
          <div>
            <h2 class="t-title">${esc(t.name)}</h2>
            <div class="t-meta">
              <span><i class="fas fa-sitemap me-1"></i>${esc(FORMAT[t.format] || t.format)}${double}</span>
              <span><i class="fas fa-users me-1"></i>${data.players.length} players</span>
              <span><i class="fas fa-bullseye me-1"></i>${t.boards} board${t.boards > 1 ? "s" : ""}</span>
              ${t.started_at ? `<span><i class="far fa-clock me-1"></i>Started ${esc(when(t.started_at))}</span>` : ""}
            </div>
          </div>
          <span class="t-badge ${t.status}">${esc(STATUS_TEXT[t.status] || t.status)}</span>
        </div>
        <div>
          <div class="t-progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div>
          <div class="t-progress-text"><span>${t.progress.done} of ${t.progress.total} matches played</span><span>${pct}%</span></div>
        </div>
        <div class="t-actions">${buttons.join("")}</div>
        ${t.status === "setup" ? `<div class="text-muted small">The draw is made. Start the tournament to enter results, or edit it first (admin).</div>` : ""}
      </section>`;
  }

  // The draw: a bracket / list (single and double elimination), the schedule (round robin), or groups, their games and the knock-out stage
  function drawPanelHtml() {
    const t = data.tournament;
    const bracketed = ["single_elim", "double_elim", "groups_ko"].includes(t.format);
    const toggle = bracketed
      ? `<div class="t-view-toggle" role="group" aria-label="View">
           <button type="button" data-view="bracket" class="${view === "bracket" ? "active" : ""}"><i class="fas fa-diagram-project me-1"></i>Bracket</button>
           <button type="button" data-view="list" class="${view === "list" ? "active" : ""}"><i class="fas fa-list me-1"></i>Matches</button>
         </div>`
      : "";
    if (t.format === "groups_ko") {
      return `
      <section class="panel"><div class="panel-head"><h2 class="panel-title">Groups</h2><span class="panel-hint-inline">The best ${t.settings.advance === 1 ? "player" : `${t.settings.advance} players`} of every group move on</span></div><div id="t-groups"></div></section>
      <section class="panel"><div class="panel-head"><h2 class="panel-title">Group matches</h2></div><div id="t-group-list"></div></section>
      <section class="panel"><div class="panel-head"><h2 class="panel-title">Knockout</h2>${toggle}</div><div id="t-draw"></div></section>`;
    }
    return `
      <section class="panel">
        <div class="panel-head"><h2 class="panel-title">${bracketed ? "Draw" : "Schedule"}</h2>${toggle}</div>
        <div id="t-draw"></div>
      </section>`;
  }
  // ---------- boards ----------
  function boardsHtml() {
    const t = data.tournament;
    if (t.status !== "running" && t.status !== "setup") return "";
    const names = {};
    data.players.forEach((p) => (names[p.id] = p.name));
    const admin = isAdmin();
    const cards = Array.from({ length: t.boards }, (_, i) => {
      const n = i + 1;
      const info = boardsInfo[i] || { keypads: [], scorers: [] };
      const match = data.matches.find((m) => m.status === "running" && m.board === n);
      const holder = match && match.claim_active ? match.claim_label : null;
      const scene = match
        ? `<strong>${esc(names[match.p1_id] || "?")} <span class="text-muted">vs</span> ${esc(names[match.p2_id] || "?")}</strong>
           <small>${holder ? `Scored on ${esc(holder)}` : "Waiting for a scoring device"}</small>`
        : `<span class="text-muted">${t.status === "setup" ? "Not started" : "Free"}</span>`;
      const devices = [
        ...info.scorers.map((d) => `<li><i class="tb-dot ${d.online ? "on" : ""}"></i><i class="fas fa-tablet-screen-button"></i><span class="grow">${esc(d.label || "Device")}</span></li>`),
        ...info.keypads.map(
          (d) => `<li><i class="tb-dot ${d.online ? "on" : ""}"></i><i class="fas fa-keyboard"></i><span class="grow">${esc(d.label || "Keypad")}</span>
            ${admin ? `<button class="btn btn-sm btn-outline-danger" data-action="unpair" data-client="${esc(d.client_id)}" title="Remove this keypad from the board" aria-label="Remove keypad ${esc(d.label || "")}"><i class="fas fa-link-slash"></i></button>` : ""}</li>`
        ),
      ].join("");
      return `<article class="tb-board${match ? " busy" : ""}">
        <header class="tb-board-head"><span class="tb-board-no">${n}</span><strong>Board ${n}</strong></header>
        <div class="tb-board-match">${scene}</div>
        <ul class="tb-board-devices">${devices || `<li class="text-muted">No device connected</li>`}</ul>
        <footer class="tb-board-foot">
          <a class="btn btn-sm btn-outline-primary" href="board.html?t=${id}&board=${n}"><i class="fas fa-tablet-screen-button me-1"></i>Scoring / keypad</a>
          <a class="btn btn-sm btn-outline-secondary" target="_blank" rel="noopener" href="display.html?t=${id}&board=${n}"><i class="fas fa-tower-broadcast me-1"></i>Display</a>
        </footer></article>`;
    }).join("");
    return `<section class="panel"><div class="panel-head"><h2 class="panel-title">Boards</h2></div><div class="tb-boards">${cards}</div></section>`;
  }

  async function loadBoards() {
    if (!data || (data.tournament.status !== "running" && data.tournament.status !== "setup")) return;
    try {
      const result = await (await fetch(`${API}?action=boards&id=${id}`, { cache: "no-store" })).json();
      setBoards(result.boards || []);
    } catch (error) {
      // the boards are a nice to have
    }
  }

  // The devices are redrawn only when something changed that can be seen (not on every heartbeat)
  function setBoards(list) {
    const signature = JSON.stringify(list.map((b) => [b.board, b.scorers.map((d) => [d.client_id, d.label, d.online]), b.keypads.map((d) => [d.client_id, d.label, d.online])]));
    boardsInfo = list;
    if (signature !== boardsSignature) {
      boardsSignature = signature;
      render();
    }
  }

  // ---------- statistics ----------
  const ICON = { star: "fa-star", bullseye: "fa-bullseye", fire: "fa-fire", clock: "fa-stopwatch", up: "fa-arrow-trend-up", target: "fa-crosshairs" };
  const num = (value, digits = 1) => (value === null || value === undefined ? "-" : Number(value).toFixed(digits));
  const openPaths = new Set();

  async function loadStats() {
    if (!data || data.tournament.status === "setup") return;
    if (stats && statsVersion === data.tournament.version) return;
    const version = data.tournament.version;
    try {
      const response = await fetch(`${API}?action=stats&id=${id}`, { cache: "no-store" });
      if (!response.ok) return;
      stats = await response.json();
      statsVersion = version;
      render();
    } catch (error) {
      // the statistics are a nice to have
    }
  }

  const hasStats = () => stats && stats.players.some((p) => p.matches > 0);

  function highlightsHtml() {
    if (!hasStats() || !stats.highlights.length) return "";
    return `<section class="panel"><div class="panel-head"><h2 class="panel-title">Highlights</h2></div>
      <div class="ts-highlights">${stats.highlights
        .map((h) => `<div class="ts-highlight"><i class="fas ${ICON[h.icon] || "fa-circle-info"}"></i><div><strong>${esc(h.title)}</strong><span>${esc(h.text)}</span></div></div>`)
        .join("")}</div></section>`;
  }

  function statsTableHtml() {
    if (!hasStats()) return "";
    const best = (key, mode = "max") => {
      const values = stats.players.map((p) => p[key]).filter((v) => v !== null && v !== undefined && v !== 0);
      if (values.length < 2) return null;
      return mode === "max" ? Math.max(...values) : Math.min(...values);
    };
    const top = { average: best("average"), best_avg: best("best_avg"), n180: best("n180"), highest: best("highest"), co_rate: best("co_rate") };
    const cell = (p, key, text) => `<td class="num${top[key] !== null && top[key] === p[key] ? " best" : ""}">${text}</td>`;
    const rows = stats.players
      .map(
        (p) => `<tr><td class="ts-name"><span class="tb-seed-badge">${p.seed}</span><span class="ts-player">${esc(p.name)}</span>${p.final_rank ? `<small>${p.final_rank}.</small>` : ""}</td>
          <td class="num">${p.wins}-${p.losses}</td><td class="num">${p.legs_won}-${p.legs_lost}</td>
          ${cell(p, "average", num(p.average))}${cell(p, "best_avg", num(p.best_avg))}${cell(p, "n180", p.n180)}${cell(p, "highest", p.highest || "-")}${cell(p, "co_rate", p.co_rate === null ? "-" : `${num(p.co_rate, 0)}%`)}</tr>`
      )
      .join("");
    const withAverage = stats.players.filter((p) => p.average !== null).sort((a, b) => b.average - a.average);
    const max = withAverage.length ? withAverage[0].average : 1;
    const bars = withAverage
      .map((p) => `<div class="ts-bar"><span class="ts-bar-name">${esc(p.name)}</span><span class="ts-bar-track"><i style="width:${Math.max(3, Math.round((p.average / max) * 100))}%"></i></span><b>${num(p.average)}</b></div>`)
      .join("");
    return `<section class="panel"><div class="panel-head"><h2 class="panel-title">Statistics</h2><span class="panel-hint-inline">Average = points per three darts over all games of the tournament</span></div>
      <div class="tb-scroll"><table class="ts-table"><thead><tr><th>Player</th><th class="num">W-L</th><th class="num">Legs</th><th class="num">Avg</th><th class="num">Best</th><th class="num">180s</th><th class="num">High</th><th class="num">CO</th></tr></thead><tbody>${rows}</tbody></table></div>
      ${bars ? `<h3 class="ts-sub">Tournament average</h3><div class="ts-bars">${bars}</div>` : ""}</section>`;
  }

  // Round robin: result of the row player against the column player (legs), in the order of the table
  function matrixHtml() {
    if (data.tournament.format !== "round_robin" || !data.standings || !data.matches.some((m) => m.status === "finished")) return "";
    const order = data.standings.map((s) => s.player_id);
    const name = {};
    data.players.forEach((p) => (name[p.id] = p.name));
    const cell = (a, b) => {
      if (a === b) return `<td class="mx-self">-</td>`;
      const games = data.matches.filter((m) => m.status === "finished" && ((m.p1_id === a && m.p2_id === b) || (m.p1_id === b && m.p2_id === a)));
      if (!games.length) return `<td class="mx-open"></td>`;
      const parts = games.map((m) => {
        const mine = m.p1_id === a ? m.p1_legs : m.p2_legs;
        const theirs = m.p1_id === a ? m.p2_legs : m.p1_legs;
        const won = m.winner_id === a;
        return `<span class="${won ? "mx-win" : "mx-loss"}">${mine === null ? (won ? "W" : "L") : `${mine}:${theirs}`}</span>`;
      });
      return `<td>${parts.join(" ")}</td>`;
    };
    const head = order.map((b) => `<th title="${esc(name[b])}">${esc(name[b].slice(0, 8))}</th>`).join("");
    const body = order.map((a) => `<tr><th class="mx-row">${esc(name[a])}</th>${order.map((b) => cell(a, b)).join("")}</tr>`).join("");
    return `<section class="panel"><div class="panel-head"><h2 class="panel-title">Head to head</h2><span class="panel-hint-inline">Legs of the row player against the column player</span></div>
      <div class="tb-scroll"><table class="ts-matrix"><thead><tr><th></th>${head}</tr></thead><tbody>${body}</tbody></table></div></section>`;
  }
  function playersHtml() {
    const paths = stats ? stats.path : {};
    return `
      <section class="panel">
        <div class="panel-head"><h2 class="panel-title">Players</h2>${stats && hasStats() ? `<span class="panel-hint-inline">Tap a player for the way through the tournament</span>` : ""}</div>
        <div class="t-players">${data.players
          .map((p) => {
            const head = `<span class="tb-seed-badge">${p.seed}</span><span>${esc(p.name)}${p.guest ? " <small>guest</small>" : ""}</span>${p.final_rank ? `<small>${p.final_rank}. place</small>` : ""}`;
            const path = paths[p.id];
            if (!path || !path.length) return `<div class="t-player">${head}</div>`;
            const lines = path
              .map(
                (r) => `<li><span class="tp-round">${esc(r.round_name)}</span><span class="tp-opp">${r.opponent ? `vs ${esc(r.opponent)}` : "opponent not known yet"}</span>
                  <span class="tp-res ${r.result}">${r.result === "-" ? "open" : `${r.result} ${esc(r.score)}`}</span></li>`
              )
              .join("");
            return `<details class="t-player t-path" data-path="${p.id}"${openPaths.has(p.id) ? " open" : ""}><summary>${head}</summary><ul class="tp-list">${lines}</ul></details>`;
          })
          .join("")}</div>
      </section>`;
  }
  function render() {
    if (!data) return;
    const t = data.tournament;
    const scroller = root.querySelector(".tb-scroll");
    const scrollLeft = scroller ? scroller.scrollLeft : 0;

    const messageHtml = message ? `<div class="alert alert-${message.type} mb-0" role="alert">${esc(message.text)}</div>` : "";
    root.innerHTML = `
      ${messageHtml}
      ${heroHtml()}
      ${boardsHtml()}
      ${t.status === "finished" ? `<div id="t-podium"></div>` : ""}
      ${drawPanelHtml()}
      ${t.format === "round_robin" || t.format === "swiss" ? `<section class="panel"><div class="panel-head"><h2 class="panel-title">Standings</h2>${t.format === "swiss" ? `<span class="panel-hint-inline">Points, then Buchholz (points of the opponents), leg difference</span>` : ""}</div><div id="t-standings"></div></section>` : ""}
      ${highlightsHtml()}
      ${statsTableHtml()}
      ${matrixHtml()}
      ${playersHtml()}`;
    document.title = `${t.name} - Dart Scorator`;

    if (t.status === "finished") V.renderPodium(document.getElementById("t-podium"), data);
    const draw = document.getElementById("t-draw");
    const actions = (m) =>
      t.status === "running" && (m.status === "ready" || m.status === "running")
        ? `<span class="d-inline-flex gap-1 align-items-center">${matchTools(m)}</span>`
        : "";
    if (["single_elim", "double_elim", "groups_ko"].includes(t.format) && view === "bracket") {
      draw.innerHTML = `<div class="tb-scroll"></div>`;
      V.renderBracket(draw.firstChild, data, { onMatchClick: (m) => onMatchClick(m) });
      V.updateBracketScores(draw, data, liveBoards);
      draw.firstChild.scrollLeft = scrollLeft;
    } else {
      V.renderMatchList(draw, data, { actions, stages: t.format === "groups_ko" ? ["W"] : undefined });
    }
    if (t.format === "groups_ko") {
      V.renderGroups(document.getElementById("t-groups"), data);
      V.renderMatchList(document.getElementById("t-group-list"), data, { actions, stages: ["G"] });
    }
    if (t.format === "round_robin" || t.format === "swiss") V.renderStandings(document.getElementById("t-standings"), data);
  }

  // Admin tools of a match card: enter the result by hand, reset a match in progress, fix the board of a match that waits
  function matchTools(m) {
    const t = data.tournament;
    const parts = [];
    if (m.status === "ready" && isAdmin()) {
      const options = [`<option value="">Auto</option>`, ...Array.from({ length: t.boards }, (_, i) => `<option value="${i + 1}"${m.board === i + 1 ? " selected" : ""}>Board ${i + 1}</option>`)].join("");
      parts.push(`<select class="form-select form-select-sm tb-assign" data-assign="${m.id}" aria-label="Board of this match">${options}</select>`);
    }
    if (m.status === "running" && isAdmin()) {
      parts.push(`<button class="btn btn-sm btn-outline-warning" data-action="reset" data-match="${m.id}" title="Discard the running game of this match"><i class="fas fa-rotate-left"></i></button>`);
    }
    parts.push(`<button class="btn btn-sm btn-success" data-action="result" data-match="${m.id}" title="Enter the result by hand"><i class="fas fa-pen me-1"></i>Result</button>`);
    return parts.join("");
  }

  function onMatchClick(match) {
    if (data.tournament.status === "running" && match.status === "ready") openResult(match);
    else if (data.tournament.status === "running" && match.status === "running") openResult(match);
  }

  // ---------- result ----------
  let resultMatch = null;
  async function openResult(match) {
    if (!isAdmin() && !(await askPin())) return;
    resultMatch = match;
    const names = {};
    data.players.forEach((p) => (names[p.id] = p.name));
    const s = match.settings || {};
    document.getElementById("resultModalLabel").textContent = `Result - ${s.gameType ? `${s.gameType}, ${s.gameFormat === "Best of" ? "best of" : "first to"} ${s.numLegs}` : "match"}`;
    document.getElementById("result-body").innerHTML = `
      <p class="text-muted mb-3">Tap the winner and enter the legs if you like (they are used for the table).</p>
      ${[1, 2]
        .map(
          (n) => `<label class="tr-side">
            <input class="tr-radio" type="radio" name="winner" value="${match[`p${n}_id`]}" required />
            <span class="tr-name">${esc(names[match[`p${n}_id`]] || "?")}</span>
            <input class="form-control tr-legs" type="number" inputmode="numeric" min="0" max="99" name="legs${n}" placeholder="Legs" aria-label="Legs of ${esc(names[match[`p${n}_id`]] || "player")}" />
          </label>`
        )
        .join("")}
      <div class="text-danger small mt-2 d-none" id="result-error"></div>`;
    bootstrap.Modal.getOrCreateInstance(document.getElementById("resultModal")).show();
  }

  document.getElementById("result-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const error = document.getElementById("result-error");
    const winner = form.querySelector('input[name="winner"]:checked');
    const l1 = form.legs1.value === "" ? null : Number(form.legs1.value);
    const l2 = form.legs2.value === "" ? null : Number(form.legs2.value);
    const fail = (text) => {
      error.textContent = text;
      error.classList.remove("d-none");
    };
    if (!winner) return fail("Please choose the winner.");
    const winnerLegs = Number(winner.value) === resultMatch.p1_id ? l1 : l2;
    const loserLegs = Number(winner.value) === resultMatch.p1_id ? l2 : l1;
    if (winnerLegs !== null && loserLegs !== null && winnerLegs <= loserLegs) return fail("The winner needs more legs than the other player.");

    const button = document.getElementById("result-save");
    button.disabled = true;
    try {
      const result = await adminAction({ action: "set_result", match_id: resultMatch.id, winner_id: Number(winner.value), p1_legs: l1, p2_legs: l2 });
      if (result) {
        data = result;
        bootstrap.Modal.getInstance(document.getElementById("resultModal")).hide();
        notify("Result saved");
      }
    } catch (err) {
      fail(err.message);
    } finally {
      button.disabled = false;
    }
  });

  // ---------- buttons ----------
  function confirmAction(text, buttonText) {
    return new Promise((resolve) => {
      document.getElementById("confirm-text").textContent = text;
      const ok = document.getElementById("confirm-ok");
      ok.textContent = buttonText;
      const modalEl = document.getElementById("confirmModal");
      const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
      let answered = false;
      ok.onclick = () => {
        answered = true;
        modal.hide();
      };
      modalEl.addEventListener("hidden.bs.modal", () => resolve(answered), { once: true });
      modal.show();
    });
  }

  root.addEventListener("click", async (event) => {
    const viewButton = event.target.closest("[data-view]");
    if (viewButton) {
      view = viewButton.dataset.view;
      localStorage.setItem(VIEW_KEY, view);
      render();
      loadBracketScores();
      return;
    }
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const action = button.dataset.action;
    try {
      if (action === "unlock") {
        if (await askPin()) render();
      } else if (action === "lock") {
        storeToken(null);
        render();
      } else if (action === "result") {
        const match = data.matches.find((m) => m.id === Number(button.dataset.match));
        if (match) openResult(match);
      } else if (action === "email") {
        const result = await adminAction({ action: "email_result" });
        if (result) notify(`Result sent to ${result.recipients} recipient${result.recipients === 1 ? "" : "s"}`);
      } else if (action === "reset") {
        if (await confirmAction("The game in progress of this match is discarded. The match can be played again from the start.", "Reset match")) {
          const result = await adminAction({ action: "reset_match", match_id: Number(button.dataset.match) });
          if (result) {
            data = result;
            notify("Match reset", "warning");
          }
        }
      } else if (action === "unpair") {
        const result = await adminAction({ action: "board_remove", client_id: button.dataset.client, role: "keypad" });
        if (result) {
          setBoards(result.boards || []);
          notify("Keypad removed from the board");
        }
      } else if (action === "start") {
        const result = await adminAction({ action: "start" });
        if (result) {
          data = result;
          notify("Tournament started");
        }
      } else if (action === "abort") {
        if (await confirmAction("The tournament will be aborted. Played matches and statistics are kept.", "Abort tournament")) {
          const result = await adminAction({ action: "abort" });
          if (result) {
            data = result;
            notify("Tournament aborted", "warning");
          }
        }
      } else if (action === "delete") {
        if (await confirmAction("The tournament and all its results will be deleted. Games that were played stay in the history.", "Delete tournament")) {
          const result = await adminAction({ action: "delete" });
          if (result) location.href = "index.html#tournament";
        }
      }
    } catch (error) {
      notify(error.message, "danger");
    }
  });

  // which way-through lists are open stays when the page is redrawn
  root.addEventListener(
    "toggle",
    (event) => {
      const details = event.target.closest && event.target.closest("[data-path]");
      if (!details) return;
      const playerId = Number(details.dataset.path);
      if (details.open) openPaths.add(playerId);
      else openPaths.delete(playerId);
    },
    true
  );

  root.addEventListener("change", async (event) => {
    const select = event.target.closest("[data-assign]");
    if (!select) return;
    try {
      const result = await adminAction({ action: "assign_board", match_id: Number(select.dataset.assign), board: select.value === "" ? null : Number(select.value) });
      if (result) {
        data = result;
        notify(select.value === "" ? "The board is chosen when the match starts" : `Match assigned to board ${select.value}`);
      }
    } catch (error) {
      notify(error.message, "danger");
    }
  });

  // ---------- loading ----------
  /** Refresh the visible bracket counters from the same feed as the live display. */
  async function loadBracketScores() {
    if (bracketScoresPending || document.hidden || data?.tournament.status !== "running" || !root.querySelector("#t-draw .tb-svg")) return;
    bracketScoresPending = true;
    try {
      const live = await window.DartScoratorApi.requestJson(`live-state?tournament=${id}`, 10000);
      liveBoards = live.boards;
      const bracket = root.querySelector("#t-draw .tb-svg");
      if (bracket) V.updateBracketScores(bracket, data, liveBoards);
    } catch (error) {
      // Keep the last confirmed counters while the live feed is unavailable.
    } finally {
      bracketScoresPending = false;
    }
  }

  async function load() {
    try {
      const result = await request();
      if (result.unchanged) return;
      data = result;
      render();
    } catch (error) {
      if (!data) {
        root.innerHTML = `<div class="t-empty"><i class="fas fa-circle-exclamation fa-2x mb-3 d-block"></i>${esc(error.status === 404 ? "This tournament does not exist (any more)." : error.message)}<div class="mt-3"><a class="btn btn-outline-primary" href="index.html">Back to the start page</a></div></div>`;
      }
    }
  }

  if (!id) {
    root.innerHTML = `<div class="t-empty">No tournament selected.<div class="mt-3"><a class="btn btn-outline-primary" href="index.html">Back</a></div></div>`;
    return;
  }
  load().then(() => {
    loadBoards().then(loadStats);
    loadBracketScores();
    // every 3 seconds; the answer is tiny while nothing changes
    setInterval(() => {
      if (!document.hidden) {
        load().then(loadBoards).then(loadStats);
        loadBracketScores();
      }
    }, 3000);
  });
})();
