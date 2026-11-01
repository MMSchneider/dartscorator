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
  document.getElementById("game-type").value = gameSettings.game_type;
  document.getElementById("checkin-rule").value = gameSettings.checkin_rule;
  document.getElementById("checkout-rule").value = gameSettings.checkout_rule;
  document.getElementById("sets").value = gameSettings.sets;
  document.getElementById("legs").value = gameSettings.legs;
  document.getElementById("game-format").value = gameSettings.game_format;
  document.getElementById("speech-language").value =
    gameSettings.speech_language;
  document.getElementById("email-summary").checked =
    Number(gameSettings.email_summary ?? gameSettings.emailSummary ?? 0) === 1;

  const speechTypeElement = document.querySelector(
    `input[name="speech-type"][value="${gameSettings.speech_type}"]`
  );
  if (speechTypeElement) {
    speechTypeElement.checked = true;
  }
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
    gameSettings.speech_language =
      document.getElementById("speech-language").value;
    gameSettings.speech_type = document.querySelector(
      'input[name="speech-type"]:checked'
    ).value;
    gameSettings.email_summary = document.getElementById("email-summary").checked ? 1 : 0;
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
  const speechLanguageElement = document.getElementById("speech-language");
  if (speechLanguageElement) {
    speechLanguageElement.addEventListener("change", function () {
      updateGameSettings();
    });
  }
  document.querySelectorAll('input[name="speech-type"]').forEach((element) => {
    element.addEventListener("change", function () {
      updateGameSettings();
    });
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
