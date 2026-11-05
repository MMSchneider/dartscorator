// Sounds tab of the settings page: choose, upload, preview and delete the wav files of the game events.
// The backend is php/sounds.php; the game plays the selection through playEventSound() in js/game.js.
(function () {
  const API = "./php/sounds.php";
  const container = document.getElementById("sound-events");
  const messageBox = document.getElementById("sound-message");
  let audioDir = "";
  let currentOutput = "auto";
  let currentVolume = 100;
  let previewAudio = null;
  let messageTimer = null;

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

  function render(state) {
    audioDir = state.audio_dir;
    currentOutput = state.output;
    currentVolume = state.volume;
    renderOutput(state.output);
    renderVolume(state.volume);
    renderMixer(state.mixer);
    renderDisplaySound(state.display_sound);
    container.innerHTML = state.events.map(renderEvent).join("");
  }

  const OUTPUT_OPTIONS = [
    ["auto", "Automatic", "Device speaker, switches to the browser if the device has no working sound card"],
    ["server", "Device speaker only", "The speaker of the device that runs the app (Raspberry Pi)"],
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
    hint.innerHTML = `Hardware output level of the Raspberry Pi (<code>card ${mixer.card}: ${escapeHtml(mixer.control)}</code>). This only affects the device speaker.`;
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

  function renderEvent(event) {
    const group = `sound-${event.id}`;
    const radio = (value, label, checked, extra = "") => `
      <label class="sound-option ${checked ? "selected" : ""}">
        <input type="radio" name="${group}" value="${escapeHtml(value)}" ${
      checked ? "checked" : ""
    } data-event="${event.id}" />
        <span class="sound-option-label">${label}</span>
        ${extra}
      </label>`;

    const files = event.files
      .map((file) =>
        radio(
          file.name,
          `${escapeHtml(file.name)} <small class="text-muted">${formatSize(file.size)}</small>`,
          event.selected === file.name,
          `<span class="sound-option-actions">
            <button type="button" class="btn btn-sm btn-light" title="Play here" data-action="preview" data-event="${event.id}" data-file="${escapeHtml(file.name)}"><i class="fas fa-play"></i></button>
            <button type="button" class="btn btn-sm btn-light" title="Play with the selected audio output (as in the game)" data-action="speaker" data-event="${event.id}" data-file="${escapeHtml(file.name)}"><i class="fas fa-volume-high"></i></button>
            <button type="button" class="btn btn-sm btn-danger" title="Delete" data-action="delete" data-event="${event.id}" data-file="${escapeHtml(file.name)}"><i class="fas fa-trash"></i></button>
          </span>`
        )
      )
      .join("");

    return `
      <section class="panel sound-event" data-event="${event.id}">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">${escapeHtml(event.label)}</h2>
            <div class="panel-hint mb-0">${escapeHtml(event.description)}</div>
          </div>
          <div class="panel-actions">
            <label class="btn btn-success mb-0">
              <i class="fas fa-upload me-2"></i>Upload
              <input type="file" accept=".wav,audio/wav,audio/x-wav" multiple hidden data-upload="${event.id}" />
            </label>
          </div>
        </div>
        <div class="sound-options">
          ${radio("", "No sound", event.selected === "")}
          ${event.files.length > 1 ? radio("*", "Random sound", event.selected === "*") : ""}
          ${files}
        </div>
        ${
          event.files.length === 0
            ? '<div class="panel-hint mt-2 mb-0">No sounds yet. Upload a wav file or drop it here.</div>'
            : ""
        }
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
    const url = `audio/events/${button.dataset.event}/${encodeURIComponent(button.dataset.file)}`;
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
      file: `${audioDir}/events/${button.dataset.event}/${button.dataset.file}`,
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

  async function upload(eventId, fileList) {
    const files = [...fileList];
    if (files.length === 0) return;
    const data = new FormData();
    data.append("event", eventId);
    files.forEach((file) => data.append("sound[]", file));
    try {
      const state = await request("upload", data);
      render(state);
      showMessage(`Uploaded: ${state.saved.join(", ")}`);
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

  async function remove(eventId, file) {
    if (!confirm(`Delete ${file}?`)) return;
    const data = new FormData();
    data.append("event", eventId);
    data.append("file", file);
    try {
      stopPreview();
      render(await request("delete", data));
      showMessage(`${file} deleted`);
    } catch (error) {
      showMessage(error.message, "danger");
    }
  }

  async function load() {
    try {
      render(await request("list"));
    } catch (error) {
      container.innerHTML = "";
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

  async function saveSetting(action, field, value) {
    const data = new FormData();
    data.append(field, value);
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
  async function loadAnnouncements() {
    try {
      const settings = await (await fetch("./php/load_settings.php")).json();
      if (settings.error) throw new Error(settings.error);
      const type = settings.speech_type ?? settings.speechType ?? "WAV";
      const language = settings.speech_language ?? settings.speechLanguage ?? "English";
      const radio = document.querySelector(`input[name="speech-type"][value="${type}"]`);
      if (radio) radio.checked = true;
      document.getElementById("speech-language").value = language;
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

  document.getElementById("speech-type").addEventListener("change", (e) => {
    if (e.target.matches("input[type=radio]")) saveAnnouncement({ speechType: e.target.value });
  });
  document.getElementById("speech-language").addEventListener("change", (e) => {
    saveAnnouncement({ speechLanguage: e.target.value });
  });

  container.addEventListener("change", (e) => {
    if (e.target.matches("input[type=radio]")) {
      select(e.target.dataset.event, e.target.value);
    } else if (e.target.matches("input[type=file]")) {
      upload(e.target.dataset.upload, e.target.files);
    }
  });

  container.addEventListener("click", (e) => {
    const button = e.target.closest("button[data-action]");
    if (!button) return;
    e.preventDefault();
    if (button.dataset.action === "preview") previewFile(button);
    if (button.dataset.action === "speaker") playOnSpeaker(button);
    if (button.dataset.action === "delete") remove(button.dataset.event, button.dataset.file);
  });

  // Drop wav files onto an event to upload them
  container.addEventListener("dragover", (e) => {
    const card = e.target.closest(".sound-event");
    if (!card) return;
    e.preventDefault();
    card.classList.add("drop-target");
  });
  container.addEventListener("dragleave", (e) => {
    const card = e.target.closest(".sound-event");
    if (card && !card.contains(e.relatedTarget)) card.classList.remove("drop-target");
  });
  container.addEventListener("drop", (e) => {
    const card = e.target.closest(".sound-event");
    if (!card) return;
    e.preventDefault();
    card.classList.remove("drop-target");
    upload(card.dataset.event, e.dataTransfer.files);
  });

  // Keep the selected tab in the address (#sounds, #display, ...), so the page can be linked directly
  const tabs = document.getElementById("settings-tabs");
  tabs.addEventListener("shown.bs.tab", (e) => {
    history.replaceState(null, "", "#" + e.target.id.replace("tab-", ""));
    if (e.target.id !== "tab-sounds") stopPreview();
  });
  const hashTab = document.getElementById("tab-" + location.hash.slice(1));
  if (hashTab && tabs.contains(hashTab)) {
    bootstrap.Tab.getOrCreateInstance(hashTab).show();
  }

  load();
  loadAnnouncements();
})();
