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

// When a game finishes, the player stats will be updated
// The player stats will be updated in the database
// This will update the players database using the playerStats from gameData
//Depending on the playerStats, the player's stats will be updated
//The player's stats will be updated in the database

//These are the SQL fields to consider when updating the player's stats
// `allTimeTotalGamePoints` int(11) DEFAULT 0,
// `allTimeHighestTotal` int(11) DEFAULT 0,
// `allTimeCheckoutOpportunities` int(11) DEFAULT 0,
// `allTimeCheckoutQuote` decimal(5,2) DEFAULT 0.00,
// `allTimeSuccessfulCheckouts` int(11) DEFAULT 0,
// `allTimeAverage` decimal(5,2) DEFAULT 0.00,
// `allTimeThrows` int(11) DEFAULT 0,
// `allTimeLegsPlayed` int(11) DEFAULT 0,
// `allTimeSetsPlayed` int(11) DEFAULT 0,
// `allTimeGamesPlayed` int(11) DEFAULT 0,
// `allTimeLegsLost` int(11) DEFAULT 0,
// `allTimeSetsLost` int(11) DEFAULT 0,
// `allTimeGamesLost` int(11) DEFAULT 0,
// `allTimeLegsWon` int(11) DEFAULT 0,
// `allTimeSetsWon` int(11) DEFAULT 0,
// `allTimeGamesWon` int(11) DEFAULT 0,
// `allTime180s` int(11) DEFAULT 0,
// `allTime140s` int(11) DEFAULT 0,
// `allTime100plus` int(11) DEFAULT 0,
// `allTime60plus` int(11) DEFAULT 0,

//This is the source data for the update:
// currentGamePlayedAgainst: [],
// currentGameThrows: 0,
// currentTotalGamePoints: 0,
// currentNumberOf180s: 0,
// currentNumberOf140s: 0,
// currentNumberOf100plus: 0,
// currentNumberOf60plus: 0,
// currentHighestTotal: 0,
// currentLegAverage: 0,
// currentGameAverage: 0,

// currentNumberOfLegsWon: 0,
// currentNumberOfLegsPlayed: 0,
// currentNumberOfLegsLost: 0,

// currentNumberOfGamesWon: 0,
// currentNumberOfGamesLost: 0,
// currentNumberOfGamesPlayed: 0,
// currentGameWonAgainst: [],
// currentGameLostAgainst: [],

// currentCheckoutQuote: 0,
// currentCheckoutOpportunities: 0,
// currentSuccessfulCheckouts: 0,

