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

// Display source selection for browsers and the Fire TV remote.
(function () {
  "use strict";
  const key = "dartscorator.displaySource";
  const nativeApp = /DartScorator(?:TV|Tablet)\//.test(navigator.userAgent);
  const params = new URLSearchParams(location.search);
  const t = (source) => window.DartScoratorLanguage?.text(source) ?? source;
  let dialog = null;
  let request = 0;

  function sourceUrl(tournament, board) {
    const url = new URL("display.html", location.href);
    if (tournament) url.searchParams.set("t", tournament);
    if (tournament && board) url.searchParams.set("board", board);
    return url;
  }
  /** Keep a fixed camera display on this TV only. Explicit URLs override its preference. */
  function select(tournament, board, dual = false) {
    try { localStorage.setItem(key, JSON.stringify({ tournament, board, dual })); } catch (_) {}
    const url = sourceUrl(tournament, board);
    if (dual) url.searchParams.set("view", "dual");
    location.replace(url.href);
  }
  function close() {
    if (!dialog) return false;
    request++;
    dialog.remove();
    dialog = null;
    return true;
  }
  function action(text, callback) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.onclick = callback;
    dialog.querySelector(".display-menu-actions").appendChild(button);
    return button;
  }
  async function running() {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    try {
      const response = await fetch("php/tournament.php?action=list", { cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error("Tournament list unavailable");
      const data = await response.json();
      if (!Array.isArray(data.tournaments)) throw new Error("Invalid tournament list");
      return data.tournaments.filter(t => t.status === "running" && Number.isInteger(t.id) && t.id > 0);
    } finally { clearTimeout(timeout); }
  }
  async function open() {
    if (dialog) return;
    dialog = document.createElement("div");
    dialog.className = "display-menu";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-label", "Choose display");
    dialog.innerHTML = '<section><h2>Choose display</h2><p class="display-menu-status">Loading running tournaments…</p><div class="display-menu-actions"></div><p>Use ↑ ↓ and OK to select. Back closes this menu.</p></section>';
    window.DartScoratorLanguage?.localizeMarkup(dialog);
    document.body.appendChild(dialog);
    action(t("Normal board · Live Display"), () => select(null, null)).focus();
    action(t("Board + player · Always show cameras"), () => select(null, null, true));
    action(t("Test TV audio"), () => window.DartScoratorDisplayAudio.test());
    action(t("Close"), close);
    const token = ++request;
    try {
      const tournaments = await running();
      if (!dialog || token !== request) return;
      dialog.querySelector(".display-menu-status").textContent = t(tournaments.length
        ? "Select a tournament overview or an individual board."
        : "No tournaments are running. The normal board is available.");
      tournaments.forEach(tournament => {
        action(`${tournament.name} · ${t("All boards")}`, () => select(tournament.id, null));
        for (let board = 1; board <= Math.min(Number(tournament.boards) || 1, 4); board++) {
          action(`${tournament.name} · ${t("Board")} ${board}`, () => select(tournament.id, board));
        }
      });
    } catch (_) {
      if (dialog && token === request) dialog.querySelector(".display-menu-status").textContent =
        t("Could not load tournaments. Check the server connection or close and retry.");
    }
  }
  function ok() {
    if (window.DartScoratorDisplayAudio) window.DartScoratorDisplayAudio.unlock();
    if (dialog) {
      if (dialog.contains(document.activeElement)) document.activeElement.click();
    } else open();
  }
  document.addEventListener("keydown", event => {
    if (!dialog) return;
    const buttons = [...dialog.querySelectorAll("button")];
    const index = buttons.indexOf(document.activeElement);
    if (["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"].includes(event.key)) {
      event.preventDefault();
      const delta = ["ArrowDown", "ArrowRight"].includes(event.key) ? 1 : -1;
      buttons[(index + delta + buttons.length) % buttons.length].focus();
    } else if (event.key === "Escape" || event.key === "BrowserBack") {
      event.preventDefault(); close();
    }
  }, true);
  window.DartScoratorDisplayMenu = { open, close, ok };

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "display-menu-trigger";
  trigger.textContent = t("Choose display");
  trigger.onclick = open;
  document.getElementById("topbar").appendChild(trigger);

  // Place the selector outside the scoreboard because idle screens hide its top bar.
  const floating = trigger.cloneNode(true);
  floating.classList.add("camera-menu");
  floating.onclick = open;
  document.body.append(floating);
  let hide;
  /** Reveal the menu without permanently covering the camera image. */
  function reveal() {
    floating.classList.add("visible");
    clearTimeout(hide);
    hide = setTimeout(() => floating.classList.remove("visible"), 3000);
  }
  document.addEventListener("pointermove", reveal);
  document.addEventListener("pointerdown", reveal);
  document.addEventListener("keydown", event => {
    if (!dialog && event.key.toLowerCase() === "v" && !event.ctrlKey && !event.metaKey && !event.altKey) open();
  });
  reveal();
  if (!location.search) {
    try {
      if (JSON.parse(localStorage.getItem(key))?.dual) {
        history.replaceState(null, "", "?view=dual");
        params.set("view", "dual");
      }
    } catch (_) {}
  }

  // Restore the TV choice after app restart; explicit display URLs take priority.
  async function refreshSelection(initial) {
    try {
      const tournaments = await running();
      const selected = Number(params.get("t"));
      if (selected && !tournaments.some(t => t.id === selected)) {
        select(null, null);
      } else if (initial && !params.has("view") && !params.has("t") && !params.has("channel")) {
        let saved = null;
        try { saved = JSON.parse(localStorage.getItem(key)); } catch (_) {}
        const tournament = saved && tournaments.find(t => t.id === saved.tournament);
        if (tournament) select(tournament.id, saved.board > 0 && saved.board <= tournament.boards ? saved.board : null);
      }
    } catch (_) { /* A connection failure is not evidence that a tournament ended. */ }
  }
  if (nativeApp) {
    refreshSelection(true);
    setInterval(() => refreshSelection(false), 15000);
  }
})();
