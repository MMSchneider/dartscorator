export async function validateLegs(gameSettings, saveSettings) {
  const legsInput = document.getElementById("legs");
  const legsValue = parseInt(legsInput.value, 10);

  if (gameSettings.gameFormat === "Best Of" && legsValue % 2 === 0) {
    legsInput.classList.add("is-invalid");
  } else {
    legsInput.classList.remove("is-invalid");
    gameSettings.legs = legsValue;
    await saveSettings(gameSettings); // Call saveSettings after updating gameSettings
  }
}

export function populateDropdown(id) {
  const dropdown = document.getElementById(id);
  for (let i = 1; i <= 21; i++) {
    const option = document.createElement("option");
    option.value = i;
    option.textContent = i;
    dropdown.appendChild(option);
  }
}

export function populateFormFields(gameSettings) {
  // The server answers with snake_case keys, or camelCase defaults on a new installation
  const pick = (snake, camel) => gameSettings[snake] ?? gameSettings[camel];
  const set = (id, value) => {
    if (value !== undefined && value !== null) document.getElementById(id).value = value;
  };
  set("game-type", pick("game_type", "gameType"));
  set("checkin-rule", pick("checkin_rule", "checkinRule"));
  set("checkout-rule", pick("checkout_rule", "checkoutRule"));
  set("sets", gameSettings.sets);
  set("legs", gameSettings.legs);
  set("game-format", pick("game_format", "gameFormat"));
  document.getElementById("email-summary").value =
    Number(gameSettings.email_summary ?? gameSettings.emailSummary ?? 0) === 1 ? "1" : "0";
}

export async function attachSettingsListeners(gameSettings, saveSettings) {
  let isUpdating = false;

  const updateGameSettings = async () => {
    if (isUpdating) return;
    isUpdating = true;

    gameSettings.game_type = document.getElementById("game-type").value;
    gameSettings.checkin_rule = document.getElementById("checkin-rule").value;
    gameSettings.checkout_rule = document.getElementById("checkout-rule").value;
    gameSettings.sets = parseInt(document.getElementById("sets").value, 10);
    gameSettings.legs = parseInt(document.getElementById("legs").value, 10);
    gameSettings.game_format = document.getElementById("game-format").value;
    gameSettings.email_summary = document.getElementById("email-summary").value === "1" ? 1 : 0;
    console.log("GAME SETTINGS AFTER CHANGE", gameSettings);
    await saveSettings(gameSettings);
    isUpdating = false;
  };

  document
    .getElementById("game-type")
    .addEventListener("change", updateGameSettings);
  document
    .getElementById("checkin-rule")
    .addEventListener("change", updateGameSettings);
  document
    .getElementById("checkout-rule")
    .addEventListener("change", updateGameSettings);
  document
    .getElementById("sets")
    .addEventListener("change", updateGameSettings);
  document.getElementById("legs").addEventListener("change", async function () {
    if (isUpdating) return;
    isUpdating = true;

    gameSettings.legs = parseInt(this.value, 10);
    await validateLegs(gameSettings, saveSettings);

    isUpdating = false;
  });
  document
    .getElementById("game-format")
    .addEventListener("change", async function () {
      if (isUpdating) return;
      isUpdating = true;

      gameSettings.game_format = this.value;
      await validateLegs(gameSettings, saveSettings);

      isUpdating = false;
    });
  document.getElementById("email-summary").addEventListener("change", updateGameSettings);
}

export function renderPlayersList(storedPlayers, addToSelectedPlayers) {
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
                <button class="btn btn-danger btn-sm" onclick="deletePlayer(${index})">Delete</button>
            </div>
        `;
    listItem.addEventListener("click", () => addToSelectedPlayers(index));
    playersList.appendChild(listItem);
  });
}
