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

// The settings of Dart Royale on the start page (index.html): the preset of the deck, how the game ends, darts per target,
// the starting order, and two dialogs: the deck editor (quantity of every card, rewards, pot limit) and the handicaps of the
// players. The rules and the limits are those of js/royale.js (window.Royale, loaded by index.html); the server keeps the
// result as game_settings.royale_config (src/games/settings.ts cleanRoyale).

import { readArcade, setupMinigameSettings, showArcade } from "./minigameSettings.js";

const LIMIT_CHOICES = {
  rounds: { label: "Rounds", values: [5, 10, 15, 20], key: "rounds", suffix: "" },
  target: { label: "Target score", values: [50, 100, 150, 200], key: "target", suffix: " points" },
  survival: { label: "Lives", values: [1, 2, 3, 4, 5], key: "lives", suffix: "" },
};

// The text of the card editor: the type, the name and a note. Number cards are spread evenly over 1-20, bonus cards over +1 to +10.
const CARD_GROUPS = [
  ["throwing", "Throwing cards"],
  ["positive", "Positive cards"],
  ["negative", "Negative cards"],
  ["interactive", "Interactive cards"],
  ["freeze", "Freeze"],
  ["minigame", "Minigame cards"],
  ["gamble", "Optional"],
];
const CARD_NOTES = { number: "spread over 1-20", bonus: "values +1 to +10", gamble: "double the pot or lose it" };

/** The configuration as the form and the dialogs edit it. */
let state = null;
let selectedPlayers = [];

const R = () => window.Royale;
const byId = (id) => document.getElementById(id);
const text = (source, values) => window.DartScoratorLanguage?.text(source, values) ?? String(source).replace(/\{(\w+)\}/g, (m, key) => values?.[key] ?? m);

/** The state of the form as a configuration for the server and the game. */
export function readRoyaleConfig() {
  if (!state) state = clone(R().normalizeConfig({}));
  const mode = byId("royale-mode").value;
  const limit = Number(byId("royale-limit").value);
  return {
    ...state,
    preset: byId("royale-preset").value,
    mode,
    [LIMIT_CHOICES[mode].key]: limit || state[LIMIT_CHOICES[mode].key],
    attempts: Number(byId("royale-attempts").value) || 1,
    rotation: byId("royale-rotation").value,
    tiebreak: byId("royale-tiebreak").value,
    humor: byId("royale-humor").value === "1",
    arcade: readArcade(),
    // the deck of a preset is expanded by the game itself; only a custom deck is stored
    cards: byId("royale-preset").value === "custom" ? state.cards : null,
  };
}

const clone = (value) => JSON.parse(JSON.stringify(value));

function fillLimit(mode, config) {
  const choice = LIMIT_CHOICES[mode];
  const select = byId("royale-limit");
  const current = Number(config[choice.key]);
  const values = choice.values.includes(current) ? choice.values : [...choice.values, current].sort((a, b) => a - b);
  select.replaceChildren(...values.map((value) => new Option(choice.suffix ? text("{n} points", { n: value }) : String(value), String(value))));
  select.value = String(current);
  byId("royale-limit-label").textContent = text(choice.label);
}

function showSummary() {
  const config = readRoyaleConfig();
  const normalized = R().normalizeConfig(config);
  const total = R().deckOf(normalized).length;
  const miniShare = total ? (100 * (normalized.cards.miniDuel + normalized.cards.miniEvent) / total).toFixed(1) : "0";
  const extras = [config.potLimit ? text("pot limit {n}", { n: config.potLimit }) : "", Object.keys(config.handicaps || {}).length ? text("handicaps") : ""].filter(Boolean);
  byId("royale-deck-summary").textContent = [text("{n} cards", { n: total }), text("{n}% minigame cards", { n: miniShare }), ...extras].join(" · ");
}

