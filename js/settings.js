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

// Dashboard game settings, roster selection and the start/resume flow.

import {
  validateLegs,
  populateDropdown,
  populateFormFields,
  attachSettingsListeners,
  renderPlayersList,
  readConnectConfig,
  readCricketConfig,
  readRoyaleConfig,
  readAroundConfig,
} from "./settings_tools.js";

let gameSettings = {
  gameType: "501",
  checkinRule: "Straight",
  checkoutRule: "Straight",
  sets: 1,
  legs: 1,
  gameFormat: "First To",
  speechLanguage: "English",
  speechType: "WAV",
  emailSummary: false,
};

let isSavingSettings = false; // Flag to control the execution of checkForUpdates

document.addEventListener("DOMContentLoaded", async function () {
  const playersList = document.getElementById("players-list");
  const selectedPlayersList = document.getElementById("selected-players-list");
  const randomizeContainer = document.getElementById("randomize-container");
  const emptySelectedMessage = document.getElementById(
    "empty-selected-message"
  );
  const newPlayerNameInput = document.getElementById("new-player-name");
  const startGameButton = document.getElementById("start-game-button");

  let storedPlayers = [];
  let selectedPlayers = [];
  let pendingSettingsSave = Promise.resolve(true);

  let lastUpdateTimes = {
    players: 0,
    selected_players: 0,
    game_settings: 0,
    active_game: 0,
  };

  async function loadSettings() {
    if (isSavingSettings) return; // Skip loading settings while saving
    try {
      const response = await fetch("./php/load_settings.php");
      const data = await response.json();
      gameSettings = data;
      console.log("Loaded (function) raw game settings:", data);
      console.log("Loaded (function) game settings:", gameSettings);
      populateFormFields(gameSettings);
    } catch (err) {
      console.error("Error loading settings:", err);
    }
    // console.log("Game settings after load in function:", gameSettings);
  }

  async function saveSettings() {
    const gameType = document.getElementById("game-type").value;
    const checkinRule = document.getElementById("checkin-rule").value;
    const checkoutRule = document.getElementById("checkout-rule").value;
    const sets = document.getElementById("sets").value;
    const legs = document.getElementById("legs").value;
    const gameFormat = document.getElementById("game-format").value;
    const emailSummary = document.getElementById("email-summary").value === "1";
    const bullOff = document.getElementById("bull-off").value === "1";

    // The announcement settings (speechLanguage, speechType) are saved on the sound settings page,
    // the server keeps their current values when they are not sent
    const settings = {
      gameType,
      checkinRule,
      checkoutRule,
      sets,
      legs,
      gameFormat,
      emailSummary,
      bullOff,
      connectConfig: readConnectConfig(),
      cricketConfig: readCricketConfig(),
      royaleConfig: readRoyaleConfig(),
      aroundConfig: readAroundConfig(),
    };
    isSavingSettings = true;
    const save = pendingSettingsSave.then(async () => {
      try {
        const response = await fetch("php/save_settings.php", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(settings),
        });
        const result = await response.json();
        if (result.success) return true;
        console.error("Failed to save settings:", result.error);
      } catch (error) {
        console.error("Error saving settings:", error);
      }
      return false;
    });
    pendingSettingsSave = save;
    const saved = await save;
    if (pendingSettingsSave === save) isSavingSettings = false;
    return saved;
  }

  // players.php and selected_players.php return the all-time statistics columns of the players table
  function mapPlayer(row) {
    const updated = row.updated_at ? new Date(String(row.updated_at).replace(" ", "T")) : null;
    return {
      id: row.id,
      name: row.name,
      email: row.email || "",
      average: Number(row.allTimeAverage) || 0,
      gamesPlayed: Number(row.allTimeGamesPlayed) || 0,
      legsPlayed: Number(row.allTimeLegsPlayed) || 0,
      lastPlayed: updated && !isNaN(updated) ? updated : null,
    };
  }

  function formatLastPlayed(player) {
    if (!player.lastPlayed || player.gamesPlayed === 0) return "Not played yet";
    return "Last played " + player.lastPlayed.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  }

  async function loadStoredPlayers() {
    try {
      const response = await fetch("./php/players.php");
      const text = await response.text();
      try {
        const data = JSON.parse(text);
        storedPlayers = data.map(mapPlayer);
        renderPlayersList(storedPlayers, addToSelectedPlayers);
        // A player edited in the dialog keeps the right name in the selected list
        let renamed = false;
        selectedPlayers.forEach((selected) => {
          const stored = storedPlayers.find((p) => String(p.id) === String(selected.id));
          if (stored && stored.name !== selected.name) {
            selected.name = stored.name;
            renamed = true;
          }
        });
        if (renamed) renderSelectedPlayersList();
      } catch (err) {
        console.error("Error parsing players JSON:", err);
        console.error("Response text:", text);
      }
    } catch (err) {
      console.error("Error loading players:", err);
    }
  }

  window.deletePlayer = async function (index) {
    const player = storedPlayers[index];
    const confirmButton = document.getElementById("confirmDeleteButton");

    confirmButton.onclick = async function () {
      try {
        const response = await fetch(
          `./php/delete_player.php?id=${player.id}`,
          {
            method: "GET",
          }
        );
        const result = await response.json();
        if (result.success) {
          console.log("Player deleted successfully.");
          storedPlayers.splice(index, 1);
          renderPlayersList(storedPlayers, addToSelectedPlayers);
        } else {
          console.error("Failed to delete player.", result.error);
          if (result.error) await window.DartScoratorMessages.notice(result.error);
        }
      } catch (err) {
        console.error("Error deleting player:", err);
      } finally {
        bootstrap.Modal.getInstance(document.getElementById("deleteModal")).hide();
      }
    };

    showOverPlayers("deleteModal");
  };

  function addToSelectedPlayers(index) {
    if (selectedPlayers.length >= 6)
      return window.DartScoratorMessages.notice("You can only select up to 6 players!");
    const player = storedPlayers[index];
    if (!selectedPlayers.some((p) => p.id === player.id)) {
      selectedPlayers.push(player);
      renderSelectedPlayersList();
      saveSelectedPlayers(); // Update the database
    } else {
      window.DartScoratorMessages.notice("Player is already selected!");
    }
  }

  function renderSelectedPlayersList() {
    selectedPlayersList.innerHTML = "";
    if (selectedPlayers.length === 0) {
      selectedPlayersList.innerHTML = `
        <li class="list-group-item text-center text-muted" id="empty-selected-message">
          ${window.DartScoratorLanguage?.text("Please select players to start") ?? "Please select players to start"}
        </li>`;
    } else {
      selectedPlayers.forEach((player, index) => {
        const listItem = document.createElement("li");
        listItem.className = "list-group-item draggable";
        listItem.setAttribute("draggable", "true");
        listItem.dataset.index = index;
        listItem.dataset.id = player.id; // Ensure the player ID is stored
        listItem.innerHTML = `
          <div class="d-flex justify-content-between">
            <div class="selected-player-info">
              <span class="selected-player-name">${escapeHtml(player.name)}</span>
              <small>Ø ${player.average.toFixed(1)} · ${formatLastPlayed(player)}</small>
            </div>
            <div>
              <button class="btn btn-light btn-sm" title="Move up" onclick="movePlayer(${index}, -1)">
                <i class="fas fa-arrow-up"></i>
              </button>
              <button class="btn btn-light btn-sm" title="Move down" onclick="movePlayer(${index}, 1)">
                <i class="fas fa-arrow-down"></i>
              </button>
              <a href="playerStats.html?playerId=${player.id}" class="btn btn-light btn-sm" title="Player stats">
                <i class="fas fa-chart-line"></i>
              </a>
              <button class="btn btn-light btn-sm" title="Edit player" onclick="editPlayerById(${player.id})">
                <i class="fas fa-pen"></i>
              </button>
              <button class="btn btn-danger btn-sm" title="Remove from game" onclick="removePlayer(${index})">
                <i class="fas fa-trash"></i>
              </button>
            </div>
          </div>`;
        selectedPlayersList.appendChild(listItem);
      });
    }
    addDragAndDropHandlers();
    updateSelectedPlayersUI();
    // Selected players are not offered again in the players dialog
    renderPlayersList(storedPlayers, addToSelectedPlayers);
  }

  function addDragAndDropHandlers() {
    const items = document.querySelectorAll(".draggable");
    let draggedIndex;
    items.forEach((item) => {
      item.addEventListener("dragstart", () => {
        draggedIndex = parseInt(item.dataset.index, 10);
      });
      item.addEventListener("dragover", (e) => e.preventDefault());
      item.addEventListener("drop", (e) => {
        e.preventDefault();
        const targetIndex = parseInt(item.dataset.index, 10);
        if (draggedIndex !== targetIndex) {
          const [draggedPlayer] = selectedPlayers.splice(draggedIndex, 1);
          selectedPlayers.splice(targetIndex, 0, draggedPlayer);
          renderSelectedPlayersList();
          saveSelectedPlayers(); // Update only the selected players in the database
        }
      });
    });
  }

  function updateSelectedPlayersUI() {
    const hasActiveGame = Boolean(
      window.DartScoratorActiveGame && window.DartScoratorActiveGame.has()
    );
    startGameButton.classList.toggle("d-none", hasActiveGame);
    // "Discard and start new" needs players to start with
    const discardStart = document.getElementById("discard-start-button");
    if (discardStart) {
      discardStart.disabled = selectedPlayers.length === 0;
      discardStart.title = selectedPlayers.length === 0 ? "Select players first" : "";
    }
    if (window.DartScoratorActiveGame) {
      window.DartScoratorActiveGame.renderHome();
    }
    if (selectedPlayers.length === 0) {
      emptySelectedMessage.style.display = "block";
      randomizeContainer.style.display = "none";
      startGameButton.disabled = true; // Disable Start Game button
    } else {
      emptySelectedMessage.style.display = "none";
      randomizeContainer.style.display = "flex";
      startGameButton.disabled = hasActiveGame; // Resume/discard controls replace Start Game while active
    }
  }

  // Discarding the running game brings the Start Game button back
  window.addEventListener("activegamechange", updateSelectedPlayersUI);

  const saveSelectedPlayers = async (callback) => {
    const playersWithPosition = selectedPlayers.map((player, index) => ({
      ...player,
      position: index,
    }));
    console.log("Saving selected players...", playersWithPosition);
    try {
      const response = await fetch("./php/save_selected_players.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(playersWithPosition),
      });
      if (response.ok) {
        console.log("Selected players saved successfully.");
        callback && callback(); // Trigger callback only if response is OK
      } else {
        console.error("Failed to save selected players.");
      }
    } catch (err) {
      console.error("Error saving selected players:", err);
    }
  };

  async function loadSelectedPlayers() {
    try {
      const response = await fetch("./php/selected_players.php");
      const text = await response.text();
      try {
        const data = JSON.parse(text);
        selectedPlayers = data.map((player) => ({ ...mapPlayer(player), position: player.position }));
        selectedPlayers.sort((a, b) => a.position - b.position); // Ensure the order is correct
        renderSelectedPlayersList();
      } catch (err) {
        console.error("Error parsing selected players JSON:", err);
        console.error("Response text:", text);
      }
    } catch (err) {
      console.error("Error loading selected players:", err);
    }
  }

  async function checkForUpdates() {
    if (isSavingSettings) {
      console.log("Skipping update check while saving settings...");
      return; // Skip update check if settings are being saved
    }
    try {
      const response = await fetch("./php/check_updates.php");
      const text = await response.text();
      try {
        const data = JSON.parse(text);
        // A different value (not only a newer one) counts: clearing the selected players or deleting a player lowers it
        const changed = (field, key) => typeof data[field] === "number" && data[field] !== lastUpdateTimes[key];
        if (changed("playersUpdated", "players")) {
          lastUpdateTimes.players = data.playersUpdated;
          await loadStoredPlayers();
        }
        if (changed("selected_playersUpdated", "selected_players")) {
          lastUpdateTimes.selected_players = data.selected_playersUpdated;
          await loadSelectedPlayers();
        }
        if (changed("game_settingsUpdated", "game_settings")) {
          lastUpdateTimes.game_settings = data.game_settingsUpdated;
          await loadSettings();
        }
        // another device started, changed or ended the running game
        if (changed("active_gameUpdated", "active_game") && window.DartScoratorActiveGame) {
          lastUpdateTimes.active_game = data.active_gameUpdated;
          await window.DartScoratorActiveGame.syncFromServer();
          window.DartScoratorActiveGame.renderHome();
        }
      } catch (err) {
        console.error("Error parsing updates JSON:", err);
        console.error("Response text:", text);
      }
    } catch (err) {
      console.error("Error checking for updates:", err);
    }
  }

  const newPlayerName = document.getElementById("player-name-input");
  const newPlayerEmail = document.getElementById("player-email-input");
  const newPronunciation = window.DartScoratorNameAudio(
    "new-player-pronunciation", newPlayerName, document.getElementById("save-player-button")
  );
  const editPlayerName = document.getElementById("edit-player-name");
  const editPlayerEmail = document.getElementById("edit-player-email");
  const editPlayerId = document.getElementById("edit-player-id");
  const editPronunciation = window.DartScoratorNameAudio(
    "edit-player-pronunciation", editPlayerName, document.getElementById("update-player-button"), true
  );

  window.addNewPlayer = () => {
    if (!newPlayerName.value.trim() || !newPlayerEmail.reportValidity()) return;
    return newPronunciation.run("Saving player and name audio?", async (isCurrent) => {
      const result = await newPronunciation.request("./php/players.php", {
        ...newPronunciation.selection(), email: newPlayerEmail.value.trim(),
      });
      await loadStoredPlayers();
      if (!isCurrent()) return;
      const notice = document.getElementById("players-notice");
      notice.textContent = result.name_audio_warning || "";
      notice.classList.toggle("d-none", !result.name_audio_warning);
      newPlayerName.value = "";
      newPlayerEmail.value = "";
      bootstrap.Modal.getInstance(document.getElementById("addPlayerModal"))?.hide();
    });
  };

  window.randomizePlayers = () => {
    selectedPlayers.sort(() => Math.random() - 0.5);
    renderSelectedPlayersList();
    saveSelectedPlayers(); // Update the database
  };

  window.movePlayer = (index, direction) => {
    const newIndex = index + direction;
    if (newIndex >= 0 && newIndex < selectedPlayers.length) {
      [selectedPlayers[index], selectedPlayers[newIndex]] = [
        selectedPlayers[newIndex],
        selectedPlayers[index],
      ];
      renderSelectedPlayersList();
      saveSelectedPlayers(); // Update the database
    }
  };

  window.removePlayer = (index) => {
    selectedPlayers.splice(index, 1);
    renderSelectedPlayersList();
    saveSelectedPlayers(); // Update the database
  };

  window.resetSelectedPlayers = async () => {
    selectedPlayers = [];
    renderSelectedPlayersList();
    emptySelectedMessage.style.display = "block"; // Show the message
    randomizeContainer.style.display = "none"; // Hide the randomize button
    startGameButton.disabled = true; // Disable Start Game button
    try {
      const response = await fetch("./php/reset_selected_players.php", {
        method: "POST",
      });
      if (response.ok) {
        console.log("Selected players reset successfully.");
      } else {
        console.error("Failed to reset selected players.");
      }
    } catch (err) {
      console.error("Error resetting selected players:", err);
    }
    saveSelectedPlayers(); // Update the database
  };

  // Players modal: everybody who is not in the game yet. A player added to the game disappears from this list.
  function renderPlayersList(storedPlayers, addToSelectedPlayers) {
    const playersList = document.getElementById("players-list");
    const query = (document.getElementById("players-search")?.value || "").trim().toLowerCase();
    const selectedIds = new Set(selectedPlayers.map((p) => String(p.id)));
    const available = storedPlayers
      .map((player, index) => ({ player, index }))
      .filter(({ player }) => !selectedIds.has(String(player.id)));
    const visible = available.filter(({ player }) => player.name.toLowerCase().includes(query));
    const full = selectedPlayers.length >= 6;

    const count = document.getElementById("players-count");
    if (count) count.textContent = available.length;

    playersList.innerHTML = "";
    if (visible.length === 0) {
      const message =
        storedPlayers.length === 0
          ? "No players found. Create a new player to start."
          : available.length === 0
          ? "All players are in the game."
          : "No player matches your search.";
      playersList.innerHTML = `<li class="list-group-item text-muted">${escapeHtml(window.DartScoratorLanguage?.text(message) ?? message)}</li>`;
      return;
    }

    visible.forEach(({ player, index }) => {
      const listItem = document.createElement("li");
      listItem.className = "list-group-item";
      listItem.innerHTML = `
        <div class="player-row-info">
          <strong>${escapeHtml(player.name)}</strong>
          <small>Ø ${player.average.toFixed(1)} · ${player.gamesPlayed} games · ${player.legsPlayed} legs · ${formatLastPlayed(player)}</small>
        </div>
        <div class="player-row-actions">
          <button type="button" class="btn btn-success" data-add="${index}" ${full ? "disabled" : ""}>
            <i class="fas fa-plus me-2"></i>Add to game
          </button>
          <a href="playerStats.html?playerId=${player.id}" class="btn btn-light btn-sm" title="Stats"><i class="fas fa-chart-line"></i></a>
          <button type="button" class="btn btn-light btn-sm" title="Edit" data-edit="${index}"><i class="fas fa-pen"></i></button>
          <button type="button" class="btn btn-danger btn-sm" title="Delete" data-delete="${index}"><i class="fas fa-trash"></i></button>
        </div>`;
      playersList.appendChild(listItem);
    });
  }

  function escapeHtml(text) {
    return String(text).replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
    );
  }

  // Opens another dialog (Bootstrap shows one modal at a time). Started from the players dialog, it returns to the players afterwards.
  function showOverPlayers(modalId) {
    const playersElement = document.getElementById("playersModal");
    const target = document.getElementById(modalId);
    const fromPlayers = playersElement.classList.contains("show");
    const open = () => {
      if (fromPlayers) {
        target.addEventListener("hidden.bs.modal", () => bootstrap.Modal.getOrCreateInstance(playersElement).show(), {
          once: true,
        });
      }
      bootstrap.Modal.getOrCreateInstance(target).show();
    };
    if (fromPlayers) {
      playersElement.addEventListener("hidden.bs.modal", open, { once: true });
      bootstrap.Modal.getInstance(playersElement).hide();
    } else {
      open();
    }
  }

  document.getElementById("players-list").addEventListener("click", (e) => {
    const button = e.target.closest("button[data-add], button[data-edit], button[data-delete]");
    if (!button) return;
    if (button.dataset.add !== undefined) addToSelectedPlayers(Number(button.dataset.add));
    if (button.dataset.edit !== undefined) window.editPlayer(Number(button.dataset.edit));
    if (button.dataset.delete !== undefined) window.deletePlayer(Number(button.dataset.delete));
  });
  document
    .getElementById("players-search")
    .addEventListener("input", () => renderPlayersList(storedPlayers, addToSelectedPlayers));
  document.getElementById("players-add-button").addEventListener("click", () => showOverPlayers("addPlayerModal"));
  // A fresh start in the dialog: nothing left over from the last search
  document.getElementById("playersModal").addEventListener("show.bs.modal", () => {
    document.getElementById("players-search").value = "";
    renderPlayersList(storedPlayers, addToSelectedPlayers);
  });
  document.getElementById("addPlayerModal").addEventListener("shown.bs.modal", () => {
    document.getElementById("player-name-input")?.focus();
  });

  // Edit player functionality
  window.editPlayerById = function (id) {
    const index = storedPlayers.findIndex((player) => String(player.id) === String(id));
    if (index >= 0) window.editPlayer(index);
  };

  window.editPlayer = function (index) {
    const player = storedPlayers[index];

    editPlayerId.value = player.id;
    editPlayerName.value = player.name;
    editPlayerEmail.value = player.email || "";
    editPronunciation.open(player.id);
    showOverPlayers("editPlayerModal");
  };

  function updatePlayer() {
    if (!editPlayerName.value.trim() || !editPlayerEmail.reportValidity()) return;
    return editPronunciation.run("Saving player?", async (isCurrent) => {
      const result = await editPronunciation.request("./php/update_player.php", {
        ...editPronunciation.selection(), id: editPlayerId.value, email: editPlayerEmail.value.trim(),
        update_voice: editPronunciation.voiceChanged(),
      });
      await loadStoredPlayers();
      if (!isCurrent()) return;
      if (result.name_audio_warning) {
        await editPronunciation.open(editPlayerId.value);
        if (document.getElementById("editPlayerModal").classList.contains("show")) {
          editPronunciation.message(result.name_audio_warning, true);
        }
      } else {
        bootstrap.Modal.getInstance(document.getElementById("editPlayerModal"))?.hide();
      }
    });
  }

  document.getElementById("update-player-button").addEventListener("click", updatePlayer);
  document.getElementById("edit-player-form").addEventListener("submit", (event) => {
    event.preventDefault();
    updatePlayer();
  });

  // Warn when the e-mail summary is switched on but no mail server is configured (Settings -> Mail)
  function setupEmailSummaryHint() {
    const checkbox = document.getElementById("email-summary");
    const warning = document.getElementById("email-summary-warning");
    let mailConfigured = true;

    const update = () => warning.classList.toggle("d-none", !(checkbox.value === "1" && !mailConfigured));

    fetch("./php/mail_settings.php?action=get")
      .then((response) => response.json())
      .then((info) => {
        mailConfigured = info.source !== "none";
        update();
      })
      .catch(() => {});
    checkbox.addEventListener("change", update);
    // The checkbox is also set when another device changes the settings
    setInterval(update, 2000);
  }

  populateDropdown("sets");
  populateDropdown("legs");
  console.log("Game settings before load:", gameSettings);
  await loadSettings();
  console.log("Game settings after load:", gameSettings);
  populateFormFields(gameSettings);
  await attachSettingsListeners(gameSettings, saveSettings);
  const startWhenSettingsAreSaved = async () => {
    if (document.getElementById("game-type").value === "arcade") {
      const { arcade, minigames } = readRoyaleConfig();
      if (!window.Royale.arcadeGames(arcade, minigames, selectedPlayers.length).length) {
        await window.DartScoratorMessages.notice("Select at least two players and a minigame that supports the selected group.");
        return;
      }
    }
    // A click immediately after a change must wait for that change before navigating.
    let save = pendingSettingsSave;
    let saved = await save;
    while (save !== pendingSettingsSave) {
      save = pendingSettingsSave;
      saved = await save;
    }
    if (!saved && !(await saveSettings())) {
      await window.DartScoratorMessages.notice("Could not save the game settings. Please try again.");
      return;
    }
    window.DartScoratorActiveGame.startNewGame();
  };
  startGameButton.addEventListener("click", startWhenSettingsAreSaved);
  document.getElementById("discard-start-button").addEventListener("click", startWhenSettingsAreSaved);
  setupEmailSummaryHint();
  await loadStoredPlayers();
  await loadSelectedPlayers();

  setInterval(checkForUpdates, 2000); // Check for updates every 5 seconds
});

