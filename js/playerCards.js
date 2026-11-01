function updatePlayerCards1() {
  gameData.updateCheckoutQuote();

  if (!gameData || !gameData.players) return;

  const playersDiv = document.getElementById("players");
  playersDiv.classList.remove("focus");
  playersDiv.innerHTML = "";

  // Main loop to render player cards
  gameData.players.forEach((player, index) => {
    const playerCard = document.createElement("div");

    //Set active player card blue bar
    playerCard.className = `player-card ${
      gameData.currentPlayerIndex === index ? "active-player" : ""
    }`;

    // Get the latest player card data
    // const latestCard = player.playerCard[player.playerCard.length - 1] || {
    //   score: player.score,
    //   roundSum: 0,
    //   throws: {
    //     throw1Text: "",
    //     throw2Text: "",
    //     throw3Text: "",
    //     throw1busted: false,
    //     throw2busted: false,
    //     throw3busted: false,
    //   },
    // };

    const latestCard = player.playerCard[player.playerCard.length - 1] || {
      score: player.score,
      roundSum: 0,
      throws: {
        throw1Text: "",
        throw2Text: "",
        throw3Text: "",
        throw1busted: false,
        throw2busted: false,
        throw3busted: false,
      },
    };

    console.log("LatestCard", latestCard);

    // Helper function to handle throw display
    const displayThrow = (throwText) => {
      return throwText === 0 || throwText === "0" ? "0" : throwText || "";
    };

    // Current throws display
    const currentThrowsDisplay = `
        <div class="${
          gameData.currentPlayerIndex === index
            ? "current-throws"
            : "inactive-throws"
        } ${latestCard.busted ? "busted" : ""}">
          <div class="throws-row">
            <div class="throw-boxes ${
              gameData.currentPlayerIndex === index ? "" : "inactive"
            }">
              <div class="throw-box ${
                latestCard.throws.throw1busted ? "busted" : ""
              }">${displayThrow(latestCard.throws.throw1Text)}</div>
              <div class="throw-box ${
                latestCard.throws.throw2busted ? "busted" : ""
              }">${displayThrow(latestCard.throws.throw2Text)}</div>
              <div class="throw-box ${
                latestCard.throws.throw3busted ? "busted" : ""
              }">${displayThrow(latestCard.throws.throw3Text)}</div>
            </div>
            <div class="round-points ${
              gameData.currentPlayerIndex !== index ? "inactive-points" : ""
            }">${latestCard.roundSum || 0}</div>
          </div>
          ${
            latestCard.score <= 170
              ? `
            <div class="finish-boxes">
              ${gameData
                .possibleFinishes(latestCard.score)
                .map((finish) => {
                  const throws = finish.split(",");
                  return `<div class="finish-box-container">
                  ${throws
                    .map((t) => `<div class="finish-box">${t.trim()}</div>`)
                    .join("")}
                </div>`;
                })
                .join("")}
            </div>`
              : ""
          }
        </div>`;

    const renderTrendIndicator = (trend) => {
      return trend
        ? `<span class="trend-indicator trend-${trend}"></span>`
        : "";
    };

    // Main player card HTML
    playerCard.innerHTML = `
        <div class="player-header">
          <div class="header-grid">
            <div class="header-column">
              <div class="player-name">${player.name}</div>
              <div class="header-stats-boxes">
                <div class="stats-box">Sets <span class="stats-value">${
                  player.numberOfSetsWon
                }</span></div>
                <div class="stats-box">Legs <span class="stats-value">${
                  player.numberOfLegsWon
                }</span></div>
              </div>
            </div>
            <div class="header-column">
              <div class="player-score"><span id="score-${index}">${
      latestCard.score
    }</span></div>
            </div>
          </div>
        </div>
        <div class="stats-info-box">
          <div class="stats-item">
            <div class="stats-label">Leg Avg</div>
            <div class="stats-data">${player.legAverage.toFixed(
              2
            )}${renderTrendIndicator(player.legAverageTrend)}</div>
          </div>
          <div class="stats-item">
            <div class="stats-label">Darts</div>
            <div class="stats-data">${player.legThrows}</div>
          </div>
          <div class="stats-item">
            <div class="stats-label">Game Avg</div>
            <div class="stats-data">${player.gameAverage.toFixed(
              2
            )}${renderTrendIndicator(player.gameAverageTrend)}</div>
          </div>
          <div class="stats-item">
            <div class="stats-label">Checkouts</div>
            <div class="stats-data checkout">${player.successfulCheckouts}/${
      player.checkoutOpportunities
    } (${player.checkoutQuote}%)</div>
          </div>
        </div>
        ${currentThrowsDisplay}
        <ul class="list-group throw-history-list">
          ${
            player.playerCard.length > 0
              ? player.playerCard
                  .slice(-gameData.historyLength)
                  .reverse()
                  .map(
                    (round) => `
                  <li class="list-group-item ${
                    round.busted ? "list-group-item-danger" : ""
                  } ${round.won ? "list-group-item-success" : ""}">
                    <div class="d-flex justify-content-between align-items-center">
                      <span class="list-items-label">Round ${
                        round.round
                      }:</span>
                      <span class="list-items">${displayThrow(
                        round.throws.throw1Text
                      )} | ${displayThrow(
                      round.throws.throw2Text
                    )} | ${displayThrow(round.throws.throw3Text)}</span>
                      <span class="badge bust ${
                        round.busted ? "bg-danger" : "bg-primary"
                      } rounded-pill">
                        ${round.busted ? "BUST" : round.roundSum}
                      </span>
                    </div>
                  </li>`
                  )
                  .join("")
              : `<li class="list-group-item text-muted">
                ${
                  gameData.currentPlayerIndex === index
                    ? "No throws yet"
                    : "Waiting for turn"
                }
              </li>`
          }
        </ul>
        ${
          gameData.gameFinished && player === gameData.currentPlayer
            ? '<div class="game-winner">Winner!</div>'
            : ""
        }
      `;

    playersDiv.appendChild(playerCard);
  });
}

// Shared by the card themes 2 and 3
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

function buildPlayerCardInner(player) {
  const latestCard =
    player.playerCard[player.playerCard.length - 1] ||
    emptyCardState(player.score);

  const finishes = gameData.possibleFinishes(player.score || 0);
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
          <div class="pc-name">${escapeHtml(player.name)}${
      player.startedLeg ? '<span class="green-dot" title="Started leg"></span>' : ""
    }</div>
          <div class="pc-setleg">
            <span class="pc-setleg-item">Sets <b>${
              player.numberOfSetsWon || 0
            }</b></span>
            <span class="pc-setleg-item">Legs <b>${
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
            <div class="pc-stat-label">Leg Avg</div>
            <div class="pc-stat-value">${(player.legAverage || 0).toFixed(1)}</div>
          </div>
          <div class="pc-stat">
            <div class="pc-stat-label">Darts</div>
            <div class="pc-stat-value">${player.legThrows || 0}</div>
          </div>
          <div class="pc-stat">
            <div class="pc-stat-label">Game Avg</div>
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
    playerCard.innerHTML = buildPlayerCardInner(player);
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
  document.querySelectorAll("#players .pcard[data-player]").forEach((card) => {
    const el = card.querySelector(".pc-score-value");
    if (!el) return;
    const key = card.dataset.player;
    const to = Number(el.textContent);
    const from = lastShownScores[key];
    lastShownScores[key] = to;
    if (from === undefined || from === to || Number.isNaN(to)) return;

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
    card.innerHTML = buildPlayerCardInner(player);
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

