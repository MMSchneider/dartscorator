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

// Read and populate the home page's match settings and register changes for saving.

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

// ---- Connect Four: the settings of the game type (js/connectFour.js has the same limits, php/game_settings_schema.php checks them)
const CONNECT_DEFAULTS = { rows: 4, columns: 5, singles: true, doubles: false, triples: false, multipliersCountAsSingles: true, multiStrike: false };

function fillConnectSelects() {
  ["c4-rows", "c4-columns"].forEach((id) => {
    const select = document.getElementById(id);
    if (!select || select.options.length) return;
    for (let n = 4; n <= 8; n++) select.add(new Option(String(n), String(n)));
  });
}

// The settings of the form (at least one kind of target stays on)
export function readConnectConfig() {
  const checked = (id) => Boolean(document.getElementById(id) && document.getElementById(id).checked);
  const config = {
    rows: Number(document.getElementById("c4-rows").value) || CONNECT_DEFAULTS.rows,
    columns: Number(document.getElementById("c4-columns").value) || CONNECT_DEFAULTS.columns,
    singles: checked("c4-singles"),
    doubles: checked("c4-doubles"),
    triples: checked("c4-triples"),
    multipliersCountAsSingles: document.getElementById("c4-multipliers").value !== "0",
    multiStrike: document.getElementById("c4-multipliers").value === "2",
  };
  if (!config.singles && !config.doubles && !config.triples) config.singles = true;
  return config;
}

function showConnectConfig(config) {
  const c = { ...CONNECT_DEFAULTS, ...(config || {}) };
  document.getElementById("c4-rows").value = String(c.rows);
  document.getElementById("c4-columns").value = String(c.columns);
  document.getElementById("c4-singles").checked = Boolean(c.singles);
  document.getElementById("c4-doubles").checked = Boolean(c.doubles);
  document.getElementById("c4-triples").checked = Boolean(c.triples);
  document.getElementById("c4-multipliers").value = c.multiStrike ? "2" : c.multipliersCountAsSingles ? "1" : "0";
}

// ---- Cricket: the scoring variant (js/cricket.js, php/game_settings_schema.php)
const CRICKET_DEFAULTS = { variant: "standard" };

const RULE_SUPPORT = {
  checkin: {
    Straight: [true, "Enforced by the scorer."],
    Double: [false, "Manual rule — Double in is not enforced."],
    Bulls: [false, "Manual rule — Bulls in is not enforced."],
  },
  checkout: {
    Straight: [true, "Enforced by the scorer."],
    Double: [true, "Enforced by the scorer."],
    Bulls: [false, "Manual rule — Bulls out is not enforced."],
  },
};

function updateRuleSupport() {
  [["checkin", "checkin-rule"], ["checkout", "checkout-rule"]].forEach(([kind, selectId]) => {
    const select = document.getElementById(selectId);
    const note = document.getElementById(`${kind}-support`);
    if (!select || !note) return;
    const [enforced, text] = RULE_SUPPORT[kind][select.value] || [false, "Manual rule — this option is not enforced."];
    note.classList.toggle("is-manual", !enforced);
    note.innerHTML = `<i class="fas ${enforced ? "fa-circle-check" : "fa-triangle-exclamation"}" aria-hidden="true"></i><span>${text}</span>`;
  });
}

export function readCricketConfig() {
  return { variant: document.getElementById("cricket-variant").value || CRICKET_DEFAULTS.variant };
}

function showCricketConfig(config) {
  const c = { ...CRICKET_DEFAULTS, ...(config || {}) };
  document.getElementById("cricket-variant").value = c.variant;
}

export function readAroundConfig() {
  return {
    direction: document.getElementById("around-direction").value,
    bull: document.getElementById("around-bull").value === "1",
    announcements: document.getElementById("around-announcements").value,
  };
}

export function applyGameTypeUI() {
  const type = document.getElementById("game-type").value;
  document.getElementById("connect-group").classList.toggle("d-none", type !== "connect4");
  document.getElementById("cricket-group").classList.toggle("d-none", type !== "cricket");
  document.getElementById("around-group").classList.toggle("d-none", type !== "around");
  document.getElementById("rules-group").classList.toggle("d-none", ["connect4", "cricket", "around"].includes(type));
}

/** Load the game form from either fresh defaults or saved database settings. */
export function populateFormFields(gameSettings) {
  fillConnectSelects();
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
  // Match the form's canonical values even when older settings use title case.
  const format = String(pick("game_format", "gameFormat") ?? "").trim().toLowerCase();
  set("game-format", format === "best of" ? "Best of" : "First to");
  showConnectConfig(pick("connect_config", "connectConfig"));
  showCricketConfig(pick("cricket_config", "cricketConfig"));
  const around = pick("around_config", "aroundConfig");
  set("around-direction", around?.direction ?? "ascending");
  set("around-bull", around?.bull === false ? "0" : "1");
  set("around-announcements", around?.announcements ?? "off");
  applyGameTypeUI();
  updateRuleSupport();
  document.getElementById("email-summary").value =
    Number(gameSettings.email_summary ?? gameSettings.emailSummary ?? 0) === 1 ? "1" : "0";
}

export async function attachSettingsListeners(gameSettings, saveSettings) {
  const updateGameSettings = async () => {
    gameSettings.game_type = document.getElementById("game-type").value;
    gameSettings.checkin_rule = document.getElementById("checkin-rule").value;
    gameSettings.checkout_rule = document.getElementById("checkout-rule").value;
    gameSettings.sets = parseInt(document.getElementById("sets").value, 10);
    gameSettings.legs = parseInt(document.getElementById("legs").value, 10);
    gameSettings.game_format = document.getElementById("game-format").value;
    gameSettings.email_summary = document.getElementById("email-summary").value === "1" ? 1 : 0;
    gameSettings.connect_config = readConnectConfig();
    gameSettings.cricket_config = readCricketConfig();
    gameSettings.around_config = readAroundConfig();
    applyGameTypeUI();
    updateRuleSupport();
    console.log("GAME SETTINGS AFTER CHANGE", gameSettings);
    await saveSettings(gameSettings);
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
    gameSettings.legs = parseInt(this.value, 10);
    await validateLegs(gameSettings, saveSettings);
  });
  document
    .getElementById("game-format")
    .addEventListener("change", async function () {
      gameSettings.game_format = this.value;
      await validateLegs(gameSettings, saveSettings);
    });
  document.getElementById("email-summary").addEventListener("change", updateGameSettings);
  document.getElementById("cricket-variant").addEventListener("change", updateGameSettings);
  ["around-direction", "around-bull", "around-announcements"].forEach((id) => {
    document.getElementById(id).addEventListener("change", updateGameSettings);
  });

  // Connect Four: at least one kind of target stays on
  ["c4-rows", "c4-columns", "c4-multipliers"].forEach((id) => document.getElementById(id).addEventListener("change", updateGameSettings));
  ["c4-singles", "c4-doubles", "c4-triples"].forEach((id) =>
    document.getElementById(id).addEventListener("change", (event) => {
      if (!["c4-singles", "c4-doubles", "c4-triples"].some((other) => document.getElementById(other).checked)) event.target.checked = true;
      updateGameSettings();
    })
  );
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
