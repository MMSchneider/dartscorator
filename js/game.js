//import { GameData } from "./GameData.js";
// Ensure GameData is available
if (typeof GameData === "undefined") {
  throw new Error("GameData class not loaded");
}

let gameData;

// Add global variable to track if status message is showing
let isStatusMessageShowing = false;

document.addEventListener("DOMContentLoaded", async () => {
  try {
    gameData = new GameData();
    // Read selected theme from localStorage and assign it
    const storedTheme = localStorage.getItem("selectedTheme");
    if (storedTheme) {
      gameData.playerCardsTemplate = parseInt(storedTheme, 10);
    }
    console.log("Player cards template:", gameData.playerCardsTemplate);
    await loadSettings();
    await loadPlayers();
    gameData.gameInit();

    updateGameSettings(); // Add this line
    // Set all players' startedLeg flag to false then mark the current player.
    if (gameData.players && gameData.players.length > 0) {
      gameData.players.forEach((player) => (player.startedLeg = false));
      gameData.players[gameData.currentPlayerIndex || 0].startedLeg = true;
      // The initial undo snapshot must contain who starts the first leg
      gameData.snapshots = [];
      gameData.currentSnapshotIndex = -1;
      gameData.createSnapshot();
    } else {
      console.warn("No players loaded.");
    }
    updatePlayerCards(); // Add this line to show cards immediately
    listenToKeyserver();
    showStatus("Game Started - Ready to Play"); // Initial status message
    loadFinishes();

    // Add toggle button functionality
    const toggleButton = document.getElementById("toggleButtons");
    const buttonContainer = document.getElementById("buttonContainer");

    // Remove inline style from buttonContainer
    buttonContainer.removeAttribute("style");
    buttonContainer.classList.add("hidden");

    // toggleButton.addEventListener("click", () => {
    //   buttonContainer.classList.toggle("hidden");
    //   toggleButton.textContent = buttonContainer.classList.contains("hidden")
    //     ? "Show Input"
    //     : "Hide Input";
    // });
  } catch (error) {
    console.error("Error initializing game:", error);
  }

  // Remove the setInterval and let the fadeInOut function control the timing
  const statusMessage = document.getElementById("status-message");
  if (statusMessage && statusMessage.style.opacity === "0") {
    startStatsCycle();
  }

  console.log("Game initialized");
});

function updateGameSettings() {
  const settingsCard = document.querySelector(".game-settings-card");

  // Update game settings display
  document.getElementById("gameTypeDisplay").textContent = gameData.gameType;
  document.getElementById(
    "gameFormatDisplay"
  ).textContent = `${gameData.gameFormat} ${gameData.numSets} sets, ${gameData.numLegs} legs`;
  document.getElementById("checkinDisplay").textContent = gameData.checkinRule;
  document.getElementById("checkoutDisplay").textContent =
    gameData.checkoutRule;
  document.getElementById("legsDisplay").textContent = gameData.numLegs;
  document.getElementById("setsDisplay").textContent = gameData.numSets;

  // Hide settings after 20 seconds
  setTimeout(() => {
    settingsCard.classList.add("hide");
    // Remove element from DOM after animation completes
    setTimeout(() => {
      settingsCard.style.display = "none";
    }, 500);
  }, 20000);
}

// Add status message function
function showStatus(message) {
  const statusMessage = document.getElementById("status-message");
  const statsElement = document.getElementById("status-stats");

  if (statusMessage && statsElement) {
    // Clear any existing timeouts
    if (window.statusTimeouts) {
      window.statusTimeouts.forEach((timeout) => clearTimeout(timeout));
    }
    window.statusTimeouts = [];

    // Set flag and hide stats immediately
    isStatusMessageShowing = true;
    statsElement.style.opacity = "0";

    // Show message
    statusMessage.style.opacity = "1";
    statusMessage.textContent = message;

    // Set timeout for message fade out
    window.statusTimeouts.push(
      setTimeout(() => {
        statusMessage.style.opacity = "0";

        setTimeout(() => {
          statusMessage.textContent = "";
          isStatusMessageShowing = false;
          // Only start stats cycle if no status message is showing
          startStatsCycle();
        }, 1000);
      }, gameData.messageDuration * 1000)
    );
  }
}

