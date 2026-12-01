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

// The scoreboard layout is a browser preference, independent of saved games.
window.DartScoratorGameTheme = {
  get() {
    const saved = localStorage.getItem("selectedTheme");
    if (saved === "3") return 3;
    if (saved !== "2") localStorage.setItem("selectedTheme", "2");
    return 2;
  },

  set(value) {
    const theme = Number(value) === 3 ? 3 : 2;
    localStorage.setItem("selectedTheme", String(theme));
    return theme;
  },
};
