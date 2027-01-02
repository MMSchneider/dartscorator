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

// Start or recover the scoring page, select its game class and update the live scoring UI.
if (typeof GameData === "undefined") {
  throw new Error("GameData class not loaded");
}

let gameData;
// The shared screen owns audio controls. Each scorer keeps its normal match and input channel.
if (window.DartScoratorChannel?.splitLane && window.DartScoratorMatch && parent.splitMixer) {
  window.boardMix = parent.splitMixer.get(window.DartScoratorMatch.board);
  document.body.classList.add("split-game");
}
const gameText = (source, values = {}) =>
  window.DartScoratorLanguage?.text(source, values) ??
  (typeof source === "string" ? source.replace(/\{(\w+)\}/g, (match, key) => values[key] ?? match) : source);

// Add global variable to track if status message is showing
let isStatusMessageShowing = false;

function gameFor(type, base) {
  if (type === "connect4") return base.isConnectFour ? base : ConnectFourGame.from(base);
  if (type === "cricket") return base.isCricket ? base : CricketGame.from(base);
  if (type === "around") return base.isAroundWorld ? base : AroundWorldGame.from(base);
  if (type === "royale" || type === "arcade") return base.isRoyale && base.gameType === type ? base : RoyaleGame.from(base);
  return base.isConnectFour || base.isCricket || base.isAroundWorld || base.isRoyale ? Object.assign(new GameData(), base) : base;
}

document.addEventListener("DOMContentLoaded", async () => {
  try {
    gameData = new GameData();
    const query = new URLSearchParams(window.location.search);
    const activeGame = window.DartScoratorActiveGame;
    // A match of a tournament: the server has to give it to this device first (js/matchMode.js)
    const matchMode = window.DartScoratorMatchMode;
    const matchData = matchMode && matchMode.active ? await matchMode.start() : null;
    if (!matchData && DartScoratorChannel.isMain) {
      // Only a scoring page takes ownership. Camera, display and phone pages never claim it.
      await window.DartScoratorActiveGameSync?.claimMain(liveEventSource);
    }
    const reload = performance.getEntriesByType("navigation")[0]?.type === "reload";
    const startFresh = query.get("new") === "1" && !matchData && !reload;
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
      if (startFresh) gameData.commentaryOptions = window.CommentaryApi?.takeOverride();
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

    const theme = window.DartScoratorGameTheme.get();
    const themeSelect = document.getElementById("gameThemeSelect");
    gameData.playerCardsTemplate = theme === 4 && !isX01Game() ? 2 : theme;
    if (themeSelect) {
      themeSelect.querySelector('[value="4"]').hidden = !isX01Game();
      themeSelect.value = String(gameData.playerCardsTemplate);
    }
    loadSoundSettings(); // event sounds, selected on the settings page
    const soundButton = document.getElementById("gameSoundButton");
    if (soundButton) soundButton.hidden = !isX01Game();
    updateGameSettings();
    if (isX01Game()) setupLiveHeatmap();
    updatePlayerCards();
    // a game that was left while the popup of a won leg / set was open shows the popup again
    if (resumed) gameData.syncWinnerModal();
    window.DartScoratorVisits?.watch(gameData);
    listenToKeyserver();
    listenToRemoteKeys(); // phone / tablet keypad
    showStatus(resumed ? "Game resumed - ready to play" : "Game started - ready to play");
    // with a bull-off the game is announced and the Dartkeypad shows the start only when the order is chosen
    if (resumed) window.DartScoratorBullOff.resume(gameData);
    else if (!window.DartScoratorBullOff.begin(gameData)) announceGameStart();
    if ((gameData.isAroundWorld || gameData.isRoyale) && !window.DartScoratorBullOff.open(gameData)) gameData.announceTurn(false);

    const saveBeforeLeaving = () => {
      if (window.DartScoratorGameEnded) return;
      if (window.DartScoratorActiveGame && gameData) {
        window.DartScoratorActiveGame.save(gameData);
        return window.DartScoratorActiveGameSync?.flushNow();
      }
    };
    window.DartScoratorSaveBeforeExit = saveBeforeLeaving;
    window.addEventListener("pagehide", () => {
      stopListeningToKeyserver();
      clearGameAudio(false);
      saveBeforeLeaving();
    });
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) listenToKeyserver();
    });

    // The running game was deleted (or finished) on another device: close it here and go back to the start page
    const leaveEndedGame = () => {
      if (window.DartScoratorGameEnded) return;
      window.DartScoratorGameEnded = true;
      stopListeningToKeyserver();
      window.DartScoratorActiveGame?.dropLocal();
      showStatus("This game was deleted - going back to the start page");
      setTimeout(() => (window.location.href = "index.html"), 1500);
    };
    const checkEnded = async () => {
      if (!window.DartScoratorGameEnded && (await window.DartScoratorActiveGameSync?.ended())) leaveEndedGame();
    };
    setInterval(checkEnded, 4000);
    /** Stop a replaced main tab without deleting the checkpoint shared with the new scorer. */
    function retireScorer() {
      if (window.DartScoratorGameEnded || matchData) return;
      window.DartScoratorGameEnded = true;
      window.DartScoratorActiveGameSync?.retire();
      stopListeningToKeyserver();
      clearGameAudio(false);
      window.location.replace("display.html");
    }
    window.addEventListener("storage", event => {
      if (event.key === "dartscorator.mainScorer" && event.newValue && event.newValue !== liveEventSource) retireScorer();
    });
    window.addEventListener("activegame-conflict", (event) => {
      if (event.detail && event.detail.status === "gone") leaveEndedGame();
      else if (!matchData && event.detail?.status === "replaced") retireScorer();
      else if (!matchData) showStatus("The server has a different score. This game is saved only in this browser.");
      else showStatus("This game is being played on another device - it is no longer saved on the server");
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") saveBeforeLeaving();
    });

    // Clear legacy inline styling while preserving the keypad visibility chosen in game.html.
    const buttonContainer = document.getElementById("buttonContainer");
    buttonContainer.removeAttribute("style");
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

