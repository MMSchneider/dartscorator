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

window.DartScoratorNameAudio = function (id, input, submit, editing = false) {
  const endpoint = "./php/player_name_audio.php";
  const panel = document.getElementById(id);
  panel.innerHTML = `
    <legend class="fs-6">Name pronunciation</legend>
    <p class="panel-hint mb-2" data-saved ${editing ? "" : "hidden"}></p>
    <p class="panel-hint mb-2" data-engine></p>
    <label class="form-label" for="${id}-voice">Voice</label>
    <select class="form-select mb-2" id="${id}-voice"></select>
    <div class="d-flex flex-wrap gap-2">
      <button class="btn btn-outline-primary" type="button" data-preview>Preview name</button>
      ${editing ? '<button class="btn btn-outline-primary" type="button" data-save>Generate name audio</button>' : ""}
    </div>
    <progress class="w-100 mt-2" aria-label="Generating name audio" aria-describedby="${id}-status" hidden></progress>
    <p class="mb-0 mt-2" id="${id}-status" role="status"></p>`;

  const voice = panel.querySelector("select");
  const engine = panel.querySelector("[data-engine]");
  const saved = panel.querySelector("[data-saved]");
  const previewButton = panel.querySelector("[data-preview]");
  const saveButton = panel.querySelector("[data-save]");
  const progress = panel.querySelector("progress");
  const status = panel.querySelector('[role="status"]');
  let playerId = null;
  let record = null;
  let initialVoice = "";
  let preview = null;
  let audio = null;
  let url = null;
  let busy = false;
  let loading = false;
  let epoch = 0;
  let previewRevision = 0;

  function message(text, error = false) {
    status.textContent = text;
    status.classList.toggle("text-danger", error);
  }

  function render() {
    const name = input.value.trim();
    submit.disabled = busy;
    voice.disabled = busy || loading || !voice.value;
    previewButton.disabled = voice.disabled || !name;
    progress.hidden = !busy;
    if (saveButton) {
      saveButton.disabled = voice.disabled || !record || record.name !== name;
      saveButton.textContent = record?.has_audio ? "Update name audio" : "Generate name audio";
      if (record) {
        saved.textContent = record.name === name
          ? (record.has_audio
            ? ["Saved recording", record.saved_engine_label, record.saved_voice_label].filter(Boolean).join(" · ")
            : "Name audio not generated")
          : "Save the new player name before updating its audio.";
      }
    }
  }

  function clearPreview() {
    previewRevision += 1;
    preview = null;
    audio?.pause();
    audio = null;
    if (url) URL.revokeObjectURL(url);
    url = null;
    playButton.hidden = true;
  }

  function reset() {
    epoch += 1;
    busy = false;
    loading = false;
    playerId = null;
    record = null;
    initialVoice = "";
    clearPreview();
    voice.replaceChildren();
    engine.textContent = "";
    saved.textContent = "";
    message("");
    render();
  }

  async function request(path, data) {
    const response = await fetch(path, data ? {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    } : {});
    const result = await response.json();
    if (!response.ok || result.error) throw new Error(result.error || "Name audio could not be accessed. Try again.");
    return result;
  }

  async function run(label, work) {
    if (busy) return;
    const activeEpoch = epoch;
    const isCurrent = () => epoch === activeEpoch;
    busy = true;
    message(label);
    render();
    try {
      await work(isCurrent);
    } catch (error) {
      if (isCurrent()) message(error.message || "Could not complete the request. Try again.", true);
    } finally {
      if (isCurrent()) {
        busy = false;
        render();
      }
    }
  }

  function selection() {
    const name = input.value.trim();
    return { name, voice: voice.value || null, preview: preview?.name === name && preview?.voice === voice.value ? preview.token : null };
  }

  async function open(id = null) {
    reset();
    playerId = id;
    const currentEpoch = epoch;
    loading = true;
    render();
    try {
      const query = editing ? `id=${encodeURIComponent(id)}` : "config=1";
      const result = await request(`${endpoint}?${query}`);
      if (epoch !== currentEpoch) return;
      if (editing) record = result;
      engine.textContent = `Voice engine: ${result.tts.label}`;
      voice.replaceChildren(...Object.entries(result.tts.voices).map(([key, label]) => new Option(label, key)));
      if (Object.prototype.hasOwnProperty.call(result.tts.voices, result.voice)) voice.value = result.voice;
      initialVoice = voice.value;
    } catch (error) {
      if (epoch === currentEpoch) message(error.message, true);
    } finally {
      if (epoch === currentEpoch) {
        loading = false;
        render();
      }
    }
  }

  for (const element of [input, voice]) {
    element.addEventListener(element === input ? "input" : "change", () => {
      clearPreview();
      if (!busy) message("");
      render();
    });
  }

  previewButton.addEventListener("click", () => run("Generating preview…", async (isCurrent) => {
    clearPreview();
    const requestRevision = previewRevision;
    const { name, voice: selectedVoice } = selection();
    const result = await request(endpoint, { action: "preview", name, voice: selectedVoice });
    if (!isCurrent()) return;
    if (requestRevision !== previewRevision) {
      message("");
      return;
    }
    preview = { name, voice: selectedVoice, token: result.preview };
    const bytes = Uint8Array.from(atob(result.audio), character => character.charCodeAt(0));
    url = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
    audio = new Audio(url);
    playButton.hidden = false;
    const player = audio;
    try {
      await player.play();
      if (isCurrent() && player === audio) message("Preview ready.");
    } catch {
      if (isCurrent() && player === audio) message("Preview generated. Select Play preview to listen.");
    }
  }));

  const playButton = document.createElement("button");
  playButton.type = "button";
  playButton.className = "btn btn-outline-primary";
  playButton.textContent = "Play preview";
  playButton.hidden = true;
  previewButton.parentElement.append(playButton);
  playButton.addEventListener("click", () => audio?.play().catch(() => message("Could not play the preview. Try again.", true)));

  saveButton?.addEventListener("click", () => run("Saving name audio…", async (isCurrent) => {
    const result = await request(endpoint, { action: "save", id: playerId, revision: record.revision, ...selection() });
    if (!isCurrent()) return;
    record = result;
    initialVoice = voice.value;
    message("Name audio saved.");
  }));

  const modal = input.closest(".modal");
  if (!editing) modal.addEventListener("show.bs.modal", () => open());
  modal.addEventListener("hidden.bs.modal", reset);
  reset();
  return { open, run, selection, message, request, voiceChanged: () => !!voice.value && voice.value !== initialVoice };
};
