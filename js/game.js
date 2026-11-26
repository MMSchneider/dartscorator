//import { GameData } from "./GameData.js";
// Ensure GameData is available
if (typeof GameData === "undefined") {
  throw new Error("GameData class not loaded");
}

let gameData;

// Add global variable to track if status message is showing
let isStatusMessageShowing = false;

function gameFor(type, base) {
  if (type === "connect4") return base.isConnectFour ? base : ConnectFourGame.from(base);
  if (type === "cricket") return base.isCricket ? base : CricketGame.from(base);
  if (type === "around") return base.isAroundWorld ? base : AroundWorldGame.from(base);
  return base.isConnectFour || base.isCricket || base.isAroundWorld ? Object.assign(new GameData(), base) : base;
}

document.addEventListener("DOMContentLoaded", async () => {
  try {
    gameData = new GameData();
    const query = new URLSearchParams(window.location.search);
    const activeGame = window.DartScoratorActiveGame;
    // A match of a tournament: the server has to give it to this device first (js/matchMode.js)
    const matchMode = window.DartScoratorMatchMode;
    const matchData = matchMode && matchMode.active ? await matchMode.start() : null;
    const startFresh = query.get("new") === "1" && !matchData;
    // A game that another device saved on the server can be resumed here too; for a match the saved game of the server is
    // the truth (the device that had it before may have sent its last throws or not)
    if (!startFresh && activeGame) await activeGame.syncFromServer(Boolean(matchData));
    const shouldResume =
      !startFresh && (query.get("resume") === "1" || (activeGame && activeGame.has()));

    if (startFresh && activeGame) {
      activeGame.clear();
      window.DartScoratorActiveGameSync?.beginNew(); // the new game may replace a saved one on the server
    }

    // Restore the game class before applying its saved state.
    if (shouldResume && activeGame) {
      const saved = activeGame.read();
      if (saved) gameData = gameFor(saved.state.gameType, gameData);
    }
    const resumed = Boolean(
      shouldResume && activeGame && activeGame.restore(gameData)
    );

    if (!resumed) {
      await loadSettings(matchData ? matchData.settings : null);
      gameData = gameFor(gameData.gameType, gameData);
      await loadPlayers(undefined, matchData ? matchData.players : null);
      gameData.gameInit();
      if (matchData) gameData.gameId = matchData.game_id; // the finished game is linked to the match with this id

      // Set all players' startedLeg flag to false then mark the current player.
      if (gameData.players && gameData.players.length > 0) {
        gameData.players.forEach((player) => {
          player.startedLeg = false;
          player.startedSet = false;
        });
        gameData.players[gameData.currentPlayerIndex || 0].startedLeg = true;
        gameData.players[gameData.currentPlayerIndex || 0].startedSet = true;
        // The initial undo snapshot must contain who starts the first leg.
        gameData.snapshots = [];
        gameData.currentSnapshotIndex = -1;
        gameData.createSnapshot();
      } else {
        console.warn("No players loaded.");
      }
    }

    gameData.playerCardsTemplate = window.DartScoratorGameTheme.get();
    loadSoundSettings(); // event sounds, selected on the settings page
    updateGameSettings();
    updatePlayerCards();
    // a game that was left while the popup of a won leg / set was open shows the popup again
    if (resumed) gameData.syncWinnerModal();
    // The hardware Dartkeypad of the Pi belongs to the main game (or the board marked with &hw=1), not to every scoring page
    if (window.DartScoratorChannel.hardwareKeypad) listenToKeyserver();
    listenToRemoteKeys(); // phone / tablet keypad
    showStatus(resumed ? "Game resumed - ready to play" : "Game started - ready to play");
    if (!resumed) announceGameStart();
    if (gameData.isAroundWorld) gameData.announceTurn();

    const saveBeforeLeaving = () => {
      if (window.DartScoratorGameEnded) return;
      if (window.DartScoratorActiveGame && gameData) {
        window.DartScoratorActiveGame.save(gameData);
        return window.DartScoratorActiveGameSync?.flushNow();
      }
    };
    window.DartScoratorSaveBeforeExit = saveBeforeLeaving;
    window.addEventListener("pagehide", saveBeforeLeaving);

    // The running game was deleted (or finished) on another device: close it here and go back to the start page
    const leaveEndedGame = () => {
      if (window.DartScoratorGameEnded) return;
      window.DartScoratorGameEnded = true;
      window.DartScoratorActiveGame?.dropLocal();
      showStatus("This game was deleted - going back to the start page");
      setTimeout(() => (window.location.href = "index.html"), 1500);
    };
    const checkEnded = async () => {
      if (!window.DartScoratorGameEnded && (await window.DartScoratorActiveGameSync?.ended())) leaveEndedGame();
    };
    setInterval(checkEnded, 4000);
    window.addEventListener("activegame-conflict", (event) => {
      if (event.detail && event.detail.status === "gone") leaveEndedGame();
      else
        showStatus("This game is being played on another device - it is no longer saved on the server");
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") saveBeforeLeaving();
    });

    // The on-screen scoring keypad starts closed; game.html owns the labelled toggle control.
    const buttonContainer = document.getElementById("buttonContainer");
    buttonContainer.removeAttribute("style");
    window.DartScoratorInputToggle?.setVisible(false);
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

// The settings strip stays visible for the whole game (the format already names the sets and legs)
function updateGameSettings() {
  // Update game settings display
  document.getElementById("gameTypeDisplay").textContent = gameData.gameType;
  document.getElementById(
    "gameFormatDisplay"
  ).textContent = `${gameData.gameFormat} ${gameData.numSets} sets, ${gameData.numLegs} legs`;
  document.getElementById("checkinDisplay").textContent = gameData.checkinRule;
  document.getElementById("checkoutDisplay").textContent =
    gameData.checkoutRule;

  // Connect Four has no check-in / check-out: the card shows its own settings
  if (gameData.isConnectFour) {
    const c = gameData.connectConfig;
    const relabel = (id, label, value) => {
      const element = document.getElementById(id);
      element.textContent = value;
      const caption = element.closest(".settings-group").querySelector(".settings-label");
      if (caption) caption.textContent = label;
    };
    const targets = [c.singles && "Singles", c.doubles && "Doubles", c.triples && "Triples"].filter(Boolean).join(" + ");
    relabel("gameTypeDisplay", "Game Type:", `Connect Four ${c.rows} × ${c.columns}`);
    const counting = c.multiStrike ? " · D / T strike several" : c.multipliersCountAsSingles && c.singles ? " · D / T count as singles" : "";
    relabel("checkinDisplay", "Targets:", `${targets}${counting}`);
    document.getElementById("checkoutDisplay").closest(".settings-group").style.display = "none";
  } else if (gameData.isCricket || gameData.isAroundWorld) {
    const relabel = (id, label, value) => {
      const element = document.getElementById(id);
      element.textContent = value;
      const caption = element.closest(".settings-group").querySelector(".settings-label");
      if (caption) caption.textContent = label;
    };
    if (gameData.isCricket) {
      relabel("gameTypeDisplay", "Game Type:", "Cricket");
      relabel("checkinDisplay", "Scoring:", Cricket.VARIANTS[gameData.cricketConfig.variant].label);
      relabel("checkoutDisplay", "Targets:", "20 - 15 + Bull");
    } else {
      if (Number(gameData.numSets) === 1) {
        document.getElementById("gameFormatDisplay").textContent = `${gameData.gameFormat} ${gameData.numLegs} leg${Number(gameData.numLegs) === 1 ? "" : "s"}`;
      }
      relabel("gameTypeDisplay", "Game Type:", "Around the World");
      relabel("checkinDisplay", "Direction:", AroundWorld.directionLabel(gameData.aroundConfig));
      relabel("checkoutDisplay", "Finish:", gameData.checkoutRule);
    }
  }
}

// Add status message function
function showStatus(message) {
  addLiveEvent("message", message);
  // Connect Four and Cricket show it in their prompt (the status card is hidden there)
  if (gameData && gameData.isConnectFour && window.ConnectFourView) window.ConnectFourView.note(message);
  if (gameData && gameData.isCricket && window.CricketView) window.CricketView.note(message);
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
  // the statistics of the cycle are about darts scores
  if (gameData && (gameData.isConnectFour || gameData.isCricket || gameData.isAroundWorld)) return;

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
  if (gameData.isAroundWorld) {
    AroundWorldBoard.renderGame(gameData);
    if (gameData.keyserverConnected) gameData.updateKeyserverDisplay();
    pushLiveState();
    return;
  }
  if (gameData.isConnectFour) {
    gameData.renderConnect();
    pushLiveState();
    return;
  }
  if (gameData.isCricket) {
    gameData.renderCricket();
    pushLiveState();
    return;
  }
  if (gameData.playerCardsTemplate === 3) updatePlayerCards3();
  else updatePlayerCards2();
  pushLiveState(); // beamer display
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

function announce(message, { playerId = null, eventId = null } = {}) {
  if (gameData.speechType === "AI") {
    console.log(
      "Announce AI score: ",
      message,
      "Speech type: ",
      gameData.speechType
    );
    this.announceAI(message, gameData.speechLanguage);
  } else if (gameData.speechType === "WAV") {
    console.log(
      "Announce WAV score: ",
      message,
      "Speech type: ",
      gameData.speechType
    );
    this.announceWAV(message, playerId, eventId);
  } else {
    return;
  }
}

// Add global audio queue system
const audioQueue = [];
let isPlayingAudio = false;

function playNextInQueue() {
  if (audioQueue.length === 0) {
    isPlayingAudio = false;
    return;
  }

  isPlayingAudio = true;
  const nextFile = audioQueue.shift();

  playQueuedFile(nextFile).then((result) => {
    if (result === "blocked") {
      // The browser needs a click first: keep the sound and continue after the next click or key press
      audioQueue.unshift(nextFile);
      isPlayingAudio = false;
      waitForUserGesture();
      return;
    }
    // Add delay before playing next audio
    setTimeout(playNextInQueue, result === "skip" ? 0 : 500);
  });
}

// Sounds can be played on the speaker of the device that runs the app (SoX on the Pi) or in the browser.
// "auto" uses the device speaker and switches to the browser while the device has no working sound card.
let serverAudioDisabledUntil = 0;

async function playQueuedFile(sound) {
  await refreshSoundSettings();
  const recording = await sound(soundSettings);
  if (!recording) return "skip";
  sendSoundToDisplay(recording);
  const mode = (soundSettings && soundSettings.output) || "auto";
  const browser = () => playRecordedAnnouncement(recording, playInBrowser);
  if (mode === "browser") return browser();

  let serverError;
  const playDeviceClip = async (file) => {
    if (mode === "auto" && Date.now() < serverAudioDisabledUntil) {
      return playInBrowser(file);
    }
    const result = await playOnServer(file);
    serverError = result.error;
    if (serverError === "Error playing audio" && mode === "auto") {
      // Retry the failing clip before advancing to its follow-up or fallback.
      serverAudioDisabledUntil = Date.now() + 5 * 60 * 1000;
      return playInBrowser(file);
    }
    return serverError ? "error" : "ok";
  };
  if (mode === "both") {
    // Device speaker and browser at the same time; a browser that still waits for a click must not repeat the speaker
    const [browserResult] = await Promise.all([browser(), playRecordedAnnouncement(recording, playDeviceClip)]);
    if (browserResult === "blocked") showStatus("Browser sound is blocked. Click once on the page to enable it.");
    return "ok";
  }

  const result = await playRecordedAnnouncement(recording, playDeviceClip);
  if (result === "error" && serverError) console.error("Audio:", serverError, recording);
  return result;
}

async function playRecordedAnnouncement(recording, play) {
  if (typeof recording === "string") return play(recording);
  const introResult = await play(recording.intro ?? recording.name);
  if (introResult === "blocked") return introResult;
  if (introResult === "ok") {
    const scoreResult = await play(recording.followUp);
    if (scoreResult !== "error") return scoreResult;
  }
  return play(recording.fallback);
}

async function playOnServer(file) {
  // A sound that hangs (for example a stuck audio device) must not block all following sounds
  const controller = new AbortController();
  const abortTimer = setTimeout(() => controller.abort(), 40000);
  try {
    const response = await fetch("/php/audio/announceScoreWAV.php", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `file=${encodeURIComponent(file)}`,
      signal: controller.signal,
    });
    return JSON.parse(await response.text());
  } catch (error) {
    console.error("Audio error:", error);
    return { error: "Audio request failed" };
  } finally {
    clearTimeout(abortTimer);
  }
}

// The beamer display (display.html, possibly on another device) plays the sound itself: it gets the web path
// of the file and the volume as a live event, see js/display.js
function sendSoundToDisplay(recording) {
  if (!soundSettings?.display_sound) return;
  if (typeof recording === "string") {
    addLiveEvent("sound", recording, "", { volume: browserVolume() });
  } else {
    addLiveEvent("sound", recording.followUp, "", {
      volume: browserVolume(), nameAudio: recording.name, introAudio: recording.intro, fallbackAudio: recording.fallback,
    });
  }
}

function playInBrowser(file) {
  return new Promise((resolve) => {
    const dynamic = file.startsWith("php/player_name_audio.php?")
      || /^php\/audio\/announceScoreAI\.php\?clip=[a-f0-9]{32}$/.test(file);
    const url = dynamic ? file : file.split("/").map(encodeURIComponent).join("/");
    const audio = new Audio(url);
    audio.volume = browserVolume();
    let finished = false;
    const finish = (result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      audio.pause();
      finish("error");
    }, 40000);
    audio.addEventListener("ended", () => finish("ok"));
    // Missing files (for example a number without a recording) are skipped
    audio.addEventListener("error", () => finish("error"));
    audio.play().catch((error) => {
      finish(error.name === "NotAllowedError" ? "blocked" : "error");
    });
  });
}

let waitingForGesture = false;
function waitForUserGesture() {
  if (waitingForGesture) return;
  waitingForGesture = true;
  showStatus("Sound is blocked by the browser. Click once on the page to enable it.");
  const resume = () => {
    waitingForGesture = false;
    document.removeEventListener("pointerdown", resume);
    document.removeEventListener("keydown", resume);
    playNextInQueue();
  };
  document.addEventListener("pointerdown", resume);
  document.addEventListener("keydown", resume);
}

function queueAudioFile(sound) {
  audioQueue.push(sound);
  if (!isPlayingAudio) {
    playNextInQueue();
  }
}

// Resolve the caller just before playback so a pack change also reaches open games.
function scoreRecording(caller, number) {
  const pack = caller?.scores.includes(number) ? caller.id : "classic";
  return `audio/packs/${pack}/scores/${number}.wav`;
}

function announceWAV(score, playerId = null, eventId = null) {
  queueAudioFile((settings) => {
    const number = Number(score);
    if (!Number.isInteger(number) || number < 0 || number > 501) return null;
    const caller = settings?.caller;
    const event = soundEvent(settings, eventId);
    if (event && event.selected !== "default") return eventRecording(event)?.path;
    const fallback = eventRecording(event)?.path ?? scoreRecording(caller, number);
    const id = Number(playerId);
    if (Number.isInteger(id) && id > 0 && settings?.announce_player_names && caller?.after_name_scores?.includes(number)) {
      return {
        name: `php/player_name_audio.php?id=${id}&wav=1`,
        followUp: `audio/packs/${caller.id}/extras/after_name/${number}.wav`,
        fallback,
      };
    }
    return fallback;
  });
}

let soundSettings = null;
let soundSettingsRequest = null;

function loadSoundSettings() {
  if (soundSettingsRequest) return soundSettingsRequest;
  soundSettingsRequest = fetch("./php/sounds.php?action=list")
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    })
    .then((settings) => {
      soundSettings = settings;
      lastSoundSettingsLoad = Date.now();
    })
    .catch((error) => console.error("Could not load the sound settings:", error))
    .finally(() => { soundSettingsRequest = null; });
  return soundSettingsRequest;
}