function updatePlayersAllTimeStats() {
  if (!gameData || !gameData.players) return;

  gameData.players.forEach((player) => {
    console.log("Updating player stats", player.playerStats);
    console.log(gameData.players);
    // Total game points and highest total
    console.log(
      "player.playerStats.allTimeTotalGamePoints",
      player.playerStats.allTimeTotalGamePoints
    );
    console.log(
      "player.playerStats.currentTotalGamePoints",
      player.playerStats.currentTotalGamePoints
    );
    player.playerStats.allTimeTotalGamePoints =
      (player.playerStats.allTimeTotalGamePoints || 0) +
      (player.playerStats.currentTotalGamePoints || 0);

    // console.log(
    //   "player.playerStats.allTimeHighestTotal",
    //   player.playerStats.allTimeHighestTotal
    // );
    // console.log(
    //   "player.playerStats.currentHighestTotal",
    //   player.playerStats.currentHighestTotal
    // );
    player.playerStats.allTimeHighestTotal = Math.max(
      player.playerStats.allTimeHighestTotal || 0,
      player.playerStats.currentHighestTotal || 0
    );

    // Checkout stats
    player.playerStats.allTimeCheckoutOpportunities =
      (player.playerStats.allTimeCheckoutOpportunities || 0) +
      (player.playerStats.currentCheckoutOpportunities || 0);
    player.playerStats.allTimeSuccessfulCheckouts =
      (player.playerStats.allTimeSuccessfulCheckouts || 0) +
      (player.playerStats.currentSuccessfulCheckouts || 0);
    player.playerStats.allTimeCheckoutQuote =
      player.playerStats.allTimeCheckoutOpportunities > 0
        ? (
            (player.playerStats.allTimeSuccessfulCheckouts /
              player.playerStats.allTimeCheckoutOpportunities) *
            100
          ).toFixed(2)
        : 0;

    // Average: update weighted average based on games played
    const previousGames = player.playerStats.allTimeGamesPlayed || 0;
    const currentGameAvg = player.playerStats.currentGameAverage || 0;
    // Assume current game contributes as one game if game count not provided
    const currentGames = player.playerStats.currentNumberOfGamesPlayed || 1;
    player.playerStats.allTimeGamesPlayed = previousGames + currentGames;
    player.playerStats.allTimeAverage =
      ((player.playerStats.allTimeAverage * previousGames || 0) +
        currentGameAvg) /
      player.playerStats.allTimeGamesPlayed;

    // Throws
    player.playerStats.allTimeThrows =
      (player.playerStats.allTimeThrows || 0) +
      (player.playerStats.currentGameThrows || 0);

    // Legs stats
    player.playerStats.allTimeLegsPlayed =
      (player.playerStats.allTimeLegsPlayed || 0) +
      (player.playerStats.currentNumberOfLegsPlayed || 0);
    player.playerStats.allTimeLegsWon =
      (player.playerStats.allTimeLegsWon || 0) +
      (player.playerStats.currentNumberOfLegsWon || 0);
    player.playerStats.allTimeLegsLost =
      (player.playerStats.allTimeLegsLost || 0) +
      (player.playerStats.currentNumberOfLegsLost || 0);

    // Sets stats (if available)
    player.playerStats.allTimeSetsPlayed =
      (player.playerStats.allTimeSetsPlayed || 0) +
      (player.playerStats.currentNumberOfSetsPlayed || 0);
    player.playerStats.allTimeSetsWon =
      (player.playerStats.allTimeSetsWon || 0) +
      (player.playerStats.currentNumberOfSetsWon || 0);
    player.playerStats.allTimeSetsLost =
      (player.playerStats.allTimeSetsLost || 0) +
      (player.playerStats.currentNumberOfSetsLost || 0);

    // Games stats
    player.playerStats.allTimeGamesWon =
      (player.playerStats.allTimeGamesWon || 0) +
      (player.playerStats.currentNumberOfGamesWon || 0);
    player.playerStats.allTimeGamesLost =
      (player.playerStats.allTimeGamesLost || 0) +
      (player.playerStats.currentNumberOfGamesLost || 0);

    // Scoring stats
    player.playerStats.allTime180s =
      (player.playerStats.allTime180s || 0) +
      (player.playerStats.currentNumberOf180s || 0);
    player.playerStats.allTime140s =
      (player.playerStats.allTime140s || 0) +
      (player.playerStats.currentNumberOf140s || 0);
    player.playerStats.allTime100plus =
      (player.playerStats.allTime100plus || 0) +
      (player.playerStats.currentNumberOf100plus || 0);
    player.playerStats.allTime60plus =
      (player.playerStats.allTime60plus || 0) +
      (player.playerStats.currentNumberOf60plus || 0);

    // Optionally, merge arrays for played/won/lost against if needed:
    // player.playerStats.allTimeGamePlayedAgainst = (player.playerStats.allTimeGamePlayedAgainst || []).concat(player.playerStats.currentGamePlayedAgainst || []);
    // player.playerStats.allTimeGameWonAgainst = (player.playerStats.allTimeGameWonAgainst || []).concat(player.playerStats.currentGameWonAgainst || []);
    // player.playerStats.allTimeGameLostAgainst = (player.playerStats.allTimeGameLostAgainst || []).concat(player.playerStats.currentGameLostAgainst || []);
  });

  // The all-time numbers above are the local copy that the game screens show. The server calculates and stores the real ones
  // itself (php/finishGame.php, one transaction), so nothing is written from here.
}

