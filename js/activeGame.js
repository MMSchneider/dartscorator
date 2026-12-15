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

(function () {
  "use strict";

  // A match of a tournament has its own saved game (js/channel.js), the normal game keeps its key
  const match = window.DartScoratorMatch;
  const STORAGE_KEY = match ? `dartscorator.activeGame.v1.${match.key}` : "dartscorator.activeGame.v1";
  const SCHEMA_VERSION = 1;
  const MAX_SAVED_SNAPSHOTS = 30;
  const CHECKPOINT_TARGET_BYTES = 1_900_000; // leave room for JSON escaping and the server's 2 MiB limit

  const STATE_PROPERTIES = [
    "gameVersion",
    "checkinRule",
    "checkoutRule",
    "gameType",
    "commentaryOptions",
    "gameFormat",
    "numSets",
    "numLegs",
    "speechLanguage",
    "emailSummary",
    "speechType",
    "players",
    "currentPlayerIndex",
    "previousPlayerIndex",
    "numberOfPlayers",
    "startingPlayer",
    "gameStarter",
    "bullOff",
    "startOrder",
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
    "pendingWin",
    "pendingWinnerIndex",
    "pendingResult",
    "connectConfig",
    "connect",
    "cricketConfig",
    "cricket",
    "royaleConfig",
    "royale",
    "aroundConfig",
    "around",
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
    state.snapshots = [];
    state.currentSnapshotIndex = -1;
    if (includeSnapshots && currentIndex >= 0) {
      // Save both sides of the cursor so an undone decision can still be redone after resume.
      const last = gameData.isRoyale ? Math.min(snapshots.length, currentIndex + MAX_SAVED_SNAPSHOTS) : currentIndex + 1;
      let first = Math.max(0, last - MAX_SAVED_SNAPSHOTS);
      let end = last;
      if (gameData.isRoyale) {
        const encoder = new TextEncoder();
        const bytes = (value) => encoder.encode(JSON.stringify(value)).length;
        let size = bytes(state);
        for (let i = first; i < end; i++) size += bytes(snapshots[i]) + 1;
        while (size > CHECKPOINT_TARGET_BYTES && first < end) {
          const index = currentIndex - first > end - 1 - currentIndex ? first++ : --end;
          size -= bytes(snapshots[index]) + 1;
        }
      }
      if (first < end) {
        state.snapshots = snapshots.slice(first, end);
        state.currentSnapshotIndex = currentIndex - first;
      }
    }
    state.previousAverages =
      gameData.previousAverages instanceof Map
        ? Array.from(gameData.previousAverages.entries())
        : [];
    return state;
  }

  /** Save the current game locally and queue the server checkpoint while the scorer can still play. */
  function save(gameData) {
    if (window.DartScoratorGameEnded || window.DartScoratorMatchMode?.canSave?.() === false) return false;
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
      const saved = { ...base, state: buildState(gameData, true) };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
      sync()?.push(saved);
      renderHome();
      return true;
    } catch (error) {
      // A very long match can exceed a browser's storage quota. Preserve the
      // current match even if the older undo history has to be omitted.
      try {
        const saved = { ...base, state: buildState(gameData, false) };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
        sync()?.push(saved);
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
    gameData.restoreMinigameState?.();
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

  /** Clear both checkpoints when called by the active scoring page. */
  function clear() {
    if (window.DartScoratorMatchMode?.canSave?.() === false) return;
    localStorage.removeItem(STORAGE_KEY);
    sync()?.remove();
    renderHome();
    window.dispatchEvent(new Event("activegamechange"));
  }

  /** Forget the local copy after a server-observed end, provided this tab still owns the local checkpoint. */
  function dropLocal() {
    if (window.DartScoratorMatchMode?.canSave?.() === false) return;
    localStorage.removeItem(STORAGE_KEY);
    renderHome();
    window.dispatchEvent(new Event("activegamechange"));
  }

  /** Adopt the server copy on the active page and notify readers of the local checkpoint. */
  function adopt(saved) {
    if (window.DartScoratorMatchMode?.canSave?.() === false) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    } catch (error) {
      console.error("Could not store the game of the other device:", error);
      return;
    }
    renderHome();
    window.dispatchEvent(new Event("activegamechange"));
  }

  const sync = () => window.DartScoratorActiveGameSync;

  function summary(saved) {
    const state = saved.state;
    const connect = state.gameType === "connect4" && state.connect;
    const cricket = state.gameType === "cricket" && state.cricket;
    const around = state.gameType === "around" && state.around;
    const royale = (state.gameType === "royale" || state.gameType === "arcade") && state.royale;
    const name = { connect4: "Connect Four", cricket: "Cricket", around: "Around the World", royale: "Dart Royale", arcade: "Minigame Arcade" }[state.gameType] || state.gameType;
    return {
      meta: royale ? `${name} · Round ${royale.round}` : `${name} · Set ${state.currentSet} · Leg ${state.currentLeg}`,
      players: state.players.map((player, index) => ({
        name: player.name,
        // Connect Four counts fields, Cricket the points
        score: royale ? royale.players[index].banked : around ? `${around.progress[index]}/${around.numbers.length}` : connect ? connect.owners.filter((owner) => owner === index).length : cricket ? cricket.points[index] : player.score,
        current: index === state.currentPlayerIndex,
      })),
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
    const meta = document.getElementById("active-game-meta");
    const players = document.getElementById("active-game-players");
    if (meta) meta.textContent = info.meta;
    if (players) {
      players.replaceChildren(
        ...info.players.map((player) => {
          const item = document.createElement("span");
          item.className = "active-game-player" + (player.current ? " is-current" : "");
          const name = document.createElement("span");
          name.className = "active-game-player-name";
          name.textContent = player.name;
          const score = document.createElement("span");
          score.className = "active-game-player-score";
          score.textContent = player.score;
          item.append(name, score);
          return item;
        })
      );
    }
  }

  function startNewGame() {
    clear();
    window.location.href = "game.html?new=1";
  }

  // End the game without starting another: the start page returns to Start Game and the display to its waiting screen
  function discard() {
    clear();
    window.DartScoratorApi.request("live-state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: false, players: [] }),
    }).catch(() => {});
  }

  window.DartScoratorActiveGame = {
    has: () => Boolean(read()),
    read,
    save,
    restore,
    clear,
    dropLocal,
    adopt,
    renderHome,
    startNewGame,
    discard,
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", renderHome);
  } else {
    renderHome();
  }

  // The start page shows the game of another device too; the game page waits for this before it decides to resume
  window.DartScoratorActiveGame.syncFromServer = (authoritative = false) =>
    sync() ? sync().pull(authoritative) : Promise.resolve("none");
  if (document.getElementById("active-game-panel")) {
    sync()?.pull();
  }
})();