// Output and volume can be changed on the settings page while a game runs
let lastSoundSettingsLoad = 0;
async function refreshSoundSettings() {
  if (Date.now() - lastSoundSettingsLoad > 5000) await loadSoundSettings();
}

// Same curve as the device speaker (SoX gain in php/audio/announceScoreWAV.php): slider 0-100 -> (v/100)^2
function browserVolume() {
  const volume = soundSettings && Number.isFinite(soundSettings.volume) ? soundSettings.volume : 100;
  return Math.pow(volume / 100, 2);
}

function soundEvent(settings, eventId) {
  return settings?.events?.find((item) => item.id === eventId);
}

function eventRecording(event) {
  if (event?.selected === "*") {
    return event.files[Math.floor(Math.random() * event.files.length)];
  }
  return event?.playback;
}

function announceGameStart() {
  const { players, currentPlayerIndex } = gameData;
  if (players.length) {
    playEventSound(players.length === 1 ? "practice_start" : "game_start", players[currentPlayerIndex]?.name);
  }
}

function announceCheckout(score) {
  queueAudioFile((settings) => {
    const event = soundEvent(settings, "checkout");
    const caller = settings?.caller;
    if (event?.selected === "default" && caller?.checkout_scores?.includes(score)) {
      return `audio/packs/${caller.id}/extras/checkout/you_require_${score}.wav`;
    }
    const file = eventRecording(event);
    if (file?.id === "pack:you_require.wav") {
      const scoreFile = scoreRecording(caller, score);
      return { intro: file.path, followUp: scoreFile, fallback: scoreFile };
    }
    return file?.path;
  });
}