// Everything the server needs to record the finished game (php/finishGame.php)
function buildFinishPayload() {
  if (!gameData || !gameData.players || gameData.players.length === 0) return null;

  const winner = gameData.players.find((p) => p.numberOfGamesWon > 0);
  const toIso = (value) => {
    const date = value ? new Date(value) : new Date();
    return isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
  };
  const start = toIso(gameData.gameStartDateTime);
  const end = toIso(gameData.gameEndDateTime);

  return {
    gameInfo: {
      gameId: gameData.gameId,
      gameType: gameData.gameType,
      gameFormat: gameData.gameFormat,
      checkinRule: gameData.checkinRule,
      checkoutRule: gameData.checkoutRule,
      numSets: gameData.numSets,
      numLegs: gameData.numLegs,
      gameStartDateTime: start,
      gameEndDateTime: end,
      gameDuration: Math.max(0, Math.floor((new Date(end) - new Date(start)) / 1000)),
      winnerId: winner ? winner.id : null,
      minigameRecords: gameData.isRoyale ? gameData.royale?.minigameRecords : undefined,
    },
    players: gameData.players.map((player) => ({
      id: player.id,
      name: player.name,
      playerStats: player.playerStats,
      cricketTargetHits: gameData.gameType === "cricket" ? player.crTargetHits || {} : undefined,
      cricketMarks: gameData.gameType === "cricket" ? player.crMarks || 0 : undefined,
      royaleBanked: (gameData.gameType === "royale" || gameData.gameType === "arcade") && player.royale ? player.royale.banked : undefined,
      royaleStats: gameData.gameType === "royale" || gameData.gameType === "arcade" ? player.royale || undefined : undefined,
    })),
  };
}

// True when the server has the game; otherwise it is kept and sent again later (js/gameFinish.js)
async function finishGameOnServer() {
  const payload = buildFinishPayload();
  if (!payload) return false;
  // a match of a tournament is sent to the tournament (statistics and advance of the winner in one step)
  const matchMode = window.DartScoratorMatchMode;
  if (matchMode && matchMode.active) Object.assign(payload, matchMode.finishRequest());
  const saved = await window.DartScoratorFinish.send(payload);
  if (saved && matchMode && matchMode.active) matchMode.markFinished();
  return saved;
}

async function sendGameStatEmail(gameId = null) {
  try {
    // Show loading indicator or disable button
    const emailButton = document.querySelector(".email-button button");
    if (emailButton) {
      emailButton.disabled = true;
      emailButton.innerHTML =
        '<span class="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span> Sending...';
    }

    // gameData is a top-level "let" of game.js, so it is not a property of window
    gameId =
      gameId ||
      currentGameId ||
      (typeof gameData !== "undefined" && gameData ? gameData.gameId : null);

    if (!gameId) {
      console.error("No game ID available");
      //alert("Error: No game ID available for email");
      return;
    }

    console.log("Sending email for game ID:", gameId);

    // Send the request with proper error handling
    const response = await fetch("./php/emailGameStats.php", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ gameId: gameId }),
    });

    // Check if response is ok (status in 200-299 range)
    if (!response.ok) {
      // Try to get error details from response
      const errorText = await response.text();
      let errorMessage = `Server error (${response.status})`;

      try {
        // Try to parse as JSON
        const errorJson = JSON.parse(errorText);
        errorMessage = errorJson.error || errorMessage;
      } catch (e) {
        // If not JSON, use text content
        if (errorText && errorText.length < 100) {
          errorMessage += `: ${errorText}`;
        }
      }

      throw new Error(errorMessage);
    }

    // Process successful response
    const result = await response.json();

    // Show success message
    //alert("Email sent successfully!");
    console.log("Email sending result:", result);
  } catch (error) {
    console.error("Error sending email:", error);
    //alert(`Failed to send email: ${error.message}`);
  } finally {
    // Reset button state
    const emailButton = document.querySelector(".email-button button");
    if (emailButton) {
      emailButton.disabled = false;
      emailButton.textContent = "Send Email";
    }
  }
}