// The Cricket targets of the settings strip: "20 - 15 + Bull", "20, 14, 9, 5, 3, 1 + Bull" (custom), "Random + Bull", plus "Bull last"
function cricketTargetsText(config) {
  const c = Cricket.normalizeConfig(config);
  const numbers = c.numbers === "custom" ? c.customNumbers.join(", ") : c.numbers === "random" ? gameText("Random") : "20 - 15";
  return `${numbers} + Bull${c.bullLast ? ` · ${gameText("Bull last")}` : ""}`;
}

// The settings strip stays visible for the whole game (the format already names the sets and legs)
function updateGameSettings() {
  // Update game settings display
  document.getElementById("gameTypeDisplay").textContent = gameData.gameType;
  document.getElementById(
    "gameFormatDisplay"
  ).textContent = gameText("{format} {sets} sets, {legs} legs", {
    format: gameText(gameData.gameFormat), sets: gameData.numSets, legs: gameData.numLegs,
  });
  document.getElementById("checkinDisplay").textContent = gameText(gameData.checkinRule);
  document.getElementById("checkoutDisplay").textContent =
    gameText(gameData.checkoutRule);

  // Connect Four has no check-in / check-out: the card shows its own settings
  if (gameData.isConnectFour) {
    const c = gameData.connectConfig;
    const relabel = (id, label, value) => {
      const element = document.getElementById(id);
      element.textContent = value;
      const caption = element.closest(".settings-group").querySelector(".settings-label");
      if (caption) caption.textContent = gameText(label);
    };
    const targets = [c.singles && "Singles", c.doubles && "Doubles", c.triples && "Triples"].filter(Boolean).map((label) => gameText(label)).join(" + ");
    relabel("gameTypeDisplay", "Game Type:", `${gameText("Connect Four")} ${c.rows} × ${c.columns}`);
    const counting = c.multiStrike ? ` · ${gameText("D / T strike several")}` : c.multipliersCountAsSingles && c.singles ? ` · ${gameText("D / T count as singles")}` : "";
    relabel("checkinDisplay", "Targets:", `${targets}${counting}`);
    document.getElementById("checkoutDisplay").closest(".settings-group").style.display = "none";
  } else if (gameData.isRoyale) {
    const c = gameData.royaleConfig;
    const relabel = (id, label, value) => {
      const element = document.getElementById(id);
      element.textContent = gameText(value);
      const caption = element.closest(".settings-group").querySelector(".settings-label");
      if (caption) caption.textContent = gameText(label);
    };
    relabel("gameTypeDisplay", "Game Type:", gameData.isArcade ? "Minigame Arcade" : "Dart Royale");
    if (gameData.isArcade) {
      document.getElementById("gameFormatDisplay").textContent = gameText(c.arcade.rounds === 1 ? "Single minigame" : "{n} minigames", { n: c.arcade.rounds });
      relabel("checkinDisplay", "Mode:", c.arcade.mode === "tournament" ? "Random tournament" : (window.Minigames.get(c.arcade.game) || { name: "Minigame" }).name);
      document.getElementById("checkoutDisplay").closest(".settings-group").style.display = "none";
    } else {
      document.getElementById("gameFormatDisplay").textContent = c.mode === "target"
        ? gameText("First to {n} points", { n: c.target }) : c.mode === "survival" ? gameText("Survival · {lives} lives", { lives: c.lives })
        : gameText("{n} rounds", { n: c.rounds });
      relabel("checkinDisplay", "Deck:", gameData.presetLabel());
      relabel("checkoutDisplay", "Darts per target:", String(c.attempts));
    }
  } else if (gameData.isCricket || gameData.isAroundWorld) {
    const relabel = (id, label, value) => {
      const element = document.getElementById(id);
      element.textContent = gameText(value);
      const caption = element.closest(".settings-group").querySelector(".settings-label");
      if (caption) caption.textContent = gameText(label);
    };
    if (gameData.isCricket) {
      relabel("gameTypeDisplay", "Game Type:", "Cricket");
      relabel("checkinDisplay", "Scoring:", Cricket.VARIANTS[gameData.cricketConfig.variant].label);
      relabel("checkoutDisplay", "Targets:", cricketTargetsText(gameData.cricketConfig));
    } else {
      if (Number(gameData.numSets) === 1) {
        const leg = Number(gameData.numLegs) === 1 ? "leg" : "legs";
        document.getElementById("gameFormatDisplay").textContent = `${gameText(gameData.gameFormat)} ${gameData.numLegs} ${gameText(leg)}`;
      }
      relabel("gameTypeDisplay", "Game Type:", "Around the World");
      relabel("checkinDisplay", "Direction:", AroundWorld.directionLabel(gameData.aroundConfig));
      relabel("checkoutDisplay", "Finish:", gameData.checkoutRule);
    }
  }
}

