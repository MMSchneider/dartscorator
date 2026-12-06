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

// Offer match-level commentary options when the installation provides the worker.
(function () {
  "use strict";

  if (window.DartScoratorConfig?.commentaryDisabled) return;

  const section = document.getElementById("match-commentary");
  const start = document.getElementById("start-game-button");
  const voiceSelect = section.querySelector("select[name=voice]");
  let available = [];
  window.CommentaryApi.request("config", { signal: AbortSignal.timeout(5000) }).then(({ voices }) => {
    available = voices.filter((voice) => voice.available);
    const languages = new Intl.DisplayNames(["en"], { type: "language" });
    voiceSelect.append(...available.map((voice) => new Option(languages.of(voice.language) + " · " + voice.label, voice.id)));
    section.hidden = false;
  }).catch(() => {});

  start.addEventListener("click", () => {
    const options = {};
    for (const field of section.querySelectorAll("select,input")) {
      if (!field.value || !field.checkValidity()) continue;
      if (field.name === "voice") {
        const voice = available.find((item) => item.id === field.value);
        if (voice) Object.assign(options, { language: voice.language, voice: voice.id });
      } else options[field.name] = field.type === "number" || field.name === "humour" ? Number(field.value)
        : ["enabled", "names"].includes(field.name) ? field.value === "true" : field.value;
    }
    try { sessionStorage.setItem("dartscorator.commentary.override", JSON.stringify(options)); } catch (_) {}
  }, true);
})();
