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

// Dashboard controls for the shared minigame registry, arcade setup, and isolated practice.
const byId = (id) => document.getElementById(id);
const M = () => window.Minigames;
const t = (source, values = {}) => window.DartScoratorLanguage?.text(source, values)
  ?? source.replace(/\{(\w+)\}/g, (match, key) => values[key] ?? match);
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
const h = (source) => esc(t(source));
const frequencyNames = { off: "Off", occasional: "Occasional", balanced: "Balanced", party: "Party", madness: "Minigame Madness" };
const opponentNames = { manual: "Manual", random: "Random", leader: "Leader", nearest: "Nearest score", leastRecent: "Least recently challenged" };
const rewards = { standard: "Standard", highStakes: "High Stakes", jackpot: "Jackpot", steal: "Steal", doubleOrNothing: "Double or Nothing", shield: "Shield", survival: "Survival", coop: "Cooperative" };
const eventRewards = ["standard", "highStakes", "jackpot"];
const categories = { duel: "Duel", multi: "Multiplayer", coop: "Cooperative" };

/** Read the arcade form for game settings, including the tournament setup retained in single mode. */
export function readArcade() {
  return {
    mode: byId("arcade-mode").value,
    game: byId("arcade-game").value,
    rounds: M().clampInt(byId("arcade-rounds").value, 1, 30, 5),
    games: Array.from(byId("arcade-pool").querySelectorAll(":checked"), (box) => box.value),
  };
}

/** Switch the relevant arcade controls between single and tournament modes. */
function updateArcadeMode() {
  const single = byId("arcade-mode").value === "single";
  byId("arcade-game-field").classList.toggle("d-none", !single);
  for (const id of ["arcade-rounds-field", "arcade-pool-field"]) byId(id).classList.toggle("d-none", single);
}

/** Populate the arcade form from the registry and saved configuration. */
export function showArcade(arcade, config) {
  const defs = M().list();
  const enabled = defs.filter((def) => config.enabled[def.key]);
  byId("arcade-mode").value = arcade.mode;
  byId("arcade-game").replaceChildren(...enabled.map((def) => new Option(t(def.name), def.key)));
  byId("arcade-game").value = enabled.some((def) => def.key === arcade.game) ? arcade.game : (enabled[0]?.key ?? "");
  byId("arcade-rounds").value = arcade.rounds;
  byId("arcade-pool").innerHTML = defs.map((def) => {
    const disabled = !config.enabled[def.key] || !config.weights[def.key];
    return `<label><input class="form-check-input" type="checkbox" value="${esc(def.key)}"${disabled ? " disabled" : ""}${arcade.games.includes(def.key) ? " checked" : ""}> ${h(def.name)}</label>`;
  }).join("");
  updateArcadeMode();
}

/** Render a select, bounded integer, or toggle using the registry's parameter metadata. */
function control(name, label, value, spec = {}) {
  let field;
  if (spec.options) {
    const options = Object.entries(spec.options).map(([key, title]) =>
      `<option value="${esc(key)}"${String(value) === key ? " selected" : ""}>${h(title)}</option>`).join("");
    field = `<select class="form-select" name="${name}">${options}</select>`;
  } else if (spec.type === "bool") {
    field = `<input class="form-check-input" name="${name}" type="checkbox"${value ? " checked" : ""}>`;
  } else {
    field = `<input class="form-control" name="${name}" type="number" min="${spec.min}" max="${spec.max}" value="${esc(value)}">`;
  }
  return `<label>${h(label)}${field}</label>`;
}

/** Settings that apply across the deck and roster. Per-game overrides are edited in a separate form. */
function generalFields(config, players) {
  const num = (key, label, max) => control(key, label, config[key], { min: 0, max });
  const frequency = Object.fromEntries(Object.entries(frequencyNames).map(([key, label]) => [key, `${t(label)} (${M().FREQUENCY[key]}%)`]));
  const difficulty = { "-1": "Harder", 0: "Default", 1: "Easier" };
  return [
    control("frequency", "Minigame frequency", config.frequency, { options: frequency }),
    control("opponent", "Opponent selection", config.opponent, { options: opponentNames }),
    num("cooldown", "Turns between minigames", 20),
    num("maxPerRound", "Max per round (0 = unlimited)", 20),
    num("repeatProtection", "Avoid repeating the last games", 20),
    num("autoReady", "Auto-ready seconds (0 = off)", 30),
    control("fair", "Equal throwing opportunities", config.fair, { type: "bool" }),
    control("duelReward", "Default duel reward", config.duelReward, { options: Object.fromEntries(Object.entries(rewards).filter(([key]) => key !== "coop")) }),
    control("eventReward", "Default multiplayer reward", config.eventReward, { options: Object.fromEntries(eventRewards.map((key) => [key, rewards[key]])) }),
    ...Object.entries(config.points).map(([key, value]) => control(`points.${key}`, `${t(rewards[key])} · ${t("Points")}`, value, { min: 1, max: 100 })),
    ...players.map(({ id, name }) => control(`difficulty.${Number(id)}`, name, config.difficulty[id] || 0, { options: difficulty })),
  ].join("");
}

