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

// Duel minigames 12-20 of Dart Royale: Killer Target, Memory Master, Around the Clock, Double Trouble, Triple Threat, Three of a Kind,
// Colour Battle, The Wall and Take It or Leave It (rules: docs/minigames/duels-b.md, interface: js/minigames/core.js).
//
// Most of the games are races: the two players alternate single darts and the first one to reach a goal wins. They share one
// implementation (`race`) that provides the equal-attempt rule (default, m.fair): a player who reaches the goal first leaves the
// other one a last dart, so both have thrown the same number of darts; if both reach it, the game-specific `rank` breaks the tie
// (and a draw is declared when that is equal too). The throw limit (param maxThrows, darts per player) always ends a race: the
// better `rank` wins, equal ranks are a draw. Memory Master, Three of a Kind and Take It or Leave It have their own flow.
//
// All state lives in m.data (JSON only) and all randomness comes from the state counter (core.js), so undo / redo, saved games
// and the simulator replay a game exactly. A dart is normalised by core.js (d.n, d.mult, d.score, d.colour).
(function (root) {
  "use strict";
  const M = typeof module !== "undefined" && module.exports ? require("./core.js") : root.Minigames;
  const { T } = M;

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const COMMON = {
    category: "duel", minPlayers: 2, maxPlayers: 2,
    input: { keypad: true, dartpad: true, camera: true, remote: true },
  };
  /** The name of the slot that is on turn ("" when the game is over). */
  const nameOf = (m, slot) => (slot === null || slot === undefined ? "" : m.names[slot]);

  /** Compare two rank arrays element by element (higher is better): 1 when a wins, -1 when b wins, 0 when equal. */
  function compareRank(a, b) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const diff = (a[i] || 0) - (b[i] || 0);
      if (diff !== 0) return diff > 0 ? 1 : -1;
    }
    return 0;
  }

  // ------------------------------------------------------------------ the shared race (games 12, 14, 15, 16, 18, 19)
  /**
   * Start the race state in m.data (the game's own init adds its fields). A round is one dart of each player, slot 0 begins and the
   * darts strictly alternate. `tied` is only a hint for the screen (the last round ended in a repeat).
   */
  function raceInit(m) {
    Object.assign(m.data, { round: 0, first: 0, inRound: 0, thrown: [0, 0], tied: false });
    m.active = 0;
  }

  /** The next round: slot 0 throws again; rules.newRound(m) lets a game draw a new target or reset its round flags. */
  function raceNext(m, rules) {
    const s = m.data;
    s.round++;
    s.inRound = 0;
    m.active = s.first;
    if (rules.newRound) rules.newRound(m);
  }

  /** End the race with a winner. The scores are the first rank entry of both players. */
  function raceWin(m, rules, slot, note) {
    return M.finish(m, { winners: [slot], scores: { 0: rules.rank(m, 0)[0], 1: rules.rank(m, 1)[0] }, note });
  }

  /**
   * Call after the game has applied the dart of m.active to its state. rules: {reached(m, slot): the goal is reached,
   * rank(m, slot): [numbers, higher is better] (tie-break and fallback at the throw limit), repeat?: both reaching it repeats the
   * round, newRound?(m)}.
   */
  function race(m, rules) {
    const s = m.data;
    const slot = m.active;
    s.tied = false;
    s.thrown[slot]++;
    s.inRound++;
    if (!m.fair && rules.reached(m, slot)) return raceWin(m, rules, slot);
    if (s.inRound < 2) {
      m.active = 1 - slot; // the second dart of the round: equal attempts are decided when it is thrown
      return null;
    }
    const reached = [rules.reached(m, 0), rules.reached(m, 1)];
    const used = s.thrown[0] >= m.params.maxThrows && s.thrown[1] >= m.params.maxThrows;
    if (reached[0] !== reached[1]) return raceWin(m, rules, reached[0] ? 0 : 1);
    if (reached[0] && rules.repeat && !used) {
      s.tied = true;
      return raceNext(m, rules);
    }
    if (reached[0] || used) {
      const verdict = compareRank(rules.rank(m, 0), rules.rank(m, 1));
      const note = reached[0] ? T("Both finished in the same round: the stronger hits decide") : T("Out of darts: the better position decides");
      if (verdict === 0) return M.finish(m, { draw: true, note: T("Dead heat: nobody wins") });
      return raceWin(m, rules, verdict > 0 ? 0 : 1, note);
    }
    return raceNext(m, rules);
  }

  /** The darts that a player still has before the throw limit. */
  const dartsLeft = (m, slot) => Math.max(0, m.params.maxThrows - m.data.thrown[slot]);

  /** The standard slot entries of a race: a score and a "darts left" text. */
  const raceSlot = (m, slot, score, extra = {}) => ({ score, text: T("{left} darts left", { left: dartsLeft(m, slot) }), ...extra });

  const LIMIT_PARAM = (value) => ({ type: "int", min: 4, max: 60, default: value, label: "Darts per player" });

  // ------------------------------------------------------------------ 12 Killer Target
  /** Killer Target: each player owns random numbers; hitting the opponent's numbers eliminates them, the own ones do nothing. */
  const killerRules = {
    reached: (m, slot) => m.data.kills[slot] >= m.data.t[1 - slot].length,
    rank: (m, slot) => [m.data.kills[slot], m.data.power[slot]],
  };

  M.register({
    ...COMMON, id: 12, key: "killerTarget", name: "Killer Target", art: "killerTarget", difficulty: 2, duration: 90, weight: 8,
    summary: "Eliminate all of the opponent's numbers before he eliminates yours.",
    rules: ["Each player owns three random numbers.", "Hit the opponent's numbers to eliminate them. Your own numbers do nothing.", "Eliminate all of them first to win."],
    sounds: ["minigame_kill", "minigame_miss", "minigame_win"],
    params: {
      targets: { type: "int", min: 1, max: 5, default: 3, label: "Numbers per player" },
      maxThrows: LIMIT_PARAM(15),
    },
    /** All numbers are distinct. Assist +1 means the opponent has one number fewer to eliminate (assist -1: one more). */
    init(m) {
      const count = m.params.targets;
      const len = [0, 1].map((slot) => clamp(count - m.assist[1 - slot], 1, 5));
      const numbers = M.distinctNumbers(m, len[0] + len[1]);
      const t = [numbers.slice(0, len[0]).sort((a, b) => a - b), numbers.slice(len[0]).sort((a, b) => a - b)];
      m.data = { t, down: t.map((list) => list.map(() => false)), kills: [0, 0], power: [0, 0], last: null };
      raceInit(m);
    },
    /** One dart of m.active: a hit on a live number of the opponent eliminates it (any ring); then the race rules decide. */
    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      const opp = 1 - slot;
      const index = d.n > 0 ? s.t[opp].indexOf(d.n) : -1;
      s.last = null;
      if (index >= 0 && !s.down[opp][index]) {
        s.down[opp][index] = true;
        s.kills[slot]++;
        s.power[slot] += d.mult;
        s.last = { slot, n: d.n };
        M.note(m, "kill", { slot, n: d.n });
      }
      race(m, killerRules);
    },
    /** The ring of all owned numbers (hot = a live number of the opponent, done = eliminated); a player's numbers left are shown as lives. */
    view(m) {
      const s = m.data;
      const slot = m.active;
      const items = [0, 1].flatMap((owner) => s.t[owner].map((n, i) => ({
        n,
        owner,
        state: s.down[owner][i] ? "done" : slot !== null && owner !== slot ? "hot" : "normal",
      })));
      const aim = slot === null ? [] : s.t[1 - slot].filter((_, i) => !s.down[1 - slot][i]);
      return {
        prompt: T("{name}: eliminate {targets}", { name: nameOf(m, slot), targets: aim.join(", ") }),
        hint: T("Your own numbers do nothing. Any ring counts."),
        active: slot,
        slots: [0, 1].map((i) => raceSlot(m, i, s.kills[i], { lives: s.down[i].filter((x) => !x).length, maxLives: s.t[i].length })),
        widgets: [
          { type: "numbers", mode: "ring", items, center: T("Killer Target") },
          ...(s.last ? [{ type: "banner", text: T("{name} eliminated {n}", { name: m.names[s.last.slot], n: s.last.n }), tone: "good" }] : []),
        ],
        input: { dart: true },
      };
    },
  });

  // ------------------------------------------------------------------ 13 Memory Master
  /** Memory Master: a sequence of distinct numbers is shown; each player repeats it from memory, most correct positions wins. */
  const memoryTotal = (m) => m.data.seq.length;

  /** The players of the round in throwing order. */
  const memoryOrder = (s) => [s.first, 1 - s.first];

  /** Start the reveal step of the player on turn. */
  function memoryReveal(m) {
    const s = m.data;
    s.phase = "reveal";
    s.entered = [];
    m.active = memoryOrder(s)[s.turn];
  }

  M.register({
    ...COMMON, id: 13, key: "memoryMaster", name: "Memory Master", art: "memoryMaster", difficulty: 2, duration: 60, weight: 8,
    summary: "Memorise the numbers and throw them in the same order.",
    rules: ["Three numbers are shown for five seconds.", "Then you throw one dart at each number, in the same order. Only the number counts.", "The most correct positions wins; a tie shows a new sequence."],
    sounds: ["minigame_reveal", "minigame_hit", "minigame_miss", "minigame_win"],
    params: {
      length: { type: "int", min: 2, max: 6, default: 3, label: "Numbers in the sequence" },
      seconds: { type: "int", min: 2, max: 15, default: 5, label: "Seconds to memorise" },
      maxRounds: { type: "int", min: 1, max: 5, default: 3, label: "Rounds before a draw" },
    },
    /** Both players see the same sequence right before their own turn; who starts alternates per round, so nobody waits longer. */
    init(m) {
      m.data = { seq: M.distinctNumbers(m, m.params.length), round: 0, first: 0, turn: 0, phase: "reveal", entered: [], results: [null, null], tied: false };
      memoryReveal(m);
    },
    /** The reveal ends ("hide": fired by the UI after `seconds` or by the Hide button); only valid in the reveal step. */
    action(m, name) {
      const s = m.data;
      if (name !== "hide" || s.phase !== "reveal") return { ok: false, reason: "not-revealing" };
      s.phase = "throw";
      s.entered = [];
      s.tied = false;
      return { ok: true };
    },
    /** One dart of the throw step: collected until the sequence is complete, then scored by correct positions; two scores decide the round. */
    dart(m, d) {
      const s = m.data;
      if (s.phase !== "throw") return { ok: false, reason: "reveal-pending" };
      s.entered.push(d.n);
      if (s.entered.length < memoryTotal(m)) return null;
      const slot = m.active;
      s.results[slot] = s.entered.reduce((sum, n, i) => sum + (n === s.seq[i] ? 1 : 0), 0);
      if (s.turn === 0) {
        s.turn = 1;
        memoryReveal(m);
        return null;
      }
      const verdict = compareRank([s.results[0]], [s.results[1]]);
      const scores = { 0: s.results[0], 1: s.results[1] };
      if (verdict !== 0) return M.finish(m, { winners: [verdict > 0 ? 0 : 1], scores, note: T("Most correct positions wins") });
      if (s.round + 1 >= m.params.maxRounds) return M.finish(m, { draw: true, scores, note: T("Dead heat: nobody wins") });
      s.round++;
      s.first = 1 - s.first;
      s.turn = 0;
      s.seq = M.distinctNumbers(m, m.params.length);
      s.results = [null, null];
      s.tied = true;
      memoryReveal(m);
      return null;
    },
    /** The sequence widget (items are null while it is hidden: the screen never receives the numbers), the Hide button or the dart input. */
    view(m) {
      const s = m.data;
      const slot = m.active;
      const revealing = s.phase === "reveal" && !m.done;
      const seconds = clamp(m.params.seconds + 2 * (slot === null ? 0 : m.assist[slot]), 2, 20);
      const shown = revealing || m.done;
      return {
        prompt: revealing ? T("{name}: memorise the numbers", { name: nameOf(m, slot) }) : T("{name}: dart {i} of {total}", { name: nameOf(m, slot), i: Math.min(s.entered.length + 1, memoryTotal(m)), total: memoryTotal(m) }),
        hint: revealing ? (s.tied && s.turn === 0 ? T("A tie! A new sequence is shown.") : T("Press Hide when you are ready.")) : T("Throw the numbers in the same order. Only the number counts."),
        active: slot,
        slots: [0, 1].map((i) => ({ score: s.results[i] === null ? 0 : s.results[i], text: s.results[i] === null ? T("waiting") : T("{n} of {total} correct", { n: s.results[i], total: memoryTotal(m) }) })),
        widgets: [{ type: "sequence", items: s.seq.map((n) => (shown ? n : null)), visible: shown, entered: s.entered.slice(), seconds }],
        input: revealing ? { dart: false, buttons: [{ id: "hide", label: T("Hide"), key: "R", enabled: true, primary: true }] } : { dart: true },
      };
    },
  });

  // ------------------------------------------------------------------ 14 Around the Clock
  /** Around the Clock: three (param) consecutive numbers in clockwise board order, starting at a random number; first to finish wins. */
  const clockRules = {
    reached: (m, slot) => m.data.pos[slot] >= m.data.need[slot],
    rank: (m, slot) => [m.data.pos[slot] - m.data.need[slot], m.data.power[slot]],
  };

  M.register({
    ...COMMON, id: 14, key: "aroundTheClock", name: "Around the Clock", art: "aroundTheClock", difficulty: 1, duration: 90, weight: 9,
    summary: "Hit three numbers in a row around the board, clockwise.",
    rules: ["Both players start at the same random number.", "Hit it, then the next number clockwise on the board, and so on. Any ring counts.", "Complete the numbers first to win."],
    sounds: ["minigame_hit", "minigame_miss", "minigame_win"],
    params: {
      length: { type: "int", min: 2, max: 8, default: 3, label: "Numbers in a row" },
      maxThrows: LIMIT_PARAM(20),
    },
    /** Assist +1: one number fewer to complete (assist -1: one more). The sequence is the same for both, a shorter prefix for the helped player. */
    init(m) {
      const need = [0, 1].map((slot) => clamp(m.params.length - m.assist[slot], 1, 9));
      const start = M.randomNumber(m);
      const seq = Array.from({ length: Math.max(...need) }, (_, i) => M.boardStep(start, i));
      m.data = { seq, need, pos: [0, 0], power: [0, 0], last: null };
      raceInit(m);
    },
    /** One dart of m.active: the next number of its clock advances (any ring); the power counts the multipliers of the hits. */
    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      s.last = null;
      if (s.pos[slot] < s.need[slot] && d.n === s.seq[s.pos[slot]]) {
        s.last = { slot, n: d.n };
        s.pos[slot]++;
        s.power[slot] += d.mult;
      }
      race(m, clockRules);
    },
    /** The next number as target and the clock ring of the player on turn (found / next / still to come). */
    view(m) {
      const s = m.data;
      const slot = m.active;
      const shownSlot = slot === null ? 0 : slot;
      const pos = s.pos[shownSlot];
      const next = pos < s.need[shownSlot] ? s.seq[pos] : null;
      const items = s.seq.slice(0, s.need[shownSlot]).map((n, i) => ({ n, state: i < pos ? "found" : i === pos ? "hot" : "normal" }));
      return {
        prompt: next === null ? T("{name} throws", { name: nameOf(m, slot) }) : T("{name}: hit {n}", { name: nameOf(m, slot), n: next }),
        hint: T("Clockwise around the board. Any ring counts."),
        active: slot,
        slots: [0, 1].map((i) => raceSlot(m, i, s.pos[i], { text: T("{done} of {total}, {left} darts left", { done: s.pos[i], total: s.need[i], left: dartsLeft(m, i) }) })),
        widgets: [
          ...(next === null ? [] : [{ type: "target", label: T("Hit {n}!", { n: next }), n: next, m: "any", tone: "hot" }]),
          { type: "numbers", mode: "ring", items, center: T("{done} of {total}", { done: pos, total: s.need[shownSlot] }) },
        ],
        input: { dart: true },
      };
    },
  });

  // ------------------------------------------------------------------ 15 Double Trouble and 16 Triple Threat
  /**
   * Double Trouble / Triple Threat: alternate one dart; the first player to hit any double (triple) wins. A round is a dart of each
   * player: when the first of the round hits, the second still gets his dart; if both hit, the round is repeated. At the throw
   * limit the player with the best single dart (traditional score) wins. The inner bull counts as a double; there is no triple bull.
   */
  function makeHitDuel(kind) {
    const double = kind === "double";
    const qualifies = (d) => (double ? M.isDouble(d) : M.isTriple(d));
    const rules = {
      repeat: true,
      reached: (m, slot) => m.data.hit[slot],
      rank: (m, slot) => [m.data.best[slot]],
      newRound(m) {
        m.data.hit = [false, false];
      },
    };
    return {
      /** Assist is not applied: a single dart per turn has no natural adjustment (see docs/minigames/duels-b.md). */
      init(m) {
        m.data = { hit: [false, false], best: [0, 0] };
        raceInit(m);
      },
      /** One dart of m.active: a double (triple) is a hit; the best score of a player is the throw-limit fallback. */
      dart(m, d) {
        const s = m.data;
        const slot = m.active;
        s.best[slot] = Math.max(s.best[slot], d.score);
        if (qualifies(d)) s.hit[slot] = true;
        race(m, rules);
      },
      /** The target field (double or triple) and banners for the answering dart and a repeated round. */
      view(m) {
        const s = m.data;
        const slot = m.active;
        const answering = !m.done && s.inRound === 1 && s.hit[s.first];
        return {
          prompt: T(double ? "{name}: hit a double" : "{name}: hit a triple", { name: nameOf(m, slot) }),
          hint: T(double ? "Any double counts, the inner bull too." : "Any triple counts."),
          active: slot,
          slots: [0, 1].map((i) => raceSlot(m, i, s.best[i], { text: T("{left} darts left", { left: dartsLeft(m, i) }) })),
          widgets: [
            { type: "target", label: T(double ? "Hit a double!" : "Hit a triple!"), m: double ? "D" : "T", tone: "hot" },
            ...(answering ? [{ type: "banner", text: T("{name} hit! {other} gets one dart to answer", { name: m.names[s.first], other: m.names[1 - s.first] }), tone: "warn" }] : []),
            ...(s.tied && !m.done ? [{ type: "banner", text: T("Both hit: the round is repeated"), tone: "warn" }] : []),
          ],
          input: { dart: true },
        };
      },
    };
  }

  M.register({
    ...COMMON, ...makeHitDuel("double"), id: 15, key: "doubleTrouble", name: "Double Trouble", art: "doubleTrouble", difficulty: 1, duration: 45, weight: 12,
    summary: "Throw one dart each: the first to hit a double wins.",
    rules: ["Throw one dart each, taking turns.", "Hit any double to win. The inner bull is a double too.", "If you hit first, your opponent still gets his dart. Both hit: repeat."],
    sounds: ["minigame_hit", "minigame_miss", "minigame_win"],
    params: { maxThrows: { type: "int", min: 2, max: 60, default: 12, label: "Darts per player" } },
  });

  M.register({
    ...COMMON, ...makeHitDuel("triple"), id: 16, key: "tripleThreat", name: "Triple Threat", art: "tripleThreat", difficulty: 2, duration: 60, weight: 10,
    summary: "Throw one dart each: the first to hit a triple wins.",
    rules: ["Throw one dart each, taking turns.", "Hit any triple to win.", "If you hit first, your opponent still gets his dart. Both hit: repeat."],
    sounds: ["minigame_hit", "minigame_miss", "minigame_win"],
    params: { maxThrows: { type: "int", min: 2, max: 60, default: 20, label: "Darts per player" } },
  });

  // ------------------------------------------------------------------ 17 Three of a Kind
  /** The numbers of a visit: the hits of the target (fixed mode) or of the most frequent number (free mode). */
  function kindRank(darts, target) {
    const total = darts.reduce((sum, d) => sum + M.scoreOf(d), 0);
    const numbers = target ? [target] : [...new Set(darts.filter((d) => d.n > 0).map((d) => d.n))];
    let best = [0, 0];
    for (const n of numbers) {
      const hits = darts.filter((d) => d.n === n);
      const rank = [hits.length, hits.reduce((sum, d) => sum + (M.MULT[d.m] || 1), 0)];
      if (compareRank(rank, best) > 0) best = rank;
    }
    return [best[0], best[1], total];
  }

  M.register({
    ...COMMON, id: 17, key: "threeOfAKind", name: "Three of a Kind", art: "threeOfAKind", difficulty: 2, duration: 60, weight: 9,
    summary: "Hit the same number with all your darts.",
    rules: ["Each player throws three darts and tries to hit the same number.", "The most hits wins. Doubles and triples break a tie.", "Still equal: the higher total wins; a full tie is thrown again."],
    sounds: ["minigame_hit", "minigame_miss", "minigame_win"],
    params: {
      darts: { type: "int", min: 2, max: 5, default: 3, label: "Darts per player" },
      free: { type: "bool", default: true, label: "Any number (no fixed target)" },
      maxRounds: { type: "int", min: 1, max: 5, default: 3, label: "Rounds before a draw" },
    },
    /** Each player throws a visit; the starter alternates per round. Assist: +1 dart / -1 dart for that player (the only deliberate unequal case). */
    init(m) {
      m.data = { round: 0, first: 0, turn: 0, target: m.params.free ? null : M.randomNumber(m), cur: [[], []], ranks: [null, null], tied: false };
      m.active = 0;
    },
    /** One dart of a visit; the visit is ranked when its last dart is in, two ranks decide the round (a tie: new round, finally a draw). */
    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      s.tied = false;
      s.cur[slot].push({ n: d.n, m: d.m });
      if (s.cur[slot].length < clamp(m.params.darts + m.assist[slot], 1, 6)) return null;
      s.ranks[slot] = kindRank(s.cur[slot], s.target);
      if (s.turn === 0) {
        s.turn = 1;
        m.active = 1 - s.first;
        return null;
      }
      const verdict = compareRank(s.ranks[0], s.ranks[1]);
      const scores = { 0: s.ranks[0][0], 1: s.ranks[1][0] };
      if (verdict !== 0) return M.finish(m, { winners: [verdict > 0 ? 0 : 1], scores, note: s.ranks[0][0] !== s.ranks[1][0] ? T("Most matching hits wins") : T("Equal hits: multipliers and total decide") });
      if (s.round + 1 >= m.params.maxRounds) return M.finish(m, { draw: true, scores, note: T("Dead heat: nobody wins") });
      s.round++;
      s.first = 1 - s.first;
      s.turn = 0;
      s.cur = [[], []];
      s.ranks = [null, null];
      s.tied = true;
      if (s.target !== null) s.target = M.randomNumber(m);
      m.active = s.first;
      return null;
    },
    /** The shown target (fixed mode) and the darts of the current round of both players. */
    view(m) {
      const s = m.data;
      const slot = m.active;
      const fixed = s.target !== null;
      return {
        prompt: fixed ? T("{name}: hit {n} with every dart", { name: nameOf(m, slot), n: s.target }) : T("{name}: hit the same number with every dart", { name: nameOf(m, slot) }),
        hint: s.tied ? T("A full tie! The round is thrown again.") : T("The most hits wins. Doubles and triples break a tie."),
        active: slot,
        slots: [0, 1].map((i) => ({ score: s.ranks[i] ? s.ranks[i][0] : 0, text: s.ranks[i] ? T("{n} hits", { n: s.ranks[i][0] }) : T("{n} darts thrown", { n: s.cur[i].length }) })),
        widgets: [
          ...(fixed ? [{ type: "target", label: T("Hit {n}!", { n: s.target }), n: s.target, m: "any", tone: "hot" }] : []),
          { type: "darts", rows: [0, 1].map((i) => ({ slot: i, darts: s.cur[i].map((d) => ({ n: d.n, m: d.m, tone: fixed ? (d.n === s.target ? "good" : "bad") : undefined })) })) },
        ],
        input: { dart: true },
      };
    },
  });

  // ------------------------------------------------------------------ 18 Colour Battle
  /** The colour of the double and triple ring of a number (the board mapping of core.js). */
  const ringColour = (m, n) => M.RED_NUMBERS.includes(n) !== m.params.reverseColours ? "red" : "green";

  /** Colour Battle: each player owns a ring colour; the first to hit two doubles / triples (bull parts) of his colour wins. */
  const colourRules = {
    reached: (m, slot) => m.data.hits[slot] >= m.data.goal[slot],
    rank: (m, slot) => [m.data.hits[slot] - m.data.goal[slot], m.data.power[slot]],
  };

  M.register({
    ...COMMON, id: 18, key: "colourBattle", name: "Colour Battle", art: "colourBattle", difficulty: 2, duration: 90, weight: 9,
    summary: "Hit doubles and triples of your colour, red or green.",
    rules: ["One player is red, the other green (drawn at random).", "Your colour counts on doubles and triples. Bull: inner is red, outer is green.", "Hit two of your colour first to win."],
    sounds: ["minigame_hit", "minigame_miss", "minigame_win"],
    params: {
      hits: { type: "int", min: 1, max: 6, default: 2, label: "Hits needed" },
      maxThrows: LIMIT_PARAM(24),
      reverseColours: { type: "bool", default: false, label: "Reverse the double and triple ring colours" },
    },
    /** Assist +1: one hit fewer needed (assist -1: one more). */
    init(m) {
      const colour = M.randomInt(m, 2) ? ["red", "green"] : ["green", "red"];
      m.data = { colour, goal: [0, 1].map((slot) => clamp(m.params.hits - m.assist[slot], 1, 8)), hits: [0, 0], power: [0, 0], last: null };
      raceInit(m);
    },
    /** One dart of m.active: a double or triple of the player's colour is a hit (singles and the other colour do not count). */
    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      s.last = null;
      const colour = d.n === M.BULL ? d.colour : d.mult > 1 ? ringColour(m, d.n) : null;
      if (colour && colour === s.colour[slot]) {
        s.hits[slot]++;
        s.power[slot] += d.mult;
        s.last = { slot, n: d.n };
      }
      race(m, colourRules);
    },
    /** The ring with the numbers of the active colour hot (the bull part of that colour labelled) and the hits of both players. */
    view(m) {
      const s = m.data;
      const slot = m.active;
      const mine = slot === null ? null : s.colour[slot];
      const items = [...Array.from({ length: 20 }, (_, i) => i + 1), M.BULL].map((n) => {
        const colour = n === M.BULL ? (mine === "red" ? "red" : "green") : ringColour(m, n);
        const owner = s.colour.indexOf(n === M.BULL ? mine || "green" : colour);
        const item = { n, owner, state: colour === mine ? "hot" : "normal" };
        if (n === M.BULL) item.label = T(mine === "red" ? "Inner bull" : "Outer bull");
        return item;
      });
      return {
        prompt: mine === null ? T("Colour Battle") : T(mine === "red" ? "{name}: hit a red double or triple" : "{name}: hit a green double or triple", { name: nameOf(m, slot) }),
        hint: T("Single segments do not count. The bull: inner = red, outer = green."),
        active: slot,
        slots: [0, 1].map((i) => raceSlot(m, i, s.hits[i], { tag: T(s.colour[i] === "red" ? "Red" : "Green"), text: T("{hits} of {goal} hits, {left} darts left", { hits: s.hits[i], goal: s.goal[i], left: dartsLeft(m, i) }) })),
        widgets: [
          { type: "numbers", mode: "ring", items, center: T(mine === "red" ? "Red" : "Green") },
          ...(s.last ? [{ type: "banner", text: T("{name} hit his colour!", { name: m.names[s.last.slot] }), tone: "good" }] : []),
        ],
        input: { dart: true },
      };
    },
  });

  // ------------------------------------------------------------------ 19 The Wall
  /** The Wall: both players throw at the same shown number per pair; a hit breaks 1 / 2 / 3 bricks of the opponent's wall. */
  const wallRules = {
    reached: (m, slot) => m.data.bricks[1 - slot] <= 0,
    rank: (m, slot) => [m.data.bricks[slot] - m.data.bricks[1 - slot], m.data.dealt[slot]],
    newRound(m) {
      m.data.target = M.randomNumber(m);
    },
  };

  M.register({
    ...COMMON, id: 19, key: "theWall", name: "The Wall", art: "theWall", difficulty: 1, duration: 90, weight: 10,
    summary: "Break the opponent's wall by hitting the shown number.",
    rules: ["Each player has five bricks. A number is shown for every pair of darts.", "A single breaks 1 brick of your opponent, a double 2, a triple 3.", "Break the whole wall first to win."],
    sounds: ["minigame_brick", "minigame_miss", "minigame_win"],
    params: {
      bricks: { type: "int", min: 2, max: 12, default: 5, label: "Bricks per wall" },
      maxThrows: LIMIT_PARAM(24),
    },
    /** Assist +1: one more brick in the wall of that player (assist -1: one fewer, at least one). */
    init(m) {
      const bricks = [0, 1].map((slot) => clamp(m.params.bricks + m.assist[slot], 1, 14));
      m.data = { bricks, max: bricks.slice(), dealt: [0, 0], target: 0, last: null };
      raceInit(m);
      wallRules.newRound(m);
    },
    /** One dart of m.active: a hit on the shown number breaks 1 / 2 / 3 bricks of the opponent's wall. */
    dart(m, d) {
      const s = m.data;
      const slot = m.active;
      const opp = 1 - slot;
      s.last = null;
      if (d.n === s.target) {
        const broken = Math.min(d.mult, s.bricks[opp]);
        s.bricks[opp] -= broken;
        s.dealt[slot] += d.mult;
        s.last = { slot, broken: d.mult };
        M.note(m, "bricks", { slot, broken: d.mult });
      }
      race(m, wallRules);
    },
    /** The shown target and both walls. */
    view(m) {
      const s = m.data;
      const slot = m.active;
      return {
        prompt: T("{name}: hit {n}", { name: nameOf(m, slot), n: s.target }),
        hint: T("Single breaks 1 brick, double 2, triple 3."),
        active: slot,
        slots: [0, 1].map((i) => raceSlot(m, i, s.dealt[i], { bricks: s.bricks[i], text: T("{bricks} bricks, {left} darts left", { bricks: s.bricks[i], left: dartsLeft(m, i) }) })),
        widgets: [
          { type: "target", label: T("Hit {n}!", { n: s.target }), n: s.target, m: "any", tone: "hot" },
          { type: "bricks", walls: [0, 1].map((i) => ({ slot: i, bricks: s.bricks[i], max: s.max[i] })) },
          ...(s.last ? [{ type: "banner", text: T("{name} broke {n} bricks", { name: m.names[s.last.slot], n: s.last.broken }), tone: "good" }] : []),
        ],
        input: { dart: true },
      };
    },
  });

  // ------------------------------------------------------------------ 20 Take It or Leave It
  /** The challenge descriptions: {kind: "number" | "double" | "triple" | "min", n?, score?}. */
  function challengeText(ch) {
    if (ch.kind === "number") return T("Hit {n}", { n: ch.n });
    if (ch.kind === "double") return ch.n ? T("Hit double {n}", { n: ch.n }) : T("Hit any double");
    if (ch.kind === "triple") return ch.n ? T("Hit triple {n}", { n: ch.n }) : T("Hit any triple");
    return T("Score at least {score}", { score: ch.score });
  }

  /** Does one dart fulfil the challenge? */
  function challengeMet(ch, d) {
    if (ch.kind === "number") return d.n === ch.n;
    if (ch.kind === "double") return d.n > 0 && d.mult === 2 && (!ch.n || d.n === ch.n);
    if (ch.kind === "triple") return d.n > 0 && d.mult === 3 && (!ch.n || d.n === ch.n);
    return d.score >= ch.score;
  }

  /** The challenge kinds per difficulty level; the level rises every two challenges (when `escalate`), else it stays at level 1. */
  const CHALLENGES = [
    [{ kind: "number" }, { kind: "min", score: 20 }],
    [{ kind: "min", score: 30 }, { kind: "double" }],
    [{ kind: "double", n: true }, { kind: "triple" }],
    [{ kind: "triple", n: true }, { kind: "min", score: 45 }],
  ];

  /** Draw challenge number `index` (0-based) from the state's random counter. */
  function drawChallenge(m, index) {
    const level = m.params.escalate ? Math.min(3, Math.floor(index / 2)) : 1;
    const base = M.pick(m, CHALLENGES[level]);
    const ch = { kind: base.kind };
    if (base.score) ch.score = base.score;
    if (base.kind === "number" || base.n) ch.n = M.randomNumber(m);
    return ch;
  }

  M.register({
    ...COMMON, id: 20, key: "takeItOrLeaveIt", name: "Take It or Leave It", art: "takeItOrLeaveIt", difficulty: 2, duration: 60, weight: 9,
    summary: "Accept the challenge or pass it on. Failing loses.",
    rules: ["A challenge is dealt: accept it and throw, or pass it to your opponent.", "Each player may pass twice. After that you must throw.", "Whoever fails a challenge loses. The challenges get harder."],
    sounds: ["minigame_challenge", "minigame_pass", "minigame_hit", "minigame_win"],
    params: {
      passes: { type: "int", min: 0, max: 5, default: 2, label: "Passes per player" },
      maxChallenges: { type: "int", min: 2, max: 40, default: 10, label: "Challenges before a draw" },
      escalate: { type: "bool", default: true, label: "Challenges get harder" },
    },
    /** Assist +1: one more pass (assist -1: one fewer). A random player gets the first challenge. */
    init(m) {
      m.data = { idx: 0, ch: drawChallenge(m, 0), phase: "decide", passes: [0, 1].map((i) => Math.max(0, m.params.passes + m.assist[i])), fulfilled: [0, 0], event: null };
      m.active = M.randomInt(m, 2);
    },
    /** "pass" (key 0 / M) gives the challenge to the opponent, "accept" (OK / R) starts the throw. Only valid in the decision step. */
    action(m, name) {
      const s = m.data;
      if (s.phase !== "decide") return { ok: false, reason: "no-decision" };
      const slot = m.active;
      if (name === "accept") {
        s.phase = "throw";
        s.event = null;
        return { ok: true };
      }
      if (name !== "pass" || s.passes[slot] <= 0) return { ok: false, reason: "no-pass" };
      s.passes[slot]--;
      s.event = { type: "pass", slot };
      M.note(m, "pass", { slot });
      m.active = 1 - slot;
      return { ok: true };
    },
    /** The single dart of an accepted challenge: fulfilled hands the next challenge to the opponent, failed loses the game. */
    dart(m, d) {
      const s = m.data;
      if (s.phase !== "throw") return { ok: false, reason: "decision-pending" };
      const slot = m.active;
      if (!challengeMet(s.ch, d)) return M.finish(m, { winners: [1 - slot], scores: { 0: s.fulfilled[0], 1: s.fulfilled[1] }, note: T("{name} failed the challenge", { name: m.names[slot] }) });
      s.fulfilled[slot]++;
      s.event = { type: "done", slot };
      if (s.idx + 1 >= m.params.maxChallenges) {
        const verdict = compareRank([s.fulfilled[0]], [s.fulfilled[1]]);
        const scores = { 0: s.fulfilled[0], 1: s.fulfilled[1] };
        return verdict === 0 ? M.finish(m, { draw: true, scores, note: T("All challenges done: dead heat") }) : M.finish(m, { winners: [verdict > 0 ? 0 : 1], scores, note: T("All challenges done: the most fulfilled wins") });
      }
      s.idx++;
      s.ch = drawChallenge(m, s.idx);
      s.phase = "decide";
      m.active = 1 - slot;
      return null;
    },
    /** The challenge as target widget; the decision step offers Pass (key M) and Accept (key R), the throw step a dart. */
    view(m) {
      const s = m.data;
      const slot = m.active;
      const deciding = s.phase === "decide";
      const left = slot === null ? 0 : s.passes[slot];
      const ch = s.ch;
      const event = s.event && !m.done
        ? [{ type: "banner", text: s.event.type === "pass" ? T("{name} passed the challenge", { name: m.names[s.event.slot] }) : T("{name} did it!", { name: m.names[s.event.slot] }), tone: s.event.type === "pass" ? "warn" : "good" }]
        : [];
      const target = { type: "target", label: challengeText(ch), m: ch.kind === "double" ? "D" : ch.kind === "triple" ? "T" : "any", tone: "hot" };
      if (ch.n) target.n = ch.n;
      return {
        prompt: deciding ? T("{name}: take it or leave it?", { name: nameOf(m, slot) }) : T("{name} throws", { name: nameOf(m, slot) }),
        hint: deciding ? (left > 0 ? T("Pass it on or accept and throw. Passes left: {n}", { n: left }) : T("No passes left: you have to accept.")) : T("One dart. Fail and you lose."),
        active: slot,
        slots: [0, 1].map((i) => ({ score: s.fulfilled[i], text: T("{n} passes left", { n: s.passes[i] }) })),
        widgets: [target, ...event],
        input: deciding
          ? { dart: false, buttons: [{ id: "pass", label: T("Pass"), key: "M", enabled: left > 0 }, { id: "accept", label: T("Accept"), key: "R", enabled: true, primary: true }] }
          : { dart: true },
      };
    },
  });
})(typeof window !== "undefined" ? window : globalThis);