/** Put a saved configuration into the form. */
export function showRoyaleConfig(config) {
  state = clone(R().normalizeConfig(config || {}));
  showArcade(state.arcade, state.minigames);
  byId("royale-preset").value = state.preset;
  byId("royale-mode").value = state.mode;
  fillLimit(state.mode, state);
  byId("royale-attempts").value = String(Math.min(3, state.attempts));
  byId("royale-rotation").value = state.rotation;
  byId("royale-tiebreak").value = state.tiebreak;
  byId("royale-humor").value = state.humor ? "1" : "0";
  showSummary();
}

// ---------------------------------------------------------------- the deck editor
function deckRows(cards) {
  const rows = [];
  for (const [category, title] of CARD_GROUPS) {
    const types = R().TYPE_NAMES.filter((type) => R().CARD_TYPES[type].category === category);
    rows.push(`<h6 class="royale-group">${text(title)}</h6>`);
    for (const type of types) {
      const info = R().CARD_TYPES[type];
      const name = type === "x2" ? "Multiplier ×2" : type === "x3" ? "Multiplier ×3" : type === "steal5" ? "Steal 5" : type === "steal10" ? "Steal 10" : info.title;
      rows.push(`<label class="royale-card-row">
        <span class="royale-card-name"><b>${text(name)}</b><small>${text(CARD_NOTES[type] || info.text)}</small></span>
        <input type="number" class="form-control" data-card="${type}" min="0" max="500" value="${cards[type] || 0}" aria-label="${text(name)}" />
        <span class="royale-share" data-share="${type}"></span>
      </label>`);
    }
  }
  return rows.join("");
}

function updateShares() {
  const inputs = [...byId("royale-deck-list").querySelectorAll("input[data-card]")];
  const quantities = Object.fromEntries(inputs.map((input) => [input.dataset.card, Math.max(0, Math.min(500, Math.trunc(Number(input.value)) || 0))]));
  const total = Object.values(quantities).reduce((sum, value) => sum + value, 0);
  inputs.forEach((input) => {
    const share = byId("royale-deck-list").querySelector(`[data-share="${input.dataset.card}"]`);
    share.textContent = total ? `${((100 * quantities[input.dataset.card]) / total).toFixed(1)}%` : "–";
  });
  byId("royale-deck-total").textContent = text("{n} cards in the deck", { n: total });
  byId("royale-deck-save").disabled = quantities.number + quantities.bull + quantities.wildcard < 1;
}

function openDeckEditor(cards, config) {
  byId("royale-deck-list").innerHTML = deckRows(cards);
  byId("royale-reward-base").value = config.reward.base;
  byId("royale-reward-step").value = config.reward.step;
  byId("royale-pot-limit").value = config.potLimit;
  updateShares();
  bootstrap.Modal.getOrCreateInstance(byId("royaleDeckModal")).show();
}

// ---------------------------------------------------------------- the handicaps
async function loadSelectedPlayers() {
  try {
    const response = await fetch("./php/load_players.php");
    const list = await response.json();
    selectedPlayers = Array.isArray(list) ? list.map((player) => ({ id: player.id, name: player.name })) : [];
  } catch (error) {
    selectedPlayers = [];
  }
}

function handicapRows(handicaps) {
  if (!selectedPlayers.length) return `<p class="panel-hint">${text("Select the players first.")}</p>`;
  return selectedPlayers.map((player) => {
    const entry = handicaps[String(player.id)] || {};
    return `<div class="royale-handicap-row" data-player="${player.id}">
      <span class="royale-card-name"><b>${text(player.name)}</b></span>
      <label>${text("Start points")} <input type="number" class="form-control" data-field="points" min="0" max="1000" value="${entry.points || 0}" /></label>
      <label>${text("Darts per target")} <select class="form-select" data-field="attempts">
        <option value="">${text("As set")}</option>${[1, 2, 3, 4, 5].map((n) => `<option value="${n}"${entry.attempts === n ? " selected" : ""}>${n}</option>`).join("")}
      </select></label>
    </div>`;
  }).join("");
}

