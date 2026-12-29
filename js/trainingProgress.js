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

/** Per-player practice summaries and between-session scoring levels. No throw log or match data is saved here. */
(function () {
  "use strict";
  const node = typeof module !== "undefined" && module.exports;
  const engine = node ? require("./trainingStarter.js") : window.TrainingStarter;
  const version = 1;
  const limit = 100;
  const adjustable = ["minimum","consistency"];

  /** Strip game and UI context. The version covers fixed sequences, the drill ID, scoring rules and budget. */
  function challenge(item) {
    return { drill:item.drill, rule:engine.checkoutDrills.includes(item.drill) ? item.rule : "Double",
      ...engine.settings(item) };
  }

  /** Match only identical tasks, including frozen benchmarks, requested fields and difficulty. */
  function key(item) {
    return JSON.stringify([version,engine.maxDarts(item.drill),challenge(item)]);
  }

  /** Classify the denominator used by the target breakdown. A checkout attempt is a whole visit. */
  function kind(drill) {
    if (engine.checkoutDrills.includes(drill)) return "checkout";
    if (engine.exact.includes(drill)) return "exact";
    if (engine.numbered.includes(drill)) return "number";
    if (drill === "bull") return "bull";
    return "score";
  }

  /** Add reconstructed hits and attempts, keeping misses as attempts even when there were no hits. */
  function pool(target, samples) {
    for (const [field, {hits,tries}] of Object.entries(samples)) {
      const row = target[field] ||= {hits:0,tries:0};
      row.hits += hits;
      row.tries += tries;
    }
  }

  /** Combine equal rounds from one confirmed session before considering a difficulty change. */
  function summarise(session, scores, time = Date.now()) {
    const groups = new Map();
    for (const score of scores) {
      const item = challenge(session.plan ? session.plan.blocks[score.index] : session);
      const id = key(item);
      const value = item.drill === "consistency" ? score.longest : score.total;
      const group = groups.get(id) || {item, rounds:0, sum:0, best:value, successes:0, samples:{}};
      group.rounds++;
      group.sum += value;
      group.best = Math.max(group.best,value);
      group.successes += score.total;
      pool(group.samples,score.samples);
      groups.set(id,group);
    }
    return {version,time,darts:session.cursor,groups:[...groups.values()]};
  }

  /** Ignore unknown versions or malformed browser entries without rewriting past achievements. */
  function validGroup(group) {
    const item = group?.item;
    if (!engine.drills.includes(item?.drill) || !["Straight","Double"].includes(item.rule) ||
        JSON.stringify(challenge(item)) !== JSON.stringify(item) || !Number.isInteger(group.rounds) ||
        group.rounds < 1 || group.rounds > 90 || ![group.sum,group.best,group.successes].every(Number.isSafeInteger) ||
        !group.samples || typeof group.samples !== "object") return false;
    // Personalised Rescue can include three-digit starts. Accept only the frozen reachable
    // scores for that drill, retaining the original two-digit limit for other sample keys.
    const validField = item.drill === "rescue" ? field => engine.rotation(item).some(n=>String(n) === field) :
      field => /^[1-9]\d?$/.test(field);
    return Object.entries(group.samples).every(([field,row]) => validField(field) &&
      Number.isInteger(row?.tries) && row.tries > 0 && row.tries <= group.rounds*30 &&
      Number.isInteger(row.hits) && row.hits >= 0 && row.hits <= row.tries);
  }

  /** Older installations keep their last result and aggregates. No dated sessions can be inferred from them. */
  function restore(raw, practice = {}) {
    const valid = row => row?.version === version && Number.isSafeInteger(row.time) && row.time >= 0 &&
      row.time <= 8640000000000000 && Number.isInteger(row.darts) && row.darts >= 0 && row.darts <= 810;
    const read = (rows, check) => Array.isArray(rows) ? rows.filter(row=>valid(row) && check(row)).slice(0,limit) : [];
    const completed = read(raw?.completed, row => Array.isArray(row.groups) && row.groups.length > 0 &&
      row.groups.length <= 4 && row.groups.every(validGroup));
    const abandoned = read(raw?.abandoned, row => row.drill === "plan" || engine.drills.includes(row.drill));
    const levels = {};
    for (const drill of adjustable) {
      const level = raw?.levels?.[drill];
      const legacy = engine.personalise({drill},{nineCount:practice.nineCount,nineSum:practice.nineSum}).floor;
      levels[drill] = Number.isInteger(level?.floor) && level.floor >= 5 && level.floor <= 180 &&
        Array.isArray(level.streak) && level.streak.length <= 2 && level.streak.every(n=>n===1 || n===-1)
        ? {floor:level.floor,source:level.source === "nine" ? "nine" : drill,streak:[...level.streak],change:[-5,5].includes(level.change) ? level.change : 0}
        : {floor:legacy,streak:[],change:0};
    }
    const minimumStarted = raw?.minimumStarted === true || completed.some(e=>e.groups.some(g=>g.item.drill==="minimum"));
    const consistencyStarted = raw?.consistencyStarted === true || completed.some(e=>e.groups.some(g=>g.item.drill==="consistency"));
    return {completed,abandoned,levels,minimumStarted,consistencyStarted};
  }

  /** Mark a discarded attempt without keeping its throws, partial results or targets as evidence. */
  function abandon(book, draft, time = Date.now()) {
    book.abandoned.unshift({version,time,darts:draft.cursor,drill:draft.plan ? "plan" : draft.drill});
    book.abandoned.length = Math.min(book.abandoned.length,limit);
  }

  /** Three qualifying sessions at one level allow one five-point step. An exact replay at another
   * level never trains the current level. Nine Darts calibrates Minimum Score only before its first run. */
  function record(book, entry) {
    if (entry.version !== version || !entry.groups.length || !entry.groups.every(validGroup))
      throw new RangeError("Invalid training summary");
    // A suggested initial floor only becomes the player's level when the session is confirmed.
    for (const id of adjustable) {
      const first = entry.groups.find(g=>g.item.drill === id);
      if (first && !book[id+"Started"]) {
        const level = book.levels[id];
        if (level.source !== "nine" && !level.streak.length && !level.change && level.floor === 40)
          level.floor = first.item.floor;
        book[id+"Started"] = true;
      }
    }
    book.completed.unshift(entry);
    book.completed.length = Math.min(book.completed.length,limit);
    for (const id of adjustable) {
      const level = book.levels[id];
      const group = entry.groups.find(g=>g.item.drill === id && g.item.floor === level.floor);
      let direction;
      if (group) {
        const rate = group.successes/(group.rounds*3);
        direction = rate >= 2/3 ? 1 : rate <= 1/3 ? -1 : 0;
      } else {
        const nine = entry.groups.find(g=>g.item.drill === "nine");
        if (id !== "minimum" || !nine || book.minimumStarted) continue;
        const gap = nine.sum/(nine.rounds*3) - level.floor;
        direction = gap >= 5 ? 1 : gap <= -5 ? -1 : 0;
      }
      const source = group ? id : "nine";
      if (level.source !== source || level.streak[0] !== direction) level.streak = [];
      level.source = source;
      if (direction) level.streak.push(direction);
      if (level.streak.length === 3) {
        const next = Math.min(180,Math.max(5,level.floor + 5*direction));
        level.change = next-level.floor;
        level.floor = next;
        level.streak = [];
      }
    }
  }

  /** Newest challenge first. A session can contain several drills, each counted once per task. */
  function groups(book) {
    const index = new Map();
    for (const entry of book.completed) for (const group of entry.groups) {
      const id = key(group.item);
      if (!index.has(id)) index.set(id,{item:group.item,rows:[]});
      index.get(id).rows.push({...group,time:entry.time});
    }
    return [...index.values()];
  }

  /** Compare equal non-overlapping groups of up to three sessions, weighted by actual rounds. */
  function report(group) {
    const {item,rows} = group;
    const samples = {};
    for (const row of rows) pool(samples,row.samples);
    const size = Math.min(3, Math.floor(rows.length/2));
    const period = slice => {
      const rounds = slice.reduce((sum,row)=>sum+row.rounds,0);
      const counts = slice.flatMap(row=>Object.values(row.samples));
      const tries = counts.reduce((sum,s)=>sum+s.tries,0);
      const hits = counts.reduce((sum,s)=>sum+s.hits,0);
      return {rounds,average:slice.reduce((sum,row)=>sum+row.sum,0)/rounds, tries,hits,
        rate:tries ? 100*hits/tries : null};
    };
    return {item,samples,kind:kind(item.drill),best:Math.max(...rows.map(row=>row.best)), size,
      latest:period([rows[0]]), sessions:rows.length,
      recent:size ? period(rows.slice(0,size)) : null, earlier:size ? period(rows.slice(size,size*2)) : null};
  }

  const api = {restore,summarise,abandon,record,groups,report,key,limit};
  if (node) module.exports = api;
  else window.TrainingProgress = api;
})();
