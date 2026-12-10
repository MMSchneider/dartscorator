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

// Dart Royale balancing simulator: the worker thread. It receives {id, job} messages (see runner.runChunk), plays the chunk of games and
// answers with {id, stats} or {id, error}.
"use strict";

const { parentPort } = require("worker_threads");
const { runChunk } = require("./runner.js");

parentPort.on("message", ({ id, job }) => {
  try {
    parentPort.postMessage({ id, stats: runChunk(job) });
  } catch (error) {
    parentPort.postMessage({ id, error: error && error.stack ? error.stack : String(error) });
  }
});
