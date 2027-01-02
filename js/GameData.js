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

// X01 scoring, visit history and game lifecycle shared by the scorer and keypad.
currentGameId = null;
class GameData {
  constructor() {
    // Game Settings
    this.gameVersion = "1.1.0"; // Initialize gameVersion
    // The keypad bridge runs beside the web server. Use the page host first so
    // a scoring browser on another device reaches the Pi instead of its own
    // localhost; the Pi kiosk can still fall back to its loopback interface.
    const keypadHost = window.location.hostname || "dartscorator.local";
    const keypadPort = window.DartScoratorConfig?.keyserverPort || 8080;
    const keypadScheme = window.location.protocol === "https:" ? "wss" : "ws";
    const keypadProxy = window.DartScoratorConfig?.keyserverProxyPath;
    this.websocketServer = keypadProxy
      ? `${keypadScheme}://${window.location.host}${keypadProxy}`
      : `${keypadScheme}://${keypadHost}:${keypadPort}`;
    this.websocketServerFallback = keypadProxy ? this.websocketServer : `${keypadScheme}://localhost:${keypadPort}`;
    this.checkinRule = "Straight"; // Initialize checkinRule
    this.checkoutRule = "Straight"; // Initialize checkoutRule
    this.gameType = "501"; // Initialize gameType (501, 301, 701) or Cricket
    this.gameFormat = "First to"; // First to, Best of
    this.numSets = 1; // Initialize numSets
    this.numLegs = 1; // Initialize numLegs
    this.speechLanguage = "English";
    this.emailSummary = false; // send the statistics e-mail after the game (game setting, off by default)
    this.speechType = "WAV";
    this.playerCardsTemplate = 2;

    // Player Settings
    this.players = []; // Initialize players
    this.currentPlayerIndex = 0; // Initialize currentPlayerIndex, stores the current index of the players array
    this.previousPlayerIndex = 0; // Initialize previousPlayerIndex, stores the previous index of the players array (used for undo)
    this.throwList = []; // Numeric values of the current visit (cool-message patterns and bust handling)
    this.throwListText = []; // Display values of the current visit (for example D20 or T19)
    this.numberOfPlayers = 0; // Initialize numberOfPlayers
    this.startingPlayer = 0; // Initialize startingPlayer
    this.gameStarter = 0; // Index of the player who started the first leg of this game; a new game starts with the next one
    this.bullOff = false; // game setting: a bull-off before every game decides the playing order (js/bullOff.js)
    this.startOrder = null; // while the bull-off is on screen: {picks: [player indexes, closest first]}; otherwise null
    this.initialScore = 301; // Initialize initialScore
    this.currentRound = 1;
    this.currentLeg = 1;
    this.currentSet = 1;
    this.gameStartDateTime = new Date().toLocaleString(); // Initialize gameStartDateTime
    this.gameEndDateTime = ""; // Initialize gameEndDateTime
    this.gameDuration = ""; // Initialize gameDuration
    this.gameId = ""; // Initialize gameId
    this.recordGameState = true; // Initialize recordGameState

    // Removed unused legThrowHistory and legThrowHistoryIndex:
    // this.legThrowHistory = []; // Removed: no longer used in the game
    // this.legThrowHistoryIndex = 0; // Removed: no longer used in the game

    // Remove Game Throw History as it is unused:
    // this.throwHistory = []; // Removed
    // this.throwHistoryIndex = 0; // Removed

    this.multiplier = 1;

    //Message Settings
    this.statusMessage = "";
    this.coolMessage = "";
    this.messageDuration = 8; // Duration in seconds for status messages

    // Snapshots
    this.snapshots = []; // Initialize snapshots array to store game states
    this.currentSnapshotIndex = -1; // Initialize currentSnapshotIndex to track the current snapshot

    this.gameFinished = false; // Locked only after explicit confirmation.
    this.savingFinish = false; // Ignore repeated OK presses during delivery.
    this.finishChoice = null; // Never persist an unconfirmed navigation choice.
    // "leg" | "set" | "game" while the popup of a won leg / set / game is waiting for OK: no dart is accepted before
    this.pendingWin = null;
    this.pendingWinnerIndex = null;
    this.pendingResult = null; // the data of the result view of a won leg / set / game (js/resultView.js)
    this.currentMultiplier = 1; // Initialize currentMultiplier

    this.undoActive = false; // Initialize undoActive

    // Display Settings
    this.historyLength = 1; // Number of rounds to show in history

    this.previousThrows = {}; // Add storage for previous throws
    this.previousAverages = new Map(); // Store previous averages for trend comparison

    // Initialize throw statistics array [player][number][multiplier]
    // multiplier: 0=single, 1=double, 2=triple
    this.throwStats = []; // Keeps leg-level statistics
    this.setThrowStats = []; // Add new array for set-level statistics

    this.keyserverConnected = false; // Initialize keyserverConnected

    //Cool Messages
    this.messageKlassiker = " wirft den Klassiker! 5,20,1!";
    this.message180 = " scored 180 ONEHUNDRETANDEIGHTY!";
    this.message140 = " scored 140 ONEHUNDREDFORTY!";
    this.message100 = " scored 100+!";
    this.messageBigFish = " caught the BIG FISH!"; //T20, T20, BullsEye
    this.messageShanghai = " scored a SHANGHAI!"; // T20, 20, D20
    this.messageChampagne = " popped the CHAMPAGNE!"; // Bull, Bull, D16

    // Add chart color palette for players
    this.playerColors = {
      backgrounds: [
        "rgba(54, 162, 235, 0.7)", // Blue
        "rgba(255, 99, 132, 0.7)", // Red
        "rgba(75, 192, 192, 0.7)", // Teal
        "rgba(255, 159, 64, 0.7)", // Orange
        "rgba(153, 102, 255, 0.7)", // Purple
        "rgba(255, 205, 86, 0.7)", // Yellow
        "rgba(201, 203, 207, 0.7)", // Grey
        "rgba(50, 205, 50, 0.7)", // Green
      ],
      borders: [
        "rgba(54, 162, 235, 1)", // Blue
        "rgba(255, 99, 132, 1)", // Red
        "rgba(75, 192, 192, 1)", // Teal
        "rgba(255, 159, 64, 1)", // Orange
        "rgba(153, 102, 255, 1)", // Purple
        "rgba(255, 205, 86, 1)", // Yellow
        "rgba(201, 203, 207, 1)", // Grey
        "rgba(50, 205, 50, 1)", // Green
      ],
    };
  }

  getPlayerChartColors(playerIndex) {
    return {
      backgroundColor:
        this.playerColors.backgrounds[
          playerIndex % this.playerColors.backgrounds.length
        ],
      borderColor:
        this.playerColors.borders[
          playerIndex % this.playerColors.borders.length
        ],
    };
  }
  /** Append one physical dart before the win/bust snapshot. Player stats travel with undo,
   * resume and the finish queue. The ordinal reconstructs play across players, even in duels.
   * Tuples are [ordinal, set, leg, round, segment, multiplier] with optional x,y in mm (right/up). Misses are always 0 × 1.
   */
  recordDart(index, segment, multiplier) {
    const stats = this.players[index].playerStats;
    const ordinal = 1 + this.players.reduce((n, p) => n + (p.playerStats.dartLog?.length || 0), 0);
    (stats.dartLog ||= []).push([ordinal, this.currentSet, this.currentLeg, this.currentRound || 1,
      Number(segment), Number(segment) === 0 ? 1 : Number(multiplier), ...(this.measuredXY || [])]);
  }

  /** A fresh set of counters distinguishes a tracked game from a legacy result. */
  emptySignatureVisits() {
    return { classic: 0, shanghai: 0, champagne: 0, big_fish: 0 };
  }

  /** Create independent per-game counters for a roster member, leaving career totals intact. */
  newGameStats(player) {
    return {
      currentGamePlayedAgainst: this.players.filter(other => other !== player).map(other => other.name),
      currentGameThrows: 0,
      signatureVisits: this.emptySignatureVisits(),
      dartLog: [],
      currentTotalGamePoints: 0,
      currentNumberOf180s: 0,
      currentNumberOf140s: 0,
      currentNumberOf100plus: 0,
      currentNumberOf60plus: 0,
      currentHighestTotal: 0,
      currentLegAverage: 0,
      currentGameAverage: 0,

      currentNumberOfLegsWon: 0,
      currentNumberOfLegsPlayed: 0,
      currentNumberOfLegsLost: 0,

      currentNumberOfSetsWon: 0,
      currentNumberOfSetsPlayed: 0,
      currentNumberOfSetsLost: 0,

      currentNumberOfGamesWon: 0,
      currentNumberOfGamesLost: 0,
      currentNumberOfGamesPlayed: 0,

      currentGameWonAgainst: [],
      currentGameLostAgainst: [],

      currentCheckoutQuote: 0,
      currentCheckoutOpportunities: 0,
      currentSuccessfulCheckouts: 0,
    };
  }

