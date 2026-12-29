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
    const first = priorities[0] || {drill:"switch"};
    const second = priorities.find(item => item.drill !== first.drill);
    const warm = {drill:"starter"};
    if (rounds === 1) return definition(minutes, [block("combined", 1, priorities[0] || warm)]);
    if (rounds === 2) return definition(minutes, [block("warm", 1, warm), block("challenge", 1, first)]);
    const split = rounds >= 5 && second;
    const remaining = rounds - 2;
    const blocks = [block("warm", 1, warm), block("focus", split ? Math.ceil(remaining / 2) : remaining, first)];
    if (split) blocks.push(block("focus", Math.floor(remaining / 2), second));
    const close = ["nine","first","best"].find(id => !blocks.some(b => b.drill === id));
    blocks.push(block("close", 1, {drill:close}));
    return definition(minutes, blocks);
  }

  /** Find a repeatedly missed practice target. Pool attempts within a confirmed session,
   * compare the last three sessions with the preceding three, and let improving targets rest. */
  function accuracyFocus(history, drill) {
    const source = drill === "adaptive" ? ["double","adaptive"] : ["starter","weak"];
    const targets = new Map();
    for (const entry of history.slice(0,12)) {
      const session = new Map();
      for (const group of entry.groups) {
        if (!source.includes(group.item.drill)) continue;
        for (const [field,row] of Object.entries(group.samples)) {
          if (!starter.rotation(group.item).includes(Number(field))) continue;
          const sample = session.get(field) || {hits:0,tries:0};
          sample.hits += row.hits;
          sample.tries += row.tries;
          session.set(field,sample);
        }
      }
      for (const [field,row] of session) {
        if (!targets.has(field)) targets.set(field,[]);
        targets.get(field).push(row);
      }
    }
    const pool = rows => rows.reduce((a,b)=>({hits:a.hits+b.hits,tries:a.tries+b.tries}),{hits:0,tries:0});
    const options = [];
    for (const [field,rows] of targets) {
      if (rows.length < 3) continue;
      const {hits,tries} = pool(rows.slice(0,3));
      const previous = pool(rows.slice(3,6));
      const rate = hits/tries;
      if (tries < 9 || rate > 1/3 || (rows.length >= 6 && rate - previous.hits/previous.tries >= .15)) continue;
      options.push({drill,kind:"accuracy",field:Number(field),hits,tries,rate});
    }
    return options.sort((a,b)=>a.rate-b.rate || b.tries-a.tries)[0];
  }

  /** Add single-window observations separately from measured changes. Keep checkout starts
   * together under their actual out rule and retain the evidence for the preview only. */
  function matchFocus(report) {
    const options = [...(report?.priorities || [])];
    for (const profile of report?.profiles || []) {
      const {median,visits,low,under40,recurring,busts,rule} = profile;
      const games = report.thresholds.games;
      if (median != null && low*3 >= visits && profile.lowGames >= games)
        options.push({drill:"consistency",kind:"spread",profile});
      if (median != null && under40*2 >= visits && profile.under40Games >= games)
        options.push({drill:"minimum",kind:"low",profile});
      if (recurring.length) {
        const fields = Array.from({length:3},(_,i)=>recurring[i%recurring.length].start);
        options.push({drill:"rescue",kind:"finish",profile,fields,rule});
      }
      if (busts && busts.total*5 >= busts.visits) options.push({drill:"safe",kind:"bust",profile,rule});
    }
    return options;
  }

  /** Keep a preview stable between renders. Rotate recently used drills behind other supported
   * tasks, then fill open slots with the least recently practised balanced alternatives. */
  function recommend(minutes, report, practice = {}) {
    const history = practice.progress?.completed || [];
    const age = id => {
      const index = history.findIndex(entry=>entry.groups.some(g=>g.item.drill === id));
      return index < 0 ? history.length : index;
    };
    const evidence = [...matchFocus(report),accuracyFocus(history,"weak"),accuracyFocus(history,"adaptive")].filter(Boolean);
    // Summaries preserve block order. The first focus follows the warm-up in a multi-block plan.
    const last = history[0]?.groups || [];
    const previousLead = (last[1] || last[0])?.item.drill;
    const penalty = id => id === previousLead ? 2 : Number(last.some(g=>g.item.drill === id));
    evidence.sort((a,b)=>penalty(a.drill)-penalty(b.drill));
    const rotation = ["switch","safe","consistency","triple","bull","ladder","neighbour","double","minimum","first","best","rescue"];
    rotation.sort((a,b)=>age(b)-age(a));
    // Two floor drills train the same behaviour. Reserve the other slot for a different skill.
    const family = id => starter.checkoutDrills.includes(id) ? "finish" :
      ["minimum","consistency"].includes(id) ? "floor" : id;
    const choices = [];
    for (const item of [...evidence,...rotation.map(drill=>({drill,kind:"rotation"}))]) {
      if (choices.some(other=>family(other.drill) === family(item.drill))) continue;
      choices.push(item);
      if (choices.length === 2) break;
    }
    // With just one supported exercise, give a different task the lead after practising it.
    if (previousLead === choices[0].drill && choices[1].kind === "rotation")
      choices.reverse();
    const base = personalise(generate(minutes,choices),practice);
    const focuses = base.blocks.filter(item=>item.role !== "warm" && item.role !== "close");
    const reasons = choices.filter(c=>focuses.some(b=>b.drill === c.drill));
    const blocks = base.blocks.map(item => {
      if (item.role === "warm" || item.role === "close") {
        const pool = item.role === "warm" ? ["starter","switch","bull","neighbour"] : ["nine","first","best","beat"];
        const drill = pool.sort((a,b)=>age(b)-age(a)).find(id=>!focuses.some(b=>b.drill === id));
        return block(item.role,1,starter.personalise({drill},practice));
      }
      const reason = reasons.find(c=>c.drill === item.drill);
      if (reason?.kind === "accuracy") {
        const fields = [...new Set([reason.field,...item.fields])].slice(0,3);
        return block(item.role,item.repeats,{...item,fields});
      }
      // Only seed an untrained level. Existing adaptive levels and legacy estimates win.
      if (item.floor === 40 && !practice.progress?.[item.drill+"Started"] &&
          !(item.drill === "minimum" && practice.nineCount)) {
        const profile = reason?.profile || report?.profiles?.find(p=>p.type === reason?.type && p.rule === reason?.rule) ||
          report?.profiles?.filter(p=>p.median != null).sort((a,b)=>b.visits-a.visits)[0];
        if (profile?.median != null) {
          const floor = Math.max(5,Math.round(profile.median/5)*5);
          return block(item.role,item.repeats,{...item,floor});
        }
      }
      return item;
    });
    return {plan:definition(minutes,blocks), reasons};
  }

  /** Randomise only compatible three-visit blocks, without replacement. Exclude the current
   * headline from the pool so even a one-round reshuffle changes the visible plan. */
  function randomPlan(minutes, practice, avoid, random = Math.random) {
    const pool = starter.short.filter(id=>id !== avoid);
    const draw = () => pool.splice(Math.floor(random()*pool.length),1)[0];
    const template = generate(minutes,[{drill:"switch"},{drill:"safe"}]);
    return definition(minutes,template.blocks.map(({role,repeats})=>
      block(role,repeats,starter.personalise({drill:draw(),rule:"Double"},practice))));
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

  const api = { maxMinutes, budget, generate, recommend, randomPlan, swap, personalise, restorePlan, begin, progress, restore, press };
  if (node) module.exports = api;
  else window.TrainingPlan = api;
})();
