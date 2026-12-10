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

// Minigame rules handlers, batch C (docs/minigames/duels-c.md has the exact rules):
//   duels:        02 Sniper, 21 Blind Target, 22 Beat My Score, 23 Treasure Hunt, 24 Checkout Duel, 25 Bullseye Poker
//   multiplayer:  26 Battle Royale, 27 Gold Rush, 28 Trap Door
// All handlers follow the contract of js/minigames/core.js: the whole state is JSON in m.data, every random choice comes from the
// state's random counter, view() never mutates and never leaks hidden information (treasures and traps are only shown once the
// game is over), and every game ends under any dart sequence (a throw or round limit with a deterministic fallback).
// Battle Royale and Trap Door share a small "elimination round" engine (openRound / passTurn / leave).
(function (root) {
  "use strict";
  const M = typeof module !== "undefined" && module.exports ? require("./core.js") : root.Minigames;
  const { T } = M;

  /** True for the numbers 1-20 (the bull and a miss are no "number" for the games that look at board neighbours). */
  const isNumber = (n) => n >= 1 && n <= 20;
  /** True when a and b are direct neighbours on the board ring. */
  const isNeighbour = (a, b) => isNumber(a) && isNumber(b) && M.boardDistance(a, b) === 1;
  /** The board numbers in clockwise order as widget items; fn(n) returns the item fields (state, label, owner). */
  const ring = (fn) => M.BOARD.map((n) => ({ n, ...fn(n) }));
  /** The name of the active slot, "" when nobody has to throw. */
  const nameOf = (m) => (m.active === null || m.active === undefined ? "" : m.names[m.active]);
  /** A dart as the darts widget shows it. */
  const shown = (d, tone) => (tone ? { n: d.n, m: d.m, tone } : { n: d.n, m: d.m });
  /** Slot numbers 0..n-1. */
  const slotList = (m) => Array.from({ length: m.n }, (_, i) => i);
  /** A list with one value per slot as the {slot: value} object of a result. */
  const scoreMap = (m, list) => Object.fromEntries(slotList(m).map((i) => [i, list[i]]));
  /** The slot(s) with the highest value of `scores` among `slots`: [] when `slots` is empty. */
  const topSlots = (slots, scores) => {
    const best = Math.max(...slots.map((s) => scores[s]));
    return slots.filter((s) => scores[s] === best);
  };

  const duelBase = {
    category: "duel", minPlayers: 2, maxPlayers: 2,
    input: { keypad: true, dartpad: true, camera: true, remote: true },
  };
  const multiBase = {
    category: "multi", minPlayers: 2, maxPlayers: 8,
    input: { keypad: true, dartpad: true, camera: true, remote: true },
  };

  // ================================================================================================ 02 Sniper
  /** Rank of a dart at the bull: inner bull 2, outer bull 1, everything else (a miss) 0. */
  const sniperRank = (d) => (d.n === M.BULL ? (d.m === "D" ? 2 : 1) : 0);

  /** Distance of a dart from the centre in mm: Infinity for a miss, undefined when no calibrated distance is known. */
  const sniperDistance = (d) => (d.n === 0 ? Infinity : d.dist === null || d.dist === undefined ? undefined : d.dist);

  /** > 0 when dart a beats dart b, < 0 when b beats a, 0 for a tie. Real distances are used only when both darts have one. */
  function sniperCompare(a, b) {
    const da = sniperDistance(a);
    const db = sniperDistance(b);
    if (da !== undefined && db !== undefined && !(da === Infinity && db === Infinity)) return Math.sign(db - da);
    return Math.sign(sniperRank(a) - sniperRank(b));
  }

  M.register({
    ...duelBase,
    id: 2, key: "sniper", name: "Sniper", art: "sniper", difficulty: 1, duration: 30, weight: 12,
    summary: "One dart at the bull each: the closer to the centre wins.",
    rules: ["Each player throws one dart at the bull.", "Inner bull beats outer bull, outer bull beats a miss.", "A tie is thrown again."],
    params: { maxRounds: { type: "int", min: 1, max: 10, default: 3, label: "Rounds until a draw" } },
    // camera: the exact distance is only used when the camera delivers calibrated coordinates (d.dist); otherwise the segment decides.
    input: { keypad: true, dartpad: true, camera: true, remote: true },
    sounds: ["minigame_sniper", "minigame_win"],

    /** One dart per player and round; slot 0 throws first. */
    init(m) {
      m.data = { round: 1, darts: [null, null], tie: false };
      m.active = 0;
    },

    /** Store the dart; after the second dart the round is decided, a tie is repeated until maxRounds, then it is a draw. */
    dart(m, d) {
      const s = m.data;
      s.darts[m.active] = { n: d.n, m: d.m, dist: d.dist };
      if (m.active === 0) {
        m.active = 1;
        return;
      }
      const c = sniperCompare(s.darts[0], s.darts[1]);
      const precise = s.darts.every((x) => sniperDistance(x) !== undefined);
      if (c !== 0) {
        return M.finish(m, { winners: [c > 0 ? 0 : 1], scores: { 0: sniperRank(s.darts[0]), 1: sniperRank(s.darts[1]) }, extra: { precise, rounds: s.round } });
      }
      if (s.round >= m.params.maxRounds) return M.finish(m, { draw: true, note: T("Still a tie after the last round") });
      s.round++;
      s.tie = true;
      s.prev = s.darts;
      s.darts = [null, null];
      m.active = 0;
    },

    /** Both darts of the round, the bull as the target. */
    view(m) {
      const s = m.data;
      const rows = [0, 1].filter((i) => s.darts[i]).map((i) => ({ slot: i, darts: [shown(s.darts[i], sniperRank(s.darts[i]) === 2 ? "good" : null)] }));
      return {
        prompt: m.done ? T("Finished") : T("{name}: aim at the bull", { name: nameOf(m) }),
        hint: T("Inner bull beats outer bull. The closest dart wins."),
        active: m.active,
        slots: slotList(m).map((i) => ({ text: !s.darts[i] ? T("Waiting") : sniperRank(s.darts[i]) === 2 ? T("Inner bull") : sniperRank(s.darts[i]) === 1 ? T("Outer bull") : T("Missed the bull") })),
        widgets: [
          { type: "target", label: T("Hit the bull!"), n: M.BULL, m: "any", tone: "hot" },
          ...(rows.length ? [{ type: "darts", rows }] : []),
          ...(s.tie && !m.done ? [{ type: "banner", text: T("Tie! Throw again."), tone: "warn" }] : []),
        ],
        input: { dart: true },
      };
    },
  });

  // ================================================================================================ 21 Blind Target
  /** Distance of a dart from the target number: board steps (0-10), the bull counts 10 (far from every number), a miss 11. */
  function blindDistance(d, target) {
    if (d.n === 0) return 11;
    if (d.n === M.BULL) return 10;
    return M.boardDistance(d.n, target);
  }

  M.register({
    ...duelBase,
    id: 21, key: "blindTarget", name: "Blind Target", art: "blindTarget", difficulty: 1, duration: 45, weight: 10,
    summary: "Throw first, then the target is revealed. The closest dart wins.",
    rules: ["Both players throw before the target is shown.", "Distance counts around the board in dartboard order.", "The closest dart wins, a tie is thrown again."],
    params: {
      darts: { type: "int", min: 1, max: 3, default: 1, label: "Darts per player" },
      maxRounds: { type: "int", min: 1, max: 10, default: 3, label: "Rounds until a draw" },
    },
    sounds: ["minigame_reveal", "minigame_win"],

    /** The target is not drawn yet: it is drawn after the last blind dart, so nothing hidden exists during the throws. */
    init(m) {
      m.data = { round: 1, darts: [[], []], target: null, prev: null };
      m.active = 0;
    },

    /** Collect the blind darts; after the last one the target is drawn and the best (smallest, assist-adjusted) distance wins. */
    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      s.darts[slot].push({ n: d.n, m: d.m });
      if (s.darts[slot].length < m.params.darts) return;
      if (slot === 0) {
        m.active = 1;
        return;
      }
      s.target = M.randomNumber(m);
      const dist = [0, 1].map((i) => {
        const best = Math.min(...s.darts[i].map((x) => blindDistance(x, s.target)));
        return Math.max(0, Math.min(11, best - m.assist[i])); // assist +1: one step closer, -1: one step further
      });
      M.note(m, "reveal", { target: s.target });
      if (dist[0] !== dist[1]) {
        return M.finish(m, { winners: [dist[0] < dist[1] ? 0 : 1], scores: { 0: -dist[0], 1: -dist[1] }, extra: { target: s.target, distances: dist }, note: T("The target was {n}", { n: s.target }) });
      }
      if (s.round >= m.params.maxRounds) return M.finish(m, { draw: true, extra: { target: s.target, distances: dist }, note: T("Still a tie after the last round") });
      s.prev = { target: s.target, darts: s.darts };
      s.round++;
      s.target = null;
      s.darts = [[], []];
      m.active = 0;
    },

    /** The ring of numbers; the target is only shown once it is revealed (the end of the round / game). */
    view(m) {
      const s = m.data;
      const thrown = (n) => [0, 1].find((i) => s.darts[i].some((x) => x.n === n));
      const rows = [0, 1].filter((i) => s.darts[i].length).map((i) => ({ slot: i, darts: s.darts[i].map((x) => shown(x)) }));
      return {
        prompt: m.done ? T("Finished") : T("{name}: throw blind", { name: nameOf(m) }),
        hint: T("The target is revealed after both players have thrown."),
        active: m.active,
        slots: slotList(m).map((i) => ({ text: T("{count} darts thrown", { count: s.darts[i].length }) })),
        widgets: [
          {
            type: "numbers", mode: "ring", center: s.target === null ? T("Target hidden") : T("Target"),
            items: ring((n) => {
              const owner = thrown(n);
              if (s.target === n) return { state: "found", label: String(n) };
              return owner === undefined ? { state: "normal" } : { state: "mine", owner };
            }),
          },
          ...(rows.length ? [{ type: "darts", rows }] : []),
          ...(s.prev && !m.done ? [{ type: "banner", text: T("Tie! The target was {n}. Throw again.", { n: s.prev.target }), tone: "warn" }] : []),
        ],
        input: { dart: true },
      };
    },
  });

  // ================================================================================================ 22 Beat My Score
  M.register({
    ...duelBase,
    id: 22, key: "beatMyScore", name: "Beat My Score", art: "beatMyScore", difficulty: 1, duration: 45, weight: 12,
    summary: "Score more than the dart before. The first to fail loses.",
    rules: ["Players alternate single darts.", "Every dart must score more than the dart before.", "The first dart sets the bar. A 60 wins at once."],
    params: {
      winScore: { type: "int", min: 30, max: 60, default: 60, label: "Score that wins at once" },
      maxThrows: { type: "int", min: 1, max: 30, default: 12, label: "Darts per player" },
    },
    sounds: ["minigame_score", "minigame_win"],

    /** The starter is drawn from the state (the first dart cannot lose, so nobody is favoured by the slot order). */
    init(m) {
      const start = M.randomInt(m, 2);
      m.data = { start, bar: null, thrown: [0, 0], totals: [0, 0], fail: null };
      m.active = start;
    },

    /**
     * The very first dart of the game only sets the bar (it cannot fail). Every later dart must beat the bar strictly; the assist
     * moves the dart score by 5 points for that comparison only (the bar stays the real score). A dart of winScore or more wins
     * at once. After maxThrows darts each the higher total decides (a tie is a draw).
     */
    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      const other = 1 - slot;
      if (d.score >= m.params.winScore) {
        return M.finish(m, { winners: [slot], scores: { 0: s.totals[0] + (slot === 0 ? d.score : 0), 1: s.totals[1] + (slot === 1 ? d.score : 0) }, note: T("{name} scored {score} and wins at once", { name: m.names[slot], score: d.score }) });
      }
      if (s.bar !== null && d.score + 5 * m.assist[slot] <= s.bar) {
        s.fail = { slot, score: d.score, bar: s.bar };
        return M.finish(m, { winners: [other], scores: { 0: s.totals[0], 1: s.totals[1] }, note: T("{name} did not beat {bar}", { name: m.names[slot], bar: s.bar }) });
      }
      s.bar = d.score;
      s.thrown[slot]++;
      s.totals[slot] += d.score;
      if (s.thrown[0] >= m.params.maxThrows && s.thrown[1] >= m.params.maxThrows) {
        const scores = { 0: s.totals[0], 1: s.totals[1] };
        if (s.totals[0] === s.totals[1]) return M.finish(m, { draw: true, scores, note: T("Out of darts: equal totals") });
        return M.finish(m, { winners: [s.totals[0] > s.totals[1] ? 0 : 1], scores, note: T("Out of darts: the higher total wins") });
      }
      m.active = other;
    },

    /** The bar as a meter towards the winning score. */
    view(m) {
      const s = m.data;
      return {
        prompt: m.done ? T("Finished") : s.bar === null ? T("{name}: set the bar", { name: nameOf(m) }) : T("{name}: beat {bar}", { name: nameOf(m), bar: s.bar }),
        hint: T("Score more than the last dart. A {win} wins at once.", { win: m.params.winScore }),
        active: m.active,
        slots: slotList(m).map((i) => ({ score: s.totals[i], text: T("{count} darts", { count: s.thrown[i] }) })),
        widgets: [
          { type: "meter", value: s.bar || 0, goal: m.params.winScore, label: T("Score to beat: {bar}", { bar: s.bar || 0 }) },
        ],
        input: { dart: true },
      };
    },
  });

  // ================================================================================================ 23 Treasure Hunt
  /** The treasure a dart finds, or null: the number itself, with the assist (+1) also a direct board neighbour of a treasure. */
  function treasureHit(s, d, assist) {
    if (s.treasures.includes(d.n)) return d.n;
    if (assist > 0) return s.treasures.find((t) => isNeighbour(d.n, t)) || null;
    return null;
  }

  M.register({
    ...duelBase,
    id: 23, key: "treasureHunt", name: "Treasure Hunt", art: "treasureHunt", difficulty: 1, duration: 60, weight: 10,
    summary: "Search the board for hidden treasure numbers.",
    rules: ["Treasures are hidden behind some numbers.", "Players alternate searching: the number you hit is searched and marked.", "The first to hit a treasure wins."],
    params: {
      treasures: { type: "int", min: 1, max: 6, default: 3, label: "Hidden treasures" },
      maxThrows: { type: "int", min: 1, max: 30, default: 8, label: "Darts per player" },
    },
    sounds: ["minigame_search", "minigame_treasure"],

    /** Hide the treasures (state only, never in view() before the end) and draw the starting player. */
    init(m) {
      const start = M.randomInt(m, 2);
      m.data = { treasures: M.distinctNumbers(m, m.params.treasures), searched: [], thrown: [0, 0], start, miss: false };
      m.active = start;
    },

    /**
     * A dart on 1-20 searches that number (once; a repeat or a miss / bull searches nothing). A treasure wins at once; the
     * assist (+1) also accepts a neighbouring number. Out of darts: the player whose searched number was closest to a treasure
     * on the board wins, equal or nothing searched is a draw.
     */
    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      s.thrown[slot]++;
      s.miss = !isNumber(d.n);
      const found = treasureHit(s, d, m.assist[slot]);
      if (found !== null) {
        s.searched.push({ n: d.n, slot });
        return M.finish(m, { winners: [slot], extra: { treasure: found, treasures: s.treasures }, note: T("{name} found the treasure behind {n}", { name: m.names[slot], n: found }) });
      }
      if (isNumber(d.n) && !s.searched.some((x) => x.n === d.n)) s.searched.push({ n: d.n, slot });
      if (s.thrown[0] >= m.params.maxThrows && s.thrown[1] >= m.params.maxThrows) {
        const closest = [0, 1].map((i) => Math.min(99, ...s.searched.filter((x) => x.slot === i).map((x) => Math.min(...s.treasures.map((t) => M.boardDistance(x.n, t))))));
        if (closest[0] === closest[1]) return M.finish(m, { draw: true, extra: { treasures: s.treasures }, note: T("Out of darts: nobody was closer") });
        return M.finish(m, { winners: [closest[0] < closest[1] ? 0 : 1], extra: { treasures: s.treasures }, note: T("Out of darts: the closest search wins") });
      }
      m.active = 1 - slot;
    },

    /** Searched numbers are marked with their searcher; the treasures only appear once the game is over. */
    view(m) {
      const s = m.data;
      return {
        prompt: m.done ? T("Finished") : T("{name}: search a number", { name: nameOf(m) }),
        hint: T("Find a hidden treasure. Searched numbers are marked."),
        active: m.active,
        slots: slotList(m).map((i) => ({ score: s.searched.filter((x) => x.slot === i).length, text: T("{count} searched", { count: s.searched.filter((x) => x.slot === i).length }) })),
        widgets: [
          {
            type: "numbers", mode: "ring", center: T("{count} treasures hidden", { count: s.treasures.length }),
            items: ring((n) => {
              if (m.done && s.treasures.includes(n)) return { state: "treasure" };
              const hit = s.searched.find((x) => x.n === n);
              return hit ? { state: "done", owner: hit.slot } : { state: "hidden" };
            }),
          },
          ...(s.miss && !m.done ? [{ type: "banner", text: T("No number searched"), tone: "warn" }] : []),
        ],
        input: { dart: true },
      };
    },
  });

  // ================================================================================================ 24 Checkout Duel
  M.register({
    ...duelBase,
    id: 24, key: "checkoutDuel", name: "Checkout Duel", art: "checkoutDuel", difficulty: 3, duration: 120, weight: 6,
    summary: "Both players try to finish the same checkout.",
    rules: ["Both players get the same checkout.", "Three darts per visit, the last dart must be a double.", "Going over, 1 left or no double is a bust: the score resets."],
    params: {
      minCheckout: { type: "int", min: 2, max: 170, default: 21, label: "Lowest checkout" },
      maxCheckout: { type: "int", min: 2, max: 170, default: 60, label: "Highest checkout" },
      maxVisits: { type: "int", min: 1, max: 20, default: 6, label: "Visits per player" },
    },
    sounds: ["minigame_checkout", "minigame_win"],

    /** The checkout is drawn from the state among the scores of the range that can be finished with three darts. */
    init(m) {
      const lo = Math.min(m.params.minCheckout, m.params.maxCheckout);
      const hi = Math.max(m.params.minCheckout, m.params.maxCheckout);
      const choices = [];
      for (let v = lo; v <= hi; v++) if (M.canCheckout(v, 3)) choices.push(v);
      const start = choices.length ? M.pick(m, choices) : 40;
      // darts per visit: three, the assist adds one (+1) or removes one (-1)
      m.data = { start, left: [start, start], round: 1, visit: [], visitStart: start, finished: [null, null], bust: false, perVisit: [3 + m.assist[0], 3 + m.assist[1]] };
      m.active = 0;
    },

    /**
     * Traditional double-out: the remaining score drops by the dart score; exactly 0 with a double wins the leg, 0 without a double,
     * 1 or below 0 is a bust (the score returns to the start of the visit and the visit ends). Fair mode (m.fair): when the
     * player who starts a round finishes, the other one still gets his visit; if both finish in that round the one who needed fewer
     * darts wins, equal darts are a draw. Otherwise the first finish wins at once. After maxVisits the lower remaining score
     * wins (a tie is a draw).
     */
    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      const perVisit = s.perVisit[slot];
      const after = s.left[slot] - d.score;
      let end = false;
      let finished = false;
      let bust = false;
      if (after === 0 && d.m === "D") {
        s.left[slot] = 0;
        finished = true;
        end = true;
      } else if (after < 2) {
        s.left[slot] = s.visitStart;
        bust = true;
        end = true;
      } else {
        s.left[slot] = after;
      }
      s.visit.push({ n: d.n, m: d.m, bust });
      s.bust = bust;
      if (s.visit.length >= perVisit) end = true;
      if (!end) return;
      if (finished) s.finished[slot] = s.visit.length;
      M.note(m, "visit", { slot, darts: s.visit.length, bust, finished });
      if (finished && !m.fair) return M.finish(m, { winners: [slot], scores: { 0: s.left[0], 1: s.left[1] }, extra: { checkout: s.start, darts: s.visit.length }, note: T("{name} checked out {start}", { name: m.names[slot], start: s.start }) });
      s.last = { slot, darts: s.visit, bust, finished };
      s.visit = [];
      if (slot === 0) {
        s.visitStart = s.left[1];
        m.active = 1;
        return;
      }
      return roundEnd(m);
    },

    /** Both remaining scores as countdown meters and the darts of the current visit. */
    view(m) {
      const s = m.data;
      const slot = m.active;
      const rows = s.visit.length ? [{ slot, darts: s.visit.map((x) => shown(x, x.bust ? "bad" : null)) }] : [];
      return {
        prompt: m.done ? T("Finished") : T("{name}: finish {left}", { name: nameOf(m), left: slot === null ? 0 : s.left[slot] }),
        hint: T("Three darts per visit. Finish on a double. Over, 1 left or no double is a bust."),
        active: slot,
        slots: slotList(m).map((i) => ({ score: s.left[i], text: T("{left} left", { left: s.left[i] }), tag: s.finished[i] !== null ? T("Checked out") : undefined })),
        widgets: [
          ...slotList(m).map((i) => ({ type: "meter", value: s.left[i], goal: 0, slot: i, label: T("{name}: {left} left", { name: m.names[i], left: s.left[i] }) })),
          ...(rows.length ? [{ type: "darts", rows }] : []),
          ...(s.bust && s.last ? [{ type: "banner", text: T("Bust! The score is reset."), tone: "bad" }] : []),
        ],
        input: { dart: true },
      };
    },
  });

  /** Both players have had their visit: decide the finish (fewer darts wins), the visit limit, or play the next round. */
  function roundEnd(m) {
    const s = m.data;
    const [a, b] = s.finished;
    const scores = { 0: s.left[0], 1: s.left[1] };
    const extra = { checkout: s.start, darts: s.finished };
    if (a !== null || b !== null) {
      if (a !== null && b !== null && a === b) return M.finish(m, { draw: true, scores, extra, note: T("Both checked out with the same number of darts") });
      const winner = b === null || (a !== null && a < b) ? 0 : 1;
      return M.finish(m, { winners: [winner], scores, extra, note: T("{name} checked out {start}", { name: m.names[winner], start: s.start }) });
    }
    if (s.round >= m.params.maxVisits) {
      if (s.left[0] === s.left[1]) return M.finish(m, { draw: true, scores, extra, note: T("Out of visits: equal remaining scores") });
      return M.finish(m, { winners: [s.left[0] < s.left[1] ? 0 : 1], scores, extra, note: T("Out of visits: the lower remaining score wins") });
    }
    s.round++;
    s.visitStart = s.left[0];
    m.active = 0;
  }

  // ================================================================================================ 25 Bullseye Poker
  /**
   * Rank of a hand of three darts: {rank, keys}. 4 = three of a kind (keys: number), 3 = three consecutive numbers (keys: highest),
   * 2 = pair (keys: pair number, score of the third dart), 1 = high card (keys: traditional total, highest single dart).
   * A miss is no number (two misses are no pair); the bull counts as number 25 for pairs and three of a kind but not for runs.
   */
  function evaluateHand(darts) {
    const ns = darts.map((d) => d.n);
    const scores = darts.map((d) => M.scoreOf(d));
    const total = scores.reduce((a, b) => a + b, 0);
    if (ns[0] > 0 && ns[0] === ns[1] && ns[1] === ns[2]) return { rank: 4, keys: [ns[0]], total };
    if (ns.every(isNumber) && new Set(ns).size === 3 && Math.max(...ns) - Math.min(...ns) === 2) return { rank: 3, keys: [Math.max(...ns)], total };
    const pair = ns.find((n, i) => n > 0 && ns.indexOf(n) !== i);
    if (pair !== undefined) return { rank: 2, keys: [pair, scores.filter((_, i) => ns[i] !== pair).reduce((a, b) => a + b, 0)], total };
    return { rank: 1, keys: [total, Math.max(...scores)], total };
  }

  /** > 0 when hand a beats hand b: rank first, then the keys in order; 0 is a tie. */
  function compareHands(a, b) {
    if (a.rank !== b.rank) return a.rank - b.rank;
    for (let i = 0; i < a.keys.length; i++) if (a.keys[i] !== b.keys[i]) return a.keys[i] - b.keys[i];
    return 0;
  }

  /** The hand as a text for the view. */
  function handText(e) {
    if (e.rank === 4) return T("Three of a kind");
    if (e.rank === 3) return T("Straight");
    if (e.rank === 2) return T("Pair");
    return T("High card: {total}", { total: e.total });
  }

  M.register({
    ...duelBase,
    id: 25, key: "bullseyePoker", name: "Bullseye Poker", art: "bullseyePoker", difficulty: 2, duration: 60, weight: 8,
    summary: "Three darts make a poker hand. The best hand wins.",
    rules: ["Each player throws three darts.", "Three of a kind beats a straight, a straight beats a pair, a pair beats the highest total.", "Equal hands are thrown again."],
    params: { maxRounds: { type: "int", min: 1, max: 10, default: 3, label: "Rounds until a draw" } },
    sounds: ["minigame_cards", "minigame_win"],

    /** Slot 0 throws its three darts first, then slot 1. */
    init(m) {
      m.data = { round: 1, hands: [[], []], tie: false };
      m.active = 0;
    },

    /** After six darts the hands are compared; equal hands (rank, keys, total, highest dart) are repeated up to maxRounds, then a draw. */
    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      s.hands[slot].push({ n: d.n, m: d.m });
      if (s.hands[slot].length < 3) return;
      if (slot === 0) {
        m.active = 1;
        return;
      }
      const e = s.hands.map(evaluateHand);
      const c = compareHands(e[0], e[1]);
      const extra = { hands: e.map((x) => ({ rank: x.rank, keys: x.keys })), rounds: s.round };
      if (c !== 0) return M.finish(m, { winners: [c > 0 ? 0 : 1], scores: { 0: e[0].total, 1: e[1].total }, extra, note: T("{name} has the better hand", { name: m.names[c > 0 ? 0 : 1] }) });
      if (s.round >= m.params.maxRounds) return M.finish(m, { draw: true, scores: { 0: e[0].total, 1: e[1].total }, extra, note: T("Still a tie after the last round") });
      s.round++;
      s.tie = true;
      s.hands = [[], []];
      m.active = 0;
    },

    /** Both hands, with the name of a hand once its three darts are in. */
    view(m) {
      const s = m.data;
      const rows = [0, 1].filter((i) => s.hands[i].length).map((i) => ({ slot: i, darts: s.hands[i].map((x) => shown(x)) }));
      return {
        prompt: m.done ? T("Finished") : T("{name}: dart {i} of 3", { name: nameOf(m), i: m.active === null ? 3 : s.hands[m.active].length + 1 }),
        hint: T("Three of a kind, straight, pair, then the highest total."),
        active: m.active,
        slots: slotList(m).map((i) => ({ text: s.hands[i].length === 3 ? handText(evaluateHand(s.hands[i])) : T("{count} darts", { count: s.hands[i].length }) })),
        widgets: [
          ...(rows.length ? [{ type: "darts", rows }] : []),
          ...(s.tie && !m.done ? [{ type: "banner", text: T("Equal hands! Throw again."), tone: "warn" }] : []),
        ],
        input: { dart: true },
      };
    },
  });

  // ================================================================================================ elimination rounds (26, 28)
  /** Start a round: every living player throws one dart, in slot order. s.hit[slot] is true when the dart was a "hit" (see the game). */
  function openRound(m) {
    const s = m.data;
    s.queue = s.alive.slice();
    s.hit = {};
    m.active = s.queue[0];
  }

  /** Record the dart result of the active player; returns true when the round is complete (m.active is the next thrower otherwise). */
  function passTurn(m, hit) {
    const s = m.data;
    s.hit[s.queue.shift()] = hit;
    if (!s.queue.length) return true;
    m.active = s.queue[0];
    return false;
  }

  /**
   * A participant left an elimination game: he is eliminated at once (the others are not disturbed). One survivor wins; if the
   * leaver was the last thrower of the round, the round closes. closeRound(m) is the game's round evaluation.
   */
  function leave(m, slot, closeRound) {
    const s = m.data;
    if (!s.alive.includes(slot)) return;
    s.alive = s.alive.filter((x) => x !== slot);
    s.queue = s.queue.filter((x) => x !== slot);
    s.out[slot] = true;
    delete s.hit[slot];
    M.note(m, "left", { slot });
    if (s.alive.length === 1) return M.finish(m, { winners: s.alive, scores: scoreMap(m, s.score), note: T("{name} is the last player", { name: m.names[s.alive[0]] }) });
    if (!s.alive.length) return M.cancel(m, "A player left the minigame");
    if (!s.queue.length) return closeRound(m);
    m.active = s.queue[0];
    return undefined;
  }

  /** Common slot descriptions of the elimination games. */
  const eliminationSlots = (m) => {
    const s = m.data;
    return slotList(m).map((i) => ({
      score: s.score[i], out: Boolean(s.out[i]),
      text: s.out[i] ? T("Eliminated") : s.hit[i] === true ? T("Hit") : s.hit[i] === false ? T("Missed") : T("Waiting"),
    }));
  };

  // ================================================================================================ 26 Battle Royale
  /** Does the dart hit the target of the round? The multiplier must be at least minMult; the assist (+1) accepts neighbouring numbers. */
  function royaleHit(m, d) {
    const s = m.data;
    if (d.mult < m.params.minMultiplier) return false;
    return d.n === s.target || (m.assist[m.active] > 0 && isNeighbour(d.n, s.target));
  }

  /**
   * End of a round: players who missed are eliminated after the round. If everybody hit (or everybody missed) nobody is eliminated and
   * a new round with a new target follows. One survivor wins. After maxRounds (replays count) the living player with the most hits
   * wins, equal hits are a draw.
   */
  function royaleClose(m) {
    const s = m.data;
    const survivors = s.alive.filter((x) => s.hit[x]);
    s.lastRound = { hits: s.alive.filter((x) => s.hit[x]), misses: s.alive.filter((x) => !s.hit[x]), target: s.target };
    if (survivors.length && survivors.length < s.alive.length) {
      s.alive.filter((x) => !s.hit[x]).forEach((x) => { s.out[x] = true; M.note(m, "eliminated", { slot: x }); });
      s.alive = survivors;
      if (s.alive.length === 1) return M.finish(m, { winners: s.alive, scores: scoreMap(m, s.score), note: T("{name} is the last player", { name: m.names[s.alive[0]] }) });
    }
    if (s.round >= m.params.maxRounds) {
      const best = topSlots(topSlots(s.alive, s.score), s.points); // hits first (always level among the living), then the dart total
      if (best.length === 1) return M.finish(m, { winners: best, scores: scoreMap(m, s.score), note: T("Out of rounds: the highest dart total wins") });
      return M.finish(m, { draw: true, scores: scoreMap(m, s.score), extra: { tied: best }, note: T("Out of rounds: still level") });
    }
    s.round++;
    s.target = M.distinctNumbers(m, 1, [s.target])[0];
    openRound(m);
    return undefined;
  }

  M.register({
    ...multiBase,
    id: 26, key: "battleRoyale", name: "Battle Royale", art: "battleRoyale", difficulty: 2, duration: 90, weight: 12,
    summary: "Everyone throws at the same target. Miss and you are out.",
    rules: ["All players throw at the same shown number.", "Whoever misses is out after the round.", "If everybody misses, the round is replayed. The last one standing wins."],
    params: {
      maxRounds: { type: "int", min: 2, max: 40, default: 15, label: "Maximum rounds" },
      minMultiplier: { type: "int", min: 1, max: 3, default: 1, label: "Minimum ring (1 single, 2 double, 3 triple)" },
    },
    sounds: ["minigame_royale", "minigame_eliminated"],

    /** Everybody is alive; the first target is drawn. */
    init(m) {
      m.data = { alive: slotList(m), queue: [], hit: {}, round: 1, target: M.randomNumber(m), score: slotList(m).map(() => 0), points: slotList(m).map(() => 0), out: {}, lastRound: null };
      openRound(m);
    },

    /** Score the dart of the active player against the round's target. */
    dart(m, d) {
      const s = m.data;
      const hit = royaleHit(m, d);
      if (hit) s.score[m.active]++;
      s.points[m.active] += d.score;
      if (passTurn(m, hit)) royaleClose(m);
    },

    /** A leaving player is eliminated; see leave(). */
    forfeit(m, slot) {
      leave(m, slot, royaleClose);
      return true;
    },

    /** The target, the darts state of every player and the result of the previous round. */
    view(m) {
      const s = m.data;
      const mult = m.params.minMultiplier;
      const last = s.lastRound;
      return {
        prompt: m.done ? T("Finished") : T("{name}: hit {n}", { name: nameOf(m), n: s.target }),
        hint: mult === 1 ? T("Miss the number and you are out after the round.") : mult === 2 ? T("Hit the number with a double or triple, or you are out.") : T("Hit the number with a triple, or you are out."),
        active: m.active,
        slots: eliminationSlots(m),
        widgets: [
          { type: "target", label: T("Hit {n}!", { n: s.target }), n: s.target, m: mult === 1 ? "any" : mult === 2 ? "D" : "T", tone: "hot" },
          ...(last && !m.done ? [{ type: "banner", text: last.hits.length === 0 ? T("Everybody missed: the round is replayed") : last.misses.length === 0 ? T("Everybody hit: next round") : T("{count} players eliminated", { count: last.misses.length }), tone: last.misses.length && last.hits.length ? "bad" : "warn" }] : []),
        ],
        input: { dart: true },
      };
    },
  });

  // ================================================================================================ 27 Gold Rush
  /** The treasure a dart collects (an item of s.items) or null. Exact number first; the assist (+1) accepts the best neighbour. */
  function goldTarget(m, d) {
    const s = m.data;
    const open = s.items.filter((x) => x.by === null);
    const exact = open.find((x) => x.n === d.n);
    if (exact) return exact;
    if (m.assist[m.active] > 0) return open.filter((x) => isNeighbour(d.n, x.n)).sort((a, b) => b.value - a.value)[0] || null;
    return null;
  }

  /** The next slot after `from` that still has darts and has not left; null when everybody is done. */
  function goldNext(m, from) {
    const s = m.data;
    for (let i = 1; i <= m.n; i++) {
      const slot = (from + i) % m.n;
      if (!s.out[slot] && s.thrown[slot] < m.params.maxThrows) return slot;
    }
    return null;
  }

  /** Decide the game: the highest bank wins among the players who stayed; equal top banks are a draw. */
  function goldFinish(m, note) {
    const s = m.data;
    const present = slotList(m).filter((i) => !s.out[i]);
    const scores = {};
    slotList(m).forEach((i) => { scores[i] = s.bank[i]; });
    const extra = { collected: scores, treasures: s.items.map((x) => ({ n: x.n, value: x.value, by: x.by })) };
    const best = topSlots(present, s.bank);
    if (best.length === 1) return M.finish(m, { winners: best, scores, extra, note: note || T("Most gold wins") });
    return M.finish(m, { draw: true, scores, extra: { ...extra, tied: best }, note: T("The most gold is shared: a draw") });
  }

  M.register({
    ...multiBase,
    id: 27, key: "goldRush", name: "Gold Rush", art: "goldRush", difficulty: 1, duration: 90, weight: 10,
    summary: "Grab the treasures on the board. Most gold wins.",
    rules: ["Five numbers hide treasures worth 1 to 5.", "Players alternate single darts, three darts each.", "Hit a treasure number to bank it. The most gold wins."],
    params: {
      maxThrows: { type: "int", min: 1, max: 10, default: 3, label: "Darts per player" },
      multiply: { type: "bool", default: false, label: "Doubles and triples multiply the treasure" },
    },
    sounds: ["minigame_gold", "minigame_coin"],

    /** Five treasure numbers with the values 1-5 (all different), visible to everyone. */
    init(m) {
      const numbers = M.distinctNumbers(m, 5);
      const values = M.shuffle(m, [1, 2, 3, 4, 5]);
      m.data = {
        items: numbers.map((n, i) => ({ n, value: values[i], by: null })),
        bank: slotList(m).map(() => 0), thrown: slotList(m).map(() => 0), out: {}, last: null,
      };
      m.active = 0;
    },

    /**
     * A dart takes the treasure of its own number (only that one); the value is banked at once (with `multiply` times the ring) and the
     * treasure disappears. The game ends when every player has used his darts or all treasures are gone.
     */
    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      const item = goldTarget(m, d);
      s.thrown[slot]++;
      s.last = { slot, n: d.n, value: 0 };
      if (item) {
        item.by = slot;
        s.last.value = item.value * (m.params.multiply ? d.mult : 1);
        s.bank[slot] += s.last.value;
        M.note(m, "gold", { slot, n: item.n, value: s.last.value });
      }
      const next = goldNext(m, slot);
      if (next === null || s.items.every((x) => x.by !== null)) goldFinish(m);
      else m.active = next;
      return item ? { effect: { points: s.last.value } } : undefined;
    },

    /** A leaving player is eliminated (he cannot win; what he collected stays gone). One player left wins. */
    forfeit(m, slot) {
      const s = m.data;
      if (s.out[slot]) return true;
      s.out[slot] = true;
      M.note(m, "left", { slot });
      const present = slotList(m).filter((i) => !s.out[i]);
      if (present.length <= 1) {
        if (present.length === 1) goldFinish(m, T("{name} is the last player", { name: m.names[present[0]] }));
        else M.cancel(m, "A player left the minigame");
      } else if (m.active === slot) {
        const next = goldNext(m, slot);
        if (next === null) goldFinish(m);
        else m.active = next;
      }
      return true;
    },

    /** The treasure numbers with their values (taken ones are marked with the collector). */
    view(m) {
      const s = m.data;
      const collected = s.last && s.last.value > 0;
      return {
        prompt: m.done ? T("Finished") : T("{name}: grab a treasure", { name: nameOf(m) }),
        hint: T("Hit a treasure number to bank its value. Taken treasures disappear."),
        active: m.active,
        slots: slotList(m).map((i) => ({ score: s.bank[i], out: Boolean(s.out[i]), text: T("{count} darts left", { count: Math.max(0, m.params.maxThrows - s.thrown[i]) }) })),
        widgets: [
          {
            type: "numbers", mode: "ring",
            items: ring((n) => {
              const item = s.items.find((x) => x.n === n);
              if (!item) return { state: "normal" };
              return item.by === null ? { state: "treasure", label: String(item.value) } : { state: "done", owner: item.by, label: String(item.value) };
            }),
          },
          ...(collected ? [{ type: "banner", text: T("{name} banked {value}", { name: m.names[s.last.slot], value: s.last.value }), tone: "good" }] : []),
        ],
        input: { dart: true },
      };
    },
  });

  // ================================================================================================ 28 Trap Door
  /** The hidden traps of a fresh trap life: `count` different board numbers, every number is a candidate again. */
  function freshTraps(m) {
    const s = m.data;
    s.traps = M.distinctNumbers(m, m.params.traps);
    s.cand = Array.from({ length: 20 }, (_, i) => i + 1);
  }

  /**
   * After a safe round the game gets harder and gives a clue: another trap may appear (up to maxTraps, among the numbers that are
   * still candidates), then about a third of the safe candidates are ruled out (shown as safe numbers; at least two safe candidates stay).
   */
  function trapClue(m) {
    const s = m.data;
    const free = () => s.cand.filter((n) => !s.traps.includes(n));
    if (s.traps.length < m.params.maxTraps && free().length > 3) s.traps.push(M.pick(m, free()));
    const safe = free();
    const count = Math.min(Math.max(1, Math.floor(safe.length / 3)), safe.length - 2);
    if (count > 0) {
      const ruledOut = M.shuffle(m, safe.slice()).slice(0, count);
      s.cand = s.cand.filter((n) => !ruledOut.includes(n));
    }
  }

  /**
   * End of a round. Traps eliminate after the round; if everybody hit a trap nobody is eliminated. After an elimination (or the void
   * round) all traps are redrawn. Otherwise a clue and (maybe) another trap follow. One survivor wins; after maxRounds the living player
   * with the highest total of safe darts wins (equal totals are a draw).
   */
  function trapClose(m) {
    const s = m.data;
    const hit = s.alive.filter((x) => s.hit[x]);
    s.lastRound = { hit, round: s.round };
    if (hit.length && hit.length < s.alive.length) {
      hit.forEach((x) => { s.out[x] = true; M.note(m, "eliminated", { slot: x }); });
      s.alive = s.alive.filter((x) => !s.hit[x]);
      if (s.alive.length === 1) return M.finish(m, { winners: s.alive, scores: scoreMap(m, s.score), extra: { traps: s.traps }, note: T("{name} is the last player", { name: m.names[s.alive[0]] }) });
    }
    if (hit.length) freshTraps(m);
    else trapClue(m);
    if (s.round >= m.params.maxRounds) {
      const best = topSlots(s.alive, s.score);
      const scores = scoreMap(m, s.score);
      if (best.length === 1) return M.finish(m, { winners: best, scores, extra: { traps: s.traps }, note: T("Out of rounds: the highest safe total wins") });
      return M.finish(m, { draw: true, scores, extra: { traps: s.traps, tied: best }, note: T("Out of rounds: still level") });
    }
    s.round++;
    openRound(m);
    return undefined;
  }

  M.register({
    ...multiBase,
    id: 28, key: "trapDoor", name: "Trap Door", art: "trapDoor", difficulty: 2, duration: 120, weight: 8,
    summary: "Avoid the hidden trap number. Whoever hits it falls out.",
    rules: ["A trap number is hidden on the board.", "Everybody throws once per round. Hitting the trap eliminates you.", "Every safe round rules out numbers and adds traps. The last player wins."],
    params: {
      traps: { type: "int", min: 1, max: 3, default: 1, label: "Traps at the start" },
      maxTraps: { type: "int", min: 1, max: 8, default: 4, label: "Maximum traps" },
      maxRounds: { type: "int", min: 2, max: 40, default: 12, label: "Maximum rounds" },
    },
    sounds: ["minigame_trap", "minigame_eliminated"],

    /** Hide the first trap(s). */
    init(m) {
      m.data = { alive: slotList(m), queue: [], hit: {}, round: 1, traps: [], cand: [], score: slotList(m).map(() => 0), out: {}, lastRound: null };
      freshTraps(m);
      openRound(m);
    },

    /** A dart on a trap number is a hit (the bull and a miss are always safe); safe darts add their score to the tie-break total. */
    dart(m, d) {
      const s = m.data;
      const trapped = isNumber(d.n) && s.traps.includes(d.n);
      if (!trapped) s.score[m.active] += d.score;
      if (passTurn(m, trapped)) trapClose(m);
    },

    /** A leaving player is eliminated; see leave(). */
    forfeit(m, slot) {
      leave(m, slot, trapClose);
      return true;
    },

    /** The candidate numbers (hidden) and the ruled-out ones (safe); the traps themselves only show when the game is over. */
    view(m) {
      const s = m.data;
      const last = s.lastRound;
      const trapped = (i) => s.hit[i] === true;
      return {
        prompt: m.done ? T("Finished") : T("{name}: avoid the trap", { name: nameOf(m) }),
        hint: T("The trap is hidden among the numbers that are not ruled out."),
        active: m.active,
        slots: slotList(m).map((i) => ({ score: s.score[i], out: Boolean(s.out[i]), text: s.out[i] ? T("Eliminated") : trapped(i) ? T("Hit a trap") : s.hit[i] === false ? T("Safe") : T("Waiting") })),
        widgets: [
          {
            type: "numbers", mode: "ring", center: T("{count} traps hidden", { count: s.traps.length }),
            items: ring((n) => {
              if (m.done && s.traps.includes(n)) return { state: "trap" };
              return s.cand.includes(n) ? { state: "hidden" } : { state: "done" };
            }),
          },
          ...(last && !m.done && s.round > 1 ? [{ type: "banner", text: last.hit.length ? T("{count} players hit a trap: new traps", { count: last.hit.length }) : T("Safe round: numbers ruled out"), tone: last.hit.length ? "bad" : "good" }] : []),
        ],
        input: { dart: true },
      };
    },
  });

  // exposed for the tests of this file
  const internals = { sniperCompare, blindDistance, evaluateHand, compareHands };
  if (typeof module !== "undefined" && module.exports) module.exports = internals;
  else root.MinigamesDuelsC = internals;
})(typeof window !== "undefined" ? window : globalThis);
