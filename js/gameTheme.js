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

// The scoreboard layout is a browser preference, independent of saved games. A browser that never chose one uses
// the server default (see browserPreferences.js) and otherwise layout 2.
window.DartScoratorGameTheme = {
  /** Use Theme 2 inside the split screen without overwriting the single-board preference. */
  get() {
    if (window.boardMix) return 2;
    const saved = localStorage.getItem("selectedTheme");
    if (saved === "4" || saved === "3" || saved === "2") return Number(saved);
    return window.DartScoratorPreferences?.defaults.theme === 3 ? 3 : 2;
  },

  /** Return the selected layout and share only card themes as installation defaults. */
  set(value) {
    // Camera access is an explicit choice on this scoring device, never a site default.
    const theme = Number(value) === 4 ? 4 : Number(value) === 3 ? 3 : 2;
    localStorage.setItem("selectedTheme", String(theme));
    if (theme !== 4) window.DartScoratorPreferences?.save("theme", theme);
    return theme;
  },
};