  /** Initialize the selected roster and first game, retaining any loaded career statistics. */
  gameInit(initialScore = parseInt(this.gameType)) {
    this.initialScore = initialScore;

    // Create gameId with hash of current date and time
    const hash = new Date().getTime().toString(36);
    this.gameId = hash;
    console.log("Game ID:", this.gameId);

    this.players = this.players.map((player, index) => ({
      id: player.id || `player${index + 1}`,
      name: player.name,
      email: player?.email || "",
      score: player.score || this.initialScore,
      position: player.position || 0,

      playerCard: player.playerCard || [],
      throwList: player.throwList || [],
      throwListText: player.throwListText || [],

      roundThrows: player.roundThrows || 0,
      legThrows: player.legThrows || 0,
      gameThrows: player.gameThrows || 0,

      legsInSetWon: player.legsInSetWon || 0,
      setsInMatchWon: player.setsInMatchWon || 0,

      currentThrows: player.currentThrows || [],
      currentThrowsText: player.currentThrowsText || [],
      throwboxState: player.throwboxState || [],
      throwboxCurrentThrow: player.throwboxCurrentThrow || [],
      lastThrows: player.lastThrows || [],

      keyServerThrow1: player.keyServerThrow1 || 0,
      keyServerThrow2: player.keyServerThrow2 || 0,
      keyServerThrow3: player.keyServerThrow3 || 0,
      keyServerThrow1Text: player.keyServerThrow1Text || "",
      keyServerThrow2Text: player.keyServerThrow2Text || "",
      keyServerThrow3Text: player.keyServerThrow3Text || "",
      keyServerThrow1busted: player.keyServerThrow1busted || false,
      keyServerThrow2busted: player.keyServerThrow2busted || false,
      keyServerThrow3busted: player.keyServerThrow3busted || false,

      // Stats
      playerStats: {
        allTimeTotalGamePoints: player.playerStats?.allTimeTotalGamePoints || 0,
        allTimeHighestTotal: player.playerStats?.allTimeHighestTotal || 0,
        allTimeCheckoutOpportunities:
          player.playerStats?.allTimeCheckoutOpportunities || 0,
        allTimeCheckoutQuote: player.playerStats?.allTimeCheckoutQuote || 0,
        allTimeSuccessfulCheckouts:
          player.playerStats?.allTimeSuccessfulCheckouts || 0,

        allTimeAverage:
          player.playerStats?.allTimeAverage || player.allTimeAverage || 0,
        allTimeThrows:
          player.playerStats?.allTimeThrows || player.allTimeThrows || 0,
        allTimeLegsPlayed:
          player.playerStats?.allTimeLegsPlayed ||
          player.allTimeLegsPlayed ||
          0,
        allTimeSetsPlayed:
          player.playerStats?.allTimeSetsPlayed ||
          player.allTimeSetsPlayed ||
          0,
        allTimeGamesPlayed:
          player.playerStats?.allTimeGamesPlayed ||
          player.allTimeGamesPlayed ||
          0,
        allTimeLegsLost:
          player.playerStats?.allTimeLegsLost || player.allTimeLegsLost || 0,
        allTimeSetsLost:
          player.playerStats?.allTimeSetsLost || player.allTimeSetsLost || 0,
        allTimeGamesLost:
          player.playerStats?.allTimeGamesLost || player.allTimeGamesLost || 0,
        allTimeLegsWon:
          player.playerStats?.allTimeLegsWon || player.allTimeLegsWon || 0,
        allTimeSetsWon:
          player.playerStats?.allTimeSetsWon || player.allTimeSetsWon || 0,
        allTimeGamesWon:
          player.playerStats?.allTimeGamesWon || player.allTimeGamesWon || 0,
        allTime180s: player.playerStats?.allTime180s || player.allTime180s || 0,
        allTime140s: player.playerStats?.allTime140s || player.allTime140s || 0,
        allTime100plus:
          player.playerStats?.allTime100plus || player.allTime100plus || 0,
        allTime60plus:
          player.playerStats?.allTime60plus || player.allTime60plus || 0,

        ...this.newGameStats(player),
      },

      LegPoints: player.LegPoints || 0,
      gamePoints: player.gamePoints || 0,
      roundPoints: player.roundPoints || 0,
      highestTotal: player.highestTotal || 0,
      legAverage: player.legAverage || 0,
      setAverage: player.setAverage || 0,
      totalSetPoints: player.totalSetPoints || 0,
      setThrows: player.setThrows || 0,
      gameAverage: player.gameAverage || 0,
      checkoutPossible: player.checkoutPossible || 0,
      checkoutOpportunities: player.checkoutOpportunities || 0,
      checkoutQuote: player.checkoutQuote || 0,
      successfulCheckouts: player.successfulCheckouts || 0,
      allTimeAverage: player.allTimeAverage || 0,
      allTimeThrows: player.allTimeThrows || 0,
      allTimeLegsPlayed: player.allTimeLegsPlayed || 0,
      legsPlayed: player.legsPlayed || 0,
      legsAgainst: player.legsAgainst || 0,
      lastLeg: player.lastLeg || "Never",
      numberOf180s: player.numberOf180s || 0,
      numberOf140s: player.numberOf140s || 0,
      numberOf100plus: player.numberOf100plus || 0,
      numberOf60plus: player.numberOf60plus || 0,
      numberOfLegsWon: player.numberOfLegsWon || 0,
      numberOfSetsWon: player.numberOfSetsWon || 0,
      numberOfGamesWon: player.numberOfGamesWon || 0,
      totalLegPoints: player.totalLegPoints || 0,
      totalGamePoints: player.totalGamePoints || 0,

      checkedIn: player.checkedIn || false,
    }));

    //loadPlayers();
    // this.throwHistory = [];
    // this.throwHistoryIndex = 0;
    this.statusMessage = "";
    this.coolMessage = "";
    this.snapshots = [];
    this.currentSnapshotIndex = -1;
    this.currentPlayerIndex = 0; // Ensure currentPlayerIndex is reset

    // Initialize current player's score and throws
    this.players.forEach((player) => {
      player.score = this.initialScore;
      player.throws = 0;
    });

    // this.mumberOfPlayers = this.players.length;
    // console.log("Number of Players in the game: ", this.numberOfPlayers);

    this.startingPlayer = 0; // Ensure startingPlayer is reset
    this.gameStarter = 0;

    // Initialize both leg and set throw statistics arrays for each player
    this.players.forEach((player, index) => {
      this.throwStats[index] = Array(26)
        .fill(0)
        .map(() => Array(3).fill(0));

      // player.playerStats.throwStats[index] = Array(26)
      //   .fill(0)
      //   .map(() => Array(3).fill(0));

      this.setThrowStats[index] = Array(26)
        .fill(0)
        .map(() => Array(3).fill(0));

      // player.playerStats.setThrowStats[index] = Array(26)
      //   .fill(0)
      //   .map(() => Array(3).fill(0));
    });

    this.createSnapshot();
    updatePlayerCards(); // Add this line to ensure cards are shown
    if (this.keyserverConnected) welcomeKeyserver();
  }

  // While the bull-off is on screen the number keys choose players instead of scoring darts. Every handleThrow starts with this.
  interceptThrow(value) {
    if (!this.startOrder || !window.DartScoratorBullOff) return false;
    window.DartScoratorBullOff.pick(this, Number(value));
    return true;
  }

  // The order of a bull-off: order = indexes of the current players array, the first one throws first. Nothing has been thrown
  // yet, so the game only has to be started again for the new order (the per-player counters are all still empty).
  applyStartOrder(order) {
    this.players = order.map((index) => this.players[index]);
    this.gameStarter = 0;
    this.startingPlayer = 0;
    this.currentPlayerIndex = 0;
    this.currentPlayer = this.players[0];
    this.players.forEach((player, index) => {
      player.startedLeg = index === 0;
      player.startedSet = index === 0;
    });
    this.restartLegForFirstPlayer();
    this.snapshots = [];
    this.currentSnapshotIndex = -1;
    clearLastDisplayedCards();
    this.createSnapshot();
  }

