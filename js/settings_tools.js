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

import { readRoyaleConfig, setupRoyaleSettings, showRoyaleConfig } from "./royaleSettings.js";

export { readRoyaleConfig };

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

// ---- Cricket: scoring variant, numbers and bull rule (js/cricket.js normalizeConfig, src/games/settings.ts cleanCricket)
const CRICKET_CLASSIC = [20, 19, 18, 17, 16, 15];
const CRICKET_PICK_COUNT = CRICKET_CLASSIC.length;
const CRICKET_DEFAULTS = { variant: "standard", numbers: "classic", customNumbers: CRICKET_CLASSIC, bullLast: false };
// The six numbers of a custom game, highest first; set by the form or the saved settings and chosen in the numbers dialog
let cricketCustomNumbers = [...CRICKET_CLASSIC];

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
  return {
    variant: document.getElementById("cricket-variant").value || CRICKET_DEFAULTS.variant,
    numbers: document.getElementById("cricket-numbers").value || CRICKET_DEFAULTS.numbers,
    customNumbers: [...cricketCustomNumbers],
    bullLast: document.getElementById("cricket-bull-last").value === "1",
  };
}

// "20 · 19 · 18 · 17 · 16 · 15 · Bull" for the button that opens the numbers dialog
function showCricketCustomNumbers() {
  document.getElementById("cricket-custom-summary").textContent = [...cricketCustomNumbers, "Bull"].join(" · ");
}

function showCricketConfig(config) {
  const c = { ...CRICKET_DEFAULTS, ...(config || {}) };
  const numbers = Array.isArray(c.customNumbers) ? [...new Set(c.customNumbers.map(Number))] : [];
  cricketCustomNumbers = numbers.length === CRICKET_PICK_COUNT ? numbers.sort((a, b) => b - a) : [...CRICKET_CLASSIC];
  document.getElementById("cricket-variant").value = c.variant;
  document.getElementById("cricket-numbers").value = ["classic", "custom", "random"].includes(c.numbers) ? c.numbers : "classic";
  document.getElementById("cricket-bull-last").value = c.bullLast === true ? "1" : "0";
  showCricketCustomNumbers();
}

/** The dialog in which the six numbers of a custom Cricket game are picked. onSave(numbers) gets them highest first. */
function setupCricketNumbersDialog(onSave) {
  const element = document.getElementById("cricketNumbersModal");
  const grid = document.getElementById("cricket-pick-grid");
  const count = document.getElementById("cricket-pick-count");
  const save = document.getElementById("cricket-pick-save");
  let picked = new Set();

  for (let n = 20; n >= 1; n--) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn btn-outline-primary cricket-pick";
    button.dataset.n = String(n);
    button.textContent = String(n);
    grid.appendChild(button);
  }

  const refresh = () => {
    const full = picked.size >= CRICKET_PICK_COUNT;
    grid.querySelectorAll(".cricket-pick").forEach((button) => {
      const on = picked.has(Number(button.dataset.n));
      button.classList.toggle("active", on);
      button.setAttribute("aria-pressed", String(on));
      button.disabled = full && !on;
    });
    count.textContent = `${picked.size} of ${CRICKET_PICK_COUNT} selected`;
    save.disabled = !full;
  };

  grid.addEventListener("click", (event) => {
    const button = event.target.closest(".cricket-pick");
    if (!button || button.disabled) return;
    const n = Number(button.dataset.n);
    if (picked.has(n)) picked.delete(n);
    else picked.add(n);
    refresh();
  });
  document.getElementById("cricket-pick-clear").addEventListener("click", () => {
    picked.clear();
    refresh();
  });
  save.addEventListener("click", () => {
    if (picked.size !== CRICKET_PICK_COUNT) return;
    onSave([...picked].sort((a, b) => b - a));
    bootstrap.Modal.getInstance(element)?.hide();
  });

  return () => {
    picked = new Set(cricketCustomNumbers);
    refresh();
    bootstrap.Modal.getOrCreateInstance(element).show();
  };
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
  document.getElementById("royale-group").classList.toggle("d-none", type !== "royale");
  document.getElementById("arcade-group").classList.toggle("d-none", type !== "arcade");
  const usesRounds = type === "royale" || type === "arcade";
  ["game-format", "sets", "legs"].forEach((id) => document.getElementById(id).closest(".setting").classList.toggle("d-none", usesRounds));
  document.getElementById("cricket-custom-row").classList.toggle(
    "d-none", type !== "cricket" || document.getElementById("cricket-numbers").value !== "custom");
  document.getElementById("around-group").classList.toggle("d-none", type !== "around");
  document.getElementById("rules-group").classList.toggle("d-none", usesRounds || ["connect4", "cricket", "around"].includes(type));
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
  showRoyaleConfig(pick("royale_config", "royaleConfig"));
  const around = pick("around_config", "aroundConfig");
  set("around-direction", around?.direction ?? "ascending");
  set("around-bull", around?.bull === false ? "0" : "1");
  set("around-announcements", around?.announcements ?? "off");
  applyGameTypeUI();
  updateRuleSupport();
  document.getElementById("email-summary").value =
    Number(gameSettings.email_summary ?? gameSettings.emailSummary ?? 0) === 1 ? "1" : "0";
  document.getElementById("bull-off").value =
    Number(gameSettings.bull_off ?? gameSettings.bullOff ?? 0) === 1 ? "1" : "0";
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
    gameSettings.bull_off = document.getElementById("bull-off").value === "1" ? 1 : 0;
    gameSettings.connect_config = readConnectConfig();
    gameSettings.cricket_config = readCricketConfig();
    gameSettings.royale_config = readRoyaleConfig();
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
  document.getElementById("bull-off").addEventListener("change", updateGameSettings);
  document.getElementById("cricket-variant").addEventListener("change", updateGameSettings);
  setupRoyaleSettings(updateGameSettings);
  document.getElementById("cricket-bull-last").addEventListener("change", updateGameSettings);
  const openCricketNumbers = setupCricketNumbersDialog((numbers) => {
    cricketCustomNumbers = numbers;
    showCricketCustomNumbers();
    updateGameSettings();
  });
  document.getElementById("cricket-custom-open").addEventListener("click", openCricketNumbers);
  document.getElementById("cricket-numbers").addEventListener("change", (event) => {
    updateGameSettings();
    if (event.target.value === "custom") openCricketNumbers();
  });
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
