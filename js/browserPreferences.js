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

// Shared access to the server-side defaults for browser preferences (page scale, language, scoreboard layout and
// date format). A browser's own localStorage value always wins. The defaults are read from
// window.DartScoratorServerPreferences, which php/ui_preferences.php?format=js defines before this script runs, and
// are missing on installations without that route. Choosing a value in any browser also saves it as the default, so a
// cleared browser, a new origin or a restored backup starts with the last choice.
(function () {
  "use strict";
  const defaults = window.DartScoratorServerPreferences || {};

  /** Read a localStorage value, or null when storage is unavailable or the key was never set. */
  function stored(key) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
  }

  /** Save one field ("scale", "language", "theme" or "dateFormat") as the server default. Failures are ignored. */
  function save(field, value) {
    try {
      fetch("php/ui_preferences.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [field]: value }),
        keepalive: true,
      }).catch(() => {});
    } catch (_) { /* The browser keeps its own choice. */ }
  }

  window.DartScoratorPreferences = Object.freeze({ defaults, stored, save });
})();