function playEventSound(eventId, playerName) {
  // Every event sound site is also a notable moment for the beamer display
  addLiveEvent(
    eventId,
    "",
    playerName !== undefined
      ? playerName
      : gameData.currentPlayer
      ? gameData.currentPlayer.name
      : ""
  );

  queueAudioFile((settings) => eventRecording(soundEvent(settings, eventId))?.path);
}

function announceAI(message, language) {
  let file;
  queueAudioFile(async (settings) => {
    if (file !== undefined) return file;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 55000);
    try {
      const response = await fetch("./php/audio/announceScoreAI.php", {
        method: "POST",
        body: new URLSearchParams({ text: String(message), language: language || "English" }),
        signal: controller.signal,
      });
      const data = await response.json();
      if (!response.ok || typeof data.file !== "string") throw new Error(data.error || "Speech generation failed");
      file = data.file;
    } catch (error) {
      console.warn("AI score announcement:", error);
      const score = Number(message);
      file = Number.isInteger(score) && score >= 0 && score <= 501 ? scoreRecording(settings?.caller, score) : null;
    } finally {
      clearTimeout(timer);
    }
    return file;
  });
}

// Returning home keeps the active-game checkpoint available for Resume.
document.addEventListener("DOMContentLoaded", () => {
  const logo = document.getElementById("titleLogoLink");
  if (!logo) return;
  logo.addEventListener("click", (event) => {
    const running = gameData && !gameData.gameFinished && gameData.currentSnapshotIndex > 0;
    if (
      running &&
      !confirm("Return to the main screen? Your running game will be saved and can be resumed.")
    ) {
      event.preventDefault();
    }
  });
});
