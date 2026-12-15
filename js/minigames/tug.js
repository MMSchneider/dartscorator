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

// Minigames 06 "Tug of War" (precision: hit the shown number) and 36 "Power Pull" (score: every scoring dart pulls by its score).
// Both share one rope implementation (and the rope widget of js/minigameView.js). This file is also the reference for the handler
// interface of js/minigames/core.js.
//
// Rules in short (docs/minigames/duels-a.md has the details):
//  - The rope starts in the middle. A dart pulls it towards the thrower: Tug of War by 1 / 2 / 3 for a single / double / triple of
//    the target of the pair, a miss pushes it 1 towards the opponent; Power Pull by the traditional dart score, a miss is 0.
//  - The darts alternate. A "pair" is one dart (Power Pull: optionally a visit of three darts) of each player at one target; the
//    player who starts a pair alternates, so both have equal opportunities.
//  - Fair mode (default): the winning distance is checked after every pair. Fast mode (param `fast`) checks after every dart.
//  - maxThrows is the number of darts per player. When it is used up the rope decides; on a tie up to SUDDEN_PAIRS extra pairs are
//    played, then the game is a draw.
(function (root) {
  "use strict";
  const M = typeof module !== "undefined" && module.exports ? require("./core.js") : root.Minigames;
  const { T } = M;

  const SUDDEN_PAIRS = 5;

  /** Start the next pair: a new target (Tug of War), the other player starts. */
  function nextPair(m, kind) {
    const s = m.data;
    s.pair++;
    s.first = 1 - s.first;
    s.inPair = 0;
    s.visitDarts = 0;
    s.visitScore = 0;
    if (kind === "tug") s.target = M.randomNumber(m);
    m.active = s.first;
  }

  /** The rope moved: positive pulls towards slot, negative pushes it towards the other player (pos < 0 = towards slot 0). */
  function pull(m, slot, amount) {
    const s = m.data;
    // Keep an overshoot until the other player answers. Only the displayed rope stops at the visual limit.
    s.balance = (s.balance ?? s.pos) + (slot === 0 ? -1 : 1) * amount;
    s.pos = Math.max(-s.win, Math.min(s.win, s.balance));
  }

  /** The winner by the position of the rope: slot, or -1 when it is exactly in the middle. */
  const leader = (s) => (s.pos < 0 ? 0 : s.pos > 0 ? 1 : -1);

  function decideAt(m, kind) {
    const s = m.data;
    if (Math.abs(s.pos) >= s.win) return M.finish(m, { winners: [leader(s)], scores: { 0: -s.pos, 1: s.pos } });
    const used = s.thrown[0] >= m.params.maxThrows && s.thrown[1] >= m.params.maxThrows;
    if (!used) return null;
    if (leader(s) >= 0) return M.finish(m, { winners: [leader(s)], scores: { 0: -s.pos, 1: s.pos }, note: T("Out of darts: the rope decides") });
    if (s.sudden >= SUDDEN_PAIRS) return M.finish(m, { draw: true, note: T("The rope stayed in the middle") });
    s.sudden++;
    return null;
  }

  function makeRope(kind) {
    const tug = kind === "tug";
    return {
      init(m) {
        const win = m.params.winDistance;
        m.data = { pos: 0, win, pair: 0, first: 1, inPair: 0, thrown: [0, 0], sudden: 0, target: null, visitDarts: 0, visitScore: 0, move: null };
        nextPair(m, kind); // the first pair: player 1 starts the alternation, so player 0 begins
      },

      dart(m, d) {
        const s = m.data;
        const slot = m.active;
        const assist = m.assist[slot];
        let move;
        if (tug) {
          const hit = d.n === s.target;
          move = hit ? d.mult : assist > 0 ? 0 : -1;
        } else {
          move = d.score > 0 ? Math.max(0, d.score + assist * 5) : 0;
        }
        s.thrown[slot]++;
        const visit = !tug && m.params.visit;
        if (visit) {
          s.visitDarts++;
          s.visitScore += move;
          s.move = { slot, move: s.visitScore, dart: d.score };
          const limitReached = !s.sudden && s.thrown[slot] >= m.params.maxThrows;
          if (s.visitDarts < 3 && !limitReached) return; // the last visit can be shorter at the throw limit
          pull(m, slot, s.visitScore);
          s.visitDarts = 0;
          s.visitScore = 0;
        } else {
          pull(m, slot, move);
          s.move = { slot, move, dart: d.score };
        }
        M.note(m, "pull", { slot, move: s.move.move });
        s.inPair++;
        const fast = m.params.fast || !m.fair;
        if (fast && Math.abs(s.pos) >= s.win) return decideAt(m, kind);
        if (s.inPair < 2) {
          m.active = 1 - slot;
          return;
        }
        if (!decideAt(m, kind)) nextPair(m, kind);
      },

      view(m) {
        const s = m.data;
        const slot = m.active;
        const name = slot === null ? "" : m.names[slot];
        const last = s.move && { slot: s.move.slot, move: s.move.move, text: T(tug ? "{name}: {move}" : "{name}: {move} points", { name: m.names[s.move.slot], move: s.move.move > 0 ? `+${s.move.move}` : s.move.move }) };
        return {
          prompt: tug ? T("{name}: hit {n}", { name, n: s.target }) : T("{name} throws", { name }),
          hint: tug ? T("Single pulls 1, double 2, triple 3. A miss pushes 1 back.") : m.params.visit ? T("Three darts: the whole visit pulls the rope") : T("Every dart pulls by its score"),
          active: slot,
          slots: [0, 1].map((i) => ({ score: Math.max(0, i === 0 ? -s.pos : s.pos), text: T("{left} to go", { left: s.win + (i === 0 ? s.pos : -s.pos) }) })),
          widgets: [
            ...(tug ? [{ type: "target", label: T("Hit {n}!", { n: s.target }), n: s.target, m: "any", tone: "hot" }] : []),
            { type: "rope", pos: s.pos, max: s.win, left: 0, right: 1, target: tug ? s.target : null, last: last || undefined },
          ],
          input: { dart: true },
        };
      },
    };
  }

  const common = {
    category: "duel", minPlayers: 2, maxPlayers: 2, difficulty: 1,
    input: { keypad: true, dartpad: true, camera: true, remote: true },
    sounds: ["minigame_pull", "minigame_win"],
  };

  M.register({
    ...common, ...makeRope("tug"),
    id: 6, key: "tugOfWar", name: "Tug of War", art: "tugOfWar", duration: 90, weight: 12,
    summary: "Hit the shown number to pull the rope to your side.",
    rules: ["A number is shown for each pair of throws.", "Single pulls 1, double 2, triple 3. A miss pushes the rope 1 back.", "Pull the rope to your side to win."],
    params: {
      winDistance: { type: "int", min: 2, max: 20, default: 5, label: "Winning distance" },
      maxThrows: { type: "int", min: 2, max: 60, default: 20, label: "Darts per player" },
      fast: { type: "bool", default: false, label: "Win immediately (no equal turns)" },
    },
  });

  M.register({
    ...common, ...makeRope("power"),
    id: 36, key: "powerPull", name: "Power Pull", art: "powerPull", duration: 120, weight: 8,
    summary: "Every scoring dart pulls the rope by its score.",
    rules: ["Alternate turns. In visit mode, throw up to three darts per turn.", "The rope moves by the dart score, including 25 or 50 for bulls. A miss moves nothing.", "Reach the winning distance shown below."],
    params: {
      winDistance: { type: "int", min: 20, max: 500, default: 150, label: "Winning distance (points)" },
      maxThrows: { type: "int", min: 2, max: 60, default: 20, label: "Darts per player" },
      fast: { type: "bool", default: false, label: "Win immediately (no equal turns)" },
      visit: { type: "bool", default: false, label: "Three-dart visits" },
    },
  });
})(typeof window !== "undefined" ? window : globalThis);
