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

// Duel minigames, part A (Dart Royale / Minigame Arcade, see js/minigames/core.js for the handler interface):
//   01 The Ladder, 03 High Noon, 04 Copycat, 05 Blackjack, 07 Bomb Squad, 08 Last Stand, 09 Higher or Lower, 10 Odd vs. Even,
//   11 The Auction. All are duels of exactly two participants (slots 0 and 1).
//
// Every handler keeps its whole state in m.data (JSON only) and draws random numbers only through the core helpers. Every game has a
// configurable dart limit and a deterministic fallback decision, so it ends under any sequence of darts. The individual difficulty
// m.assist[slot] (-1 harder, 0, +1 easier) is applied where it fits; where it does not, the handler ignores it (docs/minigames/duels-a.md).
// Hardware keypad: decision buttons use the key "M" (the 0 key) for the stopping choice and "R" (OK) for the positive one, and they are
// only offered while no dart is expected (the 0 key is the miss dart). Bids use the number keys 1-9 as input.choices.
(function (root) {
  "use strict";
  const M = typeof module !== "undefined" && module.exports ? require("./core.js") : root.Minigames;
  const { T } = M;

  const other = (slot) => 1 - slot;
  const nameOf = (m, slot) => (slot === null || slot === undefined ? "" : m.names[slot]);

  /** The slot of the larger value of the first pair that differs, -1 when all pairs are equal: leaderOf([a0, a1], [b0, b1]). */
  function leaderOf(...pairs) {
    for (const [a, b] of pairs) {
      if (a > b) return 0;
      if (b > a) return 1;
    }
    return -1;
  }

  /** Decide the game for a slot (winner), or as a draw when `slot` is -1. */
  function settle(m, slot, scores, note) {
    if (slot < 0) return M.finish(m, { draw: true, scores, note });
    return M.finish(m, { winners: [slot], scores, note });
  }

  /**
   * Does the dart count as a hit on board number n for `slot`? The number itself always counts (any ring); with the assist +1 the
   * two neighbours of n on the board count as well. Bull and miss never hit.
   */
  function isHit(m, slot, d, n) {
    if (!d.n || d.n === M.BULL) return false;
    if (d.n === n) return true;
    return m.assist[slot] > 0 && M.boardDistance(d.n, n) === 1;
  }

  /** A short text for a segment: 20, D20, T20; the bulls as 25 / 50; a miss as a dash. Used as a value inside texts. */
  const segText = (d) => (!d || !d.n ? "-" : d.n === M.BULL ? (d.m === "D" ? "50" : "25") : `${d.m === "S" ? "" : d.m}${d.n}`);

  /** A dart as shown in the `darts` widget. */
  const dartItem = (d, tone) => ({ n: d.n, m: d.m, text: T("{segment}", { segment: segText(d) }), tone });

  /** A new random target that differs from `previous` (a board number 1-20). */
  const newTarget = (m, previous) => M.distinctNumbers(m, 1, previous ? [previous] : [])[0];

  /** The target widget for a board number. */
  const targetWidget = (n, tone = "hot") => ({ type: "target", label: T("Hit {n}!", { n }), n, m: "any", tone });

  // ------------------------------------------------------------------ 01 The Ladder
  /**
   * The Ladder: the numbers 1, 2, 3 ... are hit one after the other; the first miss loses.
   *  - fair mode (default): both players throw at the same number and only advance when both hit it. One hit and one miss decides for the
   *    hitter, two misses repeat the number. The player who starts a number alternates.
   *  - classic mode: the players alternate and every dart goes to the next number of one shared ladder; the first miss loses at once.
   * State: step = number to hit, hits / bonus (sum of the multipliers of the hits, tie-break) per slot, thrown darts per slot.
   */
  const ladder = {
    init(m) {
      const p = m.params;
      m.data = { step: 1, top: p.top, fair: p.fair, maxThrows: p.maxThrows, order: 0, idx: 0, res: [null, null], hits: [0, 0], bonus: [0, 0], thrown: [0, 0], retries: 0, last: null };
      m.active = 0;
    },

    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      const hit = isHit(m, slot, d, s.step);
      const scores = () => ({ 0: s.hits[0], 1: s.hits[1] });
      const limit = () => (s.thrown[0] >= s.maxThrows && s.thrown[1] >= s.maxThrows
        ? settle(m, leaderOf(s.hits, s.bonus), scores(), T("Out of darts: the higher ladder decides")) : null);
      s.thrown[slot]++;
      s.last = { slot, n: s.step, hit, dart: { n: d.n, m: d.m } };
      if (hit) {
        s.hits[slot]++;
        s.bonus[slot] += d.mult;
      }
      if (!s.fair) {
        if (!hit) return M.finish(m, { winners: [other(slot)], scores: scores(), note: T("{name} missed {n}", { name: m.names[slot], n: s.step }) });
        if (s.step >= s.top) return M.finish(m, { winners: [slot], scores: scores(), note: T("{name} reached the top of the ladder", { name: m.names[slot] }) });
        s.step++;
        m.active = other(slot);
        return limit();
      }
      s.res[slot] = hit;
      if (s.idx === 0) {
        s.idx = 1;
        m.active = other(slot);
        return null;
      }
      const [a, b] = s.res;
      if (a !== b) {
        const loser = a ? 1 : 0;
        return M.finish(m, { winners: [other(loser)], scores: scores(), note: T("{name} missed {n}", { name: m.names[loser], n: s.step }) });
      }
      if (a) {
        if (s.step >= s.top) return settle(m, leaderOf(s.bonus), scores(), T("Both reached the top of the ladder"));
        s.step++;
      } else {
        s.retries++; // both missed: the same number is thrown again
      }
      s.order = other(s.order);
      s.idx = 0;
      s.res = [null, null];
      m.active = s.order;
      return limit();
    },

    view(m) {
      const s = m.data;
      const name = nameOf(m, m.active);
      return {
        prompt: T("{name}: hit {n}", { name, n: s.step }),
        hint: s.fair ? T("Both players throw at each number. Hit it to climb, the first one to miss loses.") : T("Every dart goes to the next number. The first miss loses."),
        active: m.active,
        slots: [0, 1].map((i) => ({ score: s.hits[i], text: T("{n} steps", { n: s.hits[i] }) })),
        widgets: [
          targetWidget(s.step),
          { type: "ladder", step: s.step, max: s.top, label: T("Step {n}", { n: s.step }) },
          ...(s.last ? [{ type: "darts", rows: [{ slot: s.last.slot, darts: [dartItem(s.last.dart, s.last.hit ? "good" : "bad")] }] }] : []),
        ],
        input: { dart: true },
      };
    },
  };

  // ------------------------------------------------------------------ 03 High Noon
  const RING_TEXT = ["Miss", "Single", "Double", "Triple"];

  /**
   * High Noon: both players throw one dart at the same random number. A triple beats a double, a double beats a single, a single beats
   * a miss. A tie is thrown again at a new number; the player who starts alternates. After maxRounds rounds the higher sum of the
   * traditional dart scores decides, else the game is a draw. Both players always throw equally often.
   * State: ranks = result of the current round (0 miss, 1-3 ring), total = dart score sum over all rounds.
   */
  const highNoon = {
    init(m) {
      m.data = { target: M.randomNumber(m), round: 1, first: 0, idx: 0, ranks: [null, null], shown: [[], []], total: [0, 0], maxRounds: m.params.maxRounds, tie: false };
      m.active = 0;
    },

    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      const rank = d.n === s.target ? d.mult : isHit(m, slot, d, s.target) ? 1 : 0; // an assisted neighbour counts as a single
      s.ranks[slot] = rank;
      s.shown[slot] = [dartItem(d, rank > 0 ? "good" : "bad")];
      s.total[slot] += d.score;
      if (s.idx === 0) {
        s.idx = 1;
        m.active = other(slot);
        return null;
      }
      const [a, b] = s.ranks;
      if (a !== b) return M.finish(m, { winners: [a > b ? 0 : 1], scores: { 0: a, 1: b }, note: T("The higher ring wins") });
      if (s.round >= s.maxRounds) return settle(m, leaderOf(s.total), { 0: s.total[0], 1: s.total[1] }, T("Tied: the higher total score wins"));
      s.round++;
      s.first = other(s.first);
      s.target = newTarget(m, s.target);
      s.ranks = [null, null];
      s.idx = 0;
      s.tie = true;
      m.active = s.first;
      return null;
    },

    view(m) {
      const s = m.data;
      const name = nameOf(m, m.active);
      return {
        prompt: T("{name}: hit {n}", { name, n: s.target }),
        hint: T("Triple beats double, single and a miss. A tie is thrown again."),
        active: m.active,
        slots: [0, 1].map((i) => ({ score: s.total[i], text: s.ranks[i] === null ? null : T(RING_TEXT[s.ranks[i]]) })),
        widgets: [
          targetWidget(s.target),
          ...(s.tie && s.idx === 0 ? [{ type: "banner", text: T("Tie: a new number"), tone: "warn" }] : []),
          { type: "darts", rows: [0, 1].filter((i) => s.shown[i].length).map((i) => ({ slot: i, darts: s.shown[i] })) },
        ],
        input: { dart: true },
      };
    },
  };

  // ------------------------------------------------------------------ 04 Copycat
  const SET_TRIES = 3; // misses of the setter before the game sets the target itself

  /**
   * Copycat: the setter throws a dart, the copier has to reproduce the same segment (number and ring; beginner mode: the number only).
   * The roles reverse after every copy attempt. A setter's miss is thrown again; after SET_TRIES misses the game draws the target.
   *  - fair mode (m.fair): both players copy once per pair. A pair with one failure decides for the one who copied; if both succeed or
   *    both fail the next pair is played.
   *  - fast mode: the first failed copy loses at once.
   * After maxRounds pairs (2 * maxRounds copy attempts) the higher total score of the copying darts decides, else the game is a draw.
   * State: phase "set" | "copy", setter, target {n, m}, halves = copy attempts so far, res = results of the current pair per copier.
   */
  const copycat = {
    init(m) {
      m.data = { phase: "set", setter: 0, target: null, tries: 0, auto: false, halves: 0, res: [null, null], oks: [0, 0], score: [0, 0], maxRounds: m.params.maxRounds, beginner: m.params.beginner, last: null };
      m.active = 0;
    },

    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      if (s.phase === "set") {
        if (!d.n) {
          s.tries++;
          if (s.tries < SET_TRIES) return null;
          s.target = { n: M.randomNumber(m), m: M.pick(m, ["S", "D", "T"]) };
          s.auto = true;
        } else {
          s.target = { n: d.n, m: d.m };
          s.auto = false;
        }
        s.phase = "copy";
        m.active = other(slot);
        return null;
      }
      const numberOnly = s.beginner || m.assist[slot] > 0;
      const ok = d.n === s.target.n && (numberOnly || d.m === s.target.m);
      s.halves++;
      s.score[slot] += d.score;
      if (ok) s.oks[slot]++;
      s.res[slot] = ok;
      s.last = { slot, ok, target: s.target, dart: { n: d.n, m: d.m } };
      const scores = { 0: s.oks[0], 1: s.oks[1] };
      const lost = (loser) => M.finish(m, { winners: [other(loser)], scores, note: T("{name} could not copy the throw", { name: m.names[loser] }) });
      if (!ok && !m.fair) return lost(slot);
      if (s.halves % 2 === 0) {
        const [a, b] = s.res;
        s.res = [null, null];
        if (a !== b) return lost(a ? 1 : 0);
      }
      if (s.halves >= 2 * s.maxRounds) return settle(m, leaderOf(s.oks, s.score), scores, T("Out of rounds: the higher total score decides"));
      s.setter = slot;
      s.phase = "set";
      s.tries = 0;
      s.target = null;
      m.active = slot;
      return null;
    },

    view(m) {
      const s = m.data;
      const name = nameOf(m, m.active);
      const copying = s.phase === "copy" && s.target;
      const numberOnly = s.beginner || (m.active !== null && m.assist[m.active] > 0);
      const shown = copying ? { n: s.target.n, m: s.target.m } : null;
      const widgets = [];
      if (shown) {
        widgets.push({ type: "target", label: T("Copy {target}", { target: segText(shown) }), n: shown.n, m: numberOnly ? "any" : shown.m, tone: "hot" });
        if (s.auto) widgets.push({ type: "banner", text: T("The game set the target"), tone: "warn" });
      }
      if (s.last) widgets.push({ type: "darts", rows: [{ slot: s.last.slot, darts: [dartItem(s.last.dart, s.last.ok ? "good" : "bad")] }] });
      return {
        prompt: copying ? T("{name}: copy {target}", { name, target: segText(shown) }) : T("{name}: set the target with a dart", { name }),
        hint: copying ? T("Reproduce the dart of the opponent.") : numberOnly ? T("The opponent has to copy the number. A miss is thrown again.") : T("The opponent has to copy number and ring. A miss is thrown again."),
        active: m.active,
        slots: [0, 1].map((i) => ({ score: s.oks[i], tag: s.phase === "set" && i === s.setter ? T("Sets the target") : null, text: T("{n} copied", { n: s.oks[i] }) })),
        widgets,
        input: { dart: true },
      };
    },
  };

  // ------------------------------------------------------------------ 05 Blackjack
  /**
   * Hand the turn on after a throw / decision: to the opponent if he still plays, else the same player goes on. When both players are
   * done the game is settled: higher total, then fewer darts, else a draw.
   */
  function blackjackNext(m) {
    const s = m.data;
    s.deciding = false;
    if (s.out[0] && s.out[1]) {
      const w = leaderOf(s.total, [s.darts[1], s.darts[0]]);
      return settle(m, w, { 0: s.total[0], 1: s.total[1] }, T("The higher total wins"));
    }
    const o = other(m.active);
    if (!s.out[o]) m.active = o;
    return null;
  }

  /**
   * Blackjack: the darts alternate and every dart adds its traditional score to the total of its thrower. After every dart (except the last
   * one) the thrower decides: bank the total, or throw again (as a buttons-only step, because the 0 key is the miss dart). A total above
   * the goal (21) is a bust and loses at once. When both players are done (banked or out of darts) the higher total wins; the same
   * total is decided by fewer darts, then a draw. Assist +1: a busting dart is ignored once (second chance).
   * State: total / darts per slot, out[slot] = null | "bank" | "darts", deciding = waiting for the bank-or-throw choice of m.active.
   */
  const blackjack = {
    init(m) {
      const p = m.params;
      m.data = { goal: p.goal, maxDarts: p.maxDarts, total: [0, 0], darts: [0, 0], out: [null, null], deciding: false, shield: m.assist.map((a) => a > 0), hist: [[], []] };
      m.active = 0;
    },

    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      if (s.deciding) return { ok: false, reason: "decision-pending" };
      s.darts[slot]++;
      let tone = "good";
      if (s.total[slot] + d.score > s.goal) {
        if (s.shield[slot]) {
          s.shield[slot] = false;
          tone = "bad";
          M.note(m, "secondChance", { slot });
        } else {
          s.hist[slot].push(dartItem(d, "bad"));
          return M.finish(m, { winners: [other(slot)], scores: { 0: s.total[0] + (slot === 0 ? d.score : 0), 1: s.total[1] + (slot === 1 ? d.score : 0) }, note: T("{name} is bust", { name: m.names[slot] }) });
        }
      } else {
        s.total[slot] += d.score;
      }
      s.hist[slot].push(dartItem(d, tone));
      if (s.darts[slot] >= s.maxDarts) {
        s.out[slot] = "darts";
        return blackjackNext(m);
      }
      s.deciding = true;
      return null;
    },

    action(m, name) {
      const s = m.data;
      if (!s.deciding) return { ok: false, reason: "no-decision" };
      if (name === "bank") s.out[m.active] = "bank";
      else if (name !== "throw") return { ok: false, reason: "unknown-action" };
      blackjackNext(m);
      return { ok: true };
    },

    view(m) {
      const s = m.data;
      const slot = m.active;
      const name = nameOf(m, slot);
      const input = s.deciding
        ? { dart: false, buttons: [{ id: "bank", label: T("Bank"), key: "M", enabled: true }, { id: "throw", label: T("Throw again"), key: "R", enabled: true, primary: true }] }
        : { dart: true };
      return {
        prompt: s.deciding ? T("{name}: bank {total} or throw again?", { name, total: s.total[slot] }) : T("{name}: dart {n} of {max}", { name, n: slot === null ? 0 : s.darts[slot] + 1, max: s.maxDarts }),
        hint: T("Get as close to {goal} as possible without going over.", { goal: s.goal }),
        active: slot,
        slots: [0, 1].map((i) => ({ score: s.total[i], tag: s.out[i] === "bank" ? T("Banked") : s.out[i] === "darts" ? T("Done") : null, text: T("{n} darts left", { n: s.maxDarts - s.darts[i] }) })),
        widgets: [
          ...[0, 1].map((i) => ({ type: "meter", value: s.total[i], goal: s.goal, over: s.total[i] > s.goal, slot: i, label: T("{name}: {total}", { name: m.names[i], total: s.total[i] }) })),
          { type: "darts", rows: [0, 1].filter((i) => s.hist[i].length).map((i) => ({ slot: i, darts: s.hist[i] })) },
        ],
        input,
      };
    },
  };

  // ------------------------------------------------------------------ 07 Bomb Squad
  /**
   * Bomb Squad: the holder of the bomb throws at a random number. A hit passes the bomb to the opponent; a miss lowers the countdown and
   * the holder throws again. When the countdown reaches zero the holder loses. After maxThrows darts in total the bomb explodes at its
   * current holder. A new random number is drawn for every dart. The start holder is drawn randomly. Assist +1: the neighbours count.
   * State: holder, count = countdown left, max = initial countdown, thrown darts per slot.
   */
  const bombSquad = {
    init(m) {
      const fuse = m.params.fuse;
      m.data = { holder: M.randomInt(m, 2), count: fuse, max: fuse, target: 0, thrown: [0, 0], passes: 0, maxThrows: m.params.maxThrows, last: null };
      m.data.target = M.randomNumber(m);
      m.active = m.data.holder;
    },

    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      const hit = isHit(m, slot, d, s.target);
      const explode = (note) => M.finish(m, { winners: [other(slot)], scores: { 0: s.count, 1: s.count }, note });
      s.thrown[slot]++;
      s.last = { slot, hit, dart: { n: d.n, m: d.m } };
      if (hit) {
        s.holder = other(slot);
        s.passes++;
        M.note(m, "pass", { slot });
      } else {
        s.count--;
        M.note(m, "tick", { slot, count: s.count });
        if (s.count <= 0) return explode(T("The bomb exploded at {name}", { name: m.names[slot] }));
      }
      if (s.thrown[0] + s.thrown[1] >= s.maxThrows) {
        return M.finish(m, { winners: [other(s.holder)], scores: { 0: s.count, 1: s.count }, note: T("Out of darts: the bomb exploded at {name}", { name: m.names[s.holder] }) });
      }
      s.target = newTarget(m, s.target);
      m.active = s.holder;
      return null;
    },

    view(m) {
      const s = m.data;
      const name = nameOf(m, m.active);
      return {
        prompt: T("{name}: hit {n} to pass the bomb", { name, n: s.target }),
        hint: T("A miss shortens the fuse. The bomb explodes at the player who holds it at zero."),
        active: m.active,
        slots: [0, 1].map((i) => ({ tag: s.holder === i ? T("Holds the bomb") : null, text: T("{n} darts", { n: s.thrown[i] }) })),
        widgets: [
          targetWidget(s.target),
          { type: "bomb", holder: s.holder, count: s.count, max: s.max, fuse: T("{count} left", { count: s.count }) },
          ...(s.last ? [{ type: "darts", rows: [{ slot: s.last.slot, darts: [dartItem(s.last.dart, s.last.hit ? "good" : "bad")] }] }] : []),
        ],
        input: { dart: true },
      };
    },
  };

  // ------------------------------------------------------------------ 08 Last Stand
  /**
   * Last Stand: both players start with the same number of lives. Both throw at the same random number per pair (the starter alternates).
   * A hit of the number costs nothing, anything else costs one life; with the option triplesHeal a triple of the number restores one life
   * (never above the start lives of that player). Whoever has no life left loses.
   *  - fair mode (m.fair): the pair is played to the end. If both lost their last life in the same pair, the player with more hits wins,
   *    else the game is a draw.
   *  - fast mode: the loss counts at once.
   * After maxThrows darts per player (checked after a complete pair) more lives win, then more hits, else a draw.
   * Assist: +1 / -1 gives that player one life more / less (never below 1); the neighbours do not count as hits.
   */
  const lastStand = {
    init(m) {
      const lives = m.assist.map((a) => Math.max(1, m.params.lives + a));
      m.data = { lives: lives.slice(), maxLives: lives, hits: [0, 0], thrown: [0, 0], target: 0, round: 1, first: 0, idx: 0, heal: m.params.triplesHeal, maxThrows: m.params.maxThrows, last: null };
      m.data.target = M.randomNumber(m);
      m.active = 0;
    },

    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      const hit = d.n === s.target;
      s.thrown[slot]++;
      let heal = false;
      if (hit) {
        s.hits[slot]++;
        if (s.heal && d.m === "T" && s.lives[slot] < s.maxLives[slot]) {
          s.lives[slot]++;
          heal = true;
        }
      } else {
        s.lives[slot]--;
      }
      s.last = { slot, hit, heal, dart: { n: d.n, m: d.m } };
      s.idx++;
      const scores = { 0: s.lives[0], 1: s.lives[1] };
      if (!m.fair && s.lives[slot] <= 0) return M.finish(m, { winners: [other(slot)], scores, note: T("{name} lost the last life", { name: m.names[slot] }) });
      if (s.idx < 2) {
        m.active = other(slot);
        return null;
      }
      const alive = s.lives.map((l) => l > 0);
      if (!alive[0] || !alive[1]) {
        if (alive[0] || alive[1]) return M.finish(m, { winners: [alive[0] ? 0 : 1], scores, note: T("The last life is gone") });
        return settle(m, leaderOf(s.hits), scores, T("Both lost the last life: more hits win"));
      }
      if (s.thrown[0] >= s.maxThrows && s.thrown[1] >= s.maxThrows) return settle(m, leaderOf(s.lives, s.hits), scores, T("Out of darts: more lives win"));
      s.round++;
      s.first = other(s.first);
      s.idx = 0;
      s.target = newTarget(m, s.target);
      m.active = s.first;
      return null;
    },

    view(m) {
      const s = m.data;
      const name = nameOf(m, m.active);
      return {
        prompt: T("{name}: hit {n}", { name, n: s.target }),
        hint: s.heal ? T("A miss costs a life. A triple of the number wins one back.") : T("A miss costs a life."),
        active: m.active,
        slots: [0, 1].map((i) => ({ lives: Math.max(0, s.lives[i]), maxLives: s.maxLives[i], out: s.lives[i] <= 0, text: T("{n} hits", { n: s.hits[i] }) })),
        widgets: [
          targetWidget(s.target),
          ...(s.last ? [{ type: "darts", rows: [{ slot: s.last.slot, darts: [dartItem(s.last.dart, s.last.hit ? "good" : "bad")] }] }] : []),
        ],
        input: { dart: true },
      };
    },
  };

  // ------------------------------------------------------------------ 09 Higher or Lower
  /** The traditional score of every segment of the board (single, double, triple of 1-20, outer and inner bull), without the miss. */
  const SEGMENT_SCORES = (() => {
    const list = [25, 50];
    for (let n = 1; n <= 20; n++) list.push(n, 2 * n, 3 * n);
    return list;
  })();
  /** A challenge is only given when at least this many segments can fulfil it (so a single hard segment is never the only way). */
  const MIN_WAYS = 6;
  const waysHigher = (score) => SEGMENT_SCORES.filter((x) => x > score).length;
  const waysLower = (score) => SEGMENT_SCORES.filter((x) => x > 0 && x < score).length;

  /** Draw the direction of the next challenge among those that can be fulfilled with one dart (at least MIN_WAYS segments). */
  function chooseDirection(m, score) {
    const options = [];
    if (waysHigher(score) >= MIN_WAYS) options.push("higher");
    if (waysLower(score) >= MIN_WAYS) options.push("lower");
    if (!options.length) options.push(waysHigher(score) >= waysLower(score) ? "higher" : "lower"); // not reachable; keeps the game playable
    return M.pick(m, options);
  }

  /**
   * Higher or Lower: the game shows a traditional dart score and asks the active player for a higher or a lower score with one dart.
   * "Higher" needs a strictly higher score; "lower" a strictly lower one that is still a scoring dart (a miss would otherwise always
   * fulfil it). A fulfilled challenge makes the thrown score the new score and passes the turn on; the first player who fails loses.
   * Feasibility: the start score is drawn among the dart scores for which both directions are possible, and every direction is
   * only asked while at least MIN_WAYS segments fulfil it (a score of 60 can only go lower, a score of 1 only higher, and so on), so a
   * challenge is never impossible. The players alternate and the first failure ends the game, so both have fulfilled the same number of
   * challenges when maxThrows darts per player are used up: that is a draw. Assist +1: an equal score is accepted as well.
   * State: score = score to beat, dir = "higher" | "lower", met = fulfilled challenges per slot.
   */
  const higherOrLower = {
    init(m) {
      const starts = M.DART_SCORES.filter((x) => x > 0 && waysHigher(x) >= MIN_WAYS && waysLower(x) >= MIN_WAYS);
      const score = M.pick(m, starts);
      m.data = { score, dir: chooseDirection(m, score), met: [0, 0], thrown: [0, 0], maxThrows: m.params.maxThrows, last: null };
      m.active = 0;
    },

    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      const easy = m.assist[slot] > 0;
      const ok = s.dir === "higher" ? d.score > s.score || (easy && d.score === s.score) : d.score > 0 && (d.score < s.score || (easy && d.score === s.score));
      s.thrown[slot]++;
      s.last = { slot, ok, dart: { n: d.n, m: d.m } };
      const scores = () => ({ 0: s.met[0], 1: s.met[1] });
      if (!ok) {
        const note = s.dir === "higher" ? T("{name} could not score higher than {score}", { name: m.names[slot], score: s.score }) : T("{name} could not score lower than {score}", { name: m.names[slot], score: s.score });
        return M.finish(m, { winners: [other(slot)], scores: scores(), note });
      }
      s.met[slot]++;
      s.score = d.score;
      if (s.thrown[0] >= s.maxThrows && s.thrown[1] >= s.maxThrows) return settle(m, -1, scores(), T("Out of darts: nobody failed"));
      s.dir = chooseDirection(m, s.score);
      m.active = other(slot);
      return null;
    },

    view(m) {
      const s = m.data;
      const name = nameOf(m, m.active);
      const higher = s.dir === "higher";
      return {
        prompt: higher ? T("{name}: score higher than {score}", { name, score: s.score }) : T("{name}: score lower than {score}", { name, score: s.score }),
        hint: higher ? T("One dart. Every segment counts by its traditional score.") : T("One dart. It has to score, a miss does not count as lower."),
        active: m.active,
        slots: [0, 1].map((i) => ({ score: s.met[i], text: T("{n} met", { n: s.met[i] }) })),
        widgets: [
          { type: "banner", text: higher ? T("Higher than {score}", { score: s.score }) : T("Lower than {score}", { score: s.score }), tone: higher ? "good" : "warn" },
          ...(s.last ? [{ type: "darts", rows: [{ slot: s.last.slot, darts: [dartItem(s.last.dart, s.last.ok ? "good" : "bad")] }] }] : []),
        ],
        input: { dart: true },
      };
    },
  };

  // ------------------------------------------------------------------ 10 Odd vs. Even
  const OWN_NUMBERS = 10; // the odd and the even numbers of 1-20

  /** Does `slot` own the board number n (parity of the number)? */
  const ownsNumber = (s, slot, n) => (n % 2 === 1) === (s.odd === slot);

  /**
   * Odd vs. Even: one player gets the odd and the other the even numbers 1-20 (drawn randomly). Every own number that is hit is taken
   * off the board; the first player who has taken all 10 own numbers wins. The first INVALID hit loses: a number of the opponent or an
   * own number that is already taken. A miss and the bulls are not hits: nothing happens (the dart only counts towards the limit).
   *  - fair mode (m.fair): the pair is played to the end (the starter alternates), so both players have thrown equally often; if both took
   *    their last number in the same pair the game is a draw.
   *  - fast mode: the player who clears his numbers wins at once.
   * After maxThrows darts per player (checked after a complete pair) the player with more taken numbers wins, else a draw.
   * Assist +1: one invalid hit is forgiven (it counts as a miss), once per game.
   * State: odd = slot with the odd numbers, taken = numbers already hit, cleared per slot.
   */
  const oddVsEven = {
    init(m) {
      m.data = { odd: M.randomInt(m, 2), taken: [], cleared: [0, 0], thrown: [0, 0], first: 0, idx: 0, shield: m.assist.map((a) => a > 0), maxThrows: m.params.maxThrows, last: null };
      m.active = 0;
    },

    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      const scores = () => ({ 0: s.cleared[0], 1: s.cleared[1] });
      s.thrown[slot]++;
      s.last = { slot, tone: "bad", dart: { n: d.n, m: d.m } };
      if (d.n && d.n !== M.BULL) {
        if (ownsNumber(s, slot, d.n) && !s.taken.includes(d.n)) {
          s.taken.push(d.n);
          s.cleared[slot]++;
          s.last.tone = "good";
        } else if (s.shield[slot]) {
          s.shield[slot] = false;
          M.note(m, "forgiven", { slot });
        } else {
          s.last.tone = "foul";
          return M.finish(m, { winners: [other(slot)], scores: scores(), note: T("{name} hit {n}: not allowed", { name: m.names[slot], n: d.n }) });
        }
      }
      if (!m.fair && s.cleared[slot] >= OWN_NUMBERS) return M.finish(m, { winners: [slot], scores: scores(), note: T("{name} took all numbers", { name: m.names[slot] }) });
      s.idx++;
      if (s.idx < 2) {
        m.active = other(slot);
        return null;
      }
      const done = s.cleared.map((c) => c >= OWN_NUMBERS);
      if (done[0] || done[1]) {
        if (done[0] && done[1]) return settle(m, -1, scores(), T("Both took all numbers"));
        return M.finish(m, { winners: [done[0] ? 0 : 1], scores: scores(), note: T("{name} took all numbers", { name: m.names[done[0] ? 0 : 1] }) });
      }
      if (s.thrown[0] >= s.maxThrows && s.thrown[1] >= s.maxThrows) return settle(m, leaderOf(s.cleared), scores(), T("Out of darts: more taken numbers win"));
      s.first = other(s.first);
      s.idx = 0;
      m.active = s.first;
      return null;
    },

    view(m) {
      const s = m.data;
      const slot = m.active;
      const name = nameOf(m, slot);
      const items = Array.from({ length: 20 }, (_, i) => i + 1).map((n) => {
        const taken = s.taken.includes(n);
        const mine = slot !== null && ownsNumber(s, slot, n);
        return { n, state: taken ? "done" : mine ? "hot" : "normal", owner: ownsNumber(s, 0, n) ? 0 : 1 };
      });
      const oddActive = slot !== null && s.odd === slot;
      return {
        prompt: oddActive ? T("{name}: hit an odd number", { name }) : T("{name}: hit an even number", { name }),
        hint: T("A wrong or repeated number loses. A miss or a bull does nothing."),
        active: slot,
        slots: [0, 1].map((i) => ({ score: s.cleared[i], tag: s.odd === i ? T("Odd") : T("Even"), text: T("{n} left", { n: OWN_NUMBERS - s.cleared[i] }) })),
        widgets: [
          { type: "numbers", mode: "ring", items },
          ...(s.last ? [{ type: "darts", rows: [{ slot: s.last.slot, darts: [dartItem(s.last.dart, s.last.tone === "good" ? "good" : "bad")] }] }] : []),
        ],
        input: { dart: true },
      };
    },
  };

  // ------------------------------------------------------------------ 11 The Auction
  /** Start the throwing phase for the highest bidder. */
  function startThrowing(m) {
    m.data.phase = "throw";
    m.active = m.data.bidder;
  }

  /**
   * The Auction: a random number is shown. The players bid (alternating, a random player opens) how many hits on that number they can
   * make with `darts` darts. Every bid must be higher than the previous one; the other player may raise or pass (the opener cannot
   * pass). When one passes (or the highest possible bid is made) the highest bidder throws `darts` darts: with enough hits he wins, as
   * soon as the bid cannot be reached any more he loses. A hit is a dart on the number in any ring. Bids are number keys (1-9), Pass is
   * the 0 key. Because the bidder wins or loses on his own throws there is no tie; `darts` is the dart limit.
   * Assist +1: the bidder needs one hit less than he bid (at least one) - a bigger tolerance.
   * State: phase "bid" | "throw", bid, bidder, hits, thrown.
   */
  const auction = {
    init(m) {
      const opener = M.randomInt(m, 2);
      m.data = { phase: "bid", target: M.randomNumber(m), darts: m.params.darts, bid: 0, bidder: null, hits: 0, thrown: 0, hist: [] };
      m.active = opener;
    },

    action(m, name, payload) {
      const s = m.data;
      if (s.phase !== "bid") return { ok: false, reason: "not-bidding" };
      if (name === "pass") {
        if (!s.bid) return { ok: false, reason: "opener-must-bid" };
        startThrowing(m);
        return { ok: true };
      }
      if (name !== "bid") return { ok: false, reason: "unknown-action" };
      const n = Number(payload);
      if (!Number.isInteger(n) || n <= s.bid || n > s.darts) return { ok: false, reason: "invalid-bid" };
      s.bid = n;
      s.bidder = m.active;
      M.note(m, "bid", { slot: m.active, bid: n });
      if (n >= s.darts) startThrowing(m);
      else m.active = other(m.active);
      return { ok: true };
    },

    dart(m, d) {
      const s = m.data;
      if (s.phase !== "throw") return { ok: false, reason: "bidding" };
      const slot = s.bidder;
      const hit = d.n === s.target;
      const need = Math.max(1, s.bid - (m.assist[slot] > 0 ? 1 : 0));
      s.thrown++;
      if (hit) s.hits++;
      s.hist.push(dartItem(d, hit ? "good" : "bad"));
      const scores = { 0: slot === 0 ? s.hits : 0, 1: slot === 1 ? s.hits : 0 };
      if (s.hits >= need) return M.finish(m, { winners: [slot], scores, note: T("{name} kept the bid", { name: m.names[slot] }) });
      if (s.darts - s.thrown < need - s.hits) return M.finish(m, { winners: [other(slot)], scores, note: T("{name} missed the bid", { name: m.names[slot] }) });
      return null;
    },

    view(m) {
      const s = m.data;
      const slot = m.active;
      const name = nameOf(m, slot);
      const bidding = s.phase === "bid";
      const choices = [];
      if (bidding) {
        for (let n = s.bid + 1; n <= s.darts; n++) choices.push({ key: n, label: T("Bid {n}", { n }), action: "bid", payload: n });
      }
      const input = bidding
        ? { dart: false, choices, buttons: s.bid ? [{ id: "pass", label: T("Pass"), key: "M", enabled: true }] : [] }
        : { dart: true };
      return {
        prompt: bidding
          ? (s.bid ? T("{name}: raise the bid or pass", { name }) : T("{name}: how many hits do you bid?", { name }))
          : T("{name}: hit {n}, {hits} of {bid}", { name, n: s.target, hits: s.hits, bid: s.bid }),
        hint: bidding ? T("The highest bidder needs that many hits with {darts} darts.", { darts: s.darts }) : T("{left} darts left", { left: s.darts - s.thrown }),
        active: slot,
        slots: [0, 1].map((i) => ({ score: s.bidder === i ? s.hits : 0, tag: s.bidder === i ? T("Bid {n}", { n: s.bid }) : null })),
        widgets: [
          targetWidget(s.target),
          ...(s.bid ? [{ type: "list", rows: [{ label: T("Highest bid"), value: s.bid, slot: s.bidder }] }] : []),
          ...(s.hist.length ? [{ type: "darts", rows: [{ slot: s.bidder, darts: s.hist }] }] : []),
        ],
        input,
      };
    },
  };

  // ------------------------------------------------------------------ registration
  const common = {
    category: "duel", minPlayers: 2, maxPlayers: 2,
    input: { keypad: true, dartpad: true, camera: true, remote: true },
  };

  M.register({
    ...common, ...ladder,
    id: 1, key: "ladder", name: "The Ladder", art: "ladder", difficulty: 1, duration: 60, weight: 10,
    summary: "Climb the numbers 1, 2, 3 ... one after the other. The first miss loses.",
    rules: ["Hit 1, then 2, then 3 and so on.", "Fair mode: both throw at each number, one miss against one hit loses.", "Classic mode: the first miss loses at once."],
    sounds: ["minigame_step", "minigame_miss", "minigame_win"],
    params: {
      fair: { type: "bool", default: true, label: "Equal turns (both throw at each number)" },
      top: { type: "int", min: 3, max: 20, default: 20, label: "Highest number of the ladder" },
      maxThrows: { type: "int", min: 6, max: 60, default: 30, label: "Darts per player" },
    },
  });

  M.register({
    ...common, ...highNoon,
    id: 3, key: "highNoon", name: "High Noon", art: "highNoon", difficulty: 1, duration: 40, weight: 13,
    summary: "One dart each at the same number. The higher ring wins.",
    rules: ["Both players throw one dart at the shown number.", "Triple beats double, double beats single, single beats a miss.", "A tie is thrown again at a new number."],
    sounds: ["minigame_duel", "minigame_shot", "minigame_win"],
    params: {
      maxRounds: { type: "int", min: 1, max: 10, default: 5, label: "Rounds before the total score decides" },
    },
  });

  M.register({
    ...common, ...copycat,
    id: 4, key: "copycat", name: "Copycat", art: "copycat", difficulty: 2, duration: 70, weight: 8,
    summary: "Copy the segment your opponent has just hit.",
    rules: ["One player sets the target with a dart.", "The opponent has to hit the same segment, number and ring.", "The roles reverse after every try. Whoever fails to copy loses."],
    sounds: ["minigame_set", "minigame_copy", "minigame_win"],
    params: {
      beginner: { type: "bool", default: false, label: "Beginner mode (only the number must match)" },
      maxRounds: { type: "int", min: 1, max: 10, default: 4, label: "Copy tries per player" },
    },
  });

  M.register({
    ...common, ...blackjack,
    id: 5, key: "blackjack", name: "Blackjack", art: "blackjack", difficulty: 2, duration: 90, weight: 9,
    summary: "Get closer to 21 than your opponent without going over.",
    rules: ["The darts alternate, every dart adds its score.", "After each dart: bank your total or throw again.", "Over 21 is bust and loses. The higher total wins."],
    sounds: ["minigame_card", "minigame_bust", "minigame_win"],
    params: {
      goal: { type: "int", min: 15, max: 50, default: 21, label: "Target total" },
      maxDarts: { type: "int", min: 2, max: 5, default: 3, label: "Darts per player" },
    },
  });

  M.register({
    ...common, ...bombSquad,
    id: 7, key: "bombSquad", name: "Bomb Squad", art: "bombSquad", difficulty: 1, duration: 60, weight: 10,
    summary: "Pass the bomb on before it explodes in your hands.",
    rules: ["Hit the shown number to pass the bomb to your opponent.", "A miss shortens the fuse and you keep the bomb.", "Whoever holds the bomb at zero loses."],
    sounds: ["minigame_tick", "minigame_pass", "minigame_explosion"],
    params: {
      fuse: { type: "int", min: 2, max: 12, default: 6, label: "Countdown (misses until the bomb explodes)" },
      maxThrows: { type: "int", min: 10, max: 100, default: 30, label: "Darts in total" },
    },
  });

  M.register({
    ...common, ...lastStand,
    id: 8, key: "lastStand", name: "Last Stand", art: "lastStand", difficulty: 1, duration: 90, weight: 10,
    summary: "Three lives each. Every miss costs a life.",
    rules: ["Both players throw at the same random number.", "A miss costs one life. A triple restores one.", "Whoever loses the last life loses."],
    sounds: ["minigame_heart", "minigame_hit", "minigame_win"],
    params: {
      lives: { type: "int", min: 1, max: 9, default: 3, label: "Lives per player" },
      triplesHeal: { type: "bool", default: true, label: "A triple restores one life" },
      maxThrows: { type: "int", min: 6, max: 60, default: 24, label: "Darts per player" },
    },
  });

  M.register({
    ...common, ...higherOrLower,
    id: 9, key: "higherOrLower", name: "Higher or Lower", art: "higherOrLower", difficulty: 2, duration: 70, weight: 9,
    summary: "Score higher or lower than the shown score with one dart.",
    rules: ["A score is shown and you must beat it higher or lower.", "Your score becomes the next score to beat.", "The first player who fails loses."],
    sounds: ["minigame_card", "minigame_hit", "minigame_win"],
    params: {
      maxThrows: { type: "int", min: 4, max: 60, default: 20, label: "Darts per player" },
    },
  });

  M.register({
    ...common, ...oddVsEven,
    id: 10, key: "oddVsEven", name: "Odd vs. Even", art: "oddVsEven", difficulty: 2, duration: 100, weight: 8,
    summary: "One player owns the odd numbers, the other the even ones.",
    rules: ["Hit your own numbers to take them off the board.", "A number of the opponent or a taken number loses at once.", "Take all your numbers first."],
    sounds: ["minigame_take", "minigame_foul", "minigame_win"],
    params: {
      maxThrows: { type: "int", min: 10, max: 60, default: 30, label: "Darts per player" },
    },
  });

  M.register({
    ...common, ...auction,
    id: 11, key: "auction", name: "The Auction", art: "auction", difficulty: 2, duration: 70, weight: 7,
    summary: "Bid on how often you will hit the number, then deliver.",
    rules: ["Bid how many hits you can make on the shown number.", "Raise the bid or pass. The highest bidder throws.", "Make the bid or lose."],
    sounds: ["minigame_bid", "minigame_gavel", "minigame_win"],
    params: {
      darts: { type: "int", min: 2, max: 9, default: 3, label: "Darts for the bidder" },
    },
  });
})(typeof window !== "undefined" ? window : globalThis);
