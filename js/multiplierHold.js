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

/** Recognise a two-finger Double + Triple hold without leaking either tap.
 * scope returns the current reset target or a falsy value. Single touches
 * dispatch on release, or just before a number pressed by another finger. */
window.DartMultiplierHold = function (scope, tap, reset) {
  const selector = '#doubleButton,#tripleButton,button[data-key="N"],button[data-key="O"]';
  const fingers = new Map();
  const handled = new WeakSet();
  let pending, timer, target;
  /** Losing visibility or cancelling a touch must never trigger a late command. */
  function cancel() {
    clearTimeout(timer);
    pending = null;
    for (const button of fingers.values()) button.classList.remove("pressed");
    fingers.clear();
  }
  /** Preserve multiplier-before-number order on ordinary fast two-finger input. */
  function flush() {
    const button = pending;
    pending = null;
    if (button && scope() === target && !document.hidden) tap(button);
  }
  document.addEventListener("pointerdown", event => {
    if (event.pointerType !== "touch") return;
    const button = event.target.closest(selector);
    if (!button || button.disabled || !scope()) {
      clearTimeout(timer);
      flush();
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    handled.add(button);
    button.setPointerCapture(event.pointerId);
    button.classList.add("pressed");
    fingers.set(event.pointerId, button);
    if (fingers.size === 1) {
      target = scope();
      pending = button;
      return;
    }
    clearTimeout(timer);
    const pair = fingers.size === 2 && pending && pending !== button;
    pending = null;
    if (pair) timer = setTimeout(() => {
      if (!document.hidden && scope() === target) reset();
    }, 2000);
  }, { capture: true, passive: false });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    document.addEventListener(type, event => {
      const button = fingers.get(event.pointerId);
      if (!button) return;
      clearTimeout(timer);
      fingers.delete(event.pointerId);
      button.classList.remove("pressed");
      if (type === "pointerup") flush();
      else pending = null;
    }, true);
  }
  // Suppress touch-generated click events while retaining keyboard and mouse controls.
  document.addEventListener("click", event => {
    const button = event.target.closest(selector);
    if (event.detail && handled.has(button) && event.pointerType !== "mouse") {
      handled.delete(button);
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  window.addEventListener("blur", cancel);
  document.addEventListener("visibilitychange", cancel);
};