// Add validation for game format changes
function updateGameFormat() {
  const formatSelect = document.getElementById("game-format");
  const setsSelect = document.getElementById("sets");
  const legsSelect = document.getElementById("legs");

  if (formatSelect.value === "Best of") {
    // Ensure odd numbers for Best of format
    const currentSets = parseInt(setsSelect.value);
    const currentLegs = parseInt(legsSelect.value);

    // Make sets odd if even
    if (currentSets % 2 === 0) {
      setsSelect.value = currentSets + 1;
    }

    // Make legs odd if even
    if (currentLegs % 2 === 0) {
      legsSelect.value = currentLegs + 1;
    }

    // Filter options to only show odd numbers
    Array.from(setsSelect.options).forEach((option) => {
      const value = parseInt(option.value);
      option.disabled = value % 2 === 0;
    });

    Array.from(legsSelect.options).forEach((option) => {
      const value = parseInt(option.value);
      option.disabled = value % 2 === 0;
    });
  } else {
    // Enable all options for First to format
    Array.from(setsSelect.options).forEach((option) => {
      option.disabled = false;
    });

    Array.from(legsSelect.options).forEach((option) => {
      option.disabled = false;
    });
  }
}

// Add event listener for format changes
document
  .getElementById("game-format")
  .addEventListener("change", updateGameFormat);

// Call initially to set up correct state
document.addEventListener("DOMContentLoaded", updateGameFormat);
