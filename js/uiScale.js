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

  function updateCompact() {
    document.documentElement.toggleAttribute("data-ui-compact", window.innerWidth / (value / 100) <= 1100);
  }

  function apply(next, save = true) {
    value = normalize(next);
    document.documentElement.style.zoom = `${value}%`;
    document.documentElement.style.setProperty("--ui-scale", String(value / 100));
    updateCompact();
    if (save) {
      try { localStorage.setItem(KEY, String(value)); } catch (_) { /* Keep the setting for this page. */ }
    }
    document.querySelectorAll("[data-ui-scale-value]").forEach((output) => { output.textContent = `${value}%`; });
    const slider = document.getElementById("ui-scale-range");
    if (slider) slider.value = String(value);
    document.querySelectorAll("[data-ui-scale-step]").forEach((button) => {
      button.disabled = value + Number(button.dataset.uiScaleStep) < MIN || value + Number(button.dataset.uiScaleStep) > MAX;
    });
    window.dispatchEvent(new Event("resize"));
    window.dispatchEvent(new CustomEvent("dartscorator:scale", { detail: { value } }));
  }

  window.DartScoratorUIScale = { get: () => value, set: apply, min: MIN, max: MAX, step: STEP };
  window.addEventListener("resize", updateCompact);
  apply(value, false);
  document.addEventListener("DOMContentLoaded", () => {
    apply(value, false);
    const slider = document.getElementById("ui-scale-range");
    if (slider) slider.addEventListener("input", () => apply(slider.value));
    document.querySelectorAll("[data-ui-scale-step]").forEach((button) => {
      button.addEventListener("click", () => apply(value + Number(button.dataset.uiScaleStep)));
    });
    document.getElementById("ui-scale-reset")?.addEventListener("click", () => apply(100));
  });
})();
