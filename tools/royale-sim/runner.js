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

// Dart Royale balancing simulator: the game loop of one chunk of games and the pool of worker threads that runs the chunks in
// parallel. A block of games is cut into chunks of CHUNK_GAMES games; every game is seeded by its own number, so a chunk gives the same
// numbers wherever it runs, and the chunks are merged in a fixed order. The result therefore never depends on the number of threads.
"use strict";

const path = require("path");
const Royale = require("../../js/royale.js");
const { parseLineup, makeRng, deriveSeed, playGame } = require("./bots.js");
const { GameRecorder, newBlockStats } = require("./metrics.js");

const CHUNK_GAMES = 1000;

/**
 * Play the games [start, end) of a block and return their accumulators (see metrics.newBlockStats).
 * Seat rotation: in game g the lineup entry e sits on seat (e - g) mod players, so every entry plays every seat equally often; without
 * rotation entry e always sits on seat e. Seat 0 starts the first round of every game.
 * @param {{config: object, lineup: string[], seed: number, blockId: number, rotate: boolean, start: number, end: number}} job
 *   lineup is the list of "profile:strategy" keys (one per seat), so the job can be sent to a worker thread
 */
function runChunk({ config, lineup, seed, blockId, rotate, start, end }) {
  const entries = parseLineup(lineup);
  const players = entries.length;
  const stats = newBlockStats(players, players);
  const recorder = new GameRecorder(stats);
  const roster = Array.from({ length: players }, (_, i) => ({ id: i + 1, name: `P${i + 1}` }));
  const seatEntries = new Array(players);
  const seatBots = new Array(players);
  for (let game = start; game < end; game++) {
    for (let seat = 0; seat < players; seat++) {
      const entry = rotate ? (seat + game) % players : seat;
      seatEntries[seat] = entry;
      seatBots[seat] = entries[entry];
    }
    const state = Royale.newGame(config, roster, deriveSeed(seed, blockId, game), 0);
    recorder.start(seatEntries);
    playGame(state, seatBots, makeRng(deriveSeed(seed, blockId, game, 0x9e3779b9)), recorder);
    recorder.finish(state);
  }
  return stats;
}

/** The chunk ranges [start, end) of a block of `games` games. */
function chunkRanges(games) {
  const ranges = [];
  for (let start = 0; start < games; start += CHUNK_GAMES) ranges.push([start, Math.min(games, start + CHUNK_GAMES)]);
  return ranges;
}

/**
 * Run jobs on a pool of worker threads (tools/royale-sim/worker.js).
 * @param {object[]} jobs the arguments of runChunk
 * @param {number} workers number of threads
 * @returns {Promise<object[]>} the accumulators of every job, in the order of the jobs
 */
function runJobsInWorkers(jobs, workers) {
  const { Worker } = require("worker_threads");
  return new Promise((resolve, reject) => {
    const results = new Array(jobs.length);
    const pool = [];
    let next = 0;
    let finished = 0;
    let failed = false;
    const stop = () => pool.forEach((worker) => worker.terminate());
    const feed = (worker) => {
      if (next < jobs.length) worker.postMessage({ id: next, job: jobs[next++] });
    };
    for (let i = 0; i < Math.min(workers, jobs.length); i++) {
      const worker = new Worker(path.join(__dirname, "worker.js"));
      pool.push(worker);
      worker.on("message", (message) => {
        if (failed) return;
        if (message.error) {
          failed = true;
          stop();
          reject(new Error(message.error));
          return;
        }
        results[message.id] = message.stats;
        if (++finished === jobs.length) {
          stop();
          resolve(results);
        } else feed(worker);
      });
      worker.on("error", (error) => {
        if (failed) return;
        failed = true;
        stop();
        reject(error);
      });
      feed(worker);
    }
    if (jobs.length === 0) resolve(results);
  });
}

module.exports = { CHUNK_GAMES, runChunk, chunkRanges, runJobsInWorkers };
