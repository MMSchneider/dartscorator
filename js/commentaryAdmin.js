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

(function () {
  "use strict";

  const $ = (id) => document.getElementById("commentary-" + id);
  const { request, generate } = window.CommentaryApi;
  const rules = window.CommentaryRules;
  let config, players = [], busy = false, editingRule, preparation, coverage, preparationPaused = false;
  const ruleForm = $("rule-form");
  const ruleFields = ruleForm.elements;
  const languageNames = new Intl.DisplayNames(["en"], { type: "language" });
  const params = { player: "Alex", opponent: "Sam", score: 180, average: 52, personalAverage: 60, remaining: 40,
    checkout: 170, leg: 2, set: 1, darts: 12, dartsThrown: 12, scoreDifference: 150, matchDuration: 60, consecutiveMisses: 6 };
  const scenarios = {
    "Score of zero": ["turn_completed", "x01", { turn: { score: 0, bust: false } }],
    "Three misses": ["turn_completed", "x01", { turn: { score: 0, misses: 3, bust: false } }],
    "Low score": ["turn_completed", "x01", { turn: { score: 7, bust: false } }],
    "180": ["turn_completed", "x01", { turn: { score: 180, triples: 3, t20Count: 3 } }],
    "Bust": ["turn_completed", "x01", { turn: { bust: true } }],
    "Missed checkout": ["turn_completed", "x01", { player: { remaining: 32 }, turn: { bust: false } }],
    "170 checkout": ["leg_won", "x01", { game: { finishMode: "double" }, leg: { checkoutScore: 170, finalHit: "BULL" } }],
    "Low average": ["turn_completed", "x01", { player: { legDarts: 12, legAverage: 18 } }],
    "Improving average": ["turn_completed", "x01", { player: { legDarts: 18, averageChangeLast3Turns: 15 } }],
    "Declining average": ["turn_completed", "x01", { player: { legDarts: 18, averageChangeLast3Turns: -15 } }],
    "Comeback": ["leg_won", "x01", { game: { mode: "x01" }, leg: { winnerMaxDeficit: 180 } }],
    "Deciding leg": ["leg_started", "x01", { match: { isDecidingLeg: true } }],
    "Match victory": ["match_won", "x01", { match: { winnerLegs: 3, isWhitewash: true } }],
    "Idle period": ["safe_idle", "x01", { match: { idleSeconds: 45, elapsedMinutes: 60 } }],
    "Cricket nine marks": ["turn_completed", "cricket", { turn: { cricketMarks: 9, cricketTargetsClosed: 2 } }],
    "Cricket scoring lead": ["turn_completed", "cricket", { player: { cricketPointsLead: 125 } }],
  };

  function status(message, error = false) {
    $("status").textContent = message;
    $("status").classList.toggle("text-danger", error);
  }

  function choices(select, items, value) {
    select.replaceChildren(...items.map(([id, label]) => new Option(label, id)));
    if (items.some(([id]) => id === value)) select.value = value;
  }

  const voiceLabel = (voice) => voice.label + (voice.available ? "" : " (unavailable)");

  function voiceChoices({ language, provider, model, voice: voiceId, fallbackVoice } = {}) {
    const fields = $("voice").elements;
    const voices = config.voices.filter((voice) => voice.language === (language ?? fields.language.value));
    const selected = voices.find((voice) => voice.id === voiceId) ?? voices.find((voice) => voice.available);
    choices(fields.provider, [...new Set(voices.map((voice) => voice.provider))].map((id) => [id, id === "kokoro" ? "Kokoro" : "Piper"]), provider ?? selected?.provider);
    const provided = voices.filter((voice) => voice.provider === fields.provider.value);
    choices(fields.model, [...new Set(provided.map((voice) => voice.model))].map((id) => [id, id]), model ?? selected?.model);
    const modelVoices = provided.filter((voice) => voice.model === fields.model.value);
    choices(fields.voice, modelVoices.map((voice) => [voice.id, voiceLabel(voice)]), voiceId ?? modelVoices.find((voice) => voice.available)?.id);
    const primary = voices.find((voice) => voice.id === fields.voice.value);
    choices(fields.fallbackVoice, [["", "No fallback"], ...voices.filter((voice) => voice.id !== fields.voice.value)
      .map((voice) => [voice.id, voice.provider + " · " + voiceLabel(voice)])], fallbackVoice);
    $("model-status").textContent = primary?.available ? "Model is installed and available." : "Install this model before generating new audio.";
    showVoiceSpeed();
  }

  function checkboxes(place, options, group, selected) {
    place.replaceChildren(...options.map(([id, text]) => {
      const label = document.createElement("label");
      label.className = "form-check";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.name = group;
      input.value = id;
      input.checked = selected.includes(id);
      input.className = "form-check-input";
      label.append(input, " " + text);
      return label;
    }));
  }

  const categories = () => [...new Set(config.library.rules.map((rule) => rule.category))].sort();
  function showLibrary(selected = $("rule").value) {
    const query = $("search").value.trim().toLowerCase();
    const group = $("filter").value;
    const visible = config.library.rules.filter((rule) => (!group || rule.category === group) &&
      (!query || JSON.stringify(rule).toLowerCase().includes(query)));
    choices($("rule"), visible.map((rule) => [rule.id, rule.id.replaceAll("_", " ") + (rules.unsupported(rule) ? " (unavailable)" : rule.enabled === false ? " (disabled)" : "")]), selected);
    $("library-rows").replaceChildren(...visible.map((rule) => {
      const row = document.createElement("tr");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn btn-sm btn-link text-start p-0";
      button.textContent = rule.id.replaceAll("_", " ");
      button.addEventListener("click", () => { $("rule").value = rule.id; showRule(); ruleFields.ruleId.focus(); });
      row.insertCell().append(button);
      const variants = ["en", "de"].map((language) => [language, rules.variants(rule, language, true).length])
        .filter(([, count]) => count).map(([language, count]) => language.toUpperCase() + " " + count).join(" · ");
      for (const value of [rule.category, rule.event.replaceAll("_", " "), rule.gameModes.join(", "), rule.minimumHumourLevel,
        variants, rule.priority, rules.unsupported(rule) ? "Unavailable" : rule.enabled === false ? "Disabled" : "Enabled"]) {
        row.insertCell().textContent = value;
      }
      const cell = row.insertCell();
      cell.dataset.ruleCoverage = rule.id;
      showRuleCoverage(cell);
      return row;
    }));
    showRule();
  }

  function showRuleCoverage(cell) {
    const entry = coverage?.rules[cell.dataset.ruleCoverage];
    cell.textContent = entry?.total ? entry.cached + " / " + entry.total : "—";
  }

  async function refreshCoverage() {
    const settings = config.settings;
    coverage = await request("coverage", { method: "POST", data: { language: settings.language, voice: settings.voice } });
    document.querySelectorAll("[data-rule-coverage]").forEach(showRuleCoverage);
    return coverage;
  }

  function showRule() {
    const rule = config.library.rules.find((item) => item.id === $("rule").value);
    renderEditor(rule);
    $("library-info").textContent = rule ? rules.unsupported(rule) || (rule.enabled === false ? "Rule disabled." : "Rule available.") : "No matching rules.";
  }

  function addCondition(condition = { field: "turn.score", operator: "eq", value: 180 }) {
    const row = document.createElement("div");
    row.className = "row g-2 align-items-center mb-2";
    const control = (width, element) => {
      const cell = document.createElement("div");
      cell.className = width;
      cell.append(element);
      row.append(cell);
    };
    const field = document.createElement("select");
    field.className = "form-select";
    field.setAttribute("aria-label", "Metric");
    field.dataset.field = "";
    choices(field, [...new Set([...rules.fields, condition.field])].map((id) => [id, id]), condition.field);
    control("col-sm-5", field);
    const operator = document.createElement("select");
    operator.className = "form-select";
    operator.dataset.operator = "";
    operator.setAttribute("aria-label", "Comparison");
    choices(operator, [["eq", "Equals"], ["gte", "At least"], ["lte", "At most"], ["gt", "Greater than"],
      ["lt", "Less than"], ["between", "Between"], ["in", "One of"]], condition.operator);
    control("col-sm-3", operator);
    const value = document.createElement("input");
    value.className = "form-control";
    value.dataset.value = "";
    value.setAttribute("aria-label", "Comparison value");
    value.value = typeof condition.value === "string" ? condition.value : JSON.stringify(condition.value);
    value.required = true;
    control("col-sm", value);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "btn btn-sm btn-outline-secondary";
    remove.textContent = "Remove";
    remove.addEventListener("click", () => row.remove());
    control("col-auto", remove);
    $("conditions").append(row);
  }

  function renderEditor(rule) {
    editingRule = rule;
    ruleForm.hidden = !rule;
    if (!rule) return;
    for (const key of ["category", "event", "minimumHumourLevel", "priority", "cooldownSeconds", "expiresAfterSeconds"]) {
      ruleFields[key].value = rule[key];
    }
    ruleFields.ruleId.value = rule.id;
    ruleFields.chance.value = Number((rule.probability * 100).toFixed(2));
    ruleFields.combination.value = rule.combination ?? "all";
    for (const option of ruleFields.gameModes.options) option.selected = rule.gameModes.includes(option.value);
    for (const language of ["en", "de"]) {
      const group = Array.isArray(rule.announcements) ? {
        anonymous: rules.variants(rule, language, false),
        named: rules.variants(rule, language, true).filter((line) => /\{(?:player|opponent)\}/.test(line)),
      } : rule.announcements[language];
      ruleFields[language + "Anonymous"].value = group?.anonymous?.join("\n") ?? "";
      ruleFields[language + "Named"].value = group?.named?.join("\n") ?? "";
    }
    $("conditions").replaceChildren();
    rule.conditions.forEach(addCondition);
  }

  function ruleFromEditor() {
    const updated = { ...editingRule, id: ruleFields.ruleId.value };
    for (const key of ["category", "event", "combination"]) updated[key] = ruleFields[key].value;
    for (const key of ["minimumHumourLevel", "priority", "cooldownSeconds", "expiresAfterSeconds"]) updated[key] = Number(ruleFields[key].value);
    updated.probability = Number(ruleFields.chance.value) / 100;
    updated.gameModes = [...ruleFields.gameModes.selectedOptions].map((option) => option.value);
    updated.conditions = [...$("conditions").children].map((row) => {
      const operator = row.querySelector("[data-operator]").value;
      const input = row.querySelector("[data-value]").value.trim();
      let value;
      try { value = JSON.parse(input); }
      catch (_) {
        value = ["between", "in"].includes(operator) ? input.split(",").map((part) => {
          try { return JSON.parse(part); } catch (_) { return part.trim(); }
        }) : input;
      }
      return { field: row.querySelector("[data-field]").value, operator, value };
    });
    updated.announcements = { ...(!Array.isArray(updated.announcements) ? updated.announcements : {}) };
    for (const language of ["en", "de"]) {
      updated.announcements[language] = Object.fromEntries(["Anonymous", "Named"].map((kind) =>
        [kind.toLowerCase(), ruleFields[language + kind].value.split("\n").map((line) => line.trim()).filter(Boolean)]));
    }
    return updated;
  }

  choices(ruleFields.event, rules.events.map((id) => [id, id.replaceAll("_", " ")]));
  choices(ruleFields.gameModes, rules.modes.map((id) => [id, { x01: "X01", all: "All modes", cricket: "Cricket", connect4: "Cross Four", around: "Around the Clock" }[id]]));
  choices(ruleFields.minimumHumourLevel, ["Professional", "Friendly", "Funny", "Roast", "Pub mode"].map((name, index) => [String(index), name]));
  $("add-condition").addEventListener("click", () => addCondition());

  function render() {
    const { settings } = config;
    choices($("voice").elements.language, [...new Set(config.voices.map((voice) => voice.language))].map((language) =>
      [language, languageNames.of(language)]), settings.language);
    voiceChoices(settings);
    for (const form of [$("general"), $("voice"), $("limits")]) {
      for (const field of form.elements) {
        if (!Object.hasOwn(settings, field.name) || Array.isArray(settings[field.name])) continue;
        if (field.type === "checkbox") field.checked = settings[field.name];
        else field.value = settings[field.name];
      }
    }
    checkboxes($("categories"), categories().map((category) => [category, category]), "categories",
      settings.categories.length ? settings.categories : categories());
    checkboxes($("players"), players.map((player) => [String(player.id), player.name]), "optOut", settings.optOut);
    if (!players.length) $("players").textContent = "No saved players available.";
    choices($("filter"), [["", "All categories"], ...categories().map((category) => [category, category])], $("filter").value);
    choices($("prepare-filter"), [["", "All rules"], ["evergreen", "Evergreen only"],
      ...categories().map((category) => ["category:" + category, category]),
      ...["Professional", "Friendly", "Funny", "Roast", "Pub mode"].map((name, index) => ["humour:" + index, name])], $("prepare-filter").value);
    showLibrary();
    $("controls").disabled = false;
  }

  async function save(changes, selected) {
    config = await request("config", { method: "PUT", data: { revision: config.revision, ...changes } });
    coverage = undefined;
    try { localStorage.setItem("dartscorator.commentary.changed", config.revision); } catch (_) {}
    render();
    if (selected) {
      $("search").value = "";
      $("filter").value = "";
      showLibrary(selected);
    }
    if (document.getElementById("library").classList.contains("active")) refreshCoverage().catch(() => {});
    status("Commentary settings saved.");
  }

  function run(action) {
    if (busy) return;
    busy = true;
    Promise.resolve().then(action).catch((error) => status(error.message, true)).finally(() => { busy = false; });
  }

  for (const form of [$("general"), $("voice"), $("limits")]) form.addEventListener("submit", (event) => {
    event.preventDefault();
    run(() => {
      const settings = { ...config.settings };
      for (const field of form.elements) {
        if (!field.name || !Object.hasOwn(settings, field.name) || Array.isArray(settings[field.name])) continue;
        settings[field.name] = field.type === "checkbox" ? field.checked : typeof settings[field.name] === "number" ? Number(field.value) : field.value;
      }
      if (form === $("general")) {
        const values = new FormData(form);
        const categoriesOn = values.getAll("categories");
        if (!categoriesOn.length && categories().length) throw new Error("Select a category or switch commentary off.");
        settings.categories = categoriesOn.length === categories().length ? [] : categoriesOn;
        settings.optOut = [...config.settings.optOut.filter((id) => !players.some((player) => String(player.id) === id)), ...values.getAll("optOut")];
      }
      return save({ settings });
    });
  });

  const voiceFields = $("voice").elements;
  async function showVoiceSpeed() {
    const voice = voiceFields.voice.value;
    const stats = await request("status").catch(() => null);
    if (voice !== voiceFields.voice.value) return;
    const profile = stats?.profiles?.[voice];
    $("voice-speed").textContent = profile
      ? profile.speed[0].toUpperCase() + profile.speed.slice(1) + " · " + (profile.milliseconds / 1000).toFixed(1) +
        " s average across " + profile.samples + (profile.samples === 1 ? " clip" : " clips")
      : "Generate a preview to measure this voice.";
  }
  for (const field of ["language", "provider", "model", "voice"]) {
    voiceFields[field].addEventListener("change", () => {
      const options = { language: voiceFields.language.value, fallbackVoice: voiceFields.fallbackVoice.value };
      if (field !== "language") options.provider = voiceFields.provider.value;
      if (["model", "voice"].includes(field)) options.model = voiceFields.model.value;
      if (field === "voice") options.voice = voiceFields.voice.value;
      voiceChoices(options);
    });
  }
  $("preview").addEventListener("click", () => run(async () => {
    const { language, voice } = Object.fromEntries(new FormData($("voice")));
    const text = $("preview-text").value.trim() || (language === "de" ? "Drei perfekte Darts. Hundertachtzig!" : "Three perfect darts. One hundred and eighty!");
    await preview(text, language, voice, $("audio"), status);
    await showVoiceSpeed();
  }));

  async function preview(text, language, voice, audio, report) {
    const began = performance.now();
    const job = await generate({ kind: "preview", text, language, voice }, {
      update: (update) => report("Audio " + update.state + " · " + ((performance.now() - began) / 1000).toFixed(1) + " s"),
    });
    audio.src = job.url;
    report((job.cached ? "Cached audio" : "Audio ready") + " · " + ((job.duration ?? (performance.now() - began)) / 1000).toFixed(1) + " s");
    return job;
  }

  $("search").addEventListener("input", () => showLibrary());
  $("filter").addEventListener("change", () => showLibrary());
  $("rule").addEventListener("change", showRule);
  $("new").addEventListener("click", () => {
    $("rule").selectedIndex = -1;
    $("library-info").textContent = "Choose a unique rule ID and edit the announcement and conditions.";
    renderEditor({ id: "new_rule", category: "x01", gameModes: ["x01"], event: "turn_completed",
      conditions: [{ field: "turn.score", operator: "eq", value: 180 }], minimumHumourLevel: 0, priority: 70, probability: 1,
      cooldownSeconds: 30, expiresAfterSeconds: 15, announcements: { en: { anonymous: ["What a visit!"] }, de: { anonymous: ["Was für eine Aufnahme!"] } } });
    ruleFields.ruleId.focus();
  });

  function saveRule(rule, previous) {
    const entries = [...config.library.rules];
    const index = entries.findIndex((item) => item.id === previous);
    if (index < 0) entries.push(rule);
    else entries[index] = rule;
    const library = rules.validate({ ...config.library, rules: entries });
    return save({ library }, rule.id);
  }

  $("rule-form").addEventListener("submit", (event) => {
    event.preventDefault();
    run(() => saveRule(ruleFromEditor(), $("rule").value));
  });
  $("toggle").addEventListener("click", () => run(() => {
    const rule = config.library.rules.find((item) => item.id === $("rule").value);
    if (rule) return saveRule({ ...rule, enabled: rule.enabled === false }, rule.id);
  }));
  $("rule-preview").addEventListener("click", () => run(async () => {
    const { language, voice, names } = config.settings;
    const rule = ruleFromEditor();
    const line = rules.variants(rule, language, names)[0];
    const text = line && rules.textFor(line, params, language, names);
    if (!text) throw new Error("This rule has no usable phrase in the selected language.");
    $("preview-region").hidden = false;
    await preview(text, language, voice, $("rule-audio"), (message) => { $("preview-result").textContent = message + " · " + text; });
  }));
  $("export").addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(config.library, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "dartscorator_commentary_rules.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  $("import").addEventListener("change", (event) => run(async () => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file || file.size > 900000) throw new Error("Choose a JSON library under 900 KB.");
    await save({ library: rules.validate(JSON.parse((await file.text()).replace(/^\uFEFF/, ""))) });
  }));
  $("reset").addEventListener("click", async () => {
    if (await window.DartScoratorMessages.confirm("Replace your commentary library with the supplied rules?", "Restore defaults")) run(() => save({ restore: true }));
  });

  async function showCache() {
    const [info, selected] = await Promise.all([request("status"), refreshCoverage()]);
    preparationPaused = info.preparationPaused;
    $("pause").textContent = preparationPaused ? "Resume background jobs" : "Pause background jobs";
    const total = info.hits + info.misses;
    const hitRate = total ? Math.round(info.hits / total * 100) + "% cache hit rate" : "No requests yet";
    $("cache-info").textContent = info.files + " clips · " + (info.bytes / 1048576).toFixed(2) + " MiB · " +
      selected.cached + " of " + selected.total + " static variants prepared · " + hitRate + " · " + info.failed + " failures";
    $("jobs").replaceChildren(...info.jobs.map((job) => {
      const row = document.createElement("tr");
      for (const text of [job.rule || "Preview", job.voice, job.error || job.state, job.duration === undefined ? "—" : (job.duration / 1000).toFixed(1) + " s"]) {
        row.insertCell().textContent = text;
      }
      const action = row.insertCell();
      if (job.state === "completed" && job.url) {
        const play = document.createElement("button");
        play.type = "button";
        play.className = "btn btn-sm btn-outline-secondary";
        play.textContent = "Play";
        play.addEventListener("click", async () => {
          const audio = $("cache-audio");
          audio.src = job.url;
          audio.hidden = false;
          try {
            await audio.play();
          } catch (error) {
            if (error.name !== "AbortError") status("Could not play this clip. Refresh the cache list and try again.", true);
          }
        });
        action.append(play);
      } else if (job.state === "failed") {
        const retry = document.createElement("button");
        retry.type = "button";
        retry.className = "btn btn-sm btn-outline-secondary";
        retry.textContent = "Retry";
        retry.addEventListener("click", () => run(async () => {
          await request("queue", { method: "POST", data: { operation: "retry", job: job.id } });
          await showCache();
        }));
        action.append(retry);
      }
      return row;
    }));
  }
  document.getElementById("library-tab").addEventListener("shown.bs.tab", () => run(refreshCoverage));
  const refreshCache = () => showCache().catch((error) => status(error.message, true));
  document.getElementById("cache-tab").addEventListener("shown.bs.tab", refreshCache);
  $("refresh").addEventListener("click", refreshCache);
  for (const [button, scope] of [["clear", "all"], ["clear-voice", "voice"], ["clear-unused", "unused"]]) {
    $(button).addEventListener("click", async () => {
      if (await window.DartScoratorMessages.confirm("Delete the selected generated commentary clips?", "Delete")) run(async () => {
        await request("clear", { method: "POST", data: { scope, voice: config.settings.voice } });
        const audio = $("cache-audio");
        audio.removeAttribute("src");
        audio.load();
        audio.hidden = true;
        await showCache();
        status("Selected commentary cache cleared.");
      });
    });
  }
  for (const [button, operation] of [["pause", () => preparationPaused ? "resume" : "pause"], ["cancel", () => "cancel"]]) {
    $(button).addEventListener("click", async () => {
      try {
        const action = operation();
        if (action !== "resume") preparation?.abort(new Error(action === "pause" ? "Background preparation paused." : "Preparation cancelled."));
        await request("queue", { method: "POST", data: { operation: action } });
        await showCache();
      } catch (error) { status(error.message, true); }
    });
  }

  async function prepare(entries, { regenerate = false } = {}) {
    if (preparation) return;
    const { revision } = config;
    const { language, voice } = config.settings;
    const progress = $("preparation-status");
    progress.hidden = false;
    progress.classList.remove("text-danger");
    preparation = new AbortController();
    try {
      const phrases = new Map();
      for (const rule of entries.filter((rule) => !rules.unsupported(rule) && rule.enabled !== false)) {
        for (const text of rules.variants(rule, language, false)) {
          if (!/[{}]/.test(text) && !phrases.has(text)) phrases.set(text, rule.id);
        }
      }
      if (!phrases.size) throw new Error("No static phrases are available for this selection.");
      let count = 0;
      for (const [text, rule] of phrases) {
        await generate({ kind: "prepare", rule, text, language, voice, regenerate, revision }, {
          signal: preparation.signal,
          update: (job) => { progress.textContent = "Preparing " + (count + 1) + " of " + phrases.size + " · " + job.state; },
        });
        count++;
      }
      progress.textContent = count + " static phrases ready.";
      await refreshCache();
    } catch (error) {
      progress.textContent = error.message;
      progress.classList.add("text-danger");
    } finally { preparation = null; }
  }

  $("prepare").addEventListener("click", () => {
    const selection = $("prepare-filter").value;
    prepare(config.library.rules.filter((rule) => !selection ||
      selection === "category:" + rule.category || selection === "humour:" + rule.minimumHumourLevel ||
      (selection === "evergreen" && (rule.relevance === "evergreen" || (rule.event === "safe_idle" && rule.conditions.every((c) => c.field === "match.idleSeconds"))))));
  });
  for (const [button, regenerate] of [["rule-prepare", false], ["rule-regenerate", true]]) {
    $(button).addEventListener("click", () => {
      const rule = config.library.rules.find((item) => item.id === $("rule").value);
      if (!rule) return status("Save this rule before preparing its audio.", true);
      prepare([rule], { regenerate });
    });
  }

  choices($("simulate").elements.scenario, Object.keys(scenarios).map((name) => [name, name]));
  $("simulate").addEventListener("submit", (event) => {
    event.preventDefault();
    run(async () => {
      const { scenario, delay, failure, transition } = Object.fromEntries(new FormData($("simulate")));
      const [type, mode, metrics] = scenarios[scenario];
      const settings = config.settings;
      const sample = { type, mode, metrics, values: params, player: "simulation", matchId: "example", leg: "1:1", epoch: 0, sequence: 1, activity: 1 };
      $("preview-region").hidden = true;
      $("rule-audio").pause();
      const evaluations = rules.evaluate(config.library, sample, settings);
      const chosen = rules.selector(() => 0)(evaluations, sample, Date.now(), { ignoreProbability: true });
      const voice = config.voices.find((item) => item.id === settings.voice);
      const result = { scenario, metrics, matched: evaluations.filter((item) => !item.reason).map((item) => item.rule.id),
        selected: chosen?.text, language: settings.language, provider: voice?.provider, model: voice?.model };
      const report = () => { $("debug-output").textContent = JSON.stringify(result, null, 2); };
      report();
      if (!chosen) {
        result.playbackEligible = false;
        result.skipped = evaluations.map(({ rule, reason }) => ({ id: rule.id, reason }));
        report();
        status("No eligible announcement.");
        return;
      }
      if (Number(delay)) {
        status("Simulating a " + delay + " second wait…");
        await new Promise((resolve) => setTimeout(resolve, Number(delay) * 1000));
      }
      if (failure) {
        result.generation = failure === "queue" ? "Queue full" : "Provider unavailable";
        result.playbackEligible = false;
      } else {
        const start = performance.now();
        try {
          const job = await generate({ kind: "preview", text: chosen.text, language: settings.language, voice: settings.voice });
          result.cached = job.cached;
          result.generationSeconds = (job.duration ?? performance.now() - start) / 1000;
          const changed = { ...sample, metrics: { ...metrics, player: { ...metrics.player,
            legAverage: 90, averageChangeLast3Turns: 18, averageVsHistorical: 20 } } };
          const state = { ...sample, configKey: "current", latest: () => transition === "improved" ? changed : sample };
          if (["visit", "improved"].includes(transition)) state.sequence++;
          if (transition === "undo") state.epoch++;
          if (transition === "match") state.matchId = "another-match";
          if (transition === "voice") state.configKey = "changed";
          result.playbackEligible = window.CommentaryMetrics.stillRelevant(
            { event: sample, choice: chosen, configKey: "current", expiresAt: chosen.rule.expiresAfterSeconds * 1000 },
            state, (Number(delay) + result.generationSeconds) * 1000);
          if (result.playbackEligible) {
            $("preview-region").hidden = false;
            $("preview-result").textContent = chosen.text;
            $("rule-audio").src = job.url;
          }
        } catch (error) {
          result.generation = error.message;
          result.playbackEligible = false;
        }
      }
      status("Simulation finished.");
      report();
    });
  });
  $("last").addEventListener("click", () => run(() => {
    $("debug-output").textContent = JSON.stringify(JSON.parse(localStorage.getItem("dartscorator.commentary.debug")) ?? "No decision recorded on this browser.", null, 2);
  }));

  run(async () => {
    const [loaded, roster] = await Promise.all([
      request("config"), fetch("/php/players.php").then((response) => response.json()).catch(() => []),
    ]);
    config = loaded;
    players = Array.isArray(roster) ? roster : [];
    render();
    status("Commentary settings loaded.");
  });
})();
