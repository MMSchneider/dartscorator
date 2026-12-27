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

// Render X01 scoring cards and optional live throw boards for the grid and focus themes.
const emptyCardState = (score) => ({
  score,
  roundSum: 0,
  throws: {
    throw1Text: "",
    throw2Text: "",
    throw3Text: "",
    throw1busted: false,
    throw2busted: false,
    throw3busted: false,
  },
});

// 0 must be shown as "0", empty throws as ""
const displayThrowText = (throwText) =>
  throwText === 0 || throwText === "0" ? "0" : throwText || "";

const escapeHtml = (text) =>
  String(text ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[
        c
      ])
  );

// The badge "9 DART" / "6 DART" / "12 DART": the player can still win the leg in the fewest possible darts
function perfectLegBadge(darts, t) {
  const title = darts === 9 ? t("Nine-darter possible") : t("Perfect leg possible");
  const label = darts === 9 ? t("9 DART") : `${darts} ${t("DART")}`;
  return `<span class="pc-nine" role="img" aria-label="${title}" title="${title}">${label}</span>`;
}

/** Build the score, checkout and statistics markup for one player. */
function buildPlayerCardInner(player) {
  const t = (source) => escapeHtml(window.DartScoratorLanguage?.text(source) ?? source);
  const latestCard =
    player.playerCard[player.playerCard.length - 1] ||
    emptyCardState(player.score);

  const finishes = gameData.finishesFor(player);
  const finishBoxes =
    finishes && finishes.length > 0
      ? finishes[0]
          .split(",")
          .map((finish) => `<div class="finish-box">${finish.trim()}</div>`)
          .join("")
      : "";

  const throwBoxes = [1, 2, 3]
    .map((n) => {
      const busted = latestCard.throws[`throw${n}busted`] ? "busted" : "";
      return `<div class="throw-box ${busted}">${displayThrowText(
        latestCard.throws[`throw${n}Text`]
      )}</div>`;
    })
    .join("");

  return `
      <div class="pc">
        <div class="pc-head">
          <div class="pc-identity">
            <div class="pc-name">${escapeHtml(player.name)}${
      player.startedLeg ? `<span class="green-dot" title="${t("Started leg")}"></span>` : ""
    }</div>
            ${gameData.perfectLegOn(player) ? perfectLegBadge(gameData.perfectLegDarts(), t) : ""}
          </div>
          <div class="pc-setleg">
            <span class="pc-setleg-item">${t("Sets")} <b>${
              player.numberOfSetsWon || 0
            }</b></span>
            <span class="pc-setleg-item">${t("Legs")} <b>${
              player.numberOfLegsWon || 0
            }</b></span>
          </div>
        </div>
        <div class="pc-score">
          <div class="pc-score-value">${latestCard.score ?? 0}</div>
          <div class="pc-round">${latestCard.roundSum || 0}</div>
        </div>
        <div class="pc-throws">
          <div class="throw-boxes">${throwBoxes}</div>
          <div class="finish-boxes">${finishBoxes}</div>
        </div>
        <div class="pc-stats">
          <div class="pc-stat">
            <div class="pc-stat-label">${t("Leg Avg")}</div>
            <div class="pc-stat-value">${(player.legAverage || 0).toFixed(1)}</div>
          </div>
          <div class="pc-stat">
            <div class="pc-stat-label">${t("Darts")}</div>
            <div class="pc-stat-value">${player.legThrows || 0}</div>
          </div>
          <div class="pc-stat">
            <div class="pc-stat-label">${t("Game Avg")}</div>
            <div class="pc-stat-value">${(player.gameAverage || 0).toFixed(1)}</div>
          </div>
          <div class="pc-stat">
            <div class="pc-stat-label">CO ${player.checkoutQuote || 0}%</div>
            <div class="pc-stat-value">${player.successfulCheckouts || 0}/${
      player.checkoutOpportunities || 0
    }</div>
          </div>
        </div>
      </div>`;
}

// Keep the scope local to the scoring browser, outside game snapshots and undo history.
let liveHeatmapScope = "off";
const liveBoards = new WeakMap();

/** Restore a supported scope and redraw the cards when the scorer changes it. */
function setupLiveHeatmap() {
  const select = document.getElementById("live-heatmap");
  const saved = localStorage.getItem("x01Heatmap");
  liveHeatmapScope = ["leg", "set", "game"].includes(saved) ? saved : "off";
  select.value = liveHeatmapScope;
  select.onchange = () => {
    liveHeatmapScope = select.value;
    localStorage.setItem("x01Heatmap", liveHeatmapScope);
    select.blur();
    updatePlayerCards();
  };
}

/** Reuse unchanged SVG boards across card rebuilds, including focus changes and undo. */
function renderPlayerCard(card, player, index) {
  card.innerHTML = buildPlayerCardInner(player);
  if (liveHeatmapScope === "off") return;
  const bins = window.DartHeatmap.counts(player, gameData, liveHeatmapScope, index);
  const key = JSON.stringify(bins);
  let board = liveBoards.get(player);
  if (board?.key !== key) {
    const host = document.createElement("div");
    host.className = "pc-heat dart-heatmap";
    window.DartHeatmap.draw(host, bins, true);
    board = { key, host };
    liveBoards.set(player, board);
  }
  card.firstElementChild.classList.add("with-heat");
  card.firstElementChild.append(board.host);
}

