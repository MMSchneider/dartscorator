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

/** Two independent practice logs share one board. Turn order is derived from completed visits,
 * so switching, undo, redo and recovery never need a separate persisted turn counter. */
(function () {
  "use strict";
  const node = typeof module !== "undefined" && module.exports;
  const starter = node ? require("./trainingStarter.js") : window.TrainingStarter;
  const plans = node ? require("./trainingPlan.js") : window.TrainingPlan;
  const history = node ? require("./trainingProgress.js") : window.TrainingProgress;

  /** Start with empty logs, preserving the selected exercise, personal targets and out rule. */
  function begin(selection) {
    if (selection.plan) return plans.begin(selection.plan);
    const {drill,rule} = selection;
    return starter.restore({drill,rule,...starter.settings(selection)});
  }

  /** Replay one player's effective prefix, counting short checkouts and busts as complete visits. */
  function read(session) {
    const run = session.plan ? plans.progress(session) : null;
    const score = run ? run.score : starter.progress(session);
    const completed = run?.completed || [];
    const visits = completed.reduce((n,r)=>n+r.visits,0) + (score?.rounds.length || 0);
    return {item:run?.item || session,score,completed,visits,partial:!!score?.visit.length,
      done:run ? run.done : score.done};
  }

  /** Player zero opens each pair of visits. After either finishes the other keeps throwing. */
  function state(sessions) {
    const sides = sessions.map(read);
    const [a,b] = sides;
    const active = a.done ? (b.done ? -1 : 1) : b.done || a.visits <= b.visits ? 0 : 1;
    // At a boundary, equal visit counts mean player two just threw, even if one has finished.
    const last = a.partial ? 0 : b.partial ? 1 : a.visits > b.visits ? 0 : b.visits ? 1 : -1;
    return {sides,active,last};
  }

  /** Route a shared key. Only an accepted replacement dart invalidates both redo tails. */
  function press(sessions,key) {
    const {active,last} = state(sessions);
    if (key === "Q" || key === "R") for (const s of sessions) s.multiplier = 1;
    const index = key === "Q" ? last : active;
    if (index < 0) return;
    const current = sessions[index], other = sessions[1-index];
    const before = current.cursor;
    const error = starter.press(current,key,false);
    if (key !== "R" && current.cursor > before) other.darts.length = other.cursor;
    return error;
  }

  /** A legal prefix has at most one partial visit. While both players are still playing,
   * player one may lead by one visit. A completed player can never resume throwing. */
  function aligned(sessions) {
    const {sides:[a,b],active} = state(sessions);
    return (a.done || a.visits >= b.visits) && (b.done || a.visits <= b.visits+1) &&
      (!a.partial || active === 0) && (!b.partial || active === 1);
  }

  /** Restore two distinct identities with validated solo logs, including a coherent redo suffix. */
  function restore(raw) {
    if (raw?.version !== 1 || !Array.isArray(raw.players) || raw.players.length !== 2 ||
        raw.players[0]?.id === raw.players[1]?.id) return null;
    const players = [];
    for (const p of raw.players) {
      if (typeof p?.id !== "string" || !/^(?:0|guest2|[1-9]\d*)$/.test(p.id)) return null;
      const s = p.session;
      if (!s?.plan && (!starter.drills.includes(s?.drill) || !starter.validLog(s,starter.maxDarts(s.drill)))) return null;
      const session = s.plan ? plans.restore(s) : starter.restore(s);
      if (!session || session.darts.length !== s.darts.length) return null;
      players.push({id:p.id,session,spoken:p.spoken === true,
        guidance:["off","personal"].includes(p.guidance) ? p.guidance : "standard"});
    }
    const logs = players.map(p=>p.session);
    if (!aligned(logs) || !aligned(logs.map(s=>({...s,cursor:s.darts.length})))) return null;
    return {version:1,players,shared:raw.shared === true};
  }

  /** Commit one finished log to its owner's practice book without changing any paused solo draft.
   * The caller persists the returned profile only after the user confirms the result. */
  function confirm(profile,session) {
    const practice = profile.practice;
    const {score,completed,done} = read(session);
    if (!done) throw new RangeError("Incomplete practice session");
    const rounds = session.plan ? completed : [score];
    history.record(practice.progress,history.summarise(session,rounds));
    const scores = rounds.map(row => {
      starter.confirm(practice,session.plan ? session.plan.blocks[row.index].drill : session.drill,row);
      const {total,clean,longest,visits} = row;
      return {total,clean,longest,visits};
    });
    if (session.plan) return {...profile,previousPlan:{plan:session.plan,scores},recentSingle:null};
    const recentSingle = {drill:session.drill,rule:session.rule,...starter.settings(session)};
    const results = {...profile.results,[starter.identity(session)]:{...scores[0],baseline:session.baseline}};
    return {...profile,results,recentSingle,last:results.starter};
  }

  const api = {begin,state,press,restore,confirm};
  if (node) module.exports = api;
  else window.TrainingDual = api;
})();