// ---------------------------------------------------------------- wiring
/** Connect the form and the dialogs. save() stores the settings (settings_tools.js updateGameSettings). */
export function setupRoyaleSettings(save) {
  const preset = byId("royale-preset");
  const mode = byId("royale-mode");

  const changed = () => {
    showSummary();
    save();
  };
  preset.addEventListener("change", () => {
    const value = preset.value;
    state.preset = value;
    // a preset brings its own deck and number of darts; a custom deck starts from the classic one and is edited at once
    const base = R().normalizeConfig({ preset: value === "custom" ? "classic" : value });
    state.minigames.frequency = base.minigames.frequency;
    state.cards = clone(base.cards);
    state.disabled = [];
    byId("royale-attempts").value = String(Math.min(3, R().normalizeConfig({ preset: value === "custom" ? "classic" : value }).attempts));
    changed();
    if (value === "custom") openDeckEditor(state.cards, readRoyaleConfig());
  });
  mode.addEventListener("change", () => {
    fillLimit(mode.value, state);
    changed();
  });
  ["royale-limit", "royale-attempts", "royale-rotation", "royale-tiebreak", "royale-humor"].forEach((id) => byId(id).addEventListener("change", changed));

  byId("royale-deck-open").addEventListener("click", () => {
    const config = R().normalizeConfig(readRoyaleConfig());
    openDeckEditor(config.cards, config);
  });
  byId("royale-deck-list").addEventListener("input", updateShares);
  byId("royale-deck-reset").addEventListener("click", () => {
    const base = R().normalizeConfig({ preset: preset.value === "custom" ? "classic" : preset.value, minigames: state.minigames }).cards;
    byId("royale-deck-list").innerHTML = deckRows(base);
    updateShares();
  });
  byId("royale-deck-save").addEventListener("click", () => {
    const cards = {};
    byId("royale-deck-list").querySelectorAll("input[data-card]").forEach((input) => {
      cards[input.dataset.card] = Math.max(0, Math.min(500, Math.trunc(Number(input.value)) || 0));
    });
    state.cards = cards;
    state.disabled = [];
    state.preset = "custom";
    preset.value = "custom";
    state.reward = { base: Math.max(1, Number(byId("royale-reward-base").value) || 1), step: Math.max(0, Number(byId("royale-reward-step").value) || 0) };
    state.potLimit = Math.max(0, Number(byId("royale-pot-limit").value) || 0);
    bootstrap.Modal.getInstance(byId("royaleDeckModal"))?.hide();
    changed();
  });

  byId("royale-handicap-open").addEventListener("click", async () => {
    await loadSelectedPlayers();
    byId("royale-handicap-list").innerHTML = handicapRows(state.handicaps || {});
    bootstrap.Modal.getOrCreateInstance(byId("royaleHandicapModal")).show();
  });
  byId("royale-handicap-save").addEventListener("click", () => {
    const handicaps = {};
    byId("royale-handicap-list").querySelectorAll(".royale-handicap-row").forEach((row) => {
      const points = Math.max(0, Math.min(1000, Math.trunc(Number(row.querySelector('[data-field="points"]').value)) || 0));
      const attempts = Number(row.querySelector('[data-field="attempts"]').value) || null;
      if (points > 0 || attempts) handicaps[row.dataset.player] = { points, attempts };
    });
    state.handicaps = handicaps;
    bootstrap.Modal.getInstance(byId("royaleHandicapModal"))?.hide();
    changed();
  });
  setupMinigameSettings({
    read: readRoyaleConfig,
    update(minigames, applyFrequency) {
      if (state.preset === "custom" && applyFrequency) state.cards = R().rebalanceMinigameCards(state.cards, minigames.frequency);
      state.minigames = minigames;
      showArcade(readArcade(), minigames);
      changed();
    },
    save: changed,
    loadPlayers: async () => {
      await loadSelectedPlayers();
      return selectedPlayers;
    },
  });
}
