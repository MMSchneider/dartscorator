function updatePlayerCards1() {
  gameData.updateCheckoutQuote();

  if (!gameData || !gameData.players) return;

  const playersDiv = document.getElementById("players");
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

function updatePlayerCards2() {
  gameData.updateCheckoutQuote();

  if (!gameData || !gameData.players) return;

  const playersDiv = document.getElementById("players");
  playersDiv.innerHTML = "";
  playersDiv.dataset.count = gameData.players.length;

  const emptyCard = (score) => ({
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
  const displayThrow = (throwText) =>
    throwText === 0 || throwText === "0" ? "0" : throwText || "";

  const escapeHtml = (text) =>
    String(text ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[
          c
        ])
    );

  gameData.players.forEach((player, index) => {
    const isActive = gameData.currentPlayerIndex === index;
    const latestCard =
      player.playerCard[player.playerCard.length - 1] || emptyCard(player.score);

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
        return `<div class="throw-box ${busted}">${displayThrow(
          latestCard.throws[`throw${n}Text`]
        )}</div>`;
      })
      .join("");

    const playerCard = document.createElement("div");
    playerCard.className = `pcard ${isActive ? "active-player" : ""}`;
    playerCard.innerHTML = `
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

    playersDiv.appendChild(playerCard);
  });

  if (typeof fitPlayerGrid === "function") fitPlayerGrid();
}

