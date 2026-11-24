// Per-browser display scale for the app pages. Apply in the head to avoid a size jump after load.
(function () {
  "use strict";
  const KEY = "dartscorator-ui-scale";
  const MIN = 80;
  const MAX = 180;
  const STEP = 10;
  const normalize = (value) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(MIN, Math.min(MAX, Math.round(number / STEP) * STEP)) : 100;
  };
  let value = 100;
  try { value = normalize(localStorage.getItem(KEY) || 100); } catch (_) { /* Storage may be unavailable. */ }

  function updateLayout() {
    const root = document.documentElement;
    // CSS zoom changes the room for the UI without changing viewport media queries.
    const scale = value / 100;
    const width = window.innerWidth / scale;
    const height = window.innerHeight / scale;
    root.toggleAttribute("data-ui-compact", width <= 1280);
    root.toggleAttribute("data-ui-narrow", width <= 660);
    root.toggleAttribute("data-ui-short", height <= 520);
  }

  function apply(next, save = true) {
    value = normalize(next);
    document.documentElement.style.zoom = `${value}%`;
    document.documentElement.style.setProperty("--ui-scale", String(value / 100));
    updateLayout();
    if (save) {
      try { localStorage.setItem(KEY, String(value)); } catch (_) { /* Keep the setting for this page. */ }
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

  window.DartScoratorUIScale = { get: () => value, set: apply, min: MIN, max: MAX, step: STEP };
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
