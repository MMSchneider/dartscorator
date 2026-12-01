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

// Display (display.html) of a game of Cricket: the board with the marks and points of the players, the darts of the visit and the player
// on turn, drawn from the live state (state.cricket, see js/cricketGame.js decorateLiveState) by the board of js/cricketBoard.js.
// The slides and the ticker are about darts scores and stay off while this game runs.
(function () {
  "use strict";

  const root = document.getElementById("cr-display");
  if (!root) return;

  let drawnGame = null;

  function ensureParts() {
    if (!root.querySelector(".cr-board")) {
      root.innerHTML = `
        <div class="cr-stage"><div class="cr-board" role="group" aria-label="Cricket board"></div></div>
        <div class="cr-prompt"><strong></strong><span></span></div>`;
    }
  }

  function render(state) {
    ensureParts();
    document.body.classList.add("d-cricket");
    root.hidden = false;
    window.CricketBoard.render(root.querySelector(".cr-board"), state, drawnGame !== state.game_id);
    drawnGame = state.game_id;
    const text = window.CricketBoard.prompt(state);
    const prompt = root.querySelector(".cr-prompt");
    prompt.dataset.mode = text.mode;
    prompt.querySelector("strong").textContent = text.main;
    prompt.querySelector("span").textContent = text.sub;
  }

  function update() {
    const state = window.DartScoratorLiveState ? window.DartScoratorLiveState() : null;
    if (state && state.cricket) {
      render(state);
    } else {
      document.body.classList.remove("d-cricket");
      root.hidden = true;
      root.innerHTML = "";
      drawnGame = null;
    }
  }

  window.addEventListener("dart-state", update);
  // the first state may have arrived while this script was still loading
  update();
})();