  // Games with a leg state of their own put the first player of the new order on turn (X01 has nothing to do)
  restartLegForFirstPlayer() {}

  /** Apply a keypad dart, rejecting busts before recording combinations and snapshots. */
  handleThrow(value) {
    if (this.interceptThrow(value)) return;
    //Reset blinking for Undo
    if (this.undoActive) blinkingOff();
    this.undoActive = false;

    // The result of a leg / set / game is on screen until OK (or undo)
    if (this.pendingWin) {
      console.log("Cannot throw while the result is shown");
      return;
    }

    //console.log("Value:", value);

    //console.log("!!!!!!!!!!!!!!!!!!!!!!!! Game Finished:", this.gameFinished);
    if (this.gameFinished) {
      console.log("Game is finished!");
      return;
    }

    // Prevent triple 25
    if (value === 25 && this.currentMultiplier === 3) {
      console.log("Triple 25 is not allowed!");
      showStatus("Triple 25 is not allowed!");
      this.resetMultiplier();
      return;
    }

    this.currentPlayer = this.players[this.currentPlayerIndex];
    const scoringStarted = Date.now();
    this.learningVisit = null;
    window.DartScoratorVisits?.record(this, "dart");
    const previousScore = this.currentPlayer.score; // Store the score before this throw
    this.calculateCheckout(this.currentPlayer.score);

    // Apply multiplier to throw value
    const multiplier = value === 0 ? 1 : this.currentMultiplier;
    const multipliedValue = value * multiplier;
    window.DartScoratorCommentary?.markDart(this);
    const newThrowText = multiplier === 1 ? value
      : (multiplier === 2 ? "D" : "T") + value;

    // Calculate potential new score
    const potentialNewScore = this.currentPlayer.score - multipliedValue;

    // Every dart that is thrown counts for the throw statistics, a busting dart too
    if (value >= 0 && value <= 25) {
      this.recordDart(this.currentPlayerIndex, value, multiplier);
      if (typeof announceDart === "function") announceDart(value, multiplier);
      const multiplierIndex = multiplier - 1;
      this.throwStats[this.currentPlayerIndex][value][multiplierIndex] += 1;
      this.setThrowStats[this.currentPlayerIndex][value][multiplierIndex] += 1;
    }

    // Check for bust conditions
    const visitBeforeBust = window.DartScoratorVisits && {
      gameId: this.gameId, currentPlayerIndex: this.currentPlayerIndex, players: this.players,
      currentSet: this.currentSet, currentLeg: this.currentLeg, currentRound: this.currentRound,
    };
    if (this.checkBust(potentialNewScore, newThrowText)) {
      window.DartScoratorVisits?.record(visitBeforeBust, "cancel");
      // The checkBust method will handle restoring the score to the start of the turn
      return;
    }

    // Now apply the score change since we know it's valid
    this.currentPlayer.score = potentialNewScore;
    this.currentPlayer.roundPoints += multipliedValue;
    this.currentPlayer.throws += 1;
    this.currentPlayer.roundThrows += 1;

    // Update throw statistics
    this.currentPlayer.legThrows += 1;
    this.currentPlayer.setThrows += 1; // Add set throws counter
    this.currentPlayer.gameThrows += 1;
    this.currentPlayer.playerStats.currentGameThrows += 1;

    this.currentPlayer.totalLegPoints =
      (this.currentPlayer.totalLegPoints || 0) + multipliedValue;
    this.currentPlayer.totalSetPoints =
      (this.currentPlayer.totalSetPoints || 0) + multipliedValue; // Add set points
    this.currentPlayer.totalGamePoints =
      (this.currentPlayer.totalGamePoints || 0) + multipliedValue;
    this.currentPlayer.playerStats.currentTotalGamePoints += multipliedValue;

    // Update 180s, 140s, and 100+ statistics
    if (this.currentPlayer.throws === 3) {
      this.currentPlayer.numberOf180s +=
        this.currentPlayer.roundPoints === 180 ? 1 : 0;
      this.currentPlayer.playerStats.currentNumberOf180s +=
        this.currentPlayer.roundPoints === 180 ? 1 : 0;

      this.currentPlayer.numberOf140s +=
        this.currentPlayer.roundPoints === 140 ? 1 : 0;
      this.currentPlayer.playerStats.currentNumberOf140s +=
        this.currentPlayer.roundPoints === 140 ? 1 : 0;

      this.currentPlayer.numberOf100plus +=
        this.currentPlayer.roundPoints >= 100 ? 1 : 0;
      this.currentPlayer.playerStats.currentNumberOf100plus +=
        this.currentPlayer.roundPoints >= 100 ? 1 : 0;

      this.currentPlayer.numberOf60plus +=
        this.currentPlayer.roundPoints >= 60 ? 1 : 0;
      this.currentPlayer.playerStats.currentNumberOf60plus +=
        this.currentPlayer.roundPoints >= 60 ? 1 : 0;
    }

    // Update highest total if current round points exceed it
    if (this.currentPlayer.throws === 1) {
      // a busted turn must not leave its points in the highest round
      this.currentPlayer.highestBeforeTurn = this.currentPlayer.highestTotal;
      this.currentPlayer.currentHighestBeforeTurn =
        this.currentPlayer.playerStats.currentHighestTotal;
    }
    if (this.currentPlayer.roundPoints > this.currentPlayer.highestTotal) {
      this.currentPlayer.highestTotal = this.currentPlayer.roundPoints;
      this.currentPlayer.playerStats.currentHighestTotal =
        this.currentPlayer.roundPoints;
    }


    //console.log("Throw:", multipliedValue + " ThrowText: " + newThrowText);
    if (this.currentPlayer.throws === 1) {
      this.currentPlayer.keyServerThrow1 = multipliedValue;
      this.currentPlayer.keyServerThrow1Text = newThrowText;
      this.currentPlayer.keyServerThrow1busted = this.currentPlayer.busted;

      this.currentPlayer.keyServerThrow2 = "";
      this.currentPlayer.keyServerThrow2Text = "";
      this.currentPlayer.keyServerThrow2busted = false;
      this.currentPlayer.keyServerThrow3 = "";
      this.currentPlayer.keyServerThrow3Text = "";
      this.currentPlayer.keyServerThrow3busted = false;
    } else if (this.currentPlayer.throws === 2) {
      this.currentPlayer.keyServerThrow2 = multipliedValue;
      this.currentPlayer.keyServerThrow2Text = newThrowText;
      this.currentPlayer.keyServerThrow2busted = this.currentPlayer.busted;
      this.currentPlayer.keyServerThrow3 = "";
      this.currentPlayer.keyServerThrow3Text = "";
      this.currentPlayer.keyServerThrow3busted = false;
    } else if (this.currentPlayer.throws === 3) {
      this.currentPlayer.keyServerThrow3 = multipliedValue;
      this.currentPlayer.keyServerThrow3Text = newThrowText;
      this.currentPlayer.keyServerThrow3busted = this.currentPlayer.busted;
    }

    this.throwListText.push(newThrowText);
    this.throwList.push(multipliedValue);

    // Update player card after each throw
    this.updatePlayerCardAfterThrow();

    // Update keyserver display using player card data
    this.updateKeyserverDisplay();

    // Calculate averages
    this.calculateAverages(this.currentPlayer);

    // Count before a winning dart opens the result. Busts returned before throwListText changed.
    // Old checkpoints without tracking stay untracked unless this is the player's first visit.
    const stats = this.currentPlayer.playerStats;
    if (!stats.signatureVisits && stats.currentGameThrows === 1) stats.signatureVisits = this.emptySignatureVisits();
    const signature = this.signatureVisit();
    if (signature && stats.signatureVisits) stats.signatureVisits[signature]++;

    // Check for win or bust conditions
    if (this.checkLegWin()) {
      window.DartScoratorVisits?.record(visitBeforeBust, "cancel");
      return;
    }
    if (this.checkBust(previousScore)) return;

    if (this.currentPlayer.throws === 3) {
      // Let the third dart finish before calling the visit total.
      if (typeof dartFeedbackEnabled !== "function" || !dartFeedbackEnabled()) clearGameAudio();
      const score = this.currentPlayer.roundPoints;
      if (score === 0) showStatus(`${this.currentPlayer.name}: No score`, "{player}: No score", { player: this.currentPlayer.name });
      else this.checkForCoolMessages(signature);
      announce(score, {
        playerId: this.currentPlayer.id,
        playerName: this.currentPlayer.name,
        eventId: score === 0 ? "x01_no_score" : null,
        replace: false,
      });
      // this.addPlayerCard();
      this.updatePlayerCardAfterThrow();

      window.DartScoratorCommentary?.record(this, "turn_completed", { score, darts: [...this.throwListText] });
      // A regular X01 visit is confirmed automatically by the third accepted dart.
      this.learningVisit = window.DartScoratorVisits?.record(this, "confirm", Date.now() - scoringStarted);
      this.nextPlayer();
    }
    //this.updateKeyboard();
    this.updateKeyserverDisplay();
    updatePlayerCards();
    this.createSnapshot();
    console.log(gameData);

    // Reset multiplier after throw
    this.resetMultiplier();
    //console.log(gameData);
  }

