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

// Shared Training exercise rules and keypad decoder. Only actual segments and multipliers enter its local undo history.
(function () {
  "use strict";
  const finishes = typeof module !== "undefined" && module.exports ? require("./finishes.js") : window.DartFinishes;
  const drills = ["starter", "nine", "minimum", "first", "ladder", "safe",
    "weak", "double", "triple", "beat", "pressure", "neighbour", "consistency", "clock",
    "adaptive", "sprint", "rescue", "best", "switch", "bull", "sudden"];
  const targets = [20, 19, 18];
  // Firmware keys shared with keyserverConnect. Zero is field 10, M is a miss.
  const numbers = "1234567890ABCDEFGHIJ";

  /** Check a saved effective cursor and its full redo tail against a maximum physical dart count. */
  function validLog(value, limit) {
    return Array.isArray(value?.darts) && value.darts.length <= limit && Number.isInteger(value.cursor) &&
        value.cursor >= 0 && value.cursor <= value.darts.length &&
        value.darts.every(d => Array.isArray(d) && d.length === 2 && Number.isInteger(d[0]) &&
          ((d[0] >= 0 && d[0] <= 20) || d[0] === 25) && [1,2,3].includes(d[1]) &&
          (d[0] !== 25 || d[1] !== 3) && (d[0] || d[1] === 1));
  }

  /** Reject invalid saved sessions, including impossible bulls and non-physical misses. */
  function restore(value) {
    const drill = drills.includes(value?.drill) ? value.drill : "starter";
    const rule = value?.rule === "Straight" ? "Straight" : "Double";
    const empty = { drill, rule, ...settings({...value,drill}), darts: [], cursor: 0, multiplier: 1 };
    if (validLog(value, maxDarts(drill))) {
      const state = { ...empty, darts: value.darts, cursor: value.cursor };
      // An early finish can end a drill before dart nine. Reject any trailing impossible input.
      if (progress({ ...state, cursor: state.darts.length }).darts.length === state.darts.length) return state;
    }
    return empty;
  }

  /** Apply one existing keypad code. A new accepted dart replaces the redo branch. */
  function press(state, key, done = progress(state).done) {
    if (key !== "Q" && done) return;
    if (key === "Q" || key === "R") {
      state.cursor = Math.max(0, Math.min(state.darts.length, state.cursor + (key === "Q" ? -1 : 1)));
      state.multiplier = 1;
    } else if (key === "N" || key === "O") {
      const multiplier = key === "N" ? 2 : 3;
      state.multiplier = state.multiplier === multiplier ? 1 : multiplier;
    } else {
      const n = key === "M" ? 0 : key === "K" ? 25 : key.length === 1 && numbers.includes(key) ? numbers.indexOf(key) + 1 : -1;
      if (n < 0) return;
      const multiplier = n ? state.multiplier : 1;
      state.multiplier = 1;
      if (n === 25 && multiplier === 3) return "Triple 25 is not allowed!";
      state.darts.length = state.cursor;
      state.darts.push([n, multiplier]);
      state.cursor++;
    }
  }

  /** The scorer's clockwise board order. Adjacent fields wrap at the 5/20 wire. */
  const board = Object.freeze([20,1,18,4,13,6,10,15,2,17,3,19,7,16,8,11,14,9,12,5]);

  /** Return the two physical neighbours in clockwise order. Bulls and misses have none. */
  function neighbours(number) {
    const i = board.indexOf(number);
    return i < 0 ? [] : [board[(i+board.length-1)%board.length],board[(i+1)%board.length]];
  }
  const doubles = [16,8,4,20,10,5,12,6,3,18,9,14,7,2,1,17,15,13,11,19];
  const checkoutDrills = ["ladder","safe","rescue","pressure"];
  const numbered = ["starter","weak","neighbour","switch","clock"];
  const exact = ["double","adaptive","triple"];
  const attempts = { sprint:30, clock:30 };
  const maxDarts = drill => attempts[drill] || 9;
  const short = drills.filter(id => maxDarts(id) === 9);

  /** Freeze only the variable rules necessary for repeat and recovery, including a zero baseline. */
  function settings(item) {
    const { drill } = item;
    // A personalised rescue can repeat one frequent finish. Omit fields on legacy fixed challenges
    // so old progress keys and exact replays continue to use 61, 79 and 99.
    if (drill === "rescue" && Array.isArray(item.fields) && item.fields.length === 3 &&
        item.fields.every(n => Number.isInteger(n) && n > 0 && n <= 180 && finishes.canFinish(n,3,item.rule || "Double")))
      return {fields:Object.freeze([...item.fields])};
    if (drill === "weak" || drill === "adaptive") {
      const fields = item.fields;
      const valid = Array.isArray(fields) && fields.length === 3 && new Set(fields).size === 3 &&
        fields.every(n => board.includes(n));
      return {fields:Object.freeze(valid ? [...fields] : drill === "weak" ? [...targets] : doubles.slice(0,3))};
    }
    if (drill === "minimum" || drill === "consistency") return { floor:Number.isInteger(item.floor) && item.floor >= 1 && item.floor <= 180 ? item.floor : 40 };
    if (drill === "beat" || drill === "best") return {
      baseline:Number.isFinite(item.baseline) && item.baseline >= 0 && item.baseline <= 540 ? item.baseline : null,
    };
    return {};
  }

  /** Select two low-rate fields and rotate a third by exposure. Only confirmed like-for-like attempts count. */
  function personalise(item, practice = {}) {
    const {drill} = item;
    const source = drill === "adaptive" ? doubles : [...targets,...board.filter(n=>!targets.includes(n))];
    const sample = drill === "adaptive" ? practice.double : practice.number;
    const trials = n => sample?.[n]?.tries || 0;
    const rate = n => sample[n].hits / trials(n);
    const fields = source.filter(n => trials(n) >= 3).sort((a,b)=>rate(a)-rate(b)).slice(0,2);
    fields.push(...source.filter(n=>!fields.includes(n)).sort((a,b)=>trials(a)-trials(b)).slice(0,3-fields.length));
    const baseline = drill === "best" ? practice.best : practice.beatCount ? practice.beatSum/practice.beatCount : null;
    // Only legacy profiles lack explicit levels. Once initialised, levels change on confirmation.
    const floor = practice.progress?.levels?.[drill]?.floor ??
      (drill === "minimum" && practice.nineCount ? Math.max(5,Math.round(practice.nineSum/practice.nineCount/15)*5) : 40);
    return {...item, ...settings({drill,rule:item.rule,fields:drill === "rescue" ? item.fields : fields,baseline,floor})};
  }

  /** Update compact local aggregates once on confirmation. Undo and abandoned drafts never reach this function. */
  function confirm(practice, drill, score) {
    if (drill === "best") practice.best = Math.max(practice.best || 0,score.total);
    if (drill === "beat" || drill === "nine") {
      practice[drill+"Sum"] = (practice[drill+"Sum"] || 0) + score.total;
      practice[drill+"Count"] = (practice[drill+"Count"] || 0) + 1;
    }
    const group = ["starter","weak"].includes(drill) ? "number" : ["double","adaptive"].includes(drill) ? "double" : null;
    if (!group) return;
    const history = practice[group] ||= {};
    for (const [field, sample] of Object.entries(score.samples)) {
      const row = history[field] ||= {tries:0,hits:0};
      row.tries += sample.tries;
      row.hits += sample.hits;
    }
  }

  /** Separate previous scores for different out rules, requested sequences and thresholds. */
  function identity(item) {
    const {drill,rule,fields,floor} = item;
    if (checkoutDrills.includes(drill)) return drill + rule + (fields ? "-" + fields.join("-") : "");
    if (fields) return drill + fields.join("-");
    if (["minimum","consistency"].includes(drill) && floor && floor !== 40) return drill + floor;
    return drill;
  }

  /** Reconstruct the requested field for each visit from its frozen definition. */
  function rotation(item) {
    if (item.fields) return item.fields;
    if (item.drill === "double") return doubles.slice(0,3);
    if (item.drill === "safe") return [32,40,50];
    if (item.drill === "rescue") return [61,79,99];
    return targets;
  }

  /** Replay the effective prefix. A checkout, bust or last clock hit can close a visit early. */
  function progress(state) {
    const {drill, rule} = state;
    const checkout = checkoutDrills.includes(drill);
    const fields = rotation(state);
    const limit = maxDarts(drill);
    const hits = Array(limit/3).fill(0);
    const darts = [], rounds = [], samples = {}, marks = [];
    let start = drill === "pressure" ? 61 : drill === "ladder" ? 32 : fields[0];
    let left = start, visit = [], total = 0, streak = 0, longest = 0, clean = 0;
    // Retain the actual visit across automatic advances, including one-dart busts and checkouts.
    let previousVisit = null;
    let feedback = "", done = false;
    const multiplier = drill === "triple" ? 3 : exact.includes(drill) ? 2 : 0;
    const requested = () => drill === "clock" ? total + 1 : drill === "switch" ? targets[visit.length] : fields[rounds.length];
    const floor = () => drill === "sudden" ? 30 + rounds.length*10 : state.floor || 40;

    for (const dart of state.darts.slice(0,state.cursor)) {
      if (done) break;
      const [n,m] = dart;
      const points = n*m;
      const index = rounds.length;
      const field = requested();
      darts.push(dart);
      visit.push(dart);
      let won = false, bust = false;
      if (checkout) {
        const label = m === 1 ? String(n) : m === 2 ? n === 25 ? "Bull" : "D"+n : "T"+n;
        won = points === left && finishes.isValidRoute([label],left,rule);
        left -= points;
        bust = !won && left < (rule === "Double" ? 2 : 1);
        feedback = won ? "Checkout" : bust ? "Bust" : visit.length === 3 ? "Visit complete" : "";
      } else if (numbered.includes(drill) || multiplier) {
        const hit = n === field && (!multiplier || multiplier === m);
        const sample = samples[field] ||= {tries:0,hits:0};
        sample.tries++;
        if (hit) sample.hits++;
        const penalty = drill === "neighbour" && neighbours(field).includes(n);
        const value = hit ? 1 : penalty ? -1 : 0;
        hits[index] += value;
        total += value;
        marks.push(hit);
        feedback = hit ? "Hit" : penalty ? "Neighbour −1" : "Off target";
      } else if (drill === "bull") {
        const sample = samples[25] ||= {tries:0,hits:0};
        sample.tries++;
        if (n === 25) sample.hits++;
        hits[index] += n === 25 ? m : 0;
        marks.push(n === 25);
        feedback = n === 25 ? "+"+m : "Off target";
      } else if (drill !== "first" || visit.length === 1) {
        hits[index] += points;
      }
      const clockDone = drill === "clock" && total === 20;
      if (!won && !bust && !clockDone && visit.length < 3) continue;
      if (checkout) {
        // The entire visit is one opportunity, regardless of the path or a premature bust.
        const sample = samples[start] ||= {tries:0,hits:0};
        sample.tries++;
        if (won) { total++; sample.hits++; }
        if (!bust) clean++;
        rounds.push({start,won,bust});
        // Only Pressure Cooker carries a remainder. A bust restores that visit's starting score.
        if (drill === "pressure") {
          if (!bust) start = left;
          done = won;
        } else if (drill === "ladder") start += won ? 2 : -2;
        else start = fields[rounds.length];
        left = start;
      } else {
        const reached = hits[index] >= floor();
        streak = reached ? streak+1 : 0;
        longest = Math.max(longest,streak);
        if (["minimum","sudden","consistency"].includes(drill) && reached) total++;
        rounds.push({score:hits[index]});
        done = clockDone || (drill === "sudden" && !reached);
      }
      previousVisit = {darts:visit, round:rounds.at(-1), drill};
      visit = [];
      done ||= rounds.length === limit/3;
    }
    if (!checkout && !numbered.includes(drill) && !multiplier && !["minimum","sudden","consistency"].includes(drill))
      total = hits.reduce((a,b)=>a+b,0);
    const target = done ? undefined : checkout ? left : multiplier ? (multiplier === 2 ? "D" : "T")+requested() :
      numbered.includes(drill) ? requested() : drill === "bull" ? "Bull" :
      ["minimum","consistency","sudden"].includes(drill) ? floor()+"+" : hits[rounds.length];
    return {hits,darts,total,target,visit,previousVisit,rounds,feedback,checkout,clean,longest,done,samples,marks,limit};
  }

  const starter = { board, neighbours, targets, numbers, restore, press, progress, identity, drills, validLog,
    short, maxDarts, checkoutDrills, numbered, exact, rotation, settings, personalise, confirm };
  if (typeof module !== "undefined" && module.exports) module.exports = starter;
  else window.TrainingStarter = starter;
})();
