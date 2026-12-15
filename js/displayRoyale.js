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

// Display (display.html) of a game of Dart Royale: the board of js/royaleBoard.js drawn from the live state (state.royale, see
// js/royaleGame.js liveRoyale). The slides and the ticker are about darts scores and stay off while this game runs.
(function () {
  "use strict";

  const root = document.getElementById("ry-display");
  if (!root) return;

  let lastCard = null;
  let lastGame = null;

  function ensureParts() {
    if (!root.querySelector(".rb")) root.innerHTML = '<div class="rb" role="group" aria-label="Dart Royale"></div>';
  }

  function render(state) {
    ensureParts();
    document.body.classList.add("d-royale");
    root.hidden = false;
    const board = root.querySelector(".rb");
    const cardId = window.RoyaleBoard.render(board, state.royale);
    const card = board.querySelector(".rb-card");
    if (card && lastGame === state.game_id && lastCard !== null && cardId > lastCard) card.classList.add("is-flip");
    lastCard = cardId;
    lastGame = state.game_id;
  }

  function update() {
    const state = window.DartScoratorLiveState ? window.DartScoratorLiveState() : null;
    if (state && state.royale) {
      render(state);
    } else {
      document.body.classList.remove("d-royale");
      root.hidden = true;
      root.innerHTML = "";
      lastCard = null;
      lastGame = null;
    }
  }

  window.addEventListener("dart-state", update);
  // the first state may have arrived while this script was still loading
  update();
})();
