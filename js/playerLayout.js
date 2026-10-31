// Chooses the number of columns and the card layout for the player grid so that the cards
// (which scale with their size, see css/game-modern.css) are as large as possible.
// Each layout is a design canvas (width x height in card units); the scale of a layout in a
// grid cell is the largest factor at which the whole canvas still fits into the cell.
const PLAYER_CARD_LAYOUTS = [
  { name: "tall", width: 100, height: 145 },
  { name: "medium", width: 100, height: 74 },
  { name: "wide", width: 190, height: 50 },
];

function fitPlayerGrid() {
  const grid = document.getElementById("players");
  if (!grid) return;
  const cards = grid.querySelectorAll(":scope > .pcard");
  const count = cards.length;
  if (count === 0) return;

  const width = grid.clientWidth;
  const height = grid.clientHeight;
  if (!width || !height) return;
  const gap = parseFloat(getComputedStyle(grid).columnGap) || 0;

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
      // A candidate must be clearly larger to replace an earlier (fewer columns, taller) one
      if (!best || scale > best.scale * 1.02) {
        best = { cols, rows, layout: layout.name, scale };
      }
    }
  }

  grid.style.setProperty("--cols", best.cols);
  grid.style.setProperty("--rows", best.rows);
  cards.forEach((card) => (card.dataset.layout = best.layout));
}

window.addEventListener("resize", fitPlayerGrid);
document.addEventListener("DOMContentLoaded", () => {
  const grid = document.getElementById("players");
  if (grid && typeof ResizeObserver !== "undefined") {
    new ResizeObserver(fitPlayerGrid).observe(grid);
  }
});
