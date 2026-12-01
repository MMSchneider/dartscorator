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

// Chooses the number of columns and the card layout for the player grid so that the cards
// (which scale with their size, see css/game-modern.css) are as large as possible.
// Each layout is a design canvas (width x height in card units); the scale of a layout in a
// grid cell is the largest factor at which the whole canvas still fits into the cell.
const PLAYER_CARD_LAYOUTS = [
  { name: "tall", width: 100, height: 145 },
  { name: "medium", width: 100, height: 74 },
  { name: "wide", width: 190, height: 50 },
];

// Best (columns, layout) for `count` cards in an area of width x height
function bestPlayerLayout(width, height, count, gap) {
  let best = null;
  for (let cols = 1; cols <= count; cols++) {
    const rows = Math.ceil(count / cols);
    const cellWidth = (width - gap * (cols - 1)) / cols;
    const cellHeight = (height - gap * (rows - 1)) / rows;
    for (const layout of PLAYER_CARD_LAYOUTS) {
      const scale = Math.min(
        cellWidth / layout.width,
        cellHeight / layout.height
      );
      // Cards in a full last row look calmer than a centered orphan: a full grid wins if it is nearly as big
      const score = scale * (count % cols === 0 ? 1.1 : 1);
      // A candidate must be clearly larger to replace an earlier (fewer columns, taller) one
      if (!best || score > best.score * 1.02) {
        best = { cols, rows, layout: layout.name, scale, score };
      }
    }
  }
  return best;
}

// Sets the layout of all cards. The cards are sized by --cols / --rows (see css/game-modern.css); an
// incomplete last row is centered by CSS, so every card has the same size.
function applyPlayerLayout(grid, cards, best) {
  grid.style.setProperty("--cols", best.cols);
  grid.style.setProperty("--rows", best.rows);
  cards.forEach((card) => {
    card.style.gridColumn = "";
    card.dataset.layout = best.layout;
  });
}

function fitPlayerGrid() {
  const grid = document.getElementById("players");
  if (!grid) return;
  if (grid.classList.contains("focus")) {
    fitFocusGrid(grid);
    return;
  }

  const cards = [...grid.querySelectorAll(":scope > .pcard")];
  if (cards.length === 0) return;
  const width = grid.clientWidth;
  const height = grid.clientHeight;
  if (!width || !height) return;
  const gap = parseFloat(getComputedStyle(grid).columnGap) || 0;

  const best = bestPlayerLayout(width, height, cards.length, gap);
  applyPlayerLayout(grid, cards, best, width, height, gap);
}

// Theme 3: one big card for the current player, the others share the area below
function fitFocusGrid(grid) {
  const main = grid.querySelector(":scope > .focus-main");
  const others = grid.querySelector(":scope > .focus-others");
  if (!main || !others) return;

  const mainCard = main.firstElementChild;
  if (mainCard) mainCard.style.gridColumn = "";
  if (mainCard && main.clientWidth && main.clientHeight) {
    mainCard.dataset.layout = bestPlayerLayout(
      main.clientWidth,
      main.clientHeight,
      1,
      0
    ).layout;
  }

  const otherCards = [...others.children];
  if (otherCards.length > 0 && others.clientWidth && others.clientHeight) {
    const gap = parseFloat(getComputedStyle(others).columnGap) || 0;
    const best = bestPlayerLayout(
      others.clientWidth,
      others.clientHeight,
      otherCards.length,
      gap
    );
    applyPlayerLayout(
      others,
      otherCards,
      best,
      others.clientWidth,
      others.clientHeight,
      gap
    );
  }
}

window.addEventListener("resize", fitPlayerGrid);
document.addEventListener("DOMContentLoaded", () => {
  const grid = document.getElementById("players");
  if (grid && typeof ResizeObserver !== "undefined") {
    new ResizeObserver(fitPlayerGrid).observe(grid);
  }
});