  updatePlayerCardAfterThrow() {
    const currentThrowIndex = this.currentPlayer.throws - 1;

    // If this is the first throw for this player in this round, create a new card
    if (currentThrowIndex === 0) {
      // Initialize a new card
      //console.log("-> Creating new card for player", this.currentPlayer.name);
      const newCard = {
        checkoutPossible: false,
        score: this.currentPlayer.score,
        roundSum: this.currentPlayer.roundPoints,
        numThrows: this.currentPlayer.throws,
        legAverage: this.currentPlayer.legAverage,
        gameAverage: this.currentPlayer.gameAverage,
        successfulCheckouts: this.currentPlayer.successfulCheckouts,
        checkoutQuote: this.currentPlayer.checkoutQuote,
        checkoutOpportunities: this.currentPlayer.checkoutOpportunities,
        legsWon: this.currentPlayer.numberOfLegsWon,
        setsWon: this.currentPlayer.numberOfSetsWon,
        round: this.currentRound,
        won: false,
        busted: this.currentPlayer.busted,
        // Add startingPlayer field based on player's startedLeg flag
        startingPlayer: this.currentPlayer.startedLeg || false,
        throws: {
          throw1: this.currentPlayer.keyServerThrow1,
          throw1Text: this.currentPlayer.keyServerThrow1Text,
          throw1busted: this.currentPlayer.busted,
          throw2: this.currentPlayer.keyServerThrow2,
          throw2Text: this.currentPlayer.keyServerThrow2Text,
          throw2busted: this.currentPlayer.busted,
          throw3: this.currentPlayer.keyServerThrow3,
          throw3Text: this.currentPlayer.keyServerThrow3Text,
          throw3busted: this.currentPlayer.busted,
          winner: false,
        },

        // throw1: this.throwList[this.throwList.length - 1],
        // throw1Text: this.throwListText[this.throwListText.length - 1],
        // throw1busted: this.currentPlayer.busted,
        // throw2: null,
        // throw2Text: "",
        // throw2busted: this.currentPlayer.busted,
        // throw3: null,
        // throw3Text: "",
        // throw3busted: this.currentPlayer.busted,
        // winner: false,
      };
      this.currentPlayer.playerCard.push(newCard);
    } else {
      // console.log("-> UPDATING Card for Player", this.currentPlayer.name);
      // Update the existing card with new throw

      const currentCard =
        this.currentPlayer.playerCard[this.currentPlayer.playerCard.length - 1];
      if (currentCard) {
        currentCard.score = this.currentPlayer.score;
        currentCard.roundSum = this.currentPlayer.roundPoints;
        currentCard.numThrows = this.currentPlayer.throws;
        currentCard.busted = this.currentPlayer.busted;

        if (currentCard.score <= 170) {
          currentCard.checkoutPossible = true;
        } else {
          currentCard.checkoutPossible = false;
        }

        currentCard.legAverage = this.currentPlayer.legAverage;
        currentCard.gameAverage = this.currentPlayer.gameAverage;
        currentCard.successfulCheckouts =
          this.currentPlayer.successfulCheckouts;
        currentCard.checkoutQuote = this.currentPlayer.checkoutQuote;
        currentCard.checkoutOpportunities =
          this.currentPlayer.checkoutOpportunities;
        currentCard.legsWon = this.currentPlayer.numberOfLegsWon;
        currentCard.setsWon = this.currentPlayer.numberOfSetsWon;
        currentCard.round = this.currentRound;
        currentCard.won = false;
        currentCard.busted = this.currentPlayer.busted;

        currentCard.throws.throw1 = this.currentPlayer.keyServerThrow1;
        currentCard.throws.throw1Text = this.currentPlayer.keyServerThrow1Text;
        currentCard.throws.throw1busted =
          this.currentPlayer.keyServerThrow1busted;

        currentCard.throws.throw2 = this.currentPlayer.keyServerThrow2;
        currentCard.throws.throw2Text = this.currentPlayer.keyServerThrow2Text;
        currentCard.throws.throw2busted =
          this.currentPlayer.keyServerThrow2busted;

        currentCard.throws.throw3 = this.currentPlayer.keyServerThrow3;
        currentCard.throws.throw3Text = this.currentPlayer.keyServerThrow3Text;
        currentCard.throws.throw3busted =
          this.currentPlayer.keyServerThrow3busted;
      }

      // console.log("-> Player card", this.currentPlayer.playerCard);
      // console.log(gameData);
    }
  }

  updateKeyserverDisplay() {
    debouncedDisplayGameDataOnKeyserver();
  }

  /** Match actual fields in any order. For example, D10 does not count as S20. */
  signatureVisit() {
    if (this.throwListText.length !== 3) return null;
    switch ([...this.throwListText].map(String).sort().join(",")) {
      case "1,20,5": return "classic";
      case "20,D20,T20": return "shanghai";
      case "D16,D25,D25": return "champagne";
      case "D25,T20,T20": return "big_fish";
      default: return null;
    }
  }

  /** Announce a regular completed visit using the same classification saved for statistics. */
  checkForCoolMessages(signature) {
    if (this.currentPlayer.throws === 3) {
      if (signature) {
        const messages = { classic: this.messageKlassiker, shanghai: this.messageShanghai,
          champagne: this.messageChampagne, big_fish: this.messageBigFish };
        this.coolMessage = this.currentPlayer.name + messages[signature];
        showStatus(this.coolMessage);
        playEventSound(signature === "classic" ? "classical" : signature);
        return;
      }

      // 180
      if (this.currentPlayer.roundPoints === 180) {
        this.coolMessage = this.currentPlayer.name + this.message180;
        showStatus(this.coolMessage);
        playEventSound("score_180");
        return;
      }

      // 140
      if (this.currentPlayer.roundPoints === 140) {
        this.coolMessage = this.currentPlayer.name + this.message140;
        showStatus(this.coolMessage);
        playEventSound("score_140");
        return;
      }

      // 100+
      if (this.currentPlayer.roundPoints >= 100) {
        this.coolMessage = this.currentPlayer.name + this.message100;
        showStatus(this.coolMessage);
        playEventSound("score_100plus");
        return;
      }
    }
  }
  //Statistics

  calculateAverages(currentPlayer) {
    // Store previous averages before calculating new ones
    const previousAverages = this.previousAverages.get(currentPlayer.id) || {
      legAverage: currentPlayer.legAverage,
      gameAverage: currentPlayer.gameAverage,
      setAverage: currentPlayer.setAverage, // Add set average to previous averages
    };

    // Calculate new averages
    if (currentPlayer.legThrows > 0) {
      currentPlayer.legAverage =
        (currentPlayer.totalLegPoints / currentPlayer.legThrows) * 3;
    } else {
      currentPlayer.legAverage = 0;
    }

    // Calculate set average (new)
    if (currentPlayer.setThrows > 0) {
      currentPlayer.setAverage =
        (currentPlayer.totalSetPoints / currentPlayer.setThrows) * 3;
    } else {
      currentPlayer.setAverage = 0;
    }

    if (currentPlayer.gameThrows > 0) {
      currentPlayer.gameAverage =
        (currentPlayer.totalGamePoints / currentPlayer.gameThrows) * 3;
      currentPlayer.playerStats.currentGameAverage = currentPlayer.gameAverage;
    } else {
      currentPlayer.gameAverage = 0;
      currentPlayer.playerStats.currentGameAverage = 0;
    }

    // Calculate trends
    currentPlayer.legAverageTrend =
      currentPlayer.legAverage > previousAverages.legAverage
        ? "up"
        : currentPlayer.legAverage < previousAverages.legAverage
        ? "down"
        : "";
    currentPlayer.gameAverageTrend =
      currentPlayer.gameAverage > previousAverages.gameAverage
        ? "up"
        : currentPlayer.gameAverage < previousAverages.gameAverage
        ? "down"
        : "";

    // Store new averages for next comparison
    this.previousAverages.set(currentPlayer.id, {
      legAverage: currentPlayer.legAverage,
      gameAverage: currentPlayer.gameAverage,
    });
  }

