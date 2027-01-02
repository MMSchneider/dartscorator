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

// X01 sound preferences share the sound settings and volume used by every output.
(function () {
  const modal = document.getElementById("gameSoundModal");
  const form = document.getElementById("gameSoundForm");
  const controls = document.getElementById("gameSoundControls");
  const volume = document.getElementById("gameSoundVolume");
  const level = document.getElementById("gameSoundVolumeValue");
  const mode = document.getElementById("gameSoundScore");
  const darts = document.getElementById("gameSoundDarts");
  const names = document.getElementById("gameSoundNames");
  const calls = document.getElementById("gameSoundCalls");
  const events = document.getElementById("gameSoundEvents");
  const status = document.getElementById("gameSoundStatus");
  const save = document.getElementById("gameSoundSave");
  let saved = null;
  let saving = false;

  function showStatus(message) {
    status.textContent = message;
    status.hidden = !message;
  }

  function render(settings) {
    const preferences = settings.x01_sound;
    const muted = new Set(preferences.muted_events);
    volume.value = settings.volume;
    level.value = volume.value + "%";
    const defaultMode = { WAV: "Recorded", AI: "AI voice", Hybrid: "Hybrid" }[gameData.speechType] ?? "Off";
    mode.options[0].textContent = "Use Sounds settings (" + defaultMode + ")";
    mode.value = preferences.score_mode;
    darts.checked = !!preferences.announce_darts;
    names.checked = preferences.player_names ?? settings.announce_player_names;
    calls.replaceChildren();
    events.replaceChildren();
    for (const event of settings.events.filter((item) => item.x01)) {
      const label = document.createElement("label");
      label.className = "game-sound-option";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.dataset.soundEvent = "";
      input.value = event.id;
      input.checked = !muted.has(event.id);
      label.append(input, event.label.replace(/^X01: /, "").replace(/^./, (letter) => letter.toUpperCase()));
      const group = ["x01_dart_impact", "x01_board_clear", "x01_next_player", "x01_no_score", "checkout"].includes(event.id) ? calls : events;
      group.append(label);
    }
  }

  volume.addEventListener("input", () => { level.value = volume.value + "%"; });

  modal.addEventListener("show.bs.modal", async () => {
    if (saving) return;
    saved = null;
    controls.disabled = save.disabled = true;
    showStatus("Loading sound settings…");
    const settings = await loadSoundSettings();
    if (!settings?.x01_sound) {
      showStatus("Could not load sound settings. Close and reopen to retry.");
      return;
    }
    saved = settings;
    render(saved);
    controls.disabled = save.disabled = false;
    showStatus("");
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!saved || saving) return;
    const body = new URLSearchParams();
    const preferences = saved.x01_sound;
    if (Number(volume.value) !== saved.volume) body.set("volume", volume.value);
    if (mode.value !== preferences.score_mode) body.set("score_mode", mode.value);
    if (darts.checked !== !!preferences.announce_darts) body.set("announce_darts", darts.checked ? "1" : "0");
    if (names.checked !== (preferences.player_names ?? saved.announce_player_names)) {
      body.set("player_names", names.checked ? "1" : "0");
    }
    const muted = new Set(preferences.muted_events);
    for (const input of controls.querySelectorAll("[data-sound-event]")) {
      if (input.checked === muted.has(input.value)) {
        body.set("events[" + input.value + "]", input.checked ? "1" : "0");
      }
    }
    if (!body.toString()) {
      bootstrap.Modal.getInstance(modal).hide();
      return;
    }

    body.set("action", "x01_sound");
    saving = controls.disabled = save.disabled = true;
    showStatus("Saving sound settings…");
    try {
      const response = await fetch("./php/sounds.php", { method: "POST", body, signal: AbortSignal.timeout?.(8000) });
      const settings = await response.json();
      if (!response.ok || !settings.x01_sound) throw new Error(settings.error || "Could not save sound settings.");
      applySoundSettings(settings);
      clearGameAudio();
      saved = settings;
      render(saved);
      showStatus("");
      bootstrap.Modal.getInstance(modal).hide();
    } catch (error) {
      showStatus(error.message);
    } finally {
      saving = controls.disabled = save.disabled = false;
    }
  });
})();