/** Build the configuration and artwork panel for the active registry entry. */
function gameFields(def, config) {
  const key = def.key;
  const allowedRewards = def.category === "duel" ? Object.keys(rewards).filter((type) => type !== "coop") : [...eventRewards, "coop"];
  const rewardChoices = { "": "Default", ...Object.fromEntries(allowedRewards.map((type) => [type, rewards[type]])) };
  return [
    control("enabled", "Enabled", config.enabled[key], { type: "bool" }),
    control("weight", "Selection weight", config.weights[key], { min: 0, max: 100 }),
    control("reward", "Reward", config.rewardOf[key] || "", { options: rewardChoices }),
    ...Object.entries(def.params).map(([name, spec]) => control(`params.${name}`, spec.label || name, config.params[key][name], spec.type === "choice"
      ? { options: Object.fromEntries(spec.options.map((value) => [value, String(value)])) } : spec)),
  ].join("");
}

/** Read simulator JSON locally and show its reported frequencies, duration, results and rewards. */
async function showReport(file, destination) {
  destination.replaceChildren();
  if (!file) return;
  try {
    const result = JSON.parse(await file.text());
    if (result.kind !== "royale-simulation" || !Array.isArray(result.main?.minigames?.games)) throw new Error();
    const stats = result.main.minigames;
    const numeric = (value) => Number.isFinite(value) ? String(Math.round(value * 100) / 100) : "–";
    const rows = stats.games.slice(0, M().list().length).map((game) => {
      const def = M().get(game.key);
      return `<tr><th scope="row">${def ? h(def.name) : "–"}</th>${[game.played, game.draws, game.avgThrows, game.maxThrows, game.firstSeatWinRate * 100, game.pointsAwarded, game.pointsTaken].map((n) => `<td>${numeric(n)}</td>`).join("")}</tr>`;
    }).join("");
    destination.innerHTML = `<p>${esc(t("{games} games · {played} minigames played · {skipped} cards skipped", { games: numeric(result.main.games), played: numeric(stats.played), skipped: numeric(stats.skipped) }))}</p>
      <div class="table-responsive"><table class="table table-sm"><thead><tr>${["Minigame", "Played", "Draws", "Average throws", "Max throws", "First player wins (%)", "Points awarded", "Points taken"].map((label) => `<th scope="col">${h(label)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>`;
  } catch {
    destination.textContent = t("Choose a JSON report from the minigame simulator.");
  }
}

/** Wire the arcade controls and a draft-based admin dialog. Test play never uses the live game or its player records. */
export function setupMinigameSettings({ read, update, save, loadPlayers }) {
  const modal = byId("minigameSettingsModal");
  const body = byId("minigame-settings-body");
  let draft;
  let preset;
  let key = M().list()[0].key;
  let players = [];
  let sample = null;
  let frequencyChanged = false;
  let opening = false;

  /** Render the current draft. The previous playtest stage is cleared before removing its timers. */
  function render() {
    const previous = byId("minigame-test-stage");
    if (previous) window.MinigameView.clear(previous);
    const def = M().get(key);
    const options = M().list().map((entry) => `<option value="${esc(entry.key)}"${entry.key === key ? " selected" : ""}>${String(entry.id).padStart(2, "0")} · ${h(entry.name)}</option>`).join("");
    body.innerHTML = `
      <details open><summary>${h("Deck, rewards and player difficulty")}</summary><div class="minigame-admin-fields" id="minigame-general-fields">${generalFields(draft, players)}</div></details>
      <hr>
      <div class="minigame-admin-game">
        <div class="minigame-admin-art">${window.MinigameCards.svg(key, { title: t(def.name), text: t(def.summary), idPrefix: "admin-card" })}</div>
        <div><label for="minigame-entry">${h("Minigame")}</label><select class="form-select" id="minigame-entry">${options}</select>
          <p class="panel-hint my-2">${h(categories[def.category])} · ${esc(t("Difficulty {n}/3", { n: def.difficulty }))} · ${esc(t("About {n} seconds", { n: def.duration }))}</p>
          <div class="minigame-admin-fields" id="minigame-game-fields">${gameFields(def, draft)}</div>
          <button type="button" class="btn btn-outline-primary mt-2" id="minigame-test">${h("Test this minigame")}</button>
        </div>
      </div>
      <section id="minigame-test-panel" hidden>
        <div id="minigame-test-stage"></div>
        <fieldset class="minigame-test-darts" id="minigame-test-darts">
          <legend class="form-label">${h("Test dart")}</legend>
          <label>${h("Multiplier")} <select id="minigame-test-multiplier" class="form-select"><option value="S">×1</option><option value="D">×2</option><option value="T">×3</option></select></label>
          <div class="minigame-test-numbers">${[0, ...Array.from({ length: 20 }, (_, i) => i + 1), 25].map((n) => `<button type="button" class="btn btn-outline-secondary" data-test-dart="${n}">${n === 0 ? h("Miss") : n}</button>`).join("")}</div>
        </fieldset>
      </section>
      <hr>
      <label for="minigame-report">${h("Simulation results (.json)")}</label>
      <input type="file" id="minigame-report" class="form-control" accept=".json,application/json">
      <div id="minigame-report-output" class="mt-2" aria-live="polite"></div>`;
  }

  /** Use the real gameplay component and forward its actions to an in-memory rules state. */
  function renderSample() {
    const stage = byId("minigame-test-stage");
    const desc = M().view(sample);
    byId("minigame-test-darts").disabled = !desc.input.dart;
    window.MinigameView.render(stage, desc, {
      t,
      onAction(id, payload) {
        if (id === "ready") M().ready(sample);
        else if (id === "continue") {
          window.MinigameView.clear(stage);
          byId("minigame-test-panel").hidden = true;
          sample = null;
          return;
        } else M().action(sample, id, payload);
        renderSample();
      },
    });
  }

  /** Apply a field edit to the current draft, preserving boolean and numeric parameter types. */
  function setField(input, gameField) {
    const value = input.type === "checkbox" ? input.checked : input.type === "number"
      ? M().clampInt(input.value, Number(input.min), Number(input.max), Number(input.min)) : input.value;
    const [field, property] = input.name.split(".");
    if (gameField) {
      if (field === "params") {
        const spec = M().get(key).params[property];
        draft.params[key][property] = spec.type === "choice" ? spec.options.find((item) => String(item) === value) : value;
      } else {
        const maps = { enabled: draft.enabled, weight: draft.weights, reward: draft.rewardOf };
        maps[field][key] = value;
      }
    } else if (property) draft[field][property] = value;
    else {
      if (field === "frequency") frequencyChanged = true;
      draft[field] = value;
    }
  }

  /** Open a fresh draft from saved settings and the current player roster. */
  async function open() {
    if (opening) return;
    opening = true;
    try {
      const config = read();
      draft = M().clone(config.minigames);
      preset = config.preset;
      frequencyChanged = false;
      sample = null;
      players = await loadPlayers();
      render();
      bootstrap.Modal.getOrCreateInstance(modal).show();
    } finally {
      opening = false;
    }
  }

  for (const id of ["royale-minigames-open", "arcade-minigames-open"]) byId(id).addEventListener("click", open);
  byId("arcade-group").addEventListener("change", () => { updateArcadeMode(); save(); });
  modal.addEventListener("hidden.bs.modal", () => {
    const stage = byId("minigame-test-stage");
    if (stage) window.MinigameView.clear(stage);
    sample = null;
  });
  body.addEventListener("change", ({ target }) => {
    if (target.id === "minigame-entry") { key = target.value; sample = null; render(); }
    else if (target.id === "minigame-report") showReport(target.files[0], byId("minigame-report-output"));
    else if (target.name && target.closest("#minigame-general-fields, #minigame-game-fields")) setField(target, Boolean(target.closest("#minigame-game-fields")));
  });
  body.addEventListener("click", ({ target }) => {
    if (target.closest("#minigame-test")) {
      const def = M().get(key);
      const seats = Array.from({ length: def.minPlayers }, (_, i) => i);
      sample = M().create(key, { players: seats, names: seats.map((i) => t("Player {n}", { n: i + 1 })), config: draft });
      byId("minigame-test-panel").hidden = false;
      renderSample();
      byId("minigame-test-stage").scrollIntoView({ block: "nearest" });
    } else if (sample && target.closest("[data-test-dart]") && M().view(sample).input.dart) {
      const n = Number(target.closest("[data-test-dart]").dataset.testDart);
      const m = byId("minigame-test-multiplier").value;
      if (n !== 25 || m !== "T") M().dart(sample, { n, m });
      renderSample();
    }
  });
  byId("minigame-reset").addEventListener("click", () => {
    draft = window.Royale.normalizeConfig({ preset }).minigames;
    frequencyChanged = true;
    sample = null;
    render();
  });
  byId("minigame-save").addEventListener("click", () => {
    update(M().normalizeConfig(draft), frequencyChanged);
    bootstrap.Modal.getInstance(modal)?.hide();
  });
}