  checkBust(potentialScore, failedDart) {
    // handleBust advances to the next player. Keep the thrower's name before
    // that happens so the live display does not attribute the bust to them.
    const playerName = this.currentPlayer.name;

    // Check for double-out requirement
    if (this.checkoutRule === "Double") {
      // If score would be 1, it's a bust (no possible double-out)
      if (potentialScore === 1) {
        this.handleBust(failedDart);
        showStatus(
          playerName + " must check out with a double! Can't finish with 1!",
          "{player} must check out with a double! Can't finish with 1!",
          { player: playerName }
        );
        return true;
      }
      // If score would be 0 but not with a double, it's a bust
      if (potentialScore === 0 && this.currentMultiplier !== 2) {
        this.handleBust(failedDart);
        showStatus(playerName + " must check out with a double!", "{player} must check out with a double!", { player: playerName });
        return true;
      }
    }
    // Regular bust check: score < 0, or score === 1 when checkout is not straight
    if (
      potentialScore < 0 ||
      (potentialScore === 1 && this.checkoutRule !== "Straight")
    ) {
      this.handleBust(failedDart);
      showStatus(playerName + " busted!", "{player} busted!", { player: playerName });
      return true;
    }
    return false;
  }

  handleBust(failedDart) {
    // Find the score at the start of the turn
    const scoreAtStartOfTurn = this.findScoreAtStartOfTurn();
    const player = this.currentPlayer;

    // A busted turn counts as three darts without points: take the points of the darts before the bust out of the
    // totals again and add the busting dart and the darts that are not thrown any more
    const turnPoints = player.roundPoints;
    const missingDarts = Math.max(0, 3 - player.throws);
    player.totalLegPoints = (player.totalLegPoints || 0) - turnPoints;
    player.totalSetPoints = (player.totalSetPoints || 0) - turnPoints;
    player.totalGamePoints = (player.totalGamePoints || 0) - turnPoints;
    player.playerStats.currentTotalGamePoints -= turnPoints;
    player.legThrows += missingDarts;
    player.setThrows += missingDarts;
    player.gameThrows += missingDarts;
    player.playerStats.currentGameThrows += missingDarts;
    if (player.throws > 0 && player.highestBeforeTurn !== undefined) {
      player.highestTotal = player.highestBeforeTurn;
      player.playerStats.currentHighestTotal = player.currentHighestBeforeTurn;
    }
    this.calculateAverages(player);

    // Reset the player's state
    this.currentPlayer.busted = true;
    this.currentPlayer.score = scoreAtStartOfTurn;
    this.currentPlayer.roundPoints = 0;

    window.DartScoratorCommentary?.record(this, "turn_completed", {
      score: 0, bust: true,
      darts: failedDart === undefined ? [...this.throwListText] : [...this.throwListText, failedDart],
    });

    // Mark all throws in this round as busted for display
    this.currentPlayer.keyServerThrow1busted = true;
    this.currentPlayer.keyServerThrow2busted = true;
    this.currentPlayer.keyServerThrow3busted = true;
    this.currentPlayer.playerCard.throw1busted = true;
    this.currentPlayer.playerCard.throw2busted = true;
    this.currentPlayer.playerCard.throw3busted = true;

    // Play bust sound
    playEventSound("bust", player.name);

    // Reset throws
    this.throwList = [];
    this.throwListText = [];
    this.currentPlayer.throws = 0;

    // Add the busted round to player card
    this.updatePlayerCardAfterThrow();

    // Move to next player
    this.nextPlayer();

    // Update display
    // this.updateKeyserverDisplay();
    //updatePlayerCards();
    this.createSnapshot();
  }

  findScoreAtStartOfTurn() {
    // If this is the first throw, we can just return the current score
    if (this.currentPlayer.throws === 1) {
      return this.currentPlayer.score + (this.throwList[0] || 0);
    }

    // For subsequent throws, sum up all throws in this round
    const throwSum = this.throwList.reduce((sum, throw_) => sum + throw_, 0);
    return this.currentPlayer.score + throwSum;
  }

  // Who throws first in the next leg or set. Legs: the player after the one who started this leg. A new set: the player after
  // the one who started the previous set (PDC rule: the first thrower of a set alternates), then the legs of the set rotate
  // again. Both come from the startedLeg / startedSet flags (part of the undo/redo snapshots and of a resumed game) instead of a
  // separate counter, so undo/redo and new games cannot shift the rotation.
  nextPlayerLegSet(forNewSet = false) {
    const playerCount = this.players.length;
    const flag = forNewSet ? "startedSet" : "startedLeg";
    let lastStarter = this.players.findIndex((player) => player[flag]);
    if (lastStarter < 0) lastStarter = Math.max(0, this.players.findIndex((player) => player.startedLeg));

    this.startingPlayer = (lastStarter + 1) % playerCount;
    console.log("---> Next starting player:", this.startingPlayer);

    this.currentPlayer = this.players[this.startingPlayer];
    this.currentPlayerIndex = this.startingPlayer;
  }

  nextPlayer() {
    // Store current throws before resetting

    this.previousThrows[this.currentPlayerIndex] = {
      throwList: [...this.throwList],
      throwListText: [...this.throwListText],
      roundPoints: this.currentPlayer.roundPoints,
      busted: this.currentPlayer.busted,
    };

    this.currentPlayerIndex =
      (this.currentPlayerIndex + 1) % this.players.length;
    // a round is over when the turn is back at the player who started the leg
    if (this.players[this.currentPlayerIndex].startedLeg) {
      this.currentRound++;
    }

    this.currentPlayer = this.players[this.currentPlayerIndex];

    //console.log("####### Next player:", this.currentPlayer.name);

    this.currentPlayer.throws = 0;
    this.currentPlayer.roundThrows = 0;
    this.currentPlayer.roundPoints = 0;
    this.currentPlayer.busted = false;
    this.throwList = [];
    this.throwListText = [];

    this.currentPlayer.keyServerThrow2 = "";
    this.currentPlayer.keyServerThrow2Text = "";
    this.currentPlayer.keyServerThrow2busted = false;
    this.currentPlayer.keyServerThrow3 = "";
    this.currentPlayer.keyServerThrow3Text = "";
    this.currentPlayer.keyServerThrow3busted = false;
    this.currentPlayer.keyServerThrow1 = "";
    this.currentPlayer.keyServerThrow1Text = "";
    this.currentPlayer.keyServerThrow1busted = false;
    this.resetMultiplier();
    // Update display when switching players
    this.updatePlayerCardAfterThrow();
    this.updateKeyserverDisplay();
    updatePlayerCards();
    if (this.players.length > 1) playEventSound("x01_next_player", this.currentPlayer.name);
    window.DartScoratorCommentary?.record(this, "turn_started");
    const { score } = this.currentPlayer;
    if (score > 0 && score <= 180 && this.possibleFinishes(score).length) announceCheckout(score);
  }

  resetPlayersForNewLeg() {
    this.resetMultiplier();
    this.players.forEach((player) => {
      player.score = this.initialScore;
      player.throwList = [];
      player.throwListText = [];
      player.roundPoints = 0;
      player.throws = 0;
      player.legThrows = 0;
      player.totalLegPoints = 0;
      player.busted = false;
      player.checkedIn = false; // Add this line to track check-in status
      player.playerCard = []; // Clear the throw history for new leg

      // Reset throw box states
      player.throwboxState = [];
      player.throwboxCurrentThrow = [];
      player.currentThrows = [];
      player.currentThrowsText = [];
    });

    // Reset the previous throws storage
    this.previousThrows = {};

    // Reset current throw lists
    this.throwList = [];
    this.throwListText = [];
    clearLastDisplayedCards(); // Add this line
  }

