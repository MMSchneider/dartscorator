currentGameId = null;
class GameData {
  constructor() {
    // Game Settings
    this.gameVersion = "1.1.0"; // Initialize gameVersion
    // The keypad bridge runs on the same device as the web server
    this.websocketServerFallBack = `ws://${window.location.hostname || "dartscorator.local"}:8080`;
    this.websocketServer = "ws://localhost:8080";
    this.checkinRule = "Straight"; // Initialize checkinRule
    this.checkoutRule = "Straight"; // Initialize checkoutRule
    this.gameType = "501"; // Initialize gameType (501, 301, 701) or Cricket
    this.gameFormat = "First to"; // First to, Best of
    this.numSets = 1; // Initialize numSets
    this.numLegs = 1; // Initialize numLegs
    this.speechLanguage = "English";
    this.emailSummary = false; // send the statistics e-mail after the game (game setting, off by default)
    this.speechType = "WAV";
    this.modelPath = "/var/www/html/models/";
    this.wavPath = "/var/www/html/audio/";
    this.model = this.modelPath + "en_US-hfc_female-medium.onnx";
    this.playerCardsTemplate = 2;
    this.trainingMode = false; // Set to true when training.html is active

    // Player Settings
    this.players = []; // Initialize players
    this.currentPlayerIndex = 0; // Initialize currentPlayerIndex, stores the current index of the players array
    this.previousPlayerIndex = 0; // Initialize previousPlayerIndex, stores the previous index of the players array (used for undo)
    this.throwList = []; // Capture the throw values
    this.throwListText = []; // Capture the throw text values
    this.numberOfPlayers = 0; // Initialize numberOfPlayers
    this.startingPlayer = 0; // Initialize startingPlayer

    // Game Start Settings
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

    this.gameFinished = false; // Initialize gameFinished
    // "leg" | "set" | "game" while the popup of a won leg / set / game is waiting for OK: no dart is accepted before
    this.pendingWin = null;
    this.pendingWinnerIndex = null;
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
  //m7p4m3zy
  gameInit() {
    this.initialScore = parseInt(this.gameType);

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

        // gamePlayedAgainst: player.playerStats?.gamePlayedAgainst || [],
        // gameWonAgainst: player.playerStats?.gameWonAgainst || [],
        // gameLostAgainst: player.playerStats?.gameLostAgainst || [],

        // throwStats: player.playerStats?.throwStats || [],
        // setThrowStats: player.playerStats?.setThrowStats || [],
        currentGamePlayedAgainst: [],
        currentGameThrows: 0,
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

        //Use global gameStartDateTime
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

    //Add all player names to the gamePlayedAgainst array
    this.players.forEach((player) => {
      this.players.forEach((opponent) => {
        if (player.name !== opponent.name) {
          player.playerStats.currentGamePlayedAgainst.push(opponent.name);
        }
      });
    });

    this.createSnapshot();
    updatePlayerCards(); // Add this line to ensure cards are shown
    if (this.keyserverConnected) welcomeKeyserver();
  }

  // Throw Handling
  handleThrow(value) {
    // Check if any winner modal is visible
    const legModal = document.getElementById("legWinnerModal");
    const setModal = document.getElementById("setWinnerModal");
    const gameModal = document.getElementById("gameWinnerModal");

    // Example usage:
    const stats = gameData.getThrowStats(0, 10); // Get player 0's stats for number 20
    //console.log("Stats: ", stats); // { single: 5, double: 2, triple: 1 }

    //Reset blinking for Undo
    if (this.undoActive) blinkingOff();
    this.undoActive = false;

    if (
      this.pendingWin ||
      legModal.classList.contains("show") ||
      setModal.classList.contains("show") ||
      gameModal.classList.contains("show")
    ) {
      console.log("Cannot throw while winner modal is visible");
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
    const previousScore = this.currentPlayer.score; // Store the score before this throw
    this.calculateCheckout(this.currentPlayer.score);

    // Apply multiplier to throw value
    const multipliedValue = value * this.currentMultiplier;

    // Calculate potential new score
    const potentialNewScore = this.currentPlayer.score - multipliedValue;

    // Every dart that is thrown counts for the throw statistics, a busting dart too
    if (value >= 0 && value <= 25) {
      const multiplierIndex =
        this.currentMultiplier === 1 ? 0 : this.currentMultiplier === 2 ? 1 : 2;
      this.throwStats[this.currentPlayerIndex][value][multiplierIndex] += 1;
      this.setThrowStats[this.currentPlayerIndex][value][multiplierIndex] += 1;
    }

    // Check for bust conditions
    if (this.checkBust(potentialNewScore)) {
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

    const newThrowText =
      this.currentMultiplier === 1
        ? value
        : this.currentMultiplier === 2
        ? `D${value}`
        : `T${value}`;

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

    //console.log("Sending throw: ", this.currentPlayer.throws);
    // Only send the fetch if trainingMode is true
    if (this.trainingMode) {
      fetch("http://localhost:3000/throw", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          throwNumber: this.currentPlayer.throws,
          throwValue: multipliedValue,
          throwText: newThrowText, // Add the text representation
        }),
      }).catch((err) => console.error("Error sending throw:", err));
    }

    // Update player card after each throw
    this.updatePlayerCardAfterThrow();

    // Update keyserver display using player card data
    this.updateKeyserverDisplay();

    // Calculate averages
    this.calculateAverages(this.currentPlayer);

    // Check for win or bust conditions
    if (this.checkLegWin()) return;
    if (this.checkBust(previousScore)) return;

    if (this.currentPlayer.throws === 3) {
      this.checkForCoolMessages(); // Add this line before announce
      announce(this.currentPlayer.roundPoints);
      // this.addPlayerCard();
      this.updatePlayerCardAfterThrow();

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

  checkForCoolMessages() {
    if (this.currentPlayer.throws === 3) {
      const throwList = [...this.throwList]; // Get array of current throws

      // Klassiker (5, 20, 1 in any order)
      if (
        throwList.includes(5) &&
        throwList.includes(20) &&
        throwList.includes(1)
      ) {
        this.coolMessage = this.currentPlayer.name + this.messageKlassiker;
        showStatus(this.coolMessage);
        playEventSound("classical");
        return;
      }

      // Big Fish (T20, T20, Bull)
      if (
        throwList.filter((t) => t === 60).length >= 2 &&
        throwList.includes(50)
      ) {
        this.coolMessage = this.currentPlayer.name + this.messageBigFish;
        showStatus(this.coolMessage);
        playEventSound("big_fish");
        return;
      }

      // Champagne (Bull, Bull, D16)
      if (
        throwList.filter((t) => t === 50).length >= 2 &&
        throwList.includes(32)
      ) {
        this.coolMessage = this.currentPlayer.name + this.messageChampagne;
        showStatus(this.coolMessage);
        playEventSound("champagne");
        return;
      }

      // Shanghai (T20, 20, D20)
      if (
        throwList.includes(60) &&
        throwList.includes(20) &&
        throwList.includes(40)
      ) {
        this.coolMessage = this.currentPlayer.name + this.messageShanghai;
        showStatus(this.coolMessage);
        playEventSound("shanghai");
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

  checkBust(potentialScore) {
    // Check for double-out requirement
    if (this.checkoutRule === "Double") {
      // If score would be 1, it's a bust (no possible double-out)
      if (potentialScore === 1) {
        this.handleBust();
        showStatus(
          this.currentPlayer.name +
            " must check out with a double! Can't finish with 1!"
        );
        return true;
      }
      // If score would be 0 but not with a double, it's a bust
      if (potentialScore === 0 && this.currentMultiplier !== 2) {
        this.handleBust();
        showStatus(this.currentPlayer.name + " must check out with a double!");
        return true;
      }
    }
    // Regular bust check: score < 0, or score === 1 when checkout is not straight
    if (
      potentialScore < 0 ||
      (potentialScore === 1 && this.checkoutRule !== "Straight")
    ) {
      this.handleBust();
      showStatus(this.currentPlayer.name + " busted!");
      return true;
    }
    return false;
  }

  handleBust() {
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

    // Mark all throws in this round as busted for display
    this.currentPlayer.keyServerThrow1busted = true;
    this.currentPlayer.keyServerThrow2busted = true;
    this.currentPlayer.keyServerThrow3busted = true;
    this.currentPlayer.playerCard.throw1busted = true;
    this.currentPlayer.playerCard.throw2busted = true;
    this.currentPlayer.playerCard.throw3busted = true;

    // Play bust sound
    playEventSound("bust");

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

  createModal(modal, type) {
    console.log("Creating modal for", type);
    const winner = this.currentPlayer;

    const modalWinnerTitle = document.getElementById(
      type + "-modal-winner-title"
    );
    let winnerText =
      winner.name +
      " is the " +
      (type === "leg"
        ? "Leg Winner!"
        : type === "set"
        ? "Set Winner!"
        : "Game Winner!");
    modalWinnerTitle.textContent = winnerText;

    // Build table rows: winner first (using the winner-row class) then others.
    let tableRows = "";
    tableRows += `<tr class="winner-row">
        <td class="modal-table modal-player-name">${winner.name}</td>
<td>${
      winner.playerCard.length
        ? winner.playerCard[winner.playerCard.length - 1].setsWon
        : 0
    }</td>
<td>${
      winner.playerCard.length
        ? winner.playerCard[winner.playerCard.length - 1].legsWon
        : 0
    }</td>
        <td>${winner.legAverage.toFixed(2)}</td>
        <td>${winner.setAverage.toFixed(2)}</td>
        <td>${winner.gameAverage.toFixed(2)}</td>
        <td>${winner.highestTotal}</td>
        <td>${winner.legThrows}</td>
        <td>${
          winner.checkoutOpportunities > 0
            ? (
                (winner.successfulCheckouts / winner.checkoutOpportunities) *
                100
              ).toFixed(1) + "%"
            : "N/A"
        }</td>
      </tr>`;
    this.players
      .filter((p) => p !== winner)
      .forEach((player) => {
        tableRows += `<tr>
          <td class="modal-table modal-player-name">${player.name}</td>
<td>${
          player.playerCard.length
            ? player.playerCard[player.playerCard.length - 1].setsWon
            : 0
        }</td>
<td>${
          player.playerCard.length
            ? player.playerCard[player.playerCard.length - 1].legsWon
            : 0
        }</td>
          <td>${player.legAverage.toFixed(2)}</td>
          <td>${player.setAverage.toFixed(2)}</td>
          <td>${player.gameAverage.toFixed(2)}</td>
          <td>${player.highestTotal}</td>
          <td>${player.legThrows}</td>
          <td>${
            player.checkoutOpportunities > 0
              ? (
                  (player.successfulCheckouts / player.checkoutOpportunities) *
                  100
                ).toFixed(1) + "%"
              : "N/A"
          }</td>
        </tr>`;
      });
    const tableContent = `
      <div class="modal-table-card">
        <table class="modal-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Sets</th>
              <th>Legs</th>
              <th>Leg &Oslash;</th>
              <th>Set &Oslash;</th>
              <th>Game &Oslash;</th>
              <th>Highest Score</th>
              <th>Darts Thrown</th>
              <th>Checkout</th>
            </tr>
          </thead>
          <tbody>
            ${tableRows}
          </tbody>
        </table>
      </div>
    `;

    // Update modal content with new table styling.
    const modalStatsContent = document.getElementById(
      type + "-modal-stats-content"
    );
    if (modalStatsContent) {
      modalStatsContent.innerHTML = tableContent;
    }

    // === Chart Code (added back) ===
    const chartCanvasId = type + "-throwStatsChart";
    const ctx = document.getElementById(chartCanvasId);
    if (ctx) {
      if (window.throwStatsChart instanceof Chart) {
        window.throwStatsChart.destroy();
      }
      const numbers = Array.from({ length: 21 }, (_, i) => i.toString());
      numbers.push("25");
      const allLabels = [
        ...numbers.map((num) => `${num}`),
        ...numbers.map((num) => `D${num}`),
        ...numbers.slice(0, -1).map((num) => `T${num}`),
      ];
      const activeLabels = allLabels.filter((label) => {
        const [multType, num] = label.match(/^(D|T)?(\d+)$/).slice(1, 3);
        const multiplierIndex = !multType ? 0 : multType === "D" ? 1 : 2;
        return this.players.some((player) => {
          const value =
            this.throwStats[this.players.indexOf(player)][parseInt(num)][
              multiplierIndex
            ];
          return value > 0;
        });
      });
      const datasets = this.players.map((player, index) => {
        const colors = this.getPlayerChartColors(index);
        const data = activeLabels.map((label) => {
          const [multType, num] = label.match(/^(D|T)?(\d+)$/).slice(1, 3);
          const multiplierIndex = !multType ? 0 : multType === "D" ? 1 : 2;
          return this.throwStats[this.players.indexOf(player)][parseInt(num)][
            multiplierIndex
          ];
        });
        return {
          label: player.name,
          data,
          backgroundColor: colors.backgroundColor,
          borderColor: colors.borderColor,
          borderWidth: 1,
          barPercentage: 0.8,
          categoryPercentage: 0.9,
        };
      });
      window.throwStatsChart = new Chart(ctx, {
        type: "bar",
        data: {
          labels: activeLabels,
          datasets,
        },
        options: {
          indexAxis: "x",
          responsive: true,
          maintainAspectRatio: false,
          scales: {
            x: {
              grid: { color: "rgba(255, 255, 255, 0.1)" },
              ticks: {
                color: "#fff",
                font: { size: 16, weight: "bold" },
                autoSkip: false,
                maxRotation: 45,
                minRotation: 45,
              },
            },
            y: {
              grid: { color: "rgba(255, 255, 255, 0.1)" },
              ticks: {
                color: "#fff",
                font: { size: 16 },
                callback: function (value) {
                  return value.toFixed(0);
                },
              },
              beginAtZero: true,
            },
          },
          plugins: {
            legend: {
              display: true,
              position: "top",
              labels: {
                color: "#fff",
                font: { size: 18, weight: "bold" },
                padding: 20,
              },
            },
            title: {
              display: true,
              text: "Throws Per Number",
              color: "#fff",
              font: { size: 24, weight: "bold" },
              padding: 20,
            },
            tooltip: {
              titleFont: { size: 16 },
              bodyFont: { size: 14 },
              callbacks: {
                label: function (context) {
                  return `${context.dataset.label}: ${context.raw || 0} throws`;
                },
              },
            },
          },
        },
      });
    }
    /* ...existing code... */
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

    this.currentPlayer.successfulCheckouts++;
    this.currentPlayer.playerStats.currentSuccessfulCheckouts++;
    this.updateCheckoutQuote();
    //this.addPlayerCard();
    this.updatePlayerCardAfterThrow();
    console.log("Legs required", this.numLegs);

    // Show winner modal with statistics
    const modal = new bootstrap.Modal(
      document.getElementById("legWinnerModal")
    );

    // Check for set win before showing modal
    if (this.checkSetWin()) {
      console.log("Set win detected!");
      this.handleSetWin();
      return;
    }

    this.createModal(modal, "leg");
    modal.show();

    let message = `${this.currentPlayer.name} won the leg!`;
    showStatus(message);
    console.log(message);
    playEventSound("leg_win");

    // Ensure next leg starts with the next player
    this.resetMultiplier();

    this.createSnapshot();
    this.nextPlayerLegSet();
  }

  handleSetWin() {
    this.pendingWin = "set";
    this.pendingWinnerIndex = this.currentPlayerIndex;
    this.currentPlayer.numberOfSetsWon++;
    this.currentPlayer.playerStats.currentNumberOfSetsWon++;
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

    // Show set winner modal
    const modal = new bootstrap.Modal(
      document.getElementById("setWinnerModal")
    );

    this.createModal(modal, "set");

    modal.show();

    let message = `${this.currentPlayer.name} won the set!`;
    showStatus(message);
    console.log(message);

    // Reset for new set
    this.currentSet++;
    this.currentLeg = 1;
    this.currentRound = 1;
    this.resetPlayersForNewSet();
    this.resetMultiplier();
    playEventSound("set_win");

    this.createSnapshot();
    this.nextPlayerLegSet(true);
    updatePlayerCards();
  }

  async handleGameWin() {
    // The game is over from this moment, not only after it was saved on the server: no more darts, no undo (the saved
    // game is final)
    this.pendingWin = "game";
    this.pendingWinnerIndex = this.currentPlayerIndex;
    this.gameFinished = true;
    const format = this.gameFormat === "First to" ? "First to" : "Best of";
    let message = `Game Over! ${this.currentPlayer.name} wins ${format} ${this.numSets} sets!`;
    showStatus(message);
    this.statusMessage = message;
    console.log(message);
    playEventSound("game_win");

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

    // Show winner modal with statistics
    const modal = new bootstrap.Modal(
      document.getElementById("gameWinnerModal")
    );

    this.createModal(modal, "game");
    updatePlayersAllTimeStats();

    // One call records the game and all statistics on the server; it is kept and re-sent until the server has it
    const gameSaved = await finishGameOnServer();
    if (!gameSaved) {
      showStatus("Game not saved yet - it will be sent again automatically");
    }

    modal.show();

    message = `${this.currentPlayer.name} won the game!`;
    showStatus(message);
    console.log(message);

    // Display final stats
    this.players.forEach((player) => {
      console.log(`${player.name} stats:
        Sets Won: ${player.numberOfSetsWon}
        Legs Won: ${player.numberOfLegsWon}
        Game Average: ${player.gameAverage.toFixed(2)}`);
    });

    // if (this.currentPlayer.playerStats.allTimeAverage > 0) {
    //   this.currentPlayer.playerStats.allTimeAverage =
    //     (this.currentPlayer.playerStats.allTimeAverage +
    //       this.currentPlayer.gameAverage) /
    //     2;
    // } else {
    //   this.currentPlayer.playerStats.allTimeAverage =
    //     this.currentPlayer.gameAverage;
    // }
    // console.log(
    //   "Setting all time average to",
    //   this.currentPlayer.playerStats.allTimeAverage
    // );

    // Disable further throws
    this.gameFinished = true;
    if (this.emailSummary && gameSaved) {
      console.log("---------------------> Sending GameStat Email:", this.gameFinished);
      sendGameStatEmail();
    } else {
      console.log("E-mail summary is switched off in the game settings");
    }
    updatePlayerCards();
    this.createSnapshot();
    this.nextPlayerLegSet();
    this.resetMultiplier();
    //this.resetGame();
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
      const snapshot = JSON.stringify(this.getCurrentState());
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
      pendingWin: this.pendingWin,
      pendingWinnerIndex: this.pendingWinnerIndex,
      // the throw statistics belong to the state: an undone dart must not stay in them
      throwStats: this.throwStats,
      setThrowStats: this.setThrowStats,
      // Removed throwHistory and throwHistoryIndex as they are unused
    };
  }

  undo() {
    // A finished game is saved on the server and final: undoing its last dart would only change what is shown here
    if (this.gameFinished) {
      showStatus("The game is over and saved - start a new game");
      return;
    }
    console.log("Undo:", this.currentSnapshotIndex);
    this.undoActive = true;
    console.log(gameData);

    if (this.currentSnapshotIndex > 0) {
      this.currentSnapshotIndex--;
      this.restoreState(this.snapshots[this.currentSnapshotIndex]);
      updatePlayerCards();
      this.syncWinnerModal();
    }
    blinkButton(27, 500, 255, 255, 255, true);
    blinkButton(28, 500, 255, 255, 255, true);
    console.log(gameData.players);
  }

  redo() {
    if (this.gameFinished) return;
    if (this.currentSnapshotIndex < this.snapshots.length - 1) {
      this.currentSnapshotIndex++;
      this.restoreState(this.snapshots[this.currentSnapshotIndex]);
      updatePlayerCards(); // Update the view after state restoration
      this.syncWinnerModal();
    }
  }

  // Closes the popups of a won leg / set / game. Bootstrap ignores hide() while a popup is still fading in: it is closed as
  // soon as it is shown.
  hideWinnerModals(keepId = null) {
    ["legWinnerModal", "setWinnerModal", "gameWinnerModal"].forEach((id) => {
      if (id === keepId) return;
      const modalElement = document.getElementById(id);
      const modalInstance = modalElement && bootstrap.Modal.getInstance(modalElement);
      if (!modalInstance) return;
      modalInstance.hide();
      if (modalElement.classList.contains("show")) {
        modalElement.addEventListener("shown.bs.modal", () => modalInstance.hide(), { once: true });
      }
    });
  }

  // After undo / redo or a resume: a state in which a leg or set was just won shows its popup again (the next dart is
  // only accepted after OK), every other state has no popup
  syncWinnerModal() {
    const type = this.pendingWin === "leg" || this.pendingWin === "set" ? this.pendingWin : null;
    const keepId = type ? `${type}WinnerModal` : null;
    this.hideWinnerModals(keepId);
    if (!type) return;
    const winner = this.players[this.pendingWinnerIndex];
    const element = document.getElementById(keepId);
    if (!winner || !element) return;
    const modal = bootstrap.Modal.getOrCreateInstance(element);
    if (!element.classList.contains("show")) {
      const keep = this.currentPlayer;
      this.currentPlayer = winner; // the popup is written for the current player
      this.createModal(modal, type);
      this.currentPlayer = keep;
      modal.show();
    }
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
    this.pendingWin = state.pendingWin || null;
    this.pendingWinnerIndex = state.pendingWinnerIndex ?? null;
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

  resetGame() {
    // Reset game state variables
    console.log("Resetting game state...");
    this.currentRound = 1;
    this.currentLeg = 1;
    this.currentSet = 1;
    this.gameFinished = false;
    this.pendingWin = null;
    this.pendingWinnerIndex = null;
    this.currentPlayerIndex = 0;
    this.startingPlayer = 0;
    this.currentPlayer = this.players[0];
    this.players.forEach((player, index) => {
      player.startedLeg = index === 0;
      player.startedSet = index === 0;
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
      player.score = this.initialScore;
      player.throwList = [];
      player.throwListText = [];
      player.roundPoints = 0;
      player.throws = 0;
      player.legThrows = 0;
      player.gameThrows = 0;
      //player.playerStats.gameThrows = 0;
      player.totalLegPoints = 0;
      player.totalGamePoints = 0;
      // player.playerStats.totalGamePoints = 0;
      player.busted = false;
      player.checkedIn = false;
      player.playerCard = [];
      player.throwboxState = [];
      player.throwboxCurrentThrow = [];
      player.currentThrows = [];
      player.currentThrowsText = [];
      player.highestTotal = 0; // Reset highest total for new game
      // player.playerStats.highestTotal = 0; // Reset highest total for new game
      // Reset statistics
      player.legAverage = 0;
      player.gameAverage = 0;
      // player.playerStats.gameAverage = 0;
      player.checkoutPossible = 0;
      player.checkoutOpportunities = 0;
      // player.playerStats.checkoutOpportunities = 0;
      player.checkoutQuote = 0;
      player.successfulCheckouts = 0;
      player.numberOf180s = 0;
      player.numberOf140s = 0;
      player.numberOf100plus = 0;
      player.numberOfLegsWon = 0;
      player.numberOfSetsWon = 0;
      //player.playerStats.numberOf180s = 0;
      // player.playerStats.numberOf140s = 0;
      // player.playerStats.numberOf100plus = 0;
      //  player.playerStats.numberOfLegsWon = 0;
      //  player.playerStats.numberOfSetsWon = 0;

      player.setThrows = 0;
      player.totalSetPoints = 0;
      player.setAverage = 0;

      // Reset throw statistics
      this.throwStats[index] = Array(26)
        .fill(0)
        .map(() => Array(3).fill(0));
      // player.playerStats.throwStats = this.throwStats[index] = Array(26)
      //   .fill(0)
      //   .map(() => Array(3).fill(0));
      this.setThrowStats[index] = Array(26)
        .fill(0)
        .map(() => Array(3).fill(0));
      // player.playerStats.setThrowStats = this.setThrowStats[index] = Array(26)
      //   .fill(0)
      //   .map(() => Array(3).fill(0));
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
  gameData.hideWinnerModals();
  gameData.pendingWin = null;
  gameData.pendingWinnerIndex = null;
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
  gameData.hideWinnerModals();
  gameData.pendingWin = null;
  gameData.pendingWinnerIndex = null;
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
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = GameData;
} else {
  window.GameData = GameData;
}
