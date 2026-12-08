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

// The playing field of Connect Four Darts (game.html): players, the matrix, the prompt for the next key and the on-screen keypad.
// Nothing here has rules: it draws the state of ConnectFourGame (js/connectFourGame.js). The matrix is never clicked - the keys of the
// keypad (hardware, phone or this on-screen keypad) are the only input; the badges on the fields are the numbers of the keys.
(function () {
  "use strict";

  const C = window.ConnectFour;
  const esc = (text) => String(text == null ? "" : text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  let previousOwners = null;
  let keypadBuilt = false;
  let shakeTimer = null;
  let noteText = ""; // the status message of the game, shown in the prompt instead of the status card
  let noteTimer = null;
  let lastGame = null;

  function view() {
    return document.getElementById("connectView");
  }

  // Shows the view instead of the player cards, builds the keypad once
  function mount() {
    const el = view();
    if (!el) return null;
    if (el.hidden) {
      el.hidden = false;
      document.body.classList.add("c4-mode");
      const cards = document.getElementById("players");
      // the scoreboard themes set display with !important
      if (cards) cards.style.setProperty("display", "none", "important");
      el.innerHTML = `
        <div class="c4-players" id="c4Players"></div>
        <div class="c4-stage"><div class="c4-board" id="c4Board" role="grid" aria-label="Playing field"></div></div>
        <div class="c4-prompt" id="c4Prompt" role="status" aria-live="polite">
          <strong id="c4PromptMain"></strong><span id="c4PromptSub"></span>
          <button type="button" class="c4-cancel" id="c4Cancel" hidden><i class="fas fa-rotate-left"></i> Cancel</button>
        </div>`;
      document.getElementById("c4Cancel").addEventListener("click", () => typeof gameData !== "undefined" && gameData && gameData.undo());
    }
    if (!keypadBuilt) buildKeypad();
    return el;
  }

  // The hidable keypad: the same container and keyboard button as in the other games (game.html #buttonContainer / #toggleButton)
  function buildKeypad() {
    const box = document.getElementById("buttonContainer");
    if (!box) return;
    keypadBuilt = true;
    const numbers = Array.from({ length: 20 }, (_, i) => `<button type="button" class="c4k-key c4k-num" data-n="${i + 1}">${i + 1}</button>`).join("");
    box.classList.add("c4-keys");
    box.innerHTML = `<div class="c4k">
      <div class="c4k-side">
        <button type="button" class="c4k-key c4k-mult" id="doubleButton" data-act="double"><b>2x</b><small>Double</small></button>
        <button type="button" class="c4k-key c4k-mult" id="tripleButton" data-act="triple"><b>3x</b><small>Triple</small></button>
      </div>
      <div class="c4k-grid">${numbers}</div>
      <div class="c4k-side">
        <button type="button" class="c4k-key" data-n="0"><b>0</b><small>Miss</small></button>
        <button type="button" class="c4k-key" data-n="25"><b>25</b><small>Bull</small></button>
        <button type="button" class="c4k-key c4k-undo" data-act="undo"><b id="c4UndoLabel">Undo</b><small>back</small></button>
        <button type="button" class="c4k-key c4k-redo" data-act="redo"><b>Redo</b><small>forward</small></button>
      </div>
    </div>`;
    // small screens: the open keypad covers the lower part (css/connectFour.css), so the page knows when it is open
    const mark = () => document.body.classList.toggle("c4-keypad-open", !box.classList.contains("hidden"));
    new MutationObserver(mark).observe(box, { attributes: true, attributeFilter: ["class"] });
    mark();
    box.addEventListener("click", (event) => {
      const key = event.target.closest(".c4k-key");
      if (!key || key.disabled || typeof gameData === "undefined" || !gameData) return;
      if (key.dataset.n !== undefined) {
        gameData.handleThrow(Number(key.dataset.n));
      } else if (key.dataset.act === "double") {
        handleMultiplier(2);
      } else if (key.dataset.act === "triple") {
        handleMultiplier(3);
      } else if (key.dataset.act === "undo") {
        gameData.undo();
      } else if (key.dataset.act === "redo") {
        gameData.redo();
      }
    });
  }

  function playersHtml(game, leg) {
    const showSets = game.numSets > 1;
    return game.players
      .map((player, index) => {
        const darts = leg.current === index ? leg.visit : leg.lastVisit && leg.lastVisit.player === index ? leg.lastVisit.darts : [];
        const slots = [0, 1, 2]
          .map((i) => {
            const dart = darts[i];
            return `<span class="c4-dart${dart ? ` is-${dart.result}` : ""}${leg.current === index && i === leg.dart && leg.mode === C.MODE.THROW ? " is-next" : ""}">${dart ? esc(dart.text) : ""}</span>`;
          })
          .join("");
        const fields = leg.owners.filter((owner) => owner === index).length;
        return `<article class="c4-player${leg.current === index && leg.mode !== C.MODE.COMPLETE ? " is-active" : ""}" data-p="${index}">
          <div class="c4-pname"><i class="c4-chip"></i><span>${esc(player.name)}</span>${leg.starter === index ? '<small title="Started this leg">start</small>' : ""}</div>
          <div class="c4-pstats">${showSets ? `<span>Sets <b>${player.numberOfSetsWon || 0}</b></span>` : ""}<span>Legs <b>${player.numberOfLegsWon || 0}</b></span><span>Fields <b>${fields}</b></span></div>
          <div class="c4-darts" aria-label="Darts of the visit">${slots}</div>
        </article>`;
      })
      .join("");
  }

  function boardHtml(game, leg) {
    const badge = new Map();
    const numbers = C.selectionKeys(leg);
    if (numbers.length) leg.pending.candidates.forEach((cell, i) => badge.set(cell, numbers[i]));
    const win = new Set(leg.winLine || []);
    return leg.cells
      .map((cell, index) => {
        const owner = leg.owners[index];
        const classes = ["c4-cell"];
        if (owner !== null) classes.push("is-owned");
        if (previousOwners && owner !== null && previousOwners[index] === null) classes.push("just-claimed");
        if (badge.has(index)) classes.push("is-candidate");
        if (win.has(index)) classes.push("is-win");
        return `<div class="${classes.join(" ")}" role="gridcell"${owner !== null ? ` data-owner="${owner}"` : ""}>
          <span class="c4-label">${esc(C.fieldLabel(cell, game.connectConfig))}</span>${badge.has(index) ? `<span class="c4-badge">${badge.get(index)}</span>` : ""}
        </div>`;
      })
      .join("");
  }

  function promptHtml(game, leg) {
    const main = document.getElementById("c4PromptMain");
    const sub = document.getElementById("c4PromptSub");
    const box = document.getElementById("c4Prompt");
    const cancel = document.getElementById("c4Cancel");
    const player = game.players[leg.current];
    box.dataset.mode = leg.mode;
    cancel.hidden = leg.mode !== C.MODE.SELECT;
    if (leg.mode === C.MODE.SELECT && leg.pending) {
      main.textContent = `SELECT FIELD — ${leg.pending.text}`;
      sub.textContent = `${player.name} · press ${C.selectionKeys(leg).join(", ")} on the keypad (Undo cancels)`;
    } else if (leg.mode === C.MODE.COMPLETE) {
      main.textContent = leg.draw ? "LEG DRAWN" : `${game.players[leg.winner].name.toUpperCase()} CONNECTS FOUR`;
      sub.textContent = leg.draw ? "No four in a row is possible any more - press OK to play again" : "Press OK to go on";
    } else {
      main.textContent = "ENTER DART";
      sub.textContent = `${player.name} · Dart ${Math.min(leg.dart + 1, C.DARTS_PER_VISIT)}/${C.DARTS_PER_VISIT}`;
    }
    if (noteText) sub.textContent = noteText;
  }

  // The messages of the game (js/game.js showStatus) replace the second line of the prompt for a few seconds: no extra card that
  // takes room from the matrix
  function note(text) {
    noteText = String(text || "");
    clearTimeout(noteTimer);
    if (noteText) noteTimer = setTimeout(() => note(""), 4500);
    if (lastGame && lastGame.connect && document.getElementById("c4PromptSub")) promptHtml(lastGame, lastGame.connect);
  }

  function updateKeypad(game, leg) {
    const box = document.getElementById("buttonContainer");
    if (!box) return;
    const selecting = leg.mode === C.MODE.SELECT && leg.pending;
    const choices = C.selectionKeys(leg);
    const locked = Boolean(game.pendingWin || game.gameFinished);
    box.dataset.mode = leg.mode;
    box.querySelectorAll(".c4k-key").forEach((key) => {
      if (key.dataset.n !== undefined) {
        const n = Number(key.dataset.n);
        const choice = choices.includes(n);
        key.classList.toggle("is-choice", Boolean(choice));
        key.disabled = locked || (selecting && !choice);
      } else if (key.dataset.act === "double" || key.dataset.act === "triple") {
        key.disabled = locked || Boolean(selecting);
      } else if (key.dataset.act === "redo") {
        key.disabled = locked || Boolean(selecting);
      } else if (key.dataset.act === "undo") {
        key.disabled = game.gameFinished;
      }
    });
    const label = document.getElementById("c4UndoLabel");
    if (label) label.textContent = selecting ? "Cancel" : "Undo";
  }

  function render(game) {
    const el = mount();
    const leg = game.connect;
    lastGame = game;
    if (!el || !leg) return;
    el.style.setProperty("--n", game.players.length);
    el.dataset.players = String(game.players.length);
    document.getElementById("c4Players").innerHTML = playersHtml(game, leg);
    const board = document.getElementById("c4Board");
    board.style.setProperty("--cols", leg.columns);
    board.style.setProperty("--rows", leg.rows);
    board.innerHTML = boardHtml(game, leg);
    previousOwners = [...leg.owners];
    document.body.dataset.c4Mode = leg.mode;
    promptHtml(game, leg);
    updateKeypad(game, leg);
  }

  // The leg is gone (new game or another game type): the next render starts without the pop of a claimed field
  function reset() {
    previousOwners = null;
  }

  function shake() {
    const box = document.getElementById("c4Prompt");
    if (!box) return;
    box.classList.remove("c4-shake");
    void box.offsetWidth;
    box.classList.add("c4-shake");
    clearTimeout(shakeTimer);
    shakeTimer = setTimeout(() => box.classList.remove("c4-shake"), 500);
  }

  window.ConnectFourView = { render, reset, shake, note };
})();