function startStatsCycle() {
  // Don't start cycle if status message is showing
  if (isStatusMessageShowing) return;

  const statsElement = document.getElementById("status-stats");
  if (!statsElement || !gameData || !gameData.players) return;

  let cycleTimeout;
  let fadeTimeout;

  function fadeInOut(statHtml) {
    // Don't show stats if status message is showing
    if (isStatusMessageShowing) return;

    // Clear any existing timeouts
    if (cycleTimeout) clearTimeout(cycleTimeout);
    if (fadeTimeout) clearTimeout(fadeTimeout);

    // Set the content and fade in
    statsElement.innerHTML = statHtml;
    statsElement.style.opacity = "1";

    // Schedule the fade out
    fadeTimeout = setTimeout(() => {
      statsElement.style.opacity = "0";

      // Only schedule next stat after fade out is complete
      cycleTimeout = setTimeout(() => {
        if (!isStatusMessageShowing) {
          showRandomStat();
        }
      }, 1000); // Wait for fade out animation to complete
    }, 4000); // Show stat for 4 seconds
  }

  function showRandomStat() {
    // Get all possible statistics
    const allStats = [];
    gameData.players.forEach((player) => {
      const checkoutQuote =
        (player.successfulCheckouts / player.checkoutOpportunities) * 100;
      const checkoutQuoteDisplay = isNaN(checkoutQuote)
        ? "0"
        : checkoutQuote.toFixed(1);

      const stats = [
        `<span class="marquee-stats-group"><span class="marquee-player-name">${
          player.name
        }</span> Leg Average: ${player.legAverage.toFixed(2)}</span>`,
        `<span class="marquee-stats-group"><span class="marquee-player-name">${
          player.name
        }</span> Set Average: ${player.setAverage.toFixed(2)}</span>`,
        `<span class="marquee-stats-group"><span class="marquee-player-name">${
          player.name
        }</span> Game Average: ${player.gameAverage.toFixed(2)}</span>`,
        `<span class="marquee-stats-group"><span class="marquee-player-name">${player.name}</span> Highest Score: ${player.highestTotal}</span>`,
        `<span class="marquee-stats-group"><span class="marquee-player-name">${player.name}</span> Checkouts: ${player.successfulCheckouts}/${player.checkoutOpportunities} (${checkoutQuoteDisplay}%)</span>`,
        `<span class="marquee-stats-group"><span class="marquee-player-name">${player.name}</span> Legs Won: ${player.numberOfLegsWon}</span>`,
        `<span class="marquee-stats-group"><span class="marquee-player-name">${player.name}</span> Sets Won: ${player.numberOfSetsWon}</span>`,
      ];

      if (player.numberOf180s > 0) {
        stats.push(
          `<span class="marquee-stats-group"><span class="marquee-player-name">${player.name}</span> 180s: ${player.numberOf180s}</span>`
        );
      }
      if (player.numberOf140s > 0) {
        stats.push(
          `<span class="marquee-stats-group"><span class="marquee-player-name">${player.name}</span> 140+: ${player.numberOf140s}</span>`
        );
      }
      if (player.numberOf100plus > 0) {
        stats.push(
          `<span class="marquee-stats-group"><span class="marquee-player-name">${player.name}</span> 100+: ${player.numberOf100plus}</span>`
        );
      }

      allStats.push(...stats);
    });

    //console.log("All stats:", allStats);

    if (allStats.length > 0) {
      const randomStat = allStats[Math.floor(Math.random() * allStats.length)];
      fadeInOut(randomStat);
    }
  }

  // Start the cycle if status message is not showing
  if (document.getElementById("status-message").style.opacity === "0") {
    showRandomStat();
  }
}

// Replace the old interval with the new stats cycle initialization

function updatePlayerCards() {
  if (gameData.playerCardsTemplate === 1) updatePlayerCards1();
  else if (gameData.playerCardsTemplate === 3) updatePlayerCards3();
  else updatePlayerCards2();
}

function handleMultiplier(multiplier) {
  console.log("Handle Multiplier", multiplier);
  if (!gameData) return;

  let speed = 200; // Blink speed

  // Toggle multiplier
  if (gameData.currentMultiplier === multiplier) {
    if (multiplier === 3) {
      blinkButton(25, speed, 255, 255, 255, false);
      blinkingOff();
    } else {
      blinkButton(24, speed, 255, 255, 255, false);
      blinkingOff();
    }

    gameData.resetMultiplier();
  } else {
    if (multiplier === 3) {
      blinkButton(25, speed, 255, 255, 255, true);
    } else {
      blinkButton(24, speed, 255, 255, 255, true);
    }
    gameData.setMultiplier(multiplier);
  }
}

