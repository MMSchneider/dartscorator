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

// "Live Display" of the start page. Without a running tournament it opens the display of the game as before. While a tournament
// runs, it opens a menu: single game, all boards, or one board (display.html?t=<id>[&board=<n>]), with the link to copy for a
// screen / Fire TV that is set up with its own address.
(function () {
  "use strict";

  const link = document.getElementById("nav-display");
  if (!link) return;
  const esc = (text) => String(text == null ? "" : text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  let running = [];
  let modal = null;
  let modalEl = null;
  const FORMAT = window.TournamentView ? window.TournamentView.FORMAT : {};

  // A card on top of the start page for every running tournament, like the card of a game in progress
  function renderCards() {
    const box = document.getElementById("running-tournaments");
    if (!box) return;
    box.innerHTML = running
      .map(
        (t) => `<div class="active-game-panel running-tournament" role="status">
          <div class="active-game-info">
            <div class="active-game-head"><span class="active-game-kicker"><span class="active-game-dot"></span>Tournament running</span>
              <span class="active-game-meta">${esc(FORMAT[t.format] || t.format)} · ${t.players} players · ${t.boards} board${t.boards > 1 ? "s" : ""}</span></div>
            <div class="active-game-players"><span class="active-game-player is-current"><span class="active-game-player-name">${esc(t.name)}</span><span class="active-game-player-score">${t.done}/${t.total}</span></span></div>
          </div>
          <div class="active-game-actions">
            <a href="board.html?t=${t.id}" class="btn btn-success btn-start" data-home-quick-action><i class="fas fa-bullseye me-2"></i>Score a match</a>
            <a href="tournament.html?id=${t.id}" class="btn btn-outline-primary"><i class="fas fa-sitemap me-2"></i>Open tournament</a>
          </div>
        </div>`
      )
      .join("");
  }

  async function loadRunning() {
    try {
      const response = await fetch("./php/tournament.php?action=list", { cache: "no-store" });
      if (!response.ok) return;
      running = (await response.json()).tournaments.filter((t) => t.status === "running");
      link.title = running.length ? "Choose a display: single game, all boards or one board" : "";
      renderCards();
    } catch (error) {
      // without the list the button opens the display of the game
    }
  }

  const options = () => {
    const rows = [{ group: "Game", label: "Single game", sub: "The game that is played on the start page", url: "display.html" }];
    running.forEach((t) => {
      rows.push({ group: t.name, label: "All boards", sub: "Live scores of every board, bracket, standings, highlights and statistics in turn (set in Settings > Display)", url: `display.html?t=${t.id}` });
      for (let n = 1; n <= t.boards; n++) {
        rows.push({ group: t.name, label: `Board ${n}`, sub: "Full screen scoreboard of this board", url: `display.html?t=${t.id}&board=${n}` });
      }
    });
    return rows;
  };

  function build() {
    if (modalEl) return;
    modalEl = document.createElement("div");
    modalEl.className = "modal fade";
    modalEl.id = "displayModal";
    modalEl.tabIndex = -1;
    modalEl.setAttribute("aria-labelledby", "displayModalLabel");
    modalEl.setAttribute("aria-hidden", "true");
    modalEl.innerHTML = `<div class="modal-dialog modal-dialog-centered modal-dialog-scrollable"><div class="modal-content">
      <div class="modal-header"><h5 class="modal-title" id="displayModalLabel"><i class="fas fa-tower-broadcast me-2"></i>Live Display</h5>
        <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div>
      <div class="modal-body" id="display-options"></div>
      <div class="modal-footer"><span class="panel-hint me-auto mb-0">Every screen can use its own address: copy the link of a display for its bookmark or the Fire TV.</span>
        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Close</button></div></div></div>`;
    document.body.appendChild(modalEl);
    modalEl.addEventListener("click", async (event) => {
      const open = event.target.closest("[data-open]");
      const copy = event.target.closest("[data-copy]");
      if (open) {
        const url = open.dataset.open;
        window.open(url, `dartscorator-display-${url.replace(/\W+/g, "-")}`);
        modal.hide();
      } else if (copy) {
        const host = window.DartScoratorHost;
        const { urls } = host ? await host.addresses("display.html", copy.dataset.copy.replace(/^display\.html/, "")) : { urls: [new URL(copy.dataset.copy, location.href).href] };
        await (host ? host.copy(urls[0]) : navigator.clipboard.writeText(urls[0]));
        copy.innerHTML = '<i class="fas fa-check"></i>';
        setTimeout(() => (copy.innerHTML = '<i class="fas fa-link"></i>'), 1500);
      }
    });
    modal = bootstrap.Modal.getOrCreateInstance(modalEl);
  }

  function show() {
    build();
    let group = null;
    document.getElementById("display-options").innerHTML = options()
      .map((o) => {
        const head = o.group !== group ? `<h6 class="dm-group">${esc(o.group)}</h6>` : "";
        group = o.group;
        return `${head}<div class="dm-option"><div class="dm-text"><strong>${esc(o.label)}</strong><small>${esc(o.sub)}</small></div>
          <button type="button" class="btn btn-sm btn-outline-secondary" data-copy="${esc(o.url)}" title="Copy the link" aria-label="Copy the link of ${esc(o.label)}"><i class="fas fa-link"></i></button>
          <button type="button" class="btn btn-sm btn-primary" data-open="${esc(o.url)}"><i class="fas fa-up-right-from-square me-1"></i>Open</button></div>`;
      })
      .join("");
    modal.show();
  }

  link.addEventListener("click", (event) => {
    event.preventDefault();
    if (running.length) show();
    else window.open(link.href, "dartscorator-display"); // the display of the game, as before
  });

  loadRunning();
  // a tournament can be started while the start page is open
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && loadRunning());
  setInterval(loadRunning, 30000);
})();
