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

// Older WebViews (Fire tablets) do not know container query units (cqw, cqh, cqmin). The player cards
// (css/game-modern.css) and the Connect Four matrix (css/connectFour.css) are sized with them, so without
// this fallback they collapse to tiny, unreadable boxes. There the same sizes are calculated in pixels.
(function () {
  "use strict";

  if (window.CSS && CSS.supports && CSS.supports("width", "1cqw")) return;
  document.documentElement.classList.add("no-cq");

  // Design canvases of the card layouts (js/playerLayout.js PLAYER_CARD_LAYOUTS)
  const CANVAS = { tall: [100, 145], medium: [100, 74], wide: [190, 50] };
  // Without aspect-ratio queries, medium cards always share the bottom row with stats.
  const HEAT_CANVAS = { tall: [100, 128], medium: [100, 100], wide: [240, 50] };
  const clamp = (min, value, max) => Math.max(min, Math.min(max, value));

  /** Match the active card layout in pixels when container units are unavailable. */
  function fitCard(card) {
    const pc = card.firstElementChild;
    const width = card.clientWidth;
    const height = card.clientHeight;
    if (!pc || !width || !height) return;
    const sizes = pc.classList.contains("with-heat") ? HEAT_CANVAS : CANVAS;
    const [w, h] = sizes[card.dataset.layout] || sizes.medium;
    pc.style.setProperty("--u", Math.min(width / w, height / h).toFixed(3) + "px");
  }

  function fitBoard(stage) {
    const board = stage.firstElementChild;
    const width = stage.clientWidth;
    const height = stage.clientHeight;
    if (!board || !width || !height) return;
    const cols = Number(board.style.getPropertyValue("--cols")) || 5;
    const rows = Number(board.style.getPropertyValue("--rows")) || 4;
    const small = Boolean(stage.closest(".rv-board-card"));
    const min = Math.min(width, height);
    const boardWidth = Math.min(width, (height * cols) / rows);
    board.style.width = boardWidth.toFixed(1) + "px";
    board.style.height = ((boardWidth * rows) / cols).toFixed(1) + "px";
    board.style.fontSize = (Math.min(boardWidth / cols, (boardWidth * rows) / cols / rows) * 0.34).toFixed(1) + "px";
    board.style.setProperty("--gap", (small ? clamp(2, min * 0.007, 6) : clamp(4, min * 0.011, 12)).toFixed(1) + "px");
    board.style.setProperty("--cell-radius", clamp(6, min * 0.014, 14).toFixed(1) + "px");
  }

  const observed = new WeakSet();
  let queued = false;

  function fitAll() {
    queued = false;
    document.querySelectorAll(".pcard[data-layout]").forEach(fitCard);
    document.querySelectorAll(".c4-stage").forEach(fitBoard);
    // A size change of a card or stage (keypad shown, rotation) is not always a window resize
    if (window.ResizeObserver) {
      document.querySelectorAll(".pcard, .c4-stage").forEach((el) => {
        if (observed.has(el)) return;
        observed.add(el);
        new ResizeObserver(schedule).observe(el);
      });
    }
  }

  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(fitAll);
  }

  window.addEventListener("resize", schedule);
  window.addEventListener("orientationchange", schedule);
  document.addEventListener("DOMContentLoaded", () => {
    new MutationObserver(schedule).observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-layout"],
    });
    schedule();
  });
})();
