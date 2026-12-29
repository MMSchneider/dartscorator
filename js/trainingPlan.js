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

/** Build and replay versioned practice plans using the same three-visit rules as individual drills. */
(function () {
  "use strict";
  const node = typeof module !== "undefined" && module.exports;
  const starter = node ? require("./trainingStarter.js") : window.TrainingStarter;
  const maxMinutes = 180;

  /** Estimate one three-visit round per two minutes. Short requests always get one full round. */
  function budget(minutes) {
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > maxMinutes)
      throw new RangeError("Invalid training duration");
    return Math.max(1, Math.floor(minutes / 2));
  }

  /** Copy only replay inputs. Never capture mutable match reports or their sample data. */
  function block(role, repeats, source) {
    if (!starter.short.includes(source.drill)) throw new RangeError("Unknown training exercise");
    return Object.freeze({ role, repeats, drill:source.drill, ...starter.settings(source), rule:source.rule === "Straight" ? "Straight" : "Double" });
  }

  /** Freeze the full definition, including each out rule and repeat count. */
  function definition(minutes, blocks) {
    return Object.freeze({ version:1, minutes, blocks:Object.freeze(blocks) });
  }

  /** Distribute whole rounds across warm-up, up to two priorities and a distinct closing task. */
  function generate(minutes = 10, priorities = []) {
    const rounds = budget(minutes);
    const first = priorities[0] || {drill:"minimum"};
    const second = priorities.find(item => item.drill !== first.drill);
    const warm = {drill:"starter"};
    if (rounds === 1) return definition(minutes, [block("combined", 1, priorities[0] || warm)]);
    if (rounds === 2) return definition(minutes, [block("warm", 1, warm), block("challenge", 1, first)]);
    const split = rounds >= 5 && second;
    const remaining = rounds - 2;
    const blocks = [block("warm", 1, warm), block("focus", split ? Math.ceil(remaining / 2) : remaining, first)];
    if (split) blocks.push(block("focus", Math.floor(remaining / 2), second));
    const close = blocks.at(-1).drill === "nine" ? "first" : "nine";
    blocks.push(block("close", 1, {drill:close}));
    return definition(minutes, blocks);
  }

  /** Change a single block without modifying the original plan, its purpose or its budget. */
  function swap(plan, index, drill, practice = {}) {
    if (!Number.isInteger(index) || !plan.blocks[index]) throw new RangeError("Invalid training block");
    return definition(plan.minutes, plan.blocks.map((item, i) => i === index ?
      block(item.role, item.repeats, starter.personalise({drill,rule:item.rule},practice)) : item));
  }

  /** Resolve personal goals once in the preview, never while scoring or restoring a plan. */
  function personalise(plan, practice) {
    return definition(plan.minutes,plan.blocks.map(item =>
      block(item.role,item.repeats,starter.personalise(item,practice))));
  }

  /** Reject unsupported versions and inconsistent or unbounded drafts before replay. */
  function restorePlan(raw) {
    if (raw?.version !== 1 || !Number.isInteger(raw.minutes) || raw.minutes < 1 || raw.minutes > maxMinutes ||
        !Array.isArray(raw.blocks) || !raw.blocks.length || raw.blocks.length > 4) return null;
    const blocks = [];
    let count = 0;
    for (const item of raw.blocks) {
      if (!item || !starter.short.includes(item.drill) || !["Straight","Double"].includes(item.rule) ||
          !["combined","warm","challenge","focus","close"].includes(item.role) ||
          !Number.isInteger(item.repeats) || item.repeats < 1) return null;
      count += item.repeats;
      blocks.push(block(item.role, item.repeats, item));
    }
    return count === budget(raw.minutes) ? definition(raw.minutes, blocks) : null;
  }

  /** A flat log allows a correction to cross both round and block boundaries. */
  function begin(plan) {
    return { plan, darts:[], cursor:0, multiplier:1 };
  }

  /** Replay the effective prefix, consuming only the actual darts used before a bust or checkout. */
  function progress(state) {
    const completed = [];
    let offset = 0;
    for (const [index, item] of state.plan.blocks.entries()) {
      for (let repeat = 0; repeat < item.repeats; repeat++) {
        const darts = state.darts.slice(offset, Math.min(state.cursor, offset + 9));
        const score = starter.progress({...item, darts, cursor:darts.length});
        if (!score.done) return {done:false, item, index, repeat, score, completed, offset};
        offset += score.darts.length;
        completed.push({index, samples:score.samples, visits:score.rounds.length, total:score.total, clean:score.clean, longest:score.longest,
          last:score.darts.at(-1), feedback:score.feedback, previousVisit:score.previousVisit});
      }
    }
    return {done:true, completed, offset};
  }

  /** Validate even the undone suffix so no extra dart can be redone past completion. */
  function restore(raw) {
    const plan = restorePlan(raw?.plan);
    if (!plan || !starter.validLog(raw, budget(plan.minutes) * 9)) return null;
    const state = { ...begin(plan), darts:raw.darts, cursor:raw.darts.length };
    const full = progress(state);
    if (full.done && full.offset !== state.cursor) return null;
    state.cursor = raw.cursor;
    return state;
  }

  /** Use the starter's keypad decoder with the completion boundary of the whole plan. */
  function press(state, key) {
    return starter.press(state, key, progress(state).done);
  }

  const api = { maxMinutes, budget, generate, swap, personalise, restorePlan, begin, progress, restore, press };
  if (node) module.exports = api;
  else window.TrainingPlan = api;
})();
