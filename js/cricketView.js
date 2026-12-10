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

// The playing field of Cricket (game.html): the board of the leg, the prompt for the next dart and the on-screen keypad.
// Nothing here has rules: it draws the state of CricketGame (js/cricketGame.js) with the board of js/cricketBoard.js.
// The keys of the keypad (hardware, phone or this on-screen keypad) are the only input.
(function () {
  "use strict";

  const K = window.Cricket;
  let keypadBuilt = false;
  let infoBound = false;
  let shakeTimer = null;
  let drawnGame = null;
  let noteText = ""; // the status message of the game, shown in the prompt instead of the status card
  let noteTimer = null;
  let lastState = null;

  function view() {
    return document.getElementById("cricketView");
  }

  // Shows the view instead of the player cards, builds the keypad once
  function mount() {
    const el = view();
    if (!el) return null;
    if (el.hidden) {
      el.hidden = false;
      document.body.classList.add("cr-mode");
      const cards = document.getElementById("players");
      // the scoreboard themes set display with !important
      if (cards) cards.style.setProperty("display", "none", "important");
      el.innerHTML = `
        <div class="cr-stage">
          <div class="cr-board" id="crBoard" role="group" aria-label="Cricket board"></div>
          <div class="cr-info" id="crInfo" role="note" hidden>
            <strong>MPR = marks per round</strong>
            <span>Single 1, double 2, triple 3 marks, on the Cricket numbers and Bull only.</span>
            <span>Leg MPR counts this leg, Game MPR all legs of the game.</span>
            <span>Best possible: 9.0 (three triples). Club players: about 1.5–2.5.</span>
          </div>
        </div>
        <div class="cr-prompt" id="crPrompt" role="status" aria-live="polite">
          <strong id="crPromptMain"></strong><span id="crPromptSub"></span>
        </div>`;
    }
    if (!keypadBuilt) buildKeypad();
    if (!infoBound) bindInfo();
    return el;
  }

  // The info button is part of the board, which is redrawn on every dart: the click is caught here and the panel lives outside the board
  function setInfo(open) {
    const panel = document.getElementById("crInfo");
    if (!panel) return;
    panel.hidden = !open;
    document.querySelectorAll("#cricketView .cr-info-btn").forEach((button) => button.setAttribute("aria-expanded", String(open)));
  }

  function bindInfo() {
    infoBound = true;
    document.addEventListener("click", (event) => {
      const button = event.target.closest(".cr-info-btn");
      const panel = document.getElementById("crInfo");
      if (!panel) return;
      if (button && button.closest("#cricketView")) setInfo(panel.hidden);
      else if (!panel.hidden) setInfo(false);
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") setInfo(false);
    });
  }

  // The hidable keypad: the same container and keyboard button as in the other games (game.html #buttonContainer / #toggleButton)
  function buildKeypad() {
    const box = document.getElementById("buttonContainer");
    if (!box) return;
    keypadBuilt = true;
    const numbers = K.NUMBERS.map((n) => `<button type="button" class="crk-key crk-num" data-n="${n}">${n === K.BULL ? "Bull" : n}</button>`).join("");
    box.classList.add("cr-keys");
    box.innerHTML = `<div class="crk">
      <div class="crk-numbers">${numbers}</div>
      <div class="crk-actions">
        <button type="button" class="crk-key crk-mult" id="doubleButton" data-act="double"><b>2x</b><small>Double</small></button>
        <button type="button" class="crk-key crk-mult" id="tripleButton" data-act="triple"><b>3x</b><small>Triple</small></button>
        <button type="button" class="crk-key" data-n="0"><b>0</b><small>Miss</small></button>
        <button type="button" class="crk-key crk-undo" data-act="undo"><b>Undo</b><small>back</small></button>
        <button type="button" class="crk-key crk-redo" data-act="redo"><b>Redo</b><small>forward</small></button>
      </div>
    </div>`;
    // While the keys are visible the board can use the space taken by the entry prompt.
    const mark = () => document.body.classList.toggle("cr-keypad-open", !box.classList.contains("hidden"));
    new MutationObserver(mark).observe(box, { attributes: true, attributeFilter: ["class"] });
    mark();
    box.addEventListener("click", (event) => {
      const key = event.target.closest(".crk-key");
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

  function updateKeypad(game) {
    const box = document.getElementById("buttonContainer");
    if (!box) return;
    const locked = Boolean(game.pendingWin || game.gameFinished);
    box.querySelectorAll(".crk-key").forEach((key) => {
      if (key.dataset.act === "undo") key.disabled = game.gameFinished;
      else key.disabled = locked;
    });
    // the numbers of the leg: custom and random games do not play 20-15
    box.querySelectorAll(".crk-num").forEach((key, index) => {
      const n = game.cricket.numbers[index];
      if (n === undefined || Number(key.dataset.n) === n) return;
      key.dataset.n = String(n);
      key.textContent = K.labelOf(n);
    });
  }

  function promptHtml(state) {
    const text = window.CricketBoard.prompt(state);
    document.getElementById("crPrompt").dataset.mode = text.mode;
    document.getElementById("crPromptMain").textContent = text.main;
    document.getElementById("crPromptSub").textContent = noteText || text.sub;
  }

  // The messages of the game (js/game.js showStatus) replace the second line of the prompt for a few seconds: no extra card that
  // takes room from the board
  function note(text) {
    noteText = String(text || "");
    clearTimeout(noteTimer);
    if (noteText) noteTimer = setTimeout(() => note(""), 4500);
    if (lastState && document.getElementById("crPromptSub")) promptHtml(lastState);
  }

  function render(game) {
    const el = mount();
    if (!el || !game.cricket || typeof buildLiveState !== "function") return;
    const state = buildLiveState();
    if (!state.cricket) return;
    lastState = state;
    const board = document.getElementById("crBoard");
    window.CricketBoard.render(board, state, drawnGame !== game.gameId);
    const info = document.getElementById("crInfo");
    if (info) setInfo(!info.hidden);
    drawnGame = game.gameId;
    document.body.dataset.crMode = game.cricket.mode;
    promptHtml(state);
    updateKeypad(game);
  }

  // The game is gone (another game type): the next render starts without the pop of a mark
  function reset() {
    drawnGame = null;
  }

  function shake() {
    const box = document.getElementById("crPrompt");
    if (!box) return;
    box.classList.remove("cr-shake");
    void box.offsetWidth;
    box.classList.add("cr-shake");
    clearTimeout(shakeTimer);
    shakeTimer = setTimeout(() => box.classList.remove("cr-shake"), 500);
  }

  window.CricketView = { render, reset, shake, note };
})();
