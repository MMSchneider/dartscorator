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

// Per-browser display scale for the app pages. Apply in the head to avoid a size jump after load.
// A browser without its own choice starts from the server default (see browserPreferences.js).
(function () {
  "use strict";
  const KEY = "dartscorator-ui-scale";
  const MIN = 80;
  const MAX = 180;
  const STEP = 10;
  const preferences = window.DartScoratorPreferences;
  const normalize = (value) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(MIN, Math.min(MAX, Math.round(number / STEP) * STEP)) : 100;
  };
  let value = normalize(preferences?.defaults.scale || 100);
  try { value = normalize(localStorage.getItem(KEY) || value); } catch (_) { /* Storage may be unavailable. */ }

  // The host and its frames each have a viewport. Scaling both would compound zoom.
  let splitView = Boolean(window.frameElement?.dataset.splitBoard);

  /** Set responsive breakpoints using the effective viewport in CSS pixels. */
  function updateLayout() {
    const root = document.documentElement;
    // CSS zoom changes the room for the UI without changing viewport media queries.
    const scale = value / 100;
    const width = window.innerWidth / scale;
    const height = window.innerHeight / scale;
    // Embedded scorers always keep their actions in a menu, even on a 4K screen.
    root.toggleAttribute("data-ui-compact", width <= 1280 || Boolean(window.frameElement?.dataset.splitBoard));
    root.toggleAttribute("data-ui-narrow", width <= 660);
    root.toggleAttribute("data-ui-short", height <= 520);
  }

  /** Apply the page scale, preserving browser and server preferences in split view. */
  function apply(next, save = true) {
    value = splitView ? 100 : normalize(next);
    document.documentElement.style.zoom = `${value}%`;
    document.documentElement.style.setProperty("--ui-scale", String(value / 100));
    updateLayout();
    if (save && !splitView) {
      try { localStorage.setItem(KEY, String(value)); } catch (_) { /* Keep the setting for this page. */ }
      preferences?.save("scale", value);
    }
    document.querySelectorAll("[data-ui-scale-value]").forEach((output) => { output.textContent = `${value}%`; });
    const slider = document.getElementById("ui-scale-range");
    if (slider) {
      slider.value = String(value);
      slider.setAttribute("aria-valuetext", `${value}%`);
    }
    const applyButton = document.getElementById("ui-scale-apply");
    if (applyButton) applyButton.disabled = true;
    document.querySelectorAll("[data-ui-scale-step]").forEach((button) => {
      button.disabled = value + Number(button.dataset.uiScaleStep) < MIN || value + Number(button.dataset.uiScaleStep) > MAX;
    });
    window.dispatchEvent(new Event("resize"));
    window.dispatchEvent(new CustomEvent("dartscorator:scale", { detail: { value } }));
  }

  /** Lock the host only after the tournament confirms a valid board pair. */
  function enterSplitView() {
    splitView = true;
    apply(100, false);
  }

  window.DartScoratorUIScale = { enterSplitView, get: () => value, set: apply, min: MIN, max: MAX, step: STEP };
  window.addEventListener("resize", updateLayout);
  apply(value, false);
  document.addEventListener("DOMContentLoaded", () => {
    apply(value, false);
    const slider = document.getElementById("ui-scale-range");
    const applyButton = document.getElementById("ui-scale-apply");
    if (slider && applyButton) {
      slider.addEventListener("input", () => {
        const text = `${slider.value}%`;
        document.getElementById("ui-scale-value").textContent = text;
        slider.setAttribute("aria-valuetext", text);
        applyButton.disabled = Number(slider.value) === value;
      });
      applyButton.addEventListener("click", () => apply(slider.value));
    }
    document.querySelectorAll("[data-ui-scale-step]").forEach((button) => {
      button.addEventListener("click", () => apply(value + Number(button.dataset.uiScaleStep)));
    });
    document.getElementById("ui-scale-reset")?.addEventListener("click", () => apply(100));
  });
})();
