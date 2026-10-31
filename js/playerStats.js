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

  //console.log("Updated player stats", gameData.players[0].playerStats);
  sendPlayerStatsUpdate();

  // After updating player stats, record the game completion
  //recordGameCompletion();
}

async function sendPlayerStatsUpdate() {
  if (!gameData || !gameData.players) return;
  console.log("Sending player stats update", gameData.players);

  try {
    const response = await fetch("./php/updatePlayerAllTimeStats.php", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(
        gameData.players.map((player) => ({
          ...player.playerStats,
          id: player.id, // Include the player ID
        }))
      ),
    });

    const result = await response.json();
    console.log("Server response:", result); // Log the server response
    if (result.error) {
      console.error("Error updating player stats:", result.error);
    } else {
      console.log("Player stats updated successfully:", result);
    }
  } catch (error) {
    console.error("Error sending player stats update:", error);
  }
}

async function recordGameCompletion(forceRecord = false) {
  if (gameData.recordGameState === true) {
    console.log("Saving Game Record");
    if (!gameData || !gameData.players) {
      console.error("Cannot save game: gameData or players are missing");
      return;
    }

    this.recordGameState = false;
    //console.log("Game Data", gameData);

    // Only send if the game is finished or forceRecord is true
    // if (!gameData.gameFinished && !forceRecord) {
    // if (!forceRecord) {
    //   console.log("Game not finished yet, aborting record");
    //   return;
    // }

    try {
      // Set winner ID (finding player with most games won, or just use first player if testing)
      const winner = gameData.players.find((p) => p.numberOfGamesWon > 0);
      const winnerId = winner
        ? winner.id
        : forceRecord
        ? gameData.players[0].id
        : null;

      // Format dates consistently in ISO format
      function formatDateForDatabase(dateStr) {
        if (!dateStr || dateStr === "") {
          return new Date().toISOString();
        }

        // Try to parse the date string
        const date = new Date(dateStr);
        if (isNaN(date.getTime())) {
          console.warn("Invalid date:", dateStr, "using current date instead");
          return new Date().toISOString();
        }

        return date.toISOString();
      }

      // Set game end date and duration if not already set
      const startDateTime = formatDateForDatabase(gameData.gameStartDateTime);
      const endDateTime = formatDateForDatabase(
        gameData.gameEndDateTime || new Date().toISOString()
      );

      // Recalculate duration in seconds
      const duration = Math.floor(
        (new Date(endDateTime) - new Date(startDateTime)) / 1000
      );

      const gameInfo = {
        gameId: gameData.gameId || "test_" + new Date().getTime().toString(36),
        gameType: gameData.gameType,
        gameFormat: gameData.gameFormat,
        checkinRule: gameData.checkinRule,
        checkoutRule: gameData.checkoutRule,
        numSets: gameData.numSets,
        numLegs: gameData.numLegs,
        gameStartDateTime: startDateTime,
        gameEndDateTime: endDateTime,
        gameDuration: duration,
        winnerId: winnerId,
      };

      //console.log("Game info to be sent:", gameInfo);
      //console.log("Players to be sent:", gameData.players);

      const response = await fetch("./php/recordGameCompletion.php", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          gameInfo: gameInfo,
          players: gameData.players.map((player) => ({
            id: player.id,
            name: player.name,
            playerStats: player.playerStats,
          })),
        }),
      });

      const responseText = await response.text();
      //console.log("Raw server response:", responseText);

      try {
        const result = JSON.parse(responseText);
        //console.log("Parsed game record response:", result);

        if (result.error) {
          console.error(
            "Server error recording game completion:",
            result.error
          );
          //alert("Error recording game: " + result.error);
        } else {
          console.log("Game record saved successfully:", result);
          //alert("Game record saved successfully!");
        }
      } catch (parseError) {
        console.error("Failed to parse server response:", parseError);
        //alert("Server returned invalid response. Check console for details.");
      }
    } catch (error) {
      console.error("Error recording game completion:", error);
      //alert("Error recording game: " + error.message);
    }
  } else {
    console.log("Game Record already saved");
  }
}

async function sendGameStatEmail() {
  try {
    // Show loading indicator or disable button
    const emailButton = document.querySelector(".email-button button");
    if (emailButton) {
      emailButton.disabled = true;
      emailButton.innerHTML =
        '<span class="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span> Sending...';
    }

    // Get the current game ID
    const gameId =
      currentGameId || (window.gameData ? window.gameData.gameId : null);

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
