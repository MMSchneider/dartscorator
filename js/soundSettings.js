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

// Sounds and Training tabs: select a caller pack and assign event sounds from the pack or shared library.
// Both installation modes use the same sound settings URL and event playback in js/game.js.
(function () {
  const API = "./php/sounds.php";
  const container = document.getElementById("sound-events");
  const eventTabs = document.getElementById("sound-event-tabs");
  const eventPanels = [...container.children];
  const x01Events = new Set(["bust", "checkout", "classical", "big_fish", "champagne", "shanghai"]);
  const messageBox = document.getElementById("sound-message");
  const callerField = document.getElementById("sound-caller");
  const callerOptions = document.getElementById("sound-caller-options");
  const callerSettings = document.getElementById("sound-caller-settings");
  const callerFallback = document.getElementById("sound-caller-fallback");
  const engineSettings = document.getElementById("sound-engine-settings");
  const engineFallback = document.getElementById("sound-engine-fallback");
  const speechType = document.getElementById("speech-type");
  const recordedOptions = document.getElementById("sound-recorded-options");
  const aiOptions = document.getElementById("sound-ai-options");
  const aiVoices = document.getElementById("sound-ai-voices");
  const boardCues = document.querySelectorAll("[data-board-cue]");
  const dartCalls = document.getElementById("sound-darts");
  const playerNamesRow = document.getElementById("sound-player-names-row");
  const playerNames = document.getElementById("sound-player-names");
  const nameTts = document.getElementById("sound-name-tts");
  const trainingVoice = document.getElementById("training-voice");
  const trainingSave = document.getElementById("training-save");
  const scoreVoice = document.getElementById("speech-voice");
  const benchmark = document.getElementById("speech-benchmark");
  const benchmarkStatus = document.getElementById("speech-benchmark-status");
  const benchmarkText = document.getElementById("speech-benchmark-text");
  const benchmarkAudio = document.getElementById("speech-benchmark-audio");
  const libraryPanel = document.getElementById("sound-library");
  const libraryFiles = document.getElementById("sound-library-files");
  const eventUpload = document.getElementById("sound-event-upload");
  const UPLOAD_SOUND = "upload";
  let currentOutput = "auto";
  let currentVolume = 100;
  let previewAudio = null;
  let messageTimer = null;
  let speechLanguage = "English";
  let activeCaller = "";
  let scoreVoices = {};
  let savedScoreVoice = null;
  let speechControlsBusy = false;

  const escapeHtml = (text) =>
    String(text).replace(
      /[&<>"']/g,
      (c) =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[
          c
        ])
    );

  function showMessage(text, type = "success") {
    messageBox.className = `alert alert-${type}`;
    messageBox.textContent = text;
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => messageBox.classList.add("d-none"), 5000);
  }

  function formatSize(bytes) {
    return bytes >= 1048576
      ? (bytes / 1048576).toFixed(1) + " MB"
      : Math.max(1, Math.round(bytes / 1024)) + " KB";
  }

  async function request(action, data) {
    const options = { method: data ? "POST" : "GET" };
    let url = `${API}?action=${action}`;
    if (data) {
      data.append("action", action);
      options.body = data;
      url = API;
    }
    const response = await fetch(url, options);
    const text = await response.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      throw new Error(
        response.status === 413
          ? "The files are larger than the server allows"
          : `Unexpected answer from the server (${response.status})`
      );
    }
    if (!response.ok || json.error) {
      throw new Error(json.error || `Server error ${response.status}`);
    }
    return json;
  }

  /** Render the shared sound catalogue, including providers outside the active match engine. */
  function render(state) {
    const choices = [["auto", "Automatic · UI language"], ["off", "Off"],
      ...state.training_tts_voices.map(({id, label, engine}) => [id, state.name_tts_engines[engine] + " · " + label])];
    trainingVoice.innerHTML = choices.map(([id,label]) => option(id,label,state.training_tts_voice)).join("");
    trainingVoice.disabled = false;
    activeCaller = state.caller.id;
    callerOptions.innerHTML = state.callers.map((pack) => `
      <label class="form-check form-check-inline">
        <input class="form-check-input" type="radio" name="sound-caller" value="${escapeHtml(pack.id)}" ${pack.id === activeCaller ? "checked" : ""} />
        <span class="form-check-label">${escapeHtml(pack.name)}</span>
      </label>`).join("");
    dartCalls.checked = !!state.x01_sound?.announce_darts;
    for (const cue of boardCues) cue.checked = state.x01_sound?.muted_events?.includes(cue.dataset.boardCue) === false;
    playerNamesRow.hidden = !state.caller.after_name_scores?.length;
    playerNames.checked = Boolean(state.announce_player_names);
    nameTts.innerHTML = Object.entries(state.name_tts_engines).map(([id, label]) =>
      option(id, label, state.name_tts_engine)).join("");
    scoreVoices = state.score_tts_voices || {};
    savedScoreVoice = state.score_tts_voice;
    renderScoreVoice();
    libraryFiles.innerHTML = state.library.length
      ? state.library.map(renderLibraryFile).join("")
      : '<p class="panel-hint mb-0">No sounds uploaded yet.</p>';
    currentOutput = state.output;
    currentVolume = state.volume;
    renderOutput(state.output);
    renderVolume(state.volume);
    renderMixer(state.mixer);
    renderDisplaySound(state.display_sound);
    for (const panel of eventPanels) {
      panel.innerHTML = state.events.filter((event) => panel.id === `sound-events-${eventGroup(event.id)}`)
        .map((event) => renderEvent(event, state.library, state.caller)).join("");
    }
  }

  function eventGroup(id) {
    if (id.startsWith("cricket_")) return "cricket";
    if (id.startsWith("connect_four_")) return "connect";
    if (id.startsWith("around_")) return "around";
    if (id.startsWith("royale_") || id.startsWith("minigame_")) return "royale";
    if (id.startsWith("x01_") || id.startsWith("score_") || x01Events.has(id)) return "x01";
    return "general";
  }

  const OUTPUT_OPTIONS = [
    ["auto", "Automatic", "Device speaker, switches to the browser if the device has no working sound card"],
    ["server", "Device speaker only", "The speaker of the device that runs the app"],
    ["browser", "Browser only", "Played by the browser on the screen you are looking at"],
    ["both", "Device speaker and browser", "Both at the same time"],
  ];

  function renderVolume(volume) {
    const slider = document.getElementById("sound-volume");
    if (document.activeElement !== slider) slider.value = volume;
    document.getElementById("sound-volume-value").textContent = `${volume}%`;
  }

  function renderMixer(mixer) {
    const row = document.getElementById("mixer-volume-row");
    const hint = document.getElementById("mixer-volume-hint");
    const slider = document.getElementById("mixer-volume");
    row.classList.toggle("d-none", !mixer.available);
    if (!mixer.available) {
      hint.textContent = mixer.reason || "No ALSA mixer is available on this device.";
      return;
    }
    if (document.activeElement !== slider) slider.value = mixer.volume;
    document.getElementById("mixer-volume-value").textContent = `${mixer.volume}%`;
    hint.innerHTML = `Hardware output level of the host device (<code>card ${mixer.card}: ${escapeHtml(mixer.control)}</code>). This only affects the device speaker.`;
  }

  function renderDisplaySound(enabled) {
    document.getElementById("sound-display").innerHTML = `
      <label class="sound-option ${enabled ? "selected" : ""}">
        <input type="checkbox" id="sound-display-enabled" ${enabled ? "checked" : ""} />
        <span class="sound-option-label">Also play on the display <small class="text-muted">Sounds and announcements are played by every open display page (display.html), for example on a Fire TV. The display needs no sound card setting, it uses its own speaker.</small></span>
      </label>`;
  }

  function renderOutput(output) {
    document.getElementById("sound-output").innerHTML = OUTPUT_OPTIONS.map(
      ([value, label, hint]) => `
      <label class="sound-option ${output === value ? "selected" : ""}">
        <input type="radio" name="sound-output" value="${value}" ${output === value ? "checked" : ""} />
        <span class="sound-option-label">${label} <small class="text-muted">${hint}</small></span>
      </label>`
    ).join("");
  }

  function option(id, label, selected) {
    return `<option value="${escapeHtml(id)}"${id === selected ? " selected" : ""}>${escapeHtml(label)}</option>`;
  }

  function renderScoreVoice() {
    const legacyVoice = speechLanguage === "Deutsch" && scoreVoices["de_DE-thorsten-high"]
      ? "de_DE-thorsten-high" : Object.keys(scoreVoices)[0];
    scoreVoice.innerHTML = Object.entries(scoreVoices).map(([id, label]) =>
      option(id, label, savedScoreVoice ?? legacyVoice)).join("");
    benchmark.disabled = speechControlsBusy || !scoreVoice.value;
  }

  function lockSpeechControls(busy) {
    speechControlsBusy = busy;
    nameTts.disabled = scoreVoice.disabled = busy;
    benchmark.disabled = busy || !scoreVoice.value;
  }

  function clearBenchmark() {
    benchmarkAudio.pause();
    benchmarkAudio.removeAttribute("src");
    benchmarkAudio.hidden = benchmarkText.hidden = true;
    benchmarkStatus.textContent = "";
  }

  benchmark.addEventListener("click", async () => {
    clearBenchmark();
    lockSpeechControls(true);
    benchmarkStatus.textContent = "Generating sample on the app server…";
    try {
      const response = await fetch("./php/audio/announceScoreAI.php", {
        method: "POST",
        body: new URLSearchParams({ action: "benchmark", language: speechLanguage }),
      });
      const result = await response.json();
      if (!response.ok || typeof result.file !== "string") throw new Error(result.error || "Could not generate the sample.");
      benchmarkStatus.textContent = `${result.engine} · ${result.voice} · Generated in ${Number(result.generation_ms).toLocaleString()} ms`;
      benchmarkText.textContent = result.text;
      benchmarkAudio.src = result.file;
      benchmarkAudio.volume = (currentVolume / 100) ** 2;
      benchmarkAudio.hidden = benchmarkText.hidden = false;
    } catch (error) {
      benchmarkStatus.textContent = error.message;
    } finally {
      lockSpeechControls(false);
    }
  });

  function listeningButtons(file, label) {
    if (!file) return "";
    const attributes = `data-path="${escapeHtml(file.path)}"`;
    return `<span class="sound-option-actions">
      <button type="button" class="btn btn-outline-primary" aria-label="Preview ${escapeHtml(label)} in browser" data-action="preview" ${attributes}><i class="fas fa-play" aria-hidden="true"></i></button>
      <button type="button" class="btn btn-outline-primary" aria-label="Play ${escapeHtml(label)} on selected output" data-action="speaker" ${attributes}><i class="fas fa-volume-high" aria-hidden="true"></i></button>
    </span>`;
  }

  function renderLibraryFile(file) {
    return `<div class="settings-row sound-library-file">
      <div>
        <div class="settings-row-title">${escapeHtml(file.name)}</div>
        <div class="panel-hint mb-0">${formatSize(file.size)}</div>
      </div>
      <div class="d-flex flex-wrap gap-2">
        ${listeningButtons(file, file.name)}
        <button type="button" class="btn btn-outline-danger" aria-label="Delete ${escapeHtml(file.name)}" data-action="delete" data-file="${escapeHtml(file.name)}"><i class="fas fa-trash" aria-hidden="true"></i></button>
      </div>
    </div>`;
  }

  function renderEvent(event, library, caller) {
    const group = (label, files) => files.length
      ? `<optgroup label="${label}">${files.map(f => option(f.id, f.name, event.selected)).join("")}</optgroup>`
      : "";
    const preview = event.selected === "*" ? event.files[0] : event.playback;
    const defaultLabel = event.id === "checkout" && caller.checkout_scores?.length
      ? "Score-specific recording"
      : event.default?.name || (event.id === "x01_no_score" ? "Recorded zero" : "No sound");
    return `<section class="panel" data-event="${event.id}">
      <div class="panel-head">
        <div>
          <label class="panel-title" for="sound-event-${event.id}">${escapeHtml(event.label)}</label>
          <div class="panel-hint mb-0">${escapeHtml(event.description)}</div>
        </div>
      </div>
      <div class="sound-event-controls">
        <select class="form-select" data-event="${event.id}" data-selected="${escapeHtml(event.selected)}" id="sound-event-${event.id}">
          ${option("default", `Caller default (${defaultLabel})`, event.selected)}
          ${option("", "No sound", event.selected)}
          ${event.files.length > 1 || event.selected === "*" ? option("*", "Random caller sound", event.selected) : ""}
          ${group("Caller pack", event.files)}
          ${group("Sound library", library)}
          ${option(UPLOAD_SOUND, "Upload WAV to library and assign…", event.selected)}
        </select>
        ${listeningButtons(preview, event.label)}
      </div>
    </section>`;
  }

  function stopPreview() {
    if (previewAudio) {
      previewAudio.pause();
      previewAudio = null;
    }
    document
      .querySelectorAll("[data-action=preview] i")
      .forEach((icon) => (icon.className = "fas fa-play"));
  }

  function previewFile(button) {
    const wasPlaying = button.querySelector("i").classList.contains("fa-stop");
    stopPreview();
    if (wasPlaying) return;
    const url = button.dataset.path.split("/").map(encodeURIComponent).join("/");
    previewAudio = new Audio(url);
    previewAudio.volume = Math.pow(currentVolume / 100, 2);
    previewAudio.addEventListener("ended", stopPreview);
    previewAudio.play().catch(() => showMessage("The browser could not play this file", "danger"));
    button.querySelector("i").className = "fas fa-stop";
  }

  async function playOnSpeaker(button) {
    // Same rules as in the game: browser only, device only, both, or device with browser as fallback
    const previewButton = button.parentElement.querySelector("[data-action=preview]");
    if (currentOutput === "browser") {
      previewFile(previewButton);
      return;
    }
    if (currentOutput === "both") previewFile(previewButton);
    const body = new URLSearchParams({
      file: button.dataset.path,
    });
    button.disabled = true;
    try {
      const response = await fetch("./php/audio/announceScoreWAV.php", {
        method: "POST",
        body,
      });
      const json = await response.json();
      if (json.error) throw new Error(json.error);
    } catch (error) {
      if (currentOutput === "auto" && error.message === "Error playing audio") {
        showMessage("The device has no working sound card, playing in the browser instead", "warning");
        previewFile(previewButton);
      } else {
        showMessage(
          `Playing on the speaker failed: ${error.message}. No sound card? Set "Audio output" to Browser or Automatic.`,
          "danger"
        );
      }
    } finally {
      button.disabled = false;
    }
  }

  async function upload(fileList, eventId = null) {
    const files = [...fileList];
    if (files.length === 0) return;
    const data = new FormData();
    files.forEach((file) => data.append("sound[]", file));
    if (eventId) data.append("event", eventId);
    try {
      const state = await request("upload", data);
      render(state);
      showMessage(`${eventId ? "Uploaded and assigned" : "Uploaded"}: ${state.saved.join(", ")}`);
    } catch (error) {
      showMessage(error.message, "danger");
    }
  }

  async function select(eventId, file) {
    const data = new FormData();
    data.append("event", eventId);
    data.append("file", file);
    try {
      render(await request("select", data));
      showMessage("Saved");
    } catch (error) {
      showMessage(error.message, "danger");
      load();
    }
  }

  async function remove(file) {
    if (!await window.DartScoratorMessages.confirm("Delete {file}?", "Delete", { file })) return;
    const data = new FormData();
    data.append("file", file);
    try {
      stopPreview();
      render(await request("delete", data));
      showMessage(`${file} deleted`);
    } catch (error) {
      showMessage(error.message, "danger");
    }
  }

  /** Refresh both tabs on startup and after restoring a backup. */
  async function load() {
    try {
      render(await request("list"));
    } catch (error) {
      eventPanels.forEach((panel) => { panel.innerHTML = ""; });
      trainingSave.textContent = error.message;
      showMessage(`Could not load the sounds: ${error.message}`, "danger");
    }
  }

  async function setOutput(value) {
    const data = new FormData();
    data.append("output", value);
    try {
      render(await request("output", data));
      showMessage("Saved");
    } catch (error) {
      showMessage(error.message, "danger");
      load();
    }
  }

  document.getElementById("sound-output").addEventListener("change", (e) => {
    if (e.target.matches("input[type=radio]")) setOutput(e.target.value);
  });

  async function saveSetting(action, field, value, caller) {
    const data = new FormData();
    data.append(field, value);
    if (caller) data.append("caller", caller);
    try {
      render(await request(action, data));
      showMessage("Saved");
    } catch (error) {
      showMessage(error.message, "danger");
      load();
    }
  }

  const volumeSlider = document.getElementById("sound-volume");
  volumeSlider.addEventListener("input", () => {
    document.getElementById("sound-volume-value").textContent = `${volumeSlider.value}%`;
  });
  // On release: save and play a short sample so the new volume can be judged
  volumeSlider.addEventListener("change", async () => {
    await saveSetting("volume", "volume", volumeSlider.value);
    const sample = container.querySelector("[data-action=speaker]");
    if (sample) playOnSpeaker(sample);
  });

  const mixerSlider = document.getElementById("mixer-volume");
  mixerSlider.addEventListener("input", () => {
    document.getElementById("mixer-volume-value").textContent = `${mixerSlider.value}%`;
  });
  mixerSlider.addEventListener("change", async () => {
    await saveSetting("mixer_volume", "volume", mixerSlider.value);
    const sample = container.querySelector("[data-action=speaker]");
    if (sample) playOnSpeaker(sample);
  });

  document.getElementById("sound-display").addEventListener("change", (e) => {
    if (e.target.matches("input[type=checkbox]")) saveSetting("display_sound", "enabled", e.target.checked ? "1" : "0");
  });

  // Score announcements are a game setting (php/load_settings.php, php/save_settings.php): every request only sends its own field
  function showSpeechMode(type) {
    const hybrid = type === "Hybrid";
    const recorded = type === "WAV" || hybrid;
    const ai = type === "AI";
    recordedOptions.hidden = !recorded;
    recordedOptions.dataset.mode = type;
    aiOptions.hidden = !ai && !hybrid;
    engineFallback.hidden = ai || hybrid;
    document.getElementById("speech-voice-label").textContent = hybrid ? "Hybrid name voice" : "AI score voice";
    document.getElementById("speech-benchmark-controls").hidden = !ai;
    // The caller also supplies individual sounds, and the engine also generates player names.
    (recorded ? recordedOptions : callerFallback).append(callerSettings);
    (ai || hybrid ? aiVoices : engineFallback).prepend(engineSettings);
    if (!ai) benchmarkAudio.pause();
  }

  async function loadAnnouncements() {
    try {
      const settings = await (await fetch("./php/load_settings.php")).json();
      if (settings.error) throw new Error(settings.error);
      const savedType = settings.speech_type ?? settings.speechType;
      const type = ["WAV", "AI", "Hybrid", "off"].includes(savedType) ? savedType : "WAV";
      speechLanguage = settings.speech_language ?? settings.speechLanguage ?? "English";
      speechType.querySelector(`input[value="${type}"]`).checked = true;
      showSpeechMode(type);
      renderScoreVoice();
    } catch (error) {
      showMessage(`Could not load the announcement settings: ${error.message}`, "danger");
    }
  }

  async function saveAnnouncement(change) {
    try {
      const response = await fetch("./php/save_settings.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(change),
      });
      const result = await response.json();
      if (!response.ok || result.error) throw new Error(result.error || `Server error ${response.status}`);
      showMessage("Saved");
    } catch (error) {
      showMessage(`Could not save: ${error.message}`, "danger");
      loadAnnouncements();
    }
  }

  speechType.addEventListener("change", (e) => {
    if (!e.target.matches("input[type=radio]")) return;
    showSpeechMode(e.target.value);
    saveAnnouncement({ speechType: e.target.value });
  });
  // Report errors inside the active tab and restore the last saved choice on failure.
  trainingVoice.addEventListener("change", async () => {
    trainingVoice.disabled = true;
    trainingSave.textContent = "";
    const data = new FormData();
    data.append("voice", trainingVoice.value);
    try {
      render(await request("training_tts_voice", data));
      trainingSave.textContent = "Saved";
    } catch (error) {
      trainingSave.textContent = error.message;
      await load();
    }
  });

  scoreVoice.addEventListener("change", () => saveSpeechSetting("score_tts_voice", "voice", scoreVoice.value));

  callerField.addEventListener("change", async (e) => {
    if (!e.target.matches("input[type=radio]")) return;
    stopPreview();
    callerField.disabled = playerNames.disabled = true;
    try {
      await saveSetting("caller", "caller", e.target.value);
    } finally {
      callerField.disabled = playerNames.disabled = false;
      const selected = callerField.querySelector("input:checked");
      if (document.activeElement === document.body) selected?.focus({ preventScroll: true });
    }
  });

  // Use the same event toggles as the game dialog. Clip assignment stays independent.
  for (const cue of boardCues) cue.addEventListener("change", async () => {
    cue.disabled = true;
    try {
      await saveSetting("x01_sound", `events[${cue.dataset.boardCue}]`, cue.checked ? "1" : "0");
    } finally {
      cue.disabled = false;
    }
  });

  dartCalls.addEventListener("change", async () => {
    dartCalls.disabled = true;
    try {
      await saveSetting("x01_sound", "announce_darts", dartCalls.checked ? "1" : "0");
    } finally {
      dartCalls.disabled = false;
    }
  });

  playerNames.addEventListener("change", async () => {
    callerField.disabled = playerNames.disabled = true;
    try {
      await saveSetting("announce_player_names", "enabled", playerNames.checked ? "1" : "0", activeCaller);
    } finally {
      callerField.disabled = playerNames.disabled = false;
    }
  });

  async function saveSpeechSetting(action, field, value) {
    clearBenchmark();
    lockSpeechControls(true);
    try {
      await saveSetting(action, field, value);
    } finally {
      lockSpeechControls(false);
    }
  }

  nameTts.addEventListener("change", () => saveSpeechSetting("name_tts_engine", "engine", nameTts.value));

  container.addEventListener("change", (e) => {
    const dropdown = e.target;
    if (!dropdown.matches("select[data-event]")) return;
    if (dropdown.value === UPLOAD_SOUND) {
      dropdown.value = dropdown.dataset.selected;
      eventUpload.dataset.event = dropdown.dataset.event;
      eventUpload.click();
      return;
    }
    select(dropdown.dataset.event, dropdown.value);
  });
  eventUpload.addEventListener("change", () => {
    upload(eventUpload.files, eventUpload.dataset.event);
    eventUpload.value = "";
  });

  function handleSoundButton(e) {
    const button = e.target.closest("button[data-action]");
    if (!button) return;
    if (button.dataset.action === "preview") previewFile(button);
    if (button.dataset.action === "speaker") playOnSpeaker(button);
    if (button.dataset.action === "delete") remove(button.dataset.file);
  }

  container.addEventListener("click", handleSoundButton);
  eventTabs.addEventListener("hide.bs.tab", stopPreview);
  libraryFiles.addEventListener("click", handleSoundButton);
  document.getElementById("sound-library-upload").addEventListener("change", (e) => {
    upload(e.target.files);
    e.target.value = "";
  });
  libraryPanel.addEventListener("dragover", (e) => {
    e.preventDefault();
    libraryPanel.classList.add("drop-target");
  });
  libraryPanel.addEventListener("dragleave", (e) => {
    if (!libraryPanel.contains(e.relatedTarget)) libraryPanel.classList.remove("drop-target");
  });
  libraryPanel.addEventListener("drop", (e) => {
    e.preventDefault();
    libraryPanel.classList.remove("drop-target");
    libraryPanel.open = true;
    upload(e.dataTransfer.files);
  });

  // Keep the selected tab in the address (#sounds, #display, ...), so the page can be linked directly
  const tabs = document.getElementById("settings-tabs");
  tabs.addEventListener("shown.bs.tab", (e) => {
    history.replaceState(null, "", "#" + e.target.id.replace("tab-", ""));
    if (e.target.id !== "tab-sounds") {
      stopPreview();
      benchmarkAudio.pause();
    }
  });
  const hashTab = document.getElementById("tab-" + location.hash.slice(1));
  if (hashTab && tabs.contains(hashTab)) {
    bootstrap.Tab.getOrCreateInstance(hashTab).show();
  }

  window.addEventListener("dartscorator-backup-restored", () => {
    stopPreview();
    clearBenchmark();
    load();
    loadAnnouncements();
  });
  load();
  loadAnnouncements();
})();
