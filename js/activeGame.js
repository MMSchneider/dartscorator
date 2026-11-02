(function () {
  "use strict";

  const STORAGE_KEY = "dartscorator.activeGame.v1";
  const SCHEMA_VERSION = 1;
  const MAX_SAVED_SNAPSHOTS = 30;

  const STATE_PROPERTIES = [
    "gameVersion",
    "checkinRule",
    "checkoutRule",
    "gameType",
    "gameFormat",
    "numSets",
    "numLegs",
    "speechLanguage",
    "emailSummary",
    "speechType",
    "model",
    "playerCardsTemplate",
    "players",
    "currentPlayerIndex",
    "previousPlayerIndex",
    "numberOfPlayers",
    "startingPlayer",
    "initialScore",
    "currentRound",
    "currentLeg",
    "currentSet",
    "gameStartDateTime",
    "gameEndDateTime",
    "gameDuration",
    "gameId",
    "recordGameState",
    "throwList",
    "throwListText",
    "gameFinished",
    "multiplier",
    "currentMultiplier",
    "undoActive",
    "historyLength",
    "previousThrows",
    "throwStats",
    "setThrowStats",
  ];

  function read() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (
        !saved ||
        saved.schemaVersion !== SCHEMA_VERSION ||
        !saved.state ||
        !saved.state.gameId ||
        saved.state.gameFinished ||
        !Array.isArray(saved.state.players) ||
        saved.state.players.length === 0
      ) {
        return null;
      }
      return saved;
    } catch (error) {
      console.warn("Could not read the active game:", error);
      return null;
    }
  }

  function buildState(gameData, includeSnapshots) {
    const state = {};
    STATE_PROPERTIES.forEach((property) => {
      state[property] = gameData[property];
    });

    const snapshots = Array.isArray(gameData.snapshots) ? gameData.snapshots : [];
    const currentIndex = Number.isInteger(gameData.currentSnapshotIndex)
      ? gameData.currentSnapshotIndex
      : snapshots.length - 1;
    const firstSavedIndex = includeSnapshots
      ? Math.max(0, currentIndex - MAX_SAVED_SNAPSHOTS + 1)
      : 0;

    state.snapshots = includeSnapshots
      ? snapshots.slice(firstSavedIndex, currentIndex + 1)
      : [];
    state.currentSnapshotIndex = includeSnapshots
      ? state.snapshots.length - 1
      : -1;
    state.previousAverages =
      gameData.previousAverages instanceof Map
        ? Array.from(gameData.previousAverages.entries())
        : [];
    return state;
  }

  function save(gameData) {
    if (
      !gameData ||
      !gameData.gameId ||
      gameData.gameFinished ||
      !Array.isArray(gameData.players) ||
      gameData.players.length === 0
    ) {
      clear();
      return false;
    }

    const base = {
      schemaVersion: SCHEMA_VERSION,
      savedAt: new Date().toISOString(),
    };

    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ ...base, state: buildState(gameData, true) })
      );
      renderHome();
      return true;
    } catch (error) {
      // A very long match can exceed a browser's storage quota. Preserve the
      // current match even if the older undo history has to be omitted.
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({ ...base, state: buildState(gameData, false) })
        );
        return true;
      } catch (fallbackError) {
        console.error("Could not save the active game:", fallbackError);
        return false;
      }
    }
  }

  function restore(gameData) {
    const saved = read();
    if (!saved || !gameData) return false;

    Object.assign(gameData, saved.state);
    gameData.previousAverages = new Map(saved.state.previousAverages || []);
    gameData.snapshots = Array.isArray(saved.state.snapshots)
      ? saved.state.snapshots
      : [];
    gameData.currentSnapshotIndex = Number.isInteger(saved.state.currentSnapshotIndex)
      ? saved.state.currentSnapshotIndex
      : gameData.snapshots.length - 1;
    gameData.currentPlayerIndex = Math.min(
      Math.max(Number(gameData.currentPlayerIndex) || 0, 0),
      gameData.players.length - 1
    );
    gameData.currentPlayer = gameData.players[gameData.currentPlayerIndex];

    // If storage pressure removed the undo history, establish the restored
    // position as the new safe undo baseline.
    if (gameData.snapshots.length === 0) {
      gameData.currentSnapshotIndex = -1;
      gameData.createSnapshot();
    }
    return true;
  }

  function clear() {
    localStorage.removeItem(STORAGE_KEY);
    renderHome();
  }

  function summary(saved) {
    const state = saved.state;
    const players = state.players.map((player) => player.name).join(" vs ");
    const scores = state.players
      .map((player) => `${player.name}: ${player.score}`)
      .join(" · ");
    return {
      title: `${state.gameType} · ${players}`,
      details: `${scores} · Set ${state.currentSet}, leg ${state.currentLeg}`,
      savedAt: saved.savedAt,
    };
  }

  function renderHome() {
    const panel = document.getElementById("active-game-panel");
    const startButton = document.getElementById("start-game-button");
    if (!panel || !startButton) return;

    const saved = read();
    panel.classList.toggle("d-none", !saved);
    startButton.classList.toggle("d-none", Boolean(saved));
    if (!saved) return;

    const info = summary(saved);
    const title = document.getElementById("active-game-title");
    const details = document.getElementById("active-game-details");
    if (title) title.textContent = info.title;
    if (details) details.textContent = info.details;
  }

  function startNewGame() {
    clear();
    window.location.href = "game.html?new=1";
  }

  window.DartScoratorActiveGame = {
    has: () => Boolean(read()),
    read,
    save,
    restore,
    clear,
    renderHome,
    startNewGame,
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", renderHome);
  } else {
    renderHome();
  }
})();
