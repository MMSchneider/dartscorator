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

/** Choose a validated Training checkout from the standard engine and confirmed exact-double drills. */
(function () {
  "use strict";
  const node = typeof module !== "undefined" && module.exports;
  const finishes = node ? require("./finishes.js") : window.DartFinishes;
  const starter = node ? require("./trainingStarter.js") : window.TrainingStarter;
  const minAttempts = 12, minSessions = 3, minGap = 0.15;

  /** Compare both doubles within the same confirmed rounds. Ignore other versions, unmatched
   * targets and partial samples. A long plan still contributes just one session to the minimum. */
  function comparison(book, usual, candidate) {
    let sessions = 0, tries = 0, hits = 0, baseline = 0;
    for (const row of book.completed) {
      if (row.version !== 1) continue;
      const before = tries;
      for (const {item, samples, rounds} of row.groups) {
        if (item.drill !== "double" && item.drill !== "adaptive") continue;
        const fields = starter.rotation(item);
        if (!fields.includes(usual) || !fields.includes(candidate)) continue;
        const a = samples[usual], b = samples[candidate];
        if (a?.tries !== rounds*3 || b?.tries !== a.tries) continue;
        tries += a.tries;
        baseline += a.hits;
        hits += b.hits;
      }
      if (tries > before) sessions++;
    }
    if (sessions >= minSessions && tries >= minAttempts && hits - baseline >= minGap * tries)
      return {hits, baseline, tries, gap:(hits - baseline)/tries};
  }

  /** Return labels for this visit only. A supplied restored progress book opts into personalisation.
   * Keep the standard prefix and setup difficulty. For triples, preserve a possible recovery
   * if the player hits the corresponding single instead. Never lengthen a checkout. */
  function suggest(score, darts, rule, book) {
    if (!Number.isInteger(score) || !Number.isInteger(darts) || darts < 1 || darts > 3 ||
        !["Straight","Double","Bulls"].includes(rule)) return {route:[]};
    const route = finishes.route(score,darts,rule);
    if (route.length > darts || !finishes.isValidRoute(route,score,rule)) return {route:[]};
    let best = {route};
    if (!book || rule !== "Double" || route.length < 2 || !route.at(-1).startsWith("D")) return best;
    const usual = Number(route.at(-1).slice(1));
    const setup = finishes.DARTS.find(d => d.label === route.at(-2));
    if (setup.number === 25 || setup.kind === "D") return best;
    const remaining = setup.value + usual*2;
    const prefix = route.slice(0,-2);
    const recovery = dart => finishes.canFinish(remaining - dart.number,darts - prefix.length - 1,rule);
    const protectSingle = setup.kind === "T" && recovery(setup);
    for (const dart of finishes.DARTS) {
      if (dart.kind !== setup.kind || dart.number === 25 || dart === setup) continue;
      const other = (remaining - dart.value)/2;
      if (!Number.isInteger(other) || other < 1 || other > 20) continue;
      const evidence = comparison(book,usual,other);
      if (!evidence || evidence.gap <= (best.evidence?.gap || 0)) continue;
      if (protectSingle && !recovery(dart)) continue;
      const labels = [...prefix,dart.label,"D"+other];
      if (finishes.isValidRoute(labels,score,rule)) best = {route:labels, standard:route, evidence};
    }
    return best;
  }

  if (node) module.exports = {suggest};
  else window.TrainingCheckout = {suggest};
})();
