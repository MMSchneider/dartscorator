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

// Shared test helper for the minigame handlers (js/minigames/*.js): plays every registered game (or the ones asked for) with random
// and aimed darts and checks the invariants every handler has to keep. Used by tests/js/minigames_*_test.js.
//
//   const { fuzz } = require("./minigames_fuzz.js");
//   const report = fuzz(M, { keys: ["tugOfWar"], seeds: 40 });   // -> {failures: [string], games, cancelled, darts: {key: {avg, max}}}
//
// Invariants: the view never throws and the state stays JSON-serialisable; the game ends within the limit; the result only names
// existing slots and no slot is both winner and loser; an ended game accepts no more input; a copy of the state taken in the middle
// of a game plays on identically (undo / redo, saved games); the same seed and the same input give the same game (determinism).
// The bot always has something to do: a state without dart, choice or button input while the game is running is a failure.

const MAX_STEPS = 900;

/** A tiny seeded generator for the bot (independent from the state's own random counter). */
function botRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A dart for the bot: aimed at the shown target with probability `skill`, else random. */
function botDart(view, rand, skill) {
  const target = (view.widgets || []).find((w) => w.type === "target" && w.n);
  const hot = (view.widgets || []).flatMap((w) => (w.type === "numbers" ? w.items.filter((i) => i.state === "hot").map((i) => i.n) : []));
  const aim = target ? target.n : hot.length ? hot[Math.floor(rand() * hot.length)] : null;
  if (aim !== null && rand() < skill) {
    const m = target && ["S", "D", "T"].includes(target.m) ? target.m : rand() < 0.7 ? "S" : rand() < 0.5 ? "D" : "T";
    return { n: aim, m: aim === 25 && m === "T" ? "D" : m };
  }
  if (rand() < 0.2) return { n: 0, m: "S" };
  const n = rand() < 0.08 ? 25 : 1 + Math.floor(rand() * 20);
  const roll = rand();
  return { n, m: n === 25 ? (roll < 0.4 ? "D" : "S") : roll < 0.6 ? "S" : roll < 0.8 ? "D" : "T" };
}

/** One step of the bot: a dart, a choice or a button. Returns false when nothing can be done. */
function botStep(M, m, rand, skill, aim) {
  const view = M.view(m);
  if (view.input.dart) {
    const custom = aim && aim(view, m, rand);
    return M.dart(m, custom || botDart(view, rand, skill)).ok !== false;
  }
  const options = [
    ...view.input.choices.map((c) => ({ action: c.action, payload: c.payload })),
    ...view.input.buttons.filter((b) => b.enabled !== false).map((b) => ({ action: b.id, payload: b.payload })),
  ];
  if (!options.length) return false;
  const option = options[Math.floor(rand() * options.length)];
  return M.action(m, option.action, option.payload).ok !== false;
}

/** Play one game to the end; returns {m, steps, inputs} (inputs = a replayable record) or throws a string. */
function playOut(M, def, count, seed, skill, aim) {
  const rand = botRandom(seed * 7919 + count);
  const players = Array.from({ length: count }, (_, i) => i + 10);
  const m = M.create(def.id, { players, names: players.map((_, i) => `P${i + 1}`), seed });
  if (M.ready(m).ok === false) throw "ready refused";
  let steps = 0;
  while (!m.done && steps < MAX_STEPS) {
    JSON.stringify(m);
    const shown = M.view(m);
    if (shown.input.dart && shown.input.buttons.some((b) => b.key === "M" && b.enabled !== false)) throw "a button on the 0 key is enabled while darts are accepted";
    if (shown.input.buttons.some((b) => b.key && !["M", "R"].includes(b.key))) throw "button keys must be M (0 key) or R (OK)";
    if (!botStep(M, m, rand, skill, aim)) {
      const view = M.view(m);
      if (!m.done) throw `stuck: no input possible (stage ${m.stage}, active ${view.active}, prompt ${JSON.stringify(view.prompt)})`;
    }
    steps++;
  }
  if (!m.done) throw `did not end within ${MAX_STEPS} steps`;
  return { m, steps };
}

