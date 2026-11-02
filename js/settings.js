// Version 18.2: Fixed Missing addDragAndDropHandlers Function

import {
  validateLegs,
  populateDropdown,
  populateFormFields,
  attachSettingsListeners,
  renderPlayersList,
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

  let lastUpdateTimes = {
    players: 0,
    selected_players: 0,
    game_settings: 0,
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
    const speechLanguage = document.getElementById("speech-language").value;
    const speechType = document.querySelector(
      'input[name="speech-type"]:checked'
    ).value;
    const emailSummary = document.getElementById("email-summary").checked;

    const settings = {
      gameType,
      checkinRule,
      checkoutRule,
      sets,
      legs,
      gameFormat,
      speechLanguage,
      speechType,
      emailSummary,
    };
    console.log("Settings", settings);
    isSavingSettings = true; // Disable checkForUpdates
    try {
      const response = await fetch("php/save_settings.php", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(settings),
      });
      console.log("Settings", settings);
      const result = await response.json();
      if (result.success) {
        console.log("Settings saved successfully");
      } else {
        console.error("Failed to save settings:", result.error);
      }
    } catch (error) {
      console.error("Error saving settings:", error);
    } finally {
      isSavingSettings = false; // Re-enable checkForUpdates
    }
  }

  async function loadStoredPlayers() {
    try {
      const response = await fetch("./php/players.php");
      const text = await response.text();
      try {
        const data = JSON.parse(text);
        storedPlayers = data.map((player) => ({
          id: player.id,
          name: player.name,
          average: player.average || 0,
          legsPlayed: player.legs_played || 0,
          legsAgainst: player.legs_against || 0,
          lastLeg: player.last_leg || "Never",
        }));
        renderPlayersList(storedPlayers, addToSelectedPlayers);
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
    const modal = new bootstrap.Modal(document.getElementById("deleteModal"));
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
          console.error("Failed to delete player.");
        }
      } catch (err) {
        console.error("Error deleting player:", err);
      } finally {
        modal.hide();
      }
    };

    modal.show();
  };

  function addToSelectedPlayers(index) {
    if (selectedPlayers.length >= 6)
      return alert("You can only select up to 6 players!");
    const player = storedPlayers[index];
    if (!selectedPlayers.some((p) => p.id === player.id)) {
      selectedPlayers.push(player);
      renderSelectedPlayersList();
      saveSelectedPlayers(); // Update the database
    } else {
      alert("Player is already selected!");
    }
  }

  function renderSelectedPlayersList() {
    selectedPlayersList.innerHTML = "";
    if (selectedPlayers.length === 0) {
      selectedPlayersList.innerHTML = `
        <li class="list-group-item text-center text-muted" id="empty-selected-message">
          Please select players to start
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
            <span>${player.name}</span>
            <div>
              <button class="btn btn-light btn-sm" onclick="movePlayer(${index}, -1)">
                <i class="fas fa-arrow-up"></i>
              </button>
              <button class="btn btn-light btn-sm" onclick="movePlayer(${index}, 1)">
                <i class="fas fa-arrow-down"></i>
              </button>
              <button class="btn btn-danger btn-sm" onclick="removePlayer(${index})">Remove</button>
            </div>
          </div>`;
        selectedPlayersList.appendChild(listItem);
      });
    }
    addDragAndDropHandlers();
    updateSelectedPlayersUI();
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
    if (window.DartScoratorActiveGame) {
      window.DartScoratorActiveGame.renderHome();
    }
    if (selectedPlayers.length === 0) {
      emptySelectedMessage.style.display = "block";
      randomizeContainer.style.display = "none";
      startGameButton.disabled = true; // Disable Start Game button
    } else {
      emptySelectedMessage.style.display = "none";
      randomizeContainer.style.display = "block";
      startGameButton.disabled = hasActiveGame; // Resume/discard controls replace Start Game while active
    }
  }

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
        selectedPlayers = data.map((player) => ({
          id: player.id,
          name: player.name,
          average: player.average || 0,
          legsPlayed: player.legs_played || 0,
          legsAgainst: player.legs_against || 0,
          lastLeg: player.last_leg || "Never",
          position: player.position,
        }));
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
        if (data.playersUpdated > lastUpdateTimes.players) {
          lastUpdateTimes.players = data.playersUpdated;
          await loadStoredPlayers();
        }
        if (data.selected_playersUpdated > lastUpdateTimes.selected_players) {
          lastUpdateTimes.selected_players = data.selected_playersUpdated;
          await loadSelectedPlayers();
        }
        if (data.game_settingsUpdated > lastUpdateTimes.game_settings) {
          lastUpdateTimes.game_settings = data.game_settingsUpdated;
          await loadSettings();
        }
      } catch (err) {
        console.error("Error parsing updates JSON:", err);
        console.error("Response text:", text);
      }
    } catch (err) {
      console.error("Error checking for updates:", err);
    }
  }

  window.addNewPlayer = async () => {
    // Get references to the modal input fields
    const nameInput = document.getElementById("player-name-input");
    const emailInput = document.getElementById("player-email-input");

    // If name input doesn't exist or is empty, exit the function
    if (!nameInput || !nameInput.value.trim()) {
      return;
    }

    const playerName = nameInput.value.trim();
    const playerEmail = emailInput ? emailInput.value.trim() : "";

    // Use the existing API endpoint to add a player
    if (playerName) {
      try {
        await fetch("./php/players.php", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // Include email in the data sent to the server if your backend supports it
          body: JSON.stringify({
            name: playerName,
            email: playerEmail,
          }),
        });

        // Reset the form
        nameInput.value = "";
        if (emailInput) emailInput.value = "";

        // Close the modal
        const modal = bootstrap.Modal.getInstance(
          document.getElementById("addPlayerModal")
        );
        if (modal) {
          modal.hide();
        }

        // Refresh the player list
        await loadStoredPlayers();
      } catch (err) {
        console.error("Error adding player:", err);
      }
    }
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

  function renderPlayersList(storedPlayers, addToSelectedPlayers) {
    const playersList = document.getElementById("players-list");
    playersList.innerHTML = "";
    if (storedPlayers.length === 0) {
      playersList.innerHTML =
        '<li class="list-group-item text-muted">No players found. Add new players to start.</li>';
      return;
    }

    storedPlayers.forEach((player, index) => {
      const listItem = document.createElement("li");
      listItem.className = "list-group-item list-group-item-action";
      listItem.innerHTML = `
            <div class="d-flex justify-content-between">
                <div>
                    <strong>${player.name}</strong><br>
                    <small>Average: ${player.average} | Legs Played: ${player.legsPlayed} | 
                    Legs Against: ${player.legsAgainst} | Last Leg: ${player.lastLeg}</small>
                </div>
                <div>
                    <a href="playerStats.html?playerId=${player.id}" class="btn btn-success btn-sm me-2" onclick="event.stopPropagation()">Stats</a>
                    <button class="btn btn-primary btn-sm me-2" onclick="event.stopPropagation(); editPlayer(${index})">Edit</button>
                    <button class="btn btn-danger btn-sm" onclick="event.stopPropagation(); deletePlayer(${index})">Delete</button>
                </div>
            </div>
        `;
      listItem.addEventListener("click", () => addToSelectedPlayers(index));
      playersList.appendChild(listItem);
    });
  }

  // Add edit player functionality
  window.editPlayer = function (index) {
    const player = storedPlayers[index];

    // Populate the form with existing player data
    document.getElementById("edit-player-id").value = player.id;
    document.getElementById("edit-player-name").value = player.name;
    document.getElementById("edit-player-email").value = player.email || "";

    // Show the modal
    const editModal = new bootstrap.Modal(
      document.getElementById("editPlayerModal")
    );
    editModal.show();

    // Set up the update button event handler
    document.getElementById("update-player-button").onclick = updatePlayer;
  };

  // Function to handle player updates
  async function updatePlayer() {
    const playerId = document.getElementById("edit-player-id").value;
    const playerName = document.getElementById("edit-player-name").value.trim();
    const playerEmail = document
      .getElementById("edit-player-email")
      .value.trim();

    if (!playerName) return;

    try {
      const response = await fetch("./php/update_player.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: playerId,
          name: playerName,
          email: playerEmail,
        }),
      });

      if (response.ok) {
        // Close the modal
        const editModal = bootstrap.Modal.getInstance(
          document.getElementById("editPlayerModal")
        );
        editModal.hide();

        // Refresh the player list
        await loadStoredPlayers();
      } else {
        console.error("Error updating player");
      }
    } catch (error) {
      console.error("Error updating player:", error);
    }
  }

  // Warn when the e-mail summary is switched on but no mail server is configured (Settings -> Mail)
  function setupEmailSummaryHint() {
    const checkbox = document.getElementById("email-summary");
    const warning = document.getElementById("email-summary-warning");
    let mailConfigured = true;

    const update = () => warning.classList.toggle("d-none", !(checkbox.checked && !mailConfigured));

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