// UNDO/REDO FUNCTIONS

function undo() {
  if (!gameData) return;
  gameData.undo();
  console.log("Undo");
}

function redo() {
  if (!gameData) return;
  gameData.redo();
  console.log("Redo");
}

// AUDIO FUNCTIONS

function announce(message) {
  if (gameData.speechType === "AI") {
    console.log(
      "Announce AI score: ",
      message,
      "Speech type: ",
      gameData.speechType
    );
    this.announceAI(message);
  } else if (gameData.speechType === "WAV") {
    console.log(
      "Announce WAV score: ",
      message,
      "Speech type: ",
      gameData.speechType
    );
    this.announceWAV(message);
  } else {
    return;
  }
}

// Add global audio queue system
const audioQueue = [];
let isPlayingAudio = false;

function playNextInQueue() {
  // if (audioQueue.length === 0) {
  //   isPlayingAudio = false;
  //   return;
  // }

  // isPlayingAudio = true;
  // const nextFile = audioQueue.shift();

  // fetch("/php/audio/announceScoreWAV.php", {
  //   method: "POST",
  //   headers: {
  //     "Content-Type": "application/x-www-form-urlencoded",
  //   },
  //   body: `file=${encodeURIComponent(nextFile)}`,
  // })
  //   .then((response) => response.json())
  //   .then((data) => {
  //     if (data.error) {
  //       console.error(data.error);
  //     } else {
  //       // Add delay before playing next audio
  //       setTimeout(() => {
  //         playNextInQueue();
  //       }, 1000); // 1 second delay between files
  //     }
  //   })
  //   .catch((error) => {
  //     console.error("Error:", error);
  //     playNextInQueue(); // Continue to next file even if there's an error
  //   });

  if (audioQueue.length === 0) {
    isPlayingAudio = false;
    return;
  }

  isPlayingAudio = true;
  const nextFile = audioQueue.shift();

  fetch("/php/audio/announceScoreWAV.php", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: `file=${encodeURIComponent(nextFile)}`,
  })
    .then((response) => response.text()) // Get the response as text
    .then((text) => {
      console.log("Response text:", text); // Log the response text
      const data = JSON.parse(text); // Parse the text as JSON
      if (data.error) {
        console.error(data.error);
      } else {
        // Add delay before playing next audio
        setTimeout(() => {
          playNextInQueue();
        }, 500); // 1 second delay between files
      }
    })
    .catch((error) => {
      console.error("Error:", error);
      playNextInQueue(); // Continue to next file even if there's an error
    });
}

function queueAudioFile(file) {
  audioQueue.push(file);
  if (!isPlayingAudio) {
    playNextInQueue();
  }
}

// Update the announceWAV function to use the queue
function announceWAV(score) {
  let prefix = "en";
  if (gameData.speechLanguage === "English") prefix = "en";
  if (gameData.speechLanguage === "Italiano") prefix = "it";
  if (gameData.speechLanguage === "Detusch") prefix = "de";

  let wavFile = gameData.wavPath + prefix + "/" + prefix + "-" + score + ".wav";
  queueAudioFile(wavFile);
}

// Update the announceWAVFile function to use the queue
function announceWAVFile(file) {
  let wavFile = gameData.wavPath + "/inGame/" + file;
  queueAudioFile(wavFile);
}

function announceAI(message) {
  const text = `${message}`;
  const model = gameData.model; // Assuming `gameData.model` contains the model data you want to pass

  // Log the text and model to verify they are set correctly
  //console.log("Text to announce:", text);
  //console.log("Model:", model);

  if (!text || !model) {
    console.error("AI - No text oder model provided");
    return;
  }

  fetch("/php/audio/announceScoreAI.php", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: `text=${encodeURIComponent(text)}&model=${encodeURIComponent(model)}`,
  })
    .then((response) => response.json())
    .then((data) => {
      //console.log(data);
      if (data.error) {
        //console.error(data.error);
      } else {
        //console.log(data.success);
      }
    })
    .catch((error) => console.error("Error:", error));
}