// Add status message function
function showStatus(message, key = message, values) {
  addLiveEvent("message", message, undefined, values ? { message_key: key, message_values: values } : undefined);
  message = gameText(key, values);
  // Connect Four and Cricket show it in their prompt (the status card is hidden there)
  if (gameData && gameData.isConnectFour && window.ConnectFourView) window.ConnectFourView.note(message);
  if (gameData && gameData.isCricket && window.CricketView) window.CricketView.note(message);
  if (gameData && gameData.isRoyale && window.RoyaleView) window.RoyaleView.note(message);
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
  if (gameData && (gameData.isConnectFour || gameData.isCricket || gameData.isAroundWorld || gameData.isRoyale)) return;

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
        }</span> ${gameText("Leg Average")}: ${player.legAverage.toFixed(2)}</span>`,
        `<span class="marquee-stats-group"><span class="marquee-player-name">${
          player.name
        }</span> ${gameText("Set Average")}: ${player.setAverage.toFixed(2)}</span>`,
        `<span class="marquee-stats-group"><span class="marquee-player-name">${
          player.name
        }</span> ${gameText("Game Average")}: ${player.gameAverage.toFixed(2)}</span>`,
        `<span class="marquee-stats-group"><span class="marquee-player-name">${player.name}</span> ${gameText("Highest Score")}: ${player.highestTotal}</span>`,
        `<span class="marquee-stats-group"><span class="marquee-player-name">${player.name}</span> ${gameText("Checkouts")}: ${player.successfulCheckouts}/${player.checkoutOpportunities} (${checkoutQuoteDisplay}%)</span>`,
        `<span class="marquee-stats-group"><span class="marquee-player-name">${player.name}</span> ${gameText("Legs Won")}: ${player.numberOfLegsWon}</span>`,
        `<span class="marquee-stats-group"><span class="marquee-player-name">${player.name}</span> ${gameText("Sets Won")}: ${player.numberOfSetsWon}</span>`,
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

/** Start each visit to the video theme with a clean picture. Score updates reuse the button. */
function videoHeaderToggle() {
  const button = document.createElement("button");
  button.type = "button";
  button.id = "video-header-toggle";
  button.setAttribute("aria-label", gameText("Game header, settings and ticker"));
  const showRows = visible => {
    document.body.classList.toggle("video-clean", !visible);
    button.setAttribute("aria-pressed", String(visible));
    button.title = gameText(visible ? "Hide game information" : "Show game information");
  };
  showRows(false);
  button.onclick = () => {
    showRows(button.getAttribute("aria-pressed") !== "true");
    // Return key presses to the scoring handler after a mouse or touch action.
    button.blur();
  };
  return button;
}

/** Keep one live camera frame for the whole turn. Scoring and dialogs stay on the game page. */
function updateVideoTheme() {
  const players = document.getElementById("players");
  const existing = document.getElementById("game-video");
  if (gameData.playerCardsTemplate !== 4) {
    if (existing) {
      existing.remove();
      document.getElementById("video-header-toggle")?.remove();
      document.body.classList.remove("video-clean");
      players.classList.remove("video-theme");
    }
    return false;
  }
  if (!existing) {
    const frame = document.createElement("iframe");
    frame.id = "game-video";
    frame.title = gameText("Live video");
    frame.tabIndex = -1;
    frame.src = "dual-camera.html" + DartScoratorChannel.param("?");
    players.classList.remove("focus");
    players.classList.add("video-theme");
    players.replaceChildren(frame, videoHeaderToggle());
  }
  return true;
}

/** Refresh the selected board and publish the same scores for remote displays. */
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
  if (gameData.isRoyale) {
    gameData.renderRoyale();
    if (gameData.keyserverConnected) gameData.updateKeyserverDisplay();
    pushLiveState();
    return;
  }
  const heatmapControl = document.getElementById("live-heatmap-control");
  if (heatmapControl) heatmapControl.hidden = gameData.playerCardsTemplate === 4;
  if (!updateVideoTheme()) {
    if (gameData.playerCardsTemplate === 3) updatePlayerCards3();
    else updatePlayerCards2();
  }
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
  if (!gameData.gameFinished && gameData.currentSnapshotIndex > 0) clearGameAudio();
  gameData.undo();
  console.log("Undo");
}

function redo() {
  if (!gameData) return;
  if (!gameData.gameFinished && gameData.currentSnapshotIndex < gameData.snapshots.length - 1) clearGameAudio();
  gameData.redo();
  console.log("Redo");
}

// AUDIO FUNCTIONS

function isX01Game() {
  return gameData && !gameData.isConnectFour && !gameData.isCricket && !gameData.isAroundWorld && !gameData.isRoyale;
}

function x01EventMuted(settings, eventId) {
  return isX01Game() && settings?.x01_sound?.muted_events?.includes(eventId);
}

function announcementMode(settings, speechType) {
  const x01Mode = isX01Game() ? settings?.x01_sound?.score_mode : null;
  return x01Mode && x01Mode !== "default" ? x01Mode : speechType;
}

/** Resolve a score announcement in the selected voice unless this board has muted calls. */
function announce(message, { playerId = null, playerName = "", eventId = null, targetLabel = "", replace = true } = {}) {
  if (window.boardMix?.sound === false) return;
  if (replace) clearGameAudio();
  const { speechLanguage, speechType } = gameData;
  const speech = localSpeechClip(speechLanguage);
  queueAudioFile((settings, signal, expiresAt) => {
    if (x01EventMuted(settings, eventId)) return null;
    const mode = announcementMode(settings, speechType);
    if (mode === "WAV") return wavScoreRecording(settings, message, playerId, eventId);
    if (mode === "AI" || mode === "Hybrid") {
      const recorded = wavScoreRecording(settings, message, null, eventId);
      if (customSoundAssignment(soundEvent(settings, eventId))) return recorded;
      if (mode === "AI") {
        const german = germanSpeech(settings, speechLanguage);
        const text = targetLabel ? targetSpeech(targetLabel, playerName, german) : scoreSpeech(message, playerName, german);
        return speech(text, signal, expiresAt).then((file) => file ?? recorded);
      }
      const number = Number(message);
      const caller = settings?.caller;
      const followUp = !targetLabel && caller?.after_name_scores?.includes(number)
        ? `audio/packs/${caller.id}/extras/after_name/${number}.wav` : recorded;
      return withHybridName(settings, { id: playerId, name: playerName }, speechLanguage, recorded, followUp, signal, expiresAt);
    }
    return null;
  });
}

// Pending cues describe the current visit and should not be replayed late.
const AUDIO_QUEUE_MAX_AGE = 10000;
const audioQueue = [];
let activeAudio = null;
let nextAudioTimer = null;
let resumeAudio = null;
let publishedGameAudio = false;
let commentaryPlayback = null;
let publishedCommentaryUntil = 0;

function stopGameCommentary() {
  commentaryPlayback?.abort();
  if (publishedCommentaryUntil > Date.now()) addLiveEvent("commentary_stop");
  publishedCommentaryUntil = 0;
}
window.stopGameCommentary = stopGameCommentary;

function gameCommentaryAudioBusy() {
  discardOldAudio();
  return Boolean(activeAudio || nextAudioTimer !== null || resumeAudio || audioQueue.length || commentaryPlayback);
}
window.gameCommentaryAudioBusy = gameCommentaryAudioBusy;

window.playGameCommentary = async function (url, settings, expiresAt, relevant) {
  if (gameCommentaryAudioBusy()) return "busy";
  const controller = new AbortController();
  commentaryPlayback = controller;
  try {
    return await playQueuedFile(() => relevant() ? url : null, controller.signal, expiresAt, settings);
  } finally {
    if (commentaryPlayback === controller) commentaryPlayback = null;
  }
};

function discardOldAudio() {
  while (audioQueue.length && audioQueue[0].expiresAt <= Date.now()) audioQueue.shift();
}

/** Stop score clips and normally commentary too. The board sound switch only mutes score clips. */
function clearGameAudio(notifyDisplay = true, keepCommentary = false) {
  if (!keepCommentary) stopGameCommentary();
  audioQueue.length = 0;
  clearTimeout(nextAudioTimer);
  nextAudioTimer = null;
  if (resumeAudio) {
    document.removeEventListener("pointerdown", resumeAudio);
    document.removeEventListener("keydown", resumeAudio);
    resumeAudio = null;
  }
  activeAudio?.abort();
  activeAudio = null;
  if (notifyDisplay && publishedGameAudio) addLiveEvent("audio_reset");
  publishedGameAudio = false;
}

async function playNextInQueue() {
  if (activeAudio || nextAudioTimer !== null || resumeAudio) return;
  discardOldAudio();
  const entry = audioQueue.shift();
  if (!entry) return;

  const controller = new AbortController();
  activeAudio = controller;
  let result = "skip";
  try {
    result = await playQueuedFile(entry.sound, controller.signal, entry.expiresAt);
  } catch (error) {
    if (!controller.signal.aborted) console.error("Audio:", error);
  }
  if (activeAudio !== controller) return;
  activeAudio = null;
  if (result === "blocked" && entry.expiresAt > Date.now()) {
    audioQueue.unshift(entry);
    waitForUserGesture();
    return;
  }
  nextAudioTimer = setTimeout(() => {
    nextAudioTimer = null;
    playNextInQueue();
  }, result === "skip" ? 0 : entry.gap ?? 500);
}

// Sounds can be played on the speaker of the device that runs the app (SoX on the Pi) or in the browser.
// "auto" uses the device speaker and switches to the browser while the device has no working sound card.
let serverAudioDisabledUntil = 0;

/** Apply local board switches before generating audio. Directional playback uses Web Audio. */
async function playQueuedFile(sound, signal, expiresAt = Infinity, commentary = null) {
  await refreshSoundSettings();
  if (signal?.aborted || Date.now() >= expiresAt) return "skip";
  const mix = window.boardMix;
  if (mix && !mix.level) return "skip";
  if (mix && !(commentary ? mix.commentary : mix.sound)) return "skip";
  const recording = await sound(soundSettings, signal, expiresAt);
  if (!recording || signal?.aborted || Date.now() >= expiresAt) return "skip";
  if (commentary) {
    if (["both", "display"].includes(commentary.remote) || (commentary.remote === "follow" && soundSettings?.display_sound)) {
      publishedCommentaryUntil = Math.min(expiresAt, Date.now() + 40000);
      addLiveEvent("commentary_sound", recording, "", { volume: (commentary.volume / 100) ** 2, expiresAt });
    }
    if (commentary.remote === "display") return "ok";
  } else sendSoundToDisplay(recording);
  const mode = mix?.directional ? "browser" : (soundSettings && soundSettings.output) || "auto";
  const playBrowserClip = (file) => playInBrowser(file, signal, commentary ? (commentary.volume / 100) ** 2 : browserVolume());
  const browser = () => playRecordedAnnouncement(recording, playBrowserClip);
  if (mode === "browser") return browser();

  let serverError;
  const playDeviceClip = async (file) => {
    if (signal?.aborted) return "cancelled";
    if (mode === "auto" && Date.now() < serverAudioDisabledUntil) {
      return playBrowserClip(file);
    }
    const result = await playOnServer(file, signal, commentary?.volume);
    if (signal?.aborted || result.cancelled) return "cancelled";
    serverError = result.error;
    if (serverError === "Error playing audio" && mode === "auto") {
      // Retry the failing clip before advancing to its follow-up or fallback.
      serverAudioDisabledUntil = Date.now() + 5 * 60 * 1000;
      return playBrowserClip(file);
    }
    return serverError ? "error" : "ok";
  };
  if (mode === "both") {
    // Device speaker and browser at the same time; a browser that still waits for a click must not repeat the speaker
    const [browserResult] = await Promise.all([browser(), playRecordedAnnouncement(recording, playDeviceClip)]);
    if (!signal?.aborted && browserResult === "blocked") showStatus("Browser sound is blocked. Click once on the page to enable it.");
    return "ok";
  }

  const result = await playRecordedAnnouncement(recording, playDeviceClip);
  if (result === "error" && serverError) console.error("Audio:", serverError, recording);
  return result;
}

async function playRecordedAnnouncement(recording, play) {
  if (typeof recording === "string") return play(recording);
  const introResult = await play(recording.intro ?? recording.name);
  if (introResult === "blocked" || introResult === "cancelled") return introResult;
  if (introResult === "ok") {
    const scoreResult = await play(recording.followUp);
    if (scoreResult !== "error") return scoreResult;
  }
  return play(recording.fallback);
}

/** Play one host clip, optionally attenuating its configured level for just this board. */
async function playOnServer(file, signal, volume) {
  // A sound that hangs (for example a stuck audio device) must not block all following sounds
  const playbackId = Array.from(crypto.getRandomValues(new Uint8Array(16)),
    (byte) => byte.toString(16).padStart(2, "0")).join("");
  const controller = new AbortController();
  const stop = () => {
    controller.abort();
    fetch("/php/audio/announceScoreWAV.php", {
      method: "POST",
      body: new URLSearchParams({ action: "stop", playback_id: playbackId }),
      keepalive: true,
    }).catch(() => {});
  };
  signal?.addEventListener("abort", stop, { once: true });
  const abortTimer = setTimeout(stop, 40000);
  try {
    const response = await fetch("/php/audio/announceScoreWAV.php", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        file, playback_id: playbackId, ...(volume === undefined ? {} : { volume }),
        ...(window.boardMix ? { board_level: window.boardMix.level } : {}),
      }),
      signal: controller.signal,
    });
    return JSON.parse(await response.text());
  } catch (error) {
    if (signal?.aborted) return { cancelled: true };
    console.error("Audio error:", error);
    return { error: "Audio request failed" };
  } finally {
    clearTimeout(abortTimer);
    signal?.removeEventListener("abort", stop);
  }
}

// The beamer display (display.html, possibly on another device) plays the sound itself: it gets the web path
// of the file and the volume as a live event, see js/display.js
function sendSoundToDisplay(recording) {
  if (!soundSettings?.display_sound) return;
  publishedGameAudio = true;
  if (typeof recording === "string") {
    addLiveEvent("sound", recording, "", { volume: browserVolume() });
  } else {
    addLiveEvent("sound", recording.followUp, "", {
      volume: browserVolume(), nameAudio: recording.name, introAudio: recording.intro, fallbackAudio: recording.fallback,
    });
  }
}

/** Play a clip at linear gain and release any board mixer connection when playback ends. */
function playInBrowser(file, signal, volume = browserVolume()) {
  if (signal?.aborted) return Promise.resolve("cancelled");
  return new Promise((resolve) => {
    const dynamic = file.startsWith("php/player_name_audio.php?")
      || /^php\/audio\/announceScoreAI\.php\?clip=[a-f0-9]{32}$/.test(file);
    const url = dynamic ? file : file.split("/").map(encodeURIComponent).join("/");
    const audio = new Audio(url);
    audio.volume = volume;
    const disconnect = window.boardMix?.route(audio);
    let finished = false;
    const finish = (result) => {
      if (finished) return;
      finished = true;
      disconnect?.();
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      resolve(result);
    };
    const stop = () => {
      audio.pause();
      finish("cancelled");
    };
    signal?.addEventListener("abort", stop, { once: true });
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

function waitForUserGesture() {
  showStatus("Sound is blocked by the browser. Click once on the page to enable it.");
  resumeAudio = () => {
    document.removeEventListener("pointerdown", resumeAudio);
    document.removeEventListener("keydown", resumeAudio);
    resumeAudio = null;
    playNextInQueue();
  };
  document.addEventListener("pointerdown", resumeAudio);
  document.addEventListener("keydown", resumeAudio);
}

/** Queue a score clip only if the board allows it to interrupt commentary. */
function queueAudioFile(sound, gap = 500) {
  if (window.boardMix?.sound === false) return;
  stopGameCommentary();
  discardOldAudio();
  audioQueue.push({ sound, gap, expiresAt: Date.now() + AUDIO_QUEUE_MAX_AGE });
  playNextInQueue();
}

/** Individual calls are independent of visit totals and off for existing installations. */
function dartCallsEnabled() {
  return isX01Game() && soundSettings?.x01_sound?.announce_darts === true;
}

/** Board cues share the game's output and volume but never synthesize speech. */
function boardCueEnabled(settings, id) {
  const event = soundEvent(settings, id);
  return isX01Game() && !!event && !x01EventMuted(settings, id) &&
    (event.selected === "*" ? event.files.length > 0 : !!event.playback?.path);
}

/** Keep the final hit in the queue when totals, busts or wins follow immediately. */
function dartFeedbackEnabled() {
  return dartCallsEnabled() || boardCueEnabled(soundSettings, "x01_dart_impact");
}

/** Queue one physical event without generating a second next-player announcement. */
function playBoardCue(id) {
  if (!boardCueEnabled(soundSettings, id)) return;
  queueAudioFile(settings => boardCueEnabled(settings, id)
    ? eventRecording(soundEvent(settings, id))?.path : null, 0);
}

/** Call each accepted X01 dart once through the same speaker and volume as visit totals.
 * Recorded callers have point clips. Speech can also distinguish the actual segment.
 */
function announceDart(number, multiplier) {
  if (!dartCallsEnabled()) return;
  const { speechLanguage, speechType } = gameData;
  const speech = localSpeechClip(speechLanguage);
  queueAudioFile((settings, signal, expiresAt) => {
    // Reserve the caller's "No score" clip for a complete zero-point visit.
    const miss = Number(number) === 0;
    const recorded = miss ? "audio/packs/classic/extras/x01/miss.wav" : scoreRecording(settings?.caller, number * multiplier);
    const mode = announcementMode(settings, speechType);
    if (mode !== "AI" && mode !== "Hybrid") return recorded;
    const german = germanSpeech(settings, speechLanguage);
    const rings = german ? ["Einfach", "Doppel", "Dreifach"] : ["Single", "Double", "Triple"];
    const text = miss ? (german ? "Fehlwurf." : "Miss.") : `${rings[multiplier - 1]} ${number}.`;
    return speech(text, signal, expiresAt).then(file => file ?? recorded);
  }, 100);
}

// Resolve the caller just before playback so a pack change also reaches open games.
function scoreRecording(caller, number) {
  const pack = caller?.scores.includes(number) ? caller.id : "classic";
  return `audio/packs/${pack}/scores/${number}.wav`;
}

function wavScoreRecording(settings, score, playerId, eventId) {
  const number = Number(score);
  if (!Number.isInteger(number) || number < 0 || number > 501) return null;
  const caller = settings?.caller;
  const event = soundEvent(settings, eventId);
  if (event && event.selected !== "default") return eventRecording(event)?.path;
  const fallback = eventRecording(event)?.path ?? scoreRecording(caller, number);
  const id = Number(playerId);
  const namePreference = isX01Game() ? settings?.x01_sound?.player_names : null;
  const namesEnabled = namePreference ?? settings?.announce_player_names;
  if (namesEnabled && Number.isInteger(id) && id > 0 && caller?.after_name_scores?.includes(number)) {
    return {
      name: `php/player_name_audio.php?id=${id}&wav=1`,
      followUp: `audio/packs/${caller.id}/extras/after_name/${number}.wav`,
      fallback,
    };
  }
  return fallback;
}

let soundSettings = null;
let soundSettingsRequest = null;

function applySoundSettings(settings) {
  soundSettings = settings;
  lastSoundSettingsLoad = Date.now();
}

function loadSoundSettings() {
  if (soundSettingsRequest) return soundSettingsRequest;
  const previous = soundSettings;
  soundSettingsRequest = fetch("./php/sounds.php?action=list", { signal: AbortSignal.timeout?.(5000) })
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    })
    .then((settings) => {
      if (soundSettings === previous) applySoundSettings(settings);
      return soundSettings;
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

function customSoundAssignment(event) {
  return event && event.selected !== "default";
}

function scoreSpeech(message, name, german) {
  const score = Number(message);
  if (!Number.isInteger(score)) return String(message);
  if (score === 0) {
    return german ? (name ? `${name} erzielt keine Punkte.` : "Keine Punkte.")
      : (name ? `${name} scores no points.` : "No score.");
  }
  return german ? (name ? `${name} erzielt ${score} Punkte.` : `${score} Punkte.`)
    : (name ? `${name} scores ${score}.` : `Score: ${score}.`);
}

function targetSpeech(target, name, german) {
  if (german) return name ? `${name}, das Ziel ist ${target}.` : `Ziel ist ${target}.`;
  return name ? `${name}, aim for ${target}.` : `Aim for ${target}.`;
}

const NEXT_PLAYER_EVENTS = ["x01_next_player", "connect_four_next_player", "cricket_turn_end", "around_turn"];

function eventSpeech(eventId, name, german) {
  if (!name) return null;
  if (NEXT_PLAYER_EVENTS.includes(eventId)) {
    return german ? `${name} ist jetzt an der Reihe.` : `${name} is the next player.`;
  }
  switch (eventId) {
    case "bust":
      return german ? `${name} hat überworfen.` : `${name} busts.`;
    case "leg_win":
      return german ? `${name} gewinnt das Leg.` : `${name} wins the leg.`;
    case "set_win":
      return german ? `${name} gewinnt den Satz.` : `${name} wins the set.`;
    case "game_win":
      return german ? `${name} gewinnt das Spiel.` : `${name} wins the game.`;
    default:
      return null;
  }
}

const hybridNames = new Map();

async function withHybridName(settings, player, language, recorded, followUp, signal, expiresAt) {
  if (typeof recorded !== "string" || !player?.name ||
      (isX01Game() && settings?.x01_sound?.player_names === false)) return recorded;
  const id = Number(player.id);
  const key = JSON.stringify([id, player.name, language, settings?.name_tts_engine, settings?.score_tts_voice]);
  const cached = hybridNames.get(key);
  let intro = cached?.expiresAt > Date.now() ? cached.file : null;
  if (!intro && Number.isInteger(id) && id > 0) {
    const path = `php/player_name_audio.php?id=${id}&wav=1`;
    try {
      const response = await fetch(path, { method: "HEAD", signal: AbortSignal.timeout?.(1000) });
      if (response.ok) intro = path;
    } catch (_) {
      // A name without a saved recording can still be synthesized below.
    }
  }
  if (!intro && !signal?.aborted && Date.now() < (expiresAt ?? Infinity)) {
    intro = await localSpeechClip(language)(player.name + ".", signal, expiresAt);
  }
  if (!intro) return recorded;
  if (intro !== cached?.file) hybridNames.set(key, { file: intro, expiresAt: Date.now() + 12 * 60 * 1000 });
  return intro.startsWith("php/player_name_audio.php?")
    ? { name: intro, followUp, fallback: recorded }
    : { intro, followUp, fallback: recorded };
}

function announceGameStart() {
  const { players, currentPlayerIndex } = gameData;
  if (players.length) {
    playEventSound(players.length === 1 ? "practice_start" : "game_start", players[currentPlayerIndex]?.name);
  }
}

function recordedCheckout(settings, event, score) {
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
}

function announceCheckout(score) {
  const { currentPlayer, speechLanguage, speechType } = gameData;
  const speech = localSpeechClip(speechLanguage);
  queueAudioFile((settings, signal, expiresAt) => {
    if (x01EventMuted(settings, "checkout")) return null;
    const event = soundEvent(settings, "checkout");
    const recorded = recordedCheckout(settings, event, score);
    if (customSoundAssignment(event)) return recorded;
    const mode = announcementMode(settings, speechType);
    if (mode === "AI") {
      const name = currentPlayer?.name;
      const german = germanSpeech(settings, speechLanguage);
      const text = german ? (name ? `${name} benötigt ${score} Punkte zum Checkout.` : `${score} Punkte zum Checkout.`)
        : (name ? `${name} needs ${score} to finish.` : `You need ${score} to finish.`);
      return speech(text, signal, expiresAt).then((file) => file ?? recorded);
    }
    if (mode === "Hybrid") {
      return withHybridName(settings, currentPlayer, speechLanguage, recorded, recorded, signal, expiresAt);
    }
    return recorded;
  });
}

function playEventSound(eventId, playerName, { replace = ["bust", "leg_win", "set_win", "game_win"].includes(eventId) } = {}) {
  if (eventId === "game_win") window.DartScoratorCommentary?.record(gameData, "match_won");
  if (replace && !(dartFeedbackEnabled() && ["bust", "leg_win", "set_win", "game_win"].includes(eventId))) clearGameAudio();
  const { currentPlayer, players, speechType, speechLanguage } = gameData;
  const name = playerName ?? currentPlayer?.name ?? "";
  const player = currentPlayer?.name === name ? currentPlayer : players?.find((item) => item.name === name) ?? { name };
  // Every event sound site is also a notable moment for the beamer display
  addLiveEvent(eventId, "", name);
  const speech = localSpeechClip(speechLanguage);
  queueAudioFile((settings, signal, expiresAt) => {
    if (x01EventMuted(settings, eventId)) return null;
    const event = soundEvent(settings, eventId);
    const recorded = eventRecording(event)?.path;
    if (customSoundAssignment(event)) return recorded;
    const mode = announcementMode(settings, speechType);
    if (mode !== "AI" && mode !== "Hybrid") return recorded;
    const text = eventSpeech(eventId, name, germanSpeech(settings, speechLanguage));
    if (!text) return recorded;
    const fallback = recorded ?? (NEXT_PLAYER_EVENTS.includes(eventId) ? "audio/library/nextPlayer.wav" : null);
    if (mode === "AI") return speech(text, signal, expiresAt).then((file) => file ?? fallback);
    return withHybridName(settings, player, speechLanguage, fallback, fallback, signal, expiresAt);
  });
}

// Returning home keeps the active-game checkpoint available for Resume.
document.addEventListener("DOMContentLoaded", () => {
  const logo = document.getElementById("titleLogoLink");
  if (!logo) return;
  logo.addEventListener("click", async (event) => {
    const running = gameData && !gameData.gameFinished && gameData.currentSnapshotIndex > 0;
    if (!running || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (await window.DartScoratorMessages.confirm(
      "Return to the main screen? Your running game will be saved and can be resumed.", "Return to main screen"
    )) {
      location.assign(logo.href);
    }
  });
});