  resetPlayersForNewSet() {
    this.resetMultiplier();
    this.players.forEach((player, index) => {
      player.score = this.initialScore;
      player.throwList = [];
      player.throwListText = [];
      player.roundPoints = 0;
      player.throws = 0;
      player.legThrows = 0;
      player.totalLegPoints = 0;
      player.busted = false;
      player.numberOfLegsWon = 0; // Reset legs won for new set
      player.checkedIn = false; // Add this line to track check-in status
      player.playerCard = []; // Clear the throw history for new set
      player.highestTotal = 0; // Reset highest total for new set
      player.setThrows = 0; // Reset set throws
      player.totalSetPoints = 0; // Reset set points
      player.setAverage = 0; // Reset set average

      // Reset set throw statistics
      this.setThrowStats[index] = Array(26)
        .fill(0)
        .map(() => Array(3).fill(0));
    });
    clearLastDisplayedCards(); // Add this line
  }

  checkLegWin() {
    if (this.currentPlayer.score === 0) {
      console.log("Legs required", this.numLegs);
      this.handleLegWin();
      return true;
    }
    return false;
  }

  checkSetWin() {
    let legsNeededToWin;
    console.log("Game Format:", this.gameFormat);
    if (this.gameFormat === "First to") {
      legsNeededToWin = this.numLegs;
      console.log("Legs needed First to:", legsNeededToWin);
    } else {
      // Best of format - need majority of legs
      legsNeededToWin = Math.ceil(this.numLegs / 2);
      console.log("Legs needed Best of:", legsNeededToWin);
    }

    console.log(
      `Legs needed: ${legsNeededToWin}, Player has: ${this.currentPlayer.numberOfLegsWon}`
    );

    if (this.currentPlayer.numberOfLegsWon >= legsNeededToWin) {
      return true;
    }
    return false;
  }

  checkGameWin() {
    let setsNeededToWin;

    if (this.gameFormat === "First to") {
      setsNeededToWin = this.numSets;
    } else {
      // Best of format - need majority of sets
      setsNeededToWin = Math.ceil(this.numSets / 2);
    }

    console.log(
      `Sets needed: ${setsNeededToWin}, Player has: ${this.currentPlayer.numberOfSetsWon}`
    );

    if (this.currentPlayer.numberOfSetsWon >= setsNeededToWin) {
      return true;
    }
    return false;
  }

  handleLegWin() {
    // from here on no dart is accepted until the popup is closed (js/GameData.js handleThrow)
    this.pendingWin = "leg";
    this.pendingWinnerIndex = this.currentPlayerIndex;
    this.currentPlayer.numberOfLegsWon++;
    this.currentPlayer.playerStats.currentNumberOfLegsWon++;
    this.currentPlayer.playerStats.currentNumberOfLegsPlayed++;

    // Update all other players allTimeLegsPlayed and allTimeLegsLost
    this.players.forEach((player) => {
      if (player !== this.currentPlayer) {
        player.playerStats.currentNumberOfLegsPlayed++;
        player.playerStats.currentNumberOfLegsLost++;
      }
    });

    window.DartScoratorCommentary?.record(this, "leg_won", {
      score: this.currentPlayer.roundPoints, darts: [...this.throwListText],
    });
    this.currentPlayer.successfulCheckouts++;
    this.currentPlayer.playerStats.currentSuccessfulCheckouts++;
    this.updateCheckoutQuote();
    //this.addPlayerCard();
    this.updatePlayerCardAfterThrow();
    console.log("Legs required", this.numLegs);

    // Show the result of the leg (js/resultView.js); a won set is handled by handleSetWin
    if (this.checkSetWin()) {
      console.log("Set win detected!");
      this.handleSetWin();
      return;
    }

    this.pendingResult = DartScoratorResult.build(this, "leg");
    DartScoratorResult.render(this.pendingResult);

    let message = `${this.currentPlayer.name} won the leg!`;
    showStatus(message, "{player} won the leg!", { player: this.currentPlayer.name });
    console.log(message);
    playEventSound("leg_win", this.currentPlayer.name);

    // Ensure next leg starts with the next player
    this.resetMultiplier();

    this.createSnapshot();
    updatePlayerCards();
    this.nextPlayerLegSet();
  }

  handleSetWin() {
    this.pendingWin = "set";
    this.pendingWinnerIndex = this.currentPlayerIndex;
    this.currentPlayer.numberOfSetsWon++;
    this.currentPlayer.playerStats.currentNumberOfSetsWon++;
    window.DartScoratorCommentary?.record(this, "set_won");
    this.currentPlayer.playerStats.currentNumberOfSetsPlayed++;

    // Update all other players allTimeSetsPlayed and allTimeSetsLost
    this.players.forEach((player) => {
      if (player !== this.currentPlayer) {
        player.playerStats.currentNumberOfSetsPlayed++;
        player.playerStats.currentNumberOfSetsLost++;
      }
    });

    // Check for game win first
    if (this.checkGameWin()) {
      this.handleGameWin();
      console.log("Game win detected!");
      return;
    }

    // Show the result of the set (js/resultView.js), taken before the players are reset for the next set
    this.pendingResult = DartScoratorResult.build(this, "set");
    DartScoratorResult.render(this.pendingResult);

    let message = `${this.currentPlayer.name} won the set!`;
    showStatus(message, "{player} won the set!", { player: this.currentPlayer.name });
    console.log(message);

    // Reset for new set
    this.currentSet++;
    this.currentLeg = 1;
    this.currentRound = 1;
    this.resetPlayersForNewSet();
    this.resetMultiplier();
    playEventSound("set_win", this.currentPlayer.name);

    this.createSnapshot();
    this.nextPlayerLegSet(true);
    updatePlayerCards();
  }

  /** Apply provisional X01 totals to the undoable state. Career stats wait for confirmation. */
  handleGameWin() {
    this.pendingWin = "game";
    this.pendingWinnerIndex = this.currentPlayerIndex;
    const format = this.gameFormat === "First to" ? "First to" : "Best of";
    let message = `Game Over! ${this.currentPlayer.name} wins ${format} ${this.numSets} sets!`;
    showStatus(message);
    this.statusMessage = message;
    console.log(message);
    playEventSound("game_win", this.currentPlayer.name);

    this.currentPlayer.numberOfGamesWon++;
    this.currentPlayer.playerStats.currentNumberOfGamesWon++;
    this.currentPlayer.playerStats.currentNumberOfGamesPlayed++;

    this.gameEndDateTime = new Date().toISOString();
    this.gameDuration = Math.floor(
      (new Date(this.gameEndDateTime) - new Date(this.gameStartDateTime)) / 1000
    );

    // Update gameWonAgainst and gameLostAgainst for each player
    this.players.forEach((player) => {
      if (player === this.currentPlayer) {
        // For the winner, store all the opponents' names
        player.playerStats.currentGameWonAgainst = this.players
          .filter((p) => p !== this.currentPlayer)
          .map((p) => p.name);
      } else {
        // For losers, add the winner's name (you can push multiple winners if needed)
        if (!player.playerStats.currentGameLostAgainst) {
          player.playerStats.currentGameLostAgainst = [];
        }
        player.playerStats.currentGameLostAgainst.push(this.currentPlayer.name);
      }
    });

    // Update all other players allTimeGamesPlayed and allTimeGamesLost
    this.players.forEach((player) => {
      if (player !== this.currentPlayer) {
        player.playerStats.currentNumberOfGamesPlayed++;
        player.playerStats.currentNumberOfGamesLost++;
      }
    });

    this.resetMultiplier();
    this.reviewGameWin();
  }

  /** Keep the winning action in the regular checkpoint until the player accepts the result. */
  reviewGameWin() {
    this.finishChoice = null;
    this.pendingResult = window.DartScoratorResult.build(this, "game");
    this.createSnapshot();
    updatePlayerCards();
    window.DartScoratorResult.render(this.pendingResult);
  }

  /** Choosing a destination is reversible and never counts as a throw or a confirmation. */
  chooseFinish(key) {
    if (this.pendingWin !== "game" || this.gameFinished || window.DartScoratorMatchMode?.active ||
        !["1", "2"].includes(key)) return;
    this.finishChoice = key;
    window.DartScoratorResult.selection(key);
    if (typeof pushLiveState === "function") pushLiveState();
  }

