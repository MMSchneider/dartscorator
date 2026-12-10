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

// rules: the settings of a tournament match (gameType, gameFormat, checkinRule, checkoutRule, numSets, numLegs) replace the
// rules of the normal game; speech and e-mail still come from the settings page
async function loadSettings(rules = null) {
  // Load settings from load_settings.php
  let gameType = "501";
  let gameFormat = "First to";
  let checkinRule = "Straight";
  let checkoutRule = "Straight";
  let numSets = 1;
  let numLegs = 1;
  let speechLanguage = "English";
  let speechType = "WAV";
  let emailSummary = false;
  let bullOff = false; // every game starts with a bull-off that decides the playing order (js/bullOff.js)
  let connectConfig = null; // Connect Four: matrix size and targets (js/connectFour.js) // Connect Four: matrix size and targets (js/connectFour.js)
  let cricketConfig = null; // Cricket: the scoring variant (js/cricket.js)
  let aroundConfig = null;
  let royaleConfig = null; // Dart Royale: modes, deck, limits (js/royale.js)

  try {
    const response = await fetch("./php/load_settings.php");
    const data = await response.json();
    console.log("Settings loaded:", data);
    gameType = data.game_type || gameType;
    gameFormat = data.game_format || gameFormat;
    checkinRule = data.checkin_rule || checkinRule;
    checkoutRule = data.checkout_rule || checkoutRule;
    numSets = data.sets || numSets;
    numLegs = data.legs || numLegs;
    speechLanguage = data.speech_language || speechLanguage;
    speechType = data.speech_type || speechType;
    emailSummary = Number(data.email_summary) === 1;
    bullOff = Number(data.bull_off) === 1;
    connectConfig = data.connect_config || null;
    cricketConfig = data.cricket_config || null;
    aroundConfig = data.around_config || null;
    royaleConfig = data.royale_config || null;
  } catch (err) {
    console.error("Error loading settings:", err);
  }
  if (rules) {
    gameType = rules.gameType || gameType;
    gameFormat = rules.gameFormat || gameFormat;
    checkinRule = rules.checkinRule || checkinRule;
    checkoutRule = rules.checkoutRule || checkoutRule;
    numSets = Number(rules.numSets) || numSets;
    numLegs = Number(rules.numLegs) || numLegs;
    emailSummary = false; // the tournament page has its own results
    bullOff = false; // the players of a tournament match are fixed
  }

  gameData.gameType = gameType;
  if (window.ConnectFour) gameData.connectConfig = ConnectFour.normalizeConfig(connectConfig);
  if (window.Cricket) gameData.cricketConfig = Cricket.normalizeConfig(cricketConfig);
  if (window.AroundWorld) gameData.aroundConfig = AroundWorld.normalizeConfig(aroundConfig);
  if (window.Royale) gameData.royaleConfig = Royale.normalizeConfig(royaleConfig);
  console.log("Game Type: ", gameData.gameType);
  gameData.gameFormat = gameFormat;
  console.log("Game Format: ", gameData.gameFormat);
  gameData.checkinRule = checkinRule;
  console.log("Checkin Rule: ", gameData.checkinRule);
  gameData.checkoutRule = checkoutRule;
  console.log("Checkout Rule: ", gameData.checkoutRule);
  gameData.numSets = numSets;
  console.log("Number of Sets: ", gameData.numSets);
  gameData.numLegs = numLegs;
  console.log("Number of Legs: ", gameData.numLegs);
  gameData.speechLanguage = speechLanguage;
  console.log("Speech Language: ", gameData.speechLanguage);
  gameData.speechType = speechType;
  console.log("Speech Type: ", gameData.speechType);
  gameData.emailSummary = emailSummary;
  gameData.bullOff = bullOff;
  console.log("E-mail summary: ", gameData.emailSummary);
}