/** Refresh the equal-sized grid and fit its cards to the available space. */
function updatePlayerCards2() {
  gameData.updateCheckoutQuote();

  if (!gameData || !gameData.players) return;

  const playersDiv = document.getElementById("players");
  playersDiv.classList.remove("focus");
  playersDiv.innerHTML = "";
  playersDiv.dataset.count = gameData.players.length;

  gameData.players.forEach((player, index) => {
    const playerCard = document.createElement("div");
    playerCard.className = `pcard ${
      gameData.currentPlayerIndex === index ? "active-player" : ""
    }`;
    renderPlayerCard(playerCard, player, index);
    playerCard.dataset.player = index;
    playersDiv.appendChild(playerCard);
  });

  if (typeof fitPlayerGrid === "function") fitPlayerGrid();
  animateScoreChanges();
}

// The score counts down (or up) to its new value and flashes, as on the beamer display. Cards are rebuilt
// on every update, so the last shown scores are remembered per player.
const lastShownScores = {};
let scoreAnimationRun = 0;

function animateScoreChanges() {
  const run = ++scoreAnimationRun;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.querySelectorAll("#players .pcard[data-player]").forEach((card) => {
    const el = card.querySelector(".pc-score-value");
    if (!el) return;
    const key = card.dataset.player;
    const to = Number(el.textContent);
    const from = lastShownScores[key];
    lastShownScores[key] = to;
    if (reduceMotion || from === undefined || from === to || Number.isNaN(to)) return;

    const start = performance.now();
    const duration = 700;
    el.classList.add("flash");
    el.addEventListener("animationend", () => el.classList.remove("flash"), { once: true });
    (function step(now) {
      // A newer update rebuilds the cards, so this element is gone or outdated then
      if (run !== scoreAnimationRun || !el.isConnected) return;
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      el.textContent = Math.round(from + (to - from) * eased);
      if (t < 1) requestAnimationFrame(step);
    })(start);
  });
}

// Theme 3 "Focus": the current player is one big card on top, the other players are smaller cards
// below in turn order (next player first). The card elements are kept between renders, so a change of
// player can be animated: every card glides (FLIP technique) from its old to its new position and size.
const focusCards = [];

/** Refresh the focus layout while preserving card identities for turn animations. */
function updatePlayerCards3() {
  gameData.updateCheckoutQuote();

  if (!gameData || !gameData.players) return;

  const root = document.getElementById("players");
  let main = root.querySelector(":scope > .focus-main");
  let others = root.querySelector(":scope > .focus-others");
  if (!root.classList.contains("focus") || !main || !others) {
    root.innerHTML = '<div class="focus-main"></div><div class="focus-others"></div>';
    root.classList.add("focus");
    main = root.querySelector(".focus-main");
    others = root.querySelector(".focus-others");
    focusCards.length = 0;
  }

  const players = gameData.players;
  const current = gameData.currentPlayerIndex;
  focusCards.length = Math.min(focusCards.length, players.length);
  while (focusCards.length < players.length) {
    focusCards.push(document.createElement("div"));
  }

  // FLIP "first": where every card is right now
  const before = focusCards.map((card) =>
    card.isConnected ? card.getBoundingClientRect() : null
  );
  const wasActive = focusCards.map((card) =>
    card.classList.contains("active-player")
  );

  players.forEach((player, index) => {
    const card = focusCards[index];
    card.className = `pcard ${current === index ? "active-player" : ""}`;
    renderPlayerCard(card, player, index);
    card.dataset.player = index;
  });

  // Turn order starting with the player after the current one
  const order = players
    .map((_, i) => (current + 1 + i) % players.length)
    .filter((i) => i !== current);
  main.replaceChildren(focusCards[current]);
  others.replaceChildren(...order.map((i) => focusCards[i]));
  root.dataset.others = order.length;

  if (typeof fitPlayerGrid === "function") fitPlayerGrid();
  animateScoreChanges();

  // FLIP "last" + "invert" + "play"
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)")
    .matches;
  focusCards.forEach((card, index) => {
    const first = before[index];
    if (!first || reduceMotion || !card.animate) return;
    const last = card.getBoundingClientRect();
    if (!last.width || !last.height) return;
    const dx = first.left - last.left;
    const dy = first.top - last.top;
    const sx = first.width / last.width;
    const sy = first.height / last.height;
    const moved =
      Math.abs(dx) > 1 || Math.abs(dy) > 1 || Math.abs(sx - 1) > 0.01 || Math.abs(sy - 1) > 0.01;
    if (moved) {
      card.animate(
        [
          {
            transformOrigin: "top left",
            transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`,
          },
          { transformOrigin: "top left", transform: "none" },
        ],
        { duration: 550, easing: "cubic-bezier(0.22, 0.8, 0.25, 1)" }
      );
    }
    if (current === index && !wasActive[index]) {
      card.classList.add("turn-start");
      const done = (e) => {
        if (e.target !== card || e.animationName !== "turn-start") return;
        card.classList.remove("turn-start");
        card.removeEventListener("animationend", done);
      };
      card.addEventListener("animationend", done);
    }
  });
}