  /** Lock before awaiting the existing durable finish queue. A failed request may already have
   * reached the server, so retry the same game ID without reopening Undo or counting totals twice. */
  async confirmFinish() {
    const match = window.DartScoratorMatchMode;
    if (this.pendingWin !== "game" || this.savingFinish || match?.blocked ||
        window.DartScoratorGameEnded || (!match?.active && !this.finishChoice)) return;
    const id = this.gameId;
    this.savingFinish = true;
    this.gameFinished = true;
    const result = window.DartScoratorResult;
    result.setSave("saving");
    // Tournament checkpoints close atomically with advancement. Ordinary games use the retry queue.
    if (!match?.active) window.DartScoratorActiveGame?.clear();
    if (typeof pushLiveState === "function") pushLiveState();
    let saved = false;
    try {
      saved = await finishGameOnServer();
    } catch (error) {
      console.error("Could not save result", error);
    }
    if (this.gameId !== id || match?.blocked || window.DartScoratorGameEnded) return;
    if (!saved) {
      this.savingFinish = false;
      result.setSave("retry");
      if (typeof pushLiveState === "function") pushLiveState();
      return;
    }
    if (!this.isRoyale && !this.isCricket && !this.isConnectFour && !this.isAroundWorld) updatePlayersAllTimeStats();
    if (this.emailSummary && !this.isRoyale && !this.isConnectFour) await sendGameStatEmail(id);
    if (this.gameId !== id || match?.blocked || window.DartScoratorGameEnded) return;
    if (match?.active) {
      window.DartScoratorActiveGame?.clear();
      return match.leave();
    }
    if (this.finishChoice === "2") {
      window.location.replace("index.html");
      return;
    }
    window.DartScoratorActiveGameSync?.beginNew();
    startNewGame();
  }

  // Multiplier

  setMultiplier(multiplier) {
    this.currentMultiplier = multiplier;
    this.updateMultiplierButtons();
    if (typeof pushLiveState === "function") pushLiveState(); // phone keypad shows x2 / x3
  }

  resetMultiplier() {
    this.currentMultiplier = 1;
    this.updateMultiplierButtons();
    if (typeof pushLiveState === "function") pushLiveState();
  }

  updateMultiplierButtons() {
    const doubleBtn = document.querySelector("#doubleButton");
    const tripleBtn = document.querySelector("#tripleButton");

    doubleBtn.classList.toggle("active", this.currentMultiplier === 2);
    tripleBtn.classList.toggle("active", this.currentMultiplier === 3);
  }

  // Snapshots - Undo/Redo

  createSnapshot() {
    try {
      const state = this.getCurrentState();
      if (this.learningVisit) state.learningVisit = this.learningVisit;
      this.learningVisit = null;
      const snapshot = JSON.stringify(state);
      this.snapshots = this.snapshots.slice(0, this.currentSnapshotIndex + 1);
      this.snapshots.push(snapshot);
      this.currentSnapshotIndex++;
      if (typeof window !== "undefined" && window.DartScoratorActiveGame) {
        window.DartScoratorActiveGame.save(this);
      }
    } catch (error) {
      console.error("Failed to create snapshot:", error);
    }
  }

  getCurrentState() {
    return {
      players: this.players,
      currentPlayerIndex: this.currentPlayerIndex,
      throwList: this.throwList,
      throwListText: this.throwListText,
      currentRound: this.currentRound,
      currentLeg: this.currentLeg,
      currentSet: this.currentSet,
      checkinRule: this.checkinRule,
      checkoutRule: this.checkoutRule,
      gameFinished: this.gameFinished,
      gameEndDateTime: this.gameEndDateTime,
      gameDuration: this.gameDuration,
      pendingWin: this.pendingWin,
      pendingWinnerIndex: this.pendingWinnerIndex,
      pendingResult: this.pendingResult,
      // the throw statistics belong to the state: an undone dart must not stay in them
      throwStats: this.throwStats,
      setThrowStats: this.setThrowStats,
      // Removed throwHistory and throwHistoryIndex as they are unused
    };
  }

  undo() {
    // the bull-off is not a throw: Undo takes back the last choice of a player
    if (this.startOrder && window.DartScoratorBullOff) {
      window.DartScoratorBullOff.undo(this);
      return;
    }
    // A confirmed result may already be on the server, even if its acknowledgement was lost.
    if (this.gameFinished) {
      showStatus("The game is over and saved - start a new game");
      return;
    }
    console.log("Undo:", this.currentSnapshotIndex);
    this.undoActive = true;
    console.log(gameData);

    if (this.currentSnapshotIndex > 0) {
      if (this.pendingWin === "game" && typeof clearGameAudio === "function") clearGameAudio();
      window.DartScoratorVisits?.restore(this.snapshots[this.currentSnapshotIndex], true);
      this.currentSnapshotIndex--;
      this.restoreState(this.snapshots[this.currentSnapshotIndex]);
      window.DartScoratorCommentary?.restore(this);
      updatePlayerCards();
      this.syncWinnerModal();
    }
    blinkButton(27, 500, 255, 255, 255, true);
    blinkButton(28, 500, 255, 255, 255, true);
    console.log(gameData.players);
  }

  redo() {
    if (this.gameFinished || this.startOrder) return;
    if (this.currentSnapshotIndex < this.snapshots.length - 1) {
      this.currentSnapshotIndex++;
      window.DartScoratorVisits?.restore(this.snapshots[this.currentSnapshotIndex], false);
      this.restoreState(this.snapshots[this.currentSnapshotIndex]);
      window.DartScoratorCommentary?.restore(this);
      updatePlayerCards(); // Update the view after state restoration
      this.syncWinnerModal();
    }
  }

  // Closes the result view of a won leg / set / game
  hideWinnerModals() {
    DartScoratorResult.hide();
  }

  /** Resume the result before accepting any more darts. Always require a fresh selection. */
  syncWinnerModal() {
    if (this.pendingWin && this.pendingResult) window.DartScoratorResult.render(this.pendingResult);
    else window.DartScoratorResult.hide();
  }

  restoreState(snapshot) {
    const state = JSON.parse(snapshot);
    this.players = state.players;
    this.currentPlayerIndex = state.currentPlayerIndex;
    this.throwList = state.throwList || [];
    this.throwListText = state.throwListText || [];
    this.currentRound = state.currentRound;
    this.currentLeg = state.currentLeg;
    this.currentSet = state.currentSet;
    this.checkinRule = state.checkinRule;
    this.checkoutRule = state.checkoutRule;
    this.gameFinished = state.gameFinished || false;
    this.gameEndDateTime = state.gameEndDateTime || null;
    this.gameDuration = state.gameDuration || 0;
    this.finishChoice = null;
    this.pendingWin = state.pendingWin || null;
    this.pendingWinnerIndex = state.pendingWinnerIndex ?? null;
    this.pendingResult = state.pendingResult || null;
    if (state.throwStats) this.throwStats = state.throwStats;
    if (state.setThrowStats) this.setThrowStats = state.setThrowStats;

    // Ensure current player is properly set
    if (this.players.length > 0) {
      this.currentPlayer = this.players[this.currentPlayerIndex];
    }
    if (typeof window !== "undefined" && window.DartScoratorActiveGame) {
      window.DartScoratorActiveGame.save(this);
    }
  }

  updateCheckoutQuote() {
    if (!this.currentPlayer) {
      console.warn("No current player set for checkout calculation");
      return [];
    }
    if (this.currentPlayer.checkoutOpportunities > 0) {
      this.currentPlayer.checkoutQuote = Number(
        (
          (this.currentPlayer.successfulCheckouts /
            this.currentPlayer.checkoutOpportunities) *
          100
        ).toFixed(2)
      );

      this.currentPlayer.playerStats.currentCheckoutQuote =
        this.currentPlayer.checkoutQuote;
    }
  }

  // A dart is thrown from this score: counts as an attempt to check out when this dart can finish the leg (PDC: checkout % =
  // checkouts / darts thrown at a double; for straight out: any dart that can bring the score to zero)
  calculateCheckout(score) {
    // Validate player first
    if (!this.currentPlayer) {
      console.warn("No current player set for checkout calculation");
      return [];
    }

    if (window.DartFinishes.isDartAtFinish(score, this.checkoutRule)) {
      // Initialize properties if undefined
      if (typeof this.currentPlayer.checkoutOpportunities === "undefined") {
        this.currentPlayer.checkoutOpportunities = 0;
        this.currentPlayer.playerStats.currentCheckoutOpportunities = 0;
      }
      if (typeof this.currentPlayer.successfulCheckouts === "undefined") {
        this.currentPlayer.successfulCheckouts = 0;
        this.currentPlayer.playerStats.currentSuccessfulCheckouts = 0;
      }

      this.currentPlayer.checkoutOpportunities += 1;
      this.currentPlayer.checkoutQuote = Number(
        (
          (this.currentPlayer.successfulCheckouts /
            this.currentPlayer.checkoutOpportunities) *
          100
        ).toFixed(2)
      );
      this.currentPlayer.playerStats.currentCheckoutOpportunities =
        this.currentPlayer.checkoutOpportunities;
      this.currentPlayer.playerStats.currentCheckoutQuote =
        this.currentPlayer.checkoutQuote;
    }
    return this.possibleFinishes(score, 3 - (this.currentPlayer.throws || 0));
  }

