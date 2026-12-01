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

// Keeps the screen on while a game is scored (iPad / phone as scoring device). Where the browser has no Screen Wake Lock API
// (older Safari, Fire TV WebView) nothing happens. The lock is released by the browser when the page is hidden and asked for again.
(function () {
  "use strict";

  if (!("wakeLock" in navigator)) return;
  let lock = null;

  async function request() {
    if (lock || document.visibilityState !== "visible") return;
    try {
      lock = await navigator.wakeLock.request("screen");
      lock.addEventListener("release", () => (lock = null));
    } catch (error) {
      lock = null; // refused (battery saver, no user action yet): tried again on the next touch
    }
  }

  request();
  document.addEventListener("pointerdown", request);
  document.addEventListener("visibilitychange", request);
})();