//Number of darts at a double divided by number of successful darts at double is your checkout percentage.
// preloaded: players in the shape of load_players.php that are already known (the two players of a tournament match)
async function loadPlayers(playersUrl = "./php/load_players.php", preloaded = null) {
  console.log("Loading players from:", preloaded ? "the match" : playersUrl);
  try {
    const loadedPlayers = preloaded || (await (await fetch(playersUrl)).json());
    console.log("Players loaded:", loadedPlayers);
    if (Array.isArray(loadedPlayers) && loadedPlayers.length > 0) {
      gameData.players = loadedPlayers.map((player) => ({
        id: player.id,
        name: player.name,
        email: player.email,
        score: gameData.initialScore, // default initial score
        position: player.position || 0,

        playerCard: [],
        throwList: [],
        throwListText: [],

        roundThrows: 0,
        legThrows: 0,
        gameThrows: 0,

        legsInSetWon: 0,
        setsInMatchWon: 0,

        currentThrows: [],
        currentThrowsText: [],
        throwboxState: [],
        throwboxCurrentThrow: [],
        lastThrows: [],

        keyServerThrow1: 0,
        keyServerThrow2: 0,
        keyServerThrow3: 0,
        keyServerThrow1Text: "",
        keyServerThrow2Text: "",
        keyServerThrow3Text: "",
        keyServerThrow1busted: false,
        keyServerThrow2busted: false,
        keyServerThrow3busted: false,

        // Stats
        playerStats: {
          allTimeTotalGamePoints: player.allTimeTotalGamePoints || 0,
          allTimeHighestTotal: player.allTimeHighestTotal || 0,
          allTimeCheckoutOpportunities:
            player.allTimeCheckoutOpportunities || 0,
          allTimeCheckoutQuote: player.allTimeCheckoutQuote || 0,
          allTimeSuccessfulCheckouts: player.allTimeSuccessfulCheckouts || 0,

          allTimeAverage: player.allTimeAverage || 0,
          allTimeThrows: player.allTimeThrows, // FIXME: Add allTimeThrows once supported
          allTimeLegsPlayed: player.allTimeLegsPlayed || 0,
          allTimeSetsPlayed: player.allTimeSetsPlayed || 0,
          allTimeGamesPlayed: player.allTimeGamesPlayed || 0,
          allTimeLegsLost: player.allTimeLegsLost || 0,
          allTimeSetsLost: player.allTimeSetsLost || 0,
          allTimeGamesLost: player.allTimeGamesLost || 0,
          allTimeLegsWon: player.allTimeLegsWon || 0,
          allTimeSetsWon: player.allTimeSetsWon || 0,
          allTimeGamesWon: player.allTimeGamesWon || 0,
          allTime180s: player.allTime180s || 0,
          allTime140s: player.allTime140s || 0,
          allTime100plus: player.allTime100plus || 0,
          allTime60plus: player.allTime60plus || 0,
        },

        LegPoints: 0,
        gamePoints: 0,
        roundPoints: 0,
        highestTotal: 0,
        legAverage: 0,
        setAverage: 0,
        totalSetPoints: 0,
        setThrows: 0,
        gameAverage: 0,
        checkoutPossible: 0,
        checkoutOpportunities: 0,
        checkoutQuote: 0,
        successfulCheckouts: 0,
        allTimeAverage: player.average || 0,
        allTimeThrows: 0, // FIXME: Add allTimeThrows once supported
        allTimeLegsPlayed: player.legs_played || 0,
        legsPlayed: player.legs_played || 0,
        legsAgainst: player.legs_against || 0,
        lastLeg: player.last_leg || "Never",
        numberOf180s: 0,
        numberOf140s: 0,
        numberOf100plus: 0,
        numberOfLegsWon: 0,
        numberOfSetsWon: 0,
        totalLegPoints: 0,
        totalGamePoints: 0,

        checkedIn: false,
      }));
      console.log("Number of players loaded:", gameData.players.length);
      gameData.numberOfPlayers = gameData.players.length;
    }
  } catch (err) {
    console.error("Error loading selected players:", err);
  }
}

