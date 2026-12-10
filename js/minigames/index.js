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

// Loads the minigame framework and every handler that exists (Node: tests, simulator, tools). The browser loads the same files with
// script tags (see game.html). Handler files: tug.js, duelsA.js, duelsB.js, duelsC.js, multi.js.
const fs = require("fs");
const path = require("path");

const Minigames = require("./core.js");
for (const file of ["tug.js", "duelsA.js", "duelsB.js", "duelsC.js", "multi.js"]) {
  if (fs.existsSync(path.join(__dirname, file))) require(`./${file}`);
}

module.exports = Minigames;