function checkResult(m, failures, label) {
  const r = m.result;
  if (!r) return failures.push(`${label}: no result`);
  const slots = Array.from({ length: m.n }, (_, i) => i);
  for (const list of [r.winners, r.losers]) if (list.some((s) => !slots.includes(s))) failures.push(`${label}: result names an unknown slot`);
  if (r.winners.some((s) => r.losers.includes(s))) failures.push(`${label}: a slot is winner and loser`);
  if (r.draw && r.winners.length) failures.push(`${label}: a draw with winners`);
  if (!r.draw && !r.winners.length) failures.push(`${label}: no winner and no draw`);
}

/** Run the invariants over the registered games. options: {keys, seeds, counts: [2,3,5], skills: [0.3, 0.7], aim: {key: fn}}. */
function fuzz(M, options = {}) {
  const failures = [];
  const darts = {};
  let games = 0;
  let cancelled = 0;
  const seeds = options.seeds || 30;
  const skills = options.skills || [0.35, 0.75];
  for (const def of M.list()) {
    if (options.keys && !options.keys.includes(def.key)) continue;
    const counts = [...new Set([def.minPlayers, Math.min(def.maxPlayers, def.minPlayers + 1), Math.min(def.maxPlayers, 5)])].filter((c) => c >= def.minPlayers && c <= def.maxPlayers);
    const aim = options.aim && options.aim[def.key];
    let total = 0;
    let max = 0;
    let own = 0;
    for (const count of counts) {
      for (let seed = 1; seed <= seeds; seed++) {
        const skill = skills[seed % skills.length];
        const label = `${def.key} n=${count} seed=${seed}`;
        try {
          const { m, steps } = playOut(M, def, count, seed, skill, aim);
          games++;
          own++;
          total += m.throws;
          max = Math.max(max, m.throws);
          if (m.result && m.result.cancelled) cancelled++;
          checkResult(m, failures, label);
          if (M.dart(m, { n: 1, m: "S" }).ok !== false || M.action(m, "x", null).ok !== false) failures.push(`${label}: input accepted after the end`);
          M.view(m);
          // determinism: the same seed and the same bot give the same game
          const again = playOut(M, def, count, seed, skill, aim).m;
          if (JSON.stringify(again) !== JSON.stringify(m)) failures.push(`${label}: not deterministic`);
          // a copy taken half way plays on identically
          if (seed % 5 === 0) {
            const rand = botRandom(seed * 31 + count);
            const fresh = M.create(def.id, { players: Array.from({ length: count }, (_, i) => i + 10), names: Array.from({ length: count }, (_, i) => `P${i + 1}`), seed });
            M.ready(fresh);
            for (let i = 0; i < Math.floor(steps / 2) && !fresh.done; i++) botStep(M, fresh, rand, skill, aim);
            const copy = JSON.parse(JSON.stringify(fresh));
            const rand2 = botRandom(seed * 17 + count);
            const rand3 = botRandom(seed * 17 + count);
            for (let i = 0; i < 400 && !(fresh.done && copy.done); i++) {
              botStep(M, fresh, rand2, skill, aim);
              botStep(M, copy, rand3, skill, aim);
            }
            if (JSON.stringify(fresh) !== JSON.stringify(copy)) failures.push(`${label}: a copy of the state diverged`);
          }
        } catch (error) {
          failures.push(`${label}: ${error && error.stack ? error.stack.split("\n").slice(0, 3).join(" | ") : error}`);
        }
      }
    }
    darts[def.key] = { avg: own ? total / own : 0, max };
  }
  return { failures, games, cancelled, darts };
}

module.exports = { fuzz, playOut, botStep, botDart, botRandom };