  // The route to finish the leg from this score with the darts that are left, as ["T20,T20,Bull"]; [] when there is none
  // (the score is too high or too low for the darts that are left, or no finish exists)
  possibleFinishes(score, dartsLeft = 3) {
    const route = window.DartFinishes.route(score, dartsLeft, this.checkoutRule);
    return route.length > 0 ? [route.join(",")] : [];
  }

  // The proposal for a player: the current player has fewer darts left in his turn, everybody else three
  finishesFor(player, score = player.score) {
    const dartsLeft = player === this.currentPlayer ? 3 - (player.throws || 0) : 3;
    return this.possibleFinishes(score || 0, dartsLeft);
  }

  // The fewest darts in which a leg can be won: no dart scores more than 60 (T20), so 301 takes 6 darts (5 x 60 = 300 is one
  // point short), 501 takes 9 and 701 takes 12. 0 for the games that are not a countdown from 301, 501 or 701.
  perfectLegDarts() {
    const start = Number(this.initialScore);
    return [301, 501, 701].includes(start) ? Math.ceil(start / 60) : 0;
  }

  // The player can still win the leg in the fewest possible darts (straight in, double out): shown as a badge on the card
  perfectLegOn(player) {
    const minimum = this.perfectLegDarts();
    const darts = player.legThrows;
    return minimum > 0 && this.checkinRule === "Straight" && this.checkoutRule === "Double"
      && !this.pendingWin && !this.gameFinished && !player.busted && darts > 0 && darts < minimum
      && window.DartFinishes.canFinish(player.score, minimum - darts, this.checkoutRule);
  }

  // Kept under its old name: the nine-darter is the perfect leg of 501
  nineDarterOn(player) {
    return this.perfectLegOn(player);
  }

  // A new game with the same players: the next player in the list throws first (the one after the starter of the finished game)
  nextGameStarter() {
    const count = this.players.length;
    if (count === 0) return 0;
    const previous = Number.isInteger(this.gameStarter) ? this.gameStarter : 0;
    return (previous + 1) % count;
  }

  /** Start a separate history entry with the same settings, rotating the first throw. */
  resetGame() {
    // Reset game state variables
    console.log("Resetting game state...");
    const starter = this.nextGameStarter();
    this.gameStarter = starter;
    this.currentRound = 1;
    this.currentLeg = 1;
    this.currentSet = 1;
    this.gameFinished = false;
    this.savingFinish = false;
    this.finishChoice = null;
    this.pendingWin = null;
    this.pendingWinnerIndex = null;
    this.pendingResult = null;
    this.currentPlayerIndex = starter;
    this.startingPlayer = starter;
    this.currentPlayer = this.players[starter];
    this.players.forEach((player, index) => {
      player.startedLeg = index === starter;
      player.startedSet = index === starter;
    });
    this.throwList = [];
    this.throwListText = [];
    this.previousThrows = {};

    // Reset snapshot history
    this.snapshots = [];
    this.currentSnapshotIndex = -1;

    // Get new gameID
    // Create gameId with hash of current date and time
    const hash = new Date().getTime().toString(36);
    this.gameId = hash;
    this.gameStartDateTime = new Date().toISOString();
    this.gameEndDateTime = null;
    this.gameDuration = 0;
    console.log("New Game ID:", this.gameId);

    // Reset players
    this.players.forEach((player, index) => {
      // The finish payload reads both the winner flag and the nested per-game statistics.
      player.playerStats = { ...player.playerStats, ...this.newGameStats(player) };
      player.numberOfGamesWon = 0;
      player.numberOf60plus = 0;
      player.roundThrows = 0;
      player.score = this.initialScore;
      player.throwList = [];
      player.throwListText = [];
      player.roundPoints = 0;
      player.throws = 0;
      player.legThrows = 0;
      player.gameThrows = 0;
      player.totalLegPoints = 0;
      player.totalGamePoints = 0;
      player.busted = false;
      player.checkedIn = false;
      player.playerCard = [];
      player.throwboxState = [];
      player.throwboxCurrentThrow = [];
      player.currentThrows = [];
      player.currentThrowsText = [];
      player.highestTotal = 0; // Reset highest total for new game
      // Reset statistics
      player.legAverage = 0;
      player.gameAverage = 0;
      player.checkoutPossible = 0;
      player.checkoutOpportunities = 0;
      player.checkoutQuote = 0;
      player.successfulCheckouts = 0;
      player.numberOf180s = 0;
      player.numberOf140s = 0;
      player.numberOf100plus = 0;
      player.numberOfLegsWon = 0;
      player.numberOfSetsWon = 0;

      player.setThrows = 0;
      player.totalSetPoints = 0;
      player.setAverage = 0;

      // Reset throw statistics
      this.throwStats[index] = Array(26)
        .fill(0)
        .map(() => Array(3).fill(0));
      this.setThrowStats[index] = Array(26)
        .fill(0)
        .map(() => Array(3).fill(0));
    });
    clearLastDisplayedCards(); // Add this line
    this.recordGameState = true;
  }

  // Add method to get stats for a specific number
  getThrowStats(playerIndex, number) {
    if (
      !this.throwStats[playerIndex] ||
      !this.throwStats[playerIndex][number]
    ) {
      return { single: 0, double: 0, triple: 0 };
    }
    return {
      single: this.throwStats[playerIndex][number][0],
      double: this.throwStats[playerIndex][number][1],
      triple: this.throwStats[playerIndex][number][2],
    };
  }
}

// Add this function to handle starting new leg
function startNewLeg() {
  if (gameData.startNextLeg) return gameData.startNextLeg(); // Connect Four (js/connectFourGame.js)
  gameData.hideWinnerModals();
  gameData.pendingWin = null;
  gameData.pendingWinnerIndex = null;
  gameData.pendingResult = null;
  // after undo / redo the state still has the winner as current player: the starter is derived from the flags again
  gameData.nextPlayerLegSet();
  gameData.resetPlayersForNewLeg();
  // Set all players' startedLeg flag to false then mark the current player.
  gameData.players.forEach((player) => (player.startedLeg = false));
  gameData.players[gameData.currentPlayerIndex].startedLeg = true;
  gameData.currentLeg++;
  gameData.currentRound = 1;
  gameData.throwList = [];
  gameData.throwListText = [];
  gameData.createSnapshot(); // Undo goes back to the popup of the won leg, not into the leg
  updatePlayerCards();
}

// Add this function to handle starting new leg
function startNewSet() {
  if (gameData.startNextSet) return gameData.startNextSet(); // Connect Four (js/connectFourGame.js)
  gameData.hideWinnerModals();
  gameData.pendingWin = null;
  gameData.pendingWinnerIndex = null;
  gameData.pendingResult = null;
  // the first thrower of a set alternates (PDC): the player after the one who started the previous set
  gameData.nextPlayerLegSet(true);
  gameData.resetPlayersForNewLeg();
  gameData.players.forEach((player) => {
    player.startedLeg = false;
    player.startedSet = false;
  });
  gameData.players[gameData.currentPlayerIndex].startedLeg = true;
  gameData.players[gameData.currentPlayerIndex].startedSet = true;

  gameData.currentLeg = 1;
  gameData.currentRound = 1;
  // currentSet was raised when the set was won (handleSetWin)
  gameData.throwList = [];
  gameData.throwListText = [];
  gameData.createSnapshot(); // Undo goes back to the popup of the won set
  updatePlayerCards();
}

function startNewGame() {
  // a match of a tournament is over after its game: back to the board page
  if (window.DartScoratorMatchMode && window.DartScoratorMatchMode.active) {
    window.DartScoratorMatchMode.leave();
    return;
  }
  gameData.hideWinnerModals();
  gameData.resetGame();
  gameData.createSnapshot(); // Create initial snapshot for new game
  updatePlayerCards();
  showStatus("New game started!"); // Show status message for new game
  welcomeKeyserver();
  // with a bull-off the new game is announced when the order is chosen
  if (!window.DartScoratorBullOff?.begin(gameData)) announceGameStart();
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = GameData;
} else {
  window.GameData = GameData;
}
