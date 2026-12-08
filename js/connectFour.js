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

// Connect Four Darts: the rules as pure functions on a plain (JSON) state, without any DOM, so they can be tested in node
// (tests/js/connect_four_test.js) and the state can be saved, undone and restored like the rest of the game.
//
// A field is {n: 1..20, m: "S" | "D" | "T"}. A dart is {n: 0..25, m: "S" | "D" | "T"} (0 = miss, 25 = bull).
// The keypad is the only input: a dart is entered like in every other game. If it fits several free fields the leg is in the
// mode FIELD_SELECTION: the NEXT key press is the number of the field (1 = first in row-major order), not another dart.
//
// What a dart claims (matching, in this order - the first rule that finds a free field wins):
//   1. a free field with exactly the same number and multiplier (D20 hits a D20 field),
//   2. a free single field (20) when "multipliers count as singles" is on and the dart was a double or a triple.
// A single never claims a double or a triple field. Fields that are already owned never match.
//
// "Strike several" (config.multiStrike) replaces rule 2 for a double or a triple that finds no exact field:
//   - a double claims up to two free single fields of its number,
//   - a triple claims one free double field (if the matrix has doubles) plus one single, or up to three singles when there is no
//     free double field. With triples on the matrix a triple adds nothing: it claims a single like rule 2.
// If more fields are free than the dart may claim, the player chooses them one after the other (FIELD_SELECTION).
// The matrix has the bull as a target too: 25 (single) and D25 (there is no T25).
(function (root) {
  "use strict";

  const MODE = { THROW: "THROW_ENTRY", SELECT: "FIELD_SELECTION", COMPLETE: "LEG_COMPLETE" };
  const DARTS_PER_VISIT = 3;
  const LIMITS = { min: 4, max: 8 };
  const DEFAULT_CONFIG = { rows: 4, columns: 5, singles: true, doubles: false, triples: false, multipliersCountAsSingles: true, multiStrike: false };
  const BULL = 25;
  const MULTIPLIER_NAME = { S: "single", D: "double", T: "triple" };

  // ---------------------------------------------------------------- configuration
  const clampInt = (value, fallback) => {
    const n = Math.round(Number(value));
    return Number.isFinite(n) ? Math.min(LIMITS.max, Math.max(LIMITS.min, n)) : fallback;
  };
  const flag = (value, fallback) => (value === undefined || value === null ? fallback : value === true || value === 1 || value === "1" || value === "true");

  // A usable configuration from anything (settings of the server, an old save): sizes 4-8, at least one kind of target
  function normalizeConfig(input) {
    const c = input && typeof input === "object" ? input : {};
    const config = {
      rows: clampInt(c.rows, DEFAULT_CONFIG.rows),
      columns: clampInt(c.columns, DEFAULT_CONFIG.columns),
      singles: flag(c.singles, DEFAULT_CONFIG.singles),
      doubles: flag(c.doubles, DEFAULT_CONFIG.doubles),
      triples: flag(c.triples, DEFAULT_CONFIG.triples),
      multipliersCountAsSingles: flag(c.multipliersCountAsSingles, DEFAULT_CONFIG.multipliersCountAsSingles),
      multiStrike: flag(c.multiStrike, DEFAULT_CONFIG.multiStrike),
    };
    if (!config.singles && !config.doubles && !config.triples) config.singles = true;
    if (config.multiStrike) config.multipliersCountAsSingles = true; // striking several singles includes hitting one
    return config;
  }

  const kinds = (config) => ["S", "D", "T"].filter((m) => (m === "S" ? config.singles : m === "D" ? config.doubles : config.triples));

  // ---------------------------------------------------------------- the matrix
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Random fields that are distributed reasonably evenly: no target is used more than ceil(cells / targets) + 1 times, so a field
  // is never flooded with the same number, but duplicates (the reason for the field selection) are still common.
  function generateCells(config, rng = Math.random) {
    const c = normalizeConfig(config);
    const total = c.rows * c.columns;
    const pool = [];
    kinds(c).forEach((m) => {
      for (let n = 1; n <= 20; n++) pool.push({ n, m });
      if (m !== "T") pool.push({ n: BULL, m });
    });
    const cap = Math.ceil(total / pool.length) + 1;
    const used = new Map();
    const cells = [];
    while (cells.length < total) {
      const target = pool[Math.floor(rng() * pool.length) % pool.length];
      const key = `${target.m}${target.n}`;
      if ((used.get(key) || 0) >= cap) continue;
      used.set(key, (used.get(key) || 0) + 1);
      cells.push({ n: target.n, m: target.m });
    }
    return cells;
  }

  // Singles are plain numbers (20), doubles and triples keep their letter (D20 / T20)
  function fieldLabel(cell) {
    return cell.m === "S" ? String(cell.n) : `${cell.m}${cell.n}`;
  }

  // The text of a dart as the other games show it: 20, D20, T20, 25, D25, 0
  function dartText(n, m) {
    return n === 0 ? "0" : m === "D" ? `D${n}` : m === "T" ? `T${n}` : String(n);
  }

  // ---------------------------------------------------------------- a leg
  function newLeg(config, playerCount, starter = 0, rng = Math.random) {
    const c = normalizeConfig(config);
    const cells = generateCells(c, rng);
    return {
      rows: c.rows,
      columns: c.columns,
      cells,
      owners: cells.map(() => null),
      mode: MODE.THROW,
      starter: starter % playerCount,
      current: starter % playerCount,
      dart: 0, // darts of the visit that are used up (0-2)
      visit: [], // the darts of the visit of the player on turn: {text, result: "claim" | "none", cell}
      lastVisit: null, // the visit of the player who threw before: {player, darts}
      pending: null, // the dart being resolved: {n, m, text, candidates: [cell indices], numbers, seq, plan, claimed}
      seq: 0, // counts the field selections: an answer for an old selection is refused
      winner: null,
      winLine: [],
      draw: false,
      darts: Array(playerCount).fill(0), // darts used up in this leg (a field selection is no dart)
      claims: Array(playerCount).fill(0), // fields claimed in this leg
    };
  }

  // Free fields of a number and multiplier, in row-major order (the order of the numbers on the selection badges)
  function freeFields(leg, n, m) {
    const found = [];
    leg.cells.forEach((cell, index) => {
      if (leg.owners[index] === null && cell.n === n && cell.m === m) found.push(index);
    });
    return found;
  }

  // Free fields that a dart claims when it claims ONE field: the exact ones, otherwise the singles (rule 2)
  function findCandidates(leg, config, n, m) {
    const c = normalizeConfig(config);
    const exact = freeFields(leg, n, m);
    if (exact.length || m === "S" || !c.multipliersCountAsSingles) return exact;
    return freeFields(leg, n, "S");
  }

  // The kinds of field a dart may claim, one entry per field: ["D"] = one double field, ["S", "S"] = up to two singles, [] = none
  function strikePlan(leg, config, n, m) {
    const c = normalizeConfig(config);
    if (n === 0) return [];
    if (freeFields(leg, n, m).length) return [m];
    if (m === "S") return [];
    if (c.multiStrike) {
      if (m === "D") return ["S", "S"];
      if (!c.triples) return freeFields(leg, n, "D").length ? ["D", "S"] : ["S", "S", "S"];
    }
    return c.multipliersCountAsSingles ? ["S"] : [];
  }

  // Cells of the run of at least four that includes `index` (all four directions); [] if there is none
  function winningLine(leg, index) {
    const owner = leg.owners[index];
    if (owner === null) return [];
    const { rows, columns } = leg;
    const row = Math.floor(index / columns);
    const col = index % columns;
    const line = new Set();
    [[0, 1], [1, 0], [1, 1], [1, -1]].forEach(([dr, dc]) => {
      const run = [index];
      for (const sign of [1, -1]) {
        let r = row + dr * sign;
        let c = col + dc * sign;
        while (r >= 0 && r < rows && c >= 0 && c < columns && leg.owners[r * columns + c] === owner) {
          run.push(r * columns + c);
          r += dr * sign;
          c += dc * sign;
        }
      }
      if (run.length >= 4) run.forEach((i) => line.add(i));
    });
    return [...line].sort((a, b) => a - b);
  }

  // Is any line of four cells (horizontal, vertical, both diagonals) still possible for somebody? A line is possible while the cells
  // that are taken belong to at most one player (an empty line is possible for everybody). Without such a line nobody can win any more.
  function hasPossibleLine(leg) {
    const { rows, columns } = leg;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < columns; col++) {
        for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
          const endRow = row + dr * 3;
          const endCol = col + dc * 3;
          if (endRow >= rows || endCol < 0 || endCol >= columns) continue;
          let owner = null;
          let possible = true;
          for (let k = 0; k < 4 && possible; k++) {
            const taken = leg.owners[(row + dr * k) * columns + col + dc * k];
            if (taken === null) continue;
            if (owner === null) owner = taken;
            else if (owner !== taken) possible = false;
          }
          if (possible) return true;
        }
      }
    }
    return false;
  }

  const reject = (reason) => ({ ok: false, reason });

  // One dart is used up: next dart, next player after the third, or nothing when the leg is over
  function consumeDart(leg, playerCount, entry) {
    leg.darts[leg.current] += 1;
    leg.visit.push(entry);
    if (leg.mode === MODE.COMPLETE) return;
    leg.dart += 1;
    if (leg.dart >= DARTS_PER_VISIT) {
      leg.lastVisit = { player: leg.current, darts: leg.visit };
      leg.visit = [];
      leg.dart = 0;
      leg.current = (leg.current + 1) % playerCount;
    }
  }

  // The field is the player's; may end the leg: four in a row wins (first), otherwise the leg is a draw as soon as no line of four
  // is possible any more (that includes a full matrix)
  function setOwner(leg, index) {
    const player = leg.current;
    leg.owners[index] = player;
    leg.claims[player] += 1;
    const line = winningLine(leg, index);
    if (line.length) {
      leg.winner = player;
      leg.winLine = line;
      leg.mode = MODE.COMPLETE;
    } else if (leg.owners.every((owner) => owner !== null) || !hasPossibleLine(leg)) {
      leg.draw = true;
      leg.mode = MODE.COMPLETE;
    }
  }

  // Claims the fields of the dart in the order of its plan (leg.pending.plan). Stops when the player has to choose between more
  // free fields than the dart may claim (type "select") and when the leg is over; otherwise the dart is used up.
  function resolveDart(leg, playerCount) {
    const pending = leg.pending;
    const player = leg.current;
    // a field chosen in a selection may already have ended the leg (setOwner)
    if (leg.mode !== MODE.COMPLETE) leg.mode = MODE.THROW;
    while (pending.plan.length && leg.mode !== MODE.COMPLETE) {
      const kind = pending.plan[0];
      const slots = pending.plan.filter((k) => k === kind).length;
      const free = freeFields(leg, pending.n, kind);
      if (free.length > slots) {
        leg.seq += 1;
        const previous = new Map(pending.candidates.map((cell, i) => [cell, pending.numbers?.[i] ?? i + 1]));
        pending.numbers = free.map((cell, i) => previous.get(cell) ?? i + 1);
        pending.candidates = free;
        pending.seq = leg.seq;
        leg.mode = MODE.SELECT;
        return { ok: true, type: "select", player, text: pending.text, candidates: free, seq: leg.seq, complete: null };
      }
      // no choice: every free field of this kind is claimed
      for (const index of free) {
        setOwner(leg, index);
        pending.claimed.push(index);
        if (leg.mode === MODE.COMPLETE) break;
      }
      pending.plan = pending.plan.filter((k) => k !== kind);
    }
    const claimed = pending.claimed;
    leg.pending = null;
    consumeDart(leg, playerCount, { text: pending.text, result: claimed.length ? "claim" : "none", cell: claimed.length ? claimed[0] : null, cells: claimed });
    const complete = leg.winner !== null ? "win" : leg.draw ? "draw" : null;
    if (!claimed.length) return { ok: true, type: "none", player, text: pending.text, complete };
    return { ok: true, type: "claimed", player, index: claimed[0], indexes: claimed, count: claimed.length, text: pending.text, complete };
  }

  // A dart from the keypad. Returns {ok: false, reason} when it is not accepted (nothing changes), otherwise what happened:
  // type "claimed" (one or more fields), "none" (no free field: the dart is used up) or "select" (several: the mode is FIELD_SELECTION).
  function throwDart(leg, config, playerCount, n, m) {
    if (leg.mode === MODE.COMPLETE) return reject("leg-complete");
    if (leg.mode === MODE.SELECT) return reject("selecting");
    const validNumber = Number.isInteger(n) && ((n >= 0 && n <= 20) || n === BULL);
    if (!validNumber || !MULTIPLIER_NAME[m] || (n === BULL && m === "T")) return reject("invalid-dart");
    const multiplier = n === 0 ? "S" : m;
    leg.pending = { n, m: multiplier, text: dartText(n, multiplier), candidates: [], seq: leg.seq, plan: strikePlan(leg, config, n, multiplier), claimed: [] };
    return resolveDart(leg, playerCount);
  }

  // The answer of the keypad in FIELD_SELECTION: 1 = the first marked field. `seq` (optional) must be the one of the selection.
  function selectField(leg, config, playerCount, number, seq) {
    if (leg.mode !== MODE.SELECT || !leg.pending) return reject("not-selecting");
    if (seq !== undefined && seq !== null && seq !== leg.pending.seq) return reject("stale");
    const choice = selectionKeys(leg).indexOf(number);
    if (choice < 0) return reject("invalid-number");
    const pending = leg.pending;
    const index = pending.candidates[choice];
    // a selection saved before "strike several" existed has no plan: it was one field
    pending.claimed = pending.claimed || [];
    pending.plan = pending.plan || [leg.cells[index].m];
    setOwner(leg, index);
    pending.claimed.push(index);
    pending.plan.shift();
    return resolveDart(leg, playerCount);
  }

  // Back to the dart entry without using up a dart: fields that the dart already claimed are free again
  function cancelSelection(leg) {
    if (leg.mode !== MODE.SELECT) return reject("not-selecting");
    ((leg.pending && leg.pending.claimed) || []).forEach((index) => {
      leg.owners[index] = null;
      leg.claims[leg.current] -= 1;
    });
    leg.pending = null;
    leg.mode = MODE.THROW;
    return { ok: true, type: "cancelled" };
  }
  // ---------------------------------------------------------------- match
  // Legs (or sets) that have to be won: "First to N" = N, "Best of N" = more than half of N
  const winsNeeded = (format, count) => (format === "Best of" ? Math.ceil(Number(count) / 2) : Number(count));
  const nextStarter = (starter, playerCount) => (starter + 1) % playerCount;

  // How the four were connected, for the result: {direction, text}
  function describeLine(leg) {
    if (!leg.winLine || leg.winLine.length < 4) return null;
    const cols = leg.columns;
    const a = leg.winLine[0];
    const b = leg.winLine[1];
    const step = b - a;
    const direction = step === 1 ? "horizontal" : step === cols ? "vertical" : step === cols + 1 ? "diagonal down-right" : "diagonal down-left";
    return { direction, length: leg.winLine.length, text: `${leg.winLine.length} ${direction}` };
  }

  // The keys of the keypad that are valid right now (for the keypad displays): numbers 1-20 as selection numbers in FIELD_SELECTION
  function selectionKeys(leg) {
    if (leg.mode !== MODE.SELECT || !leg.pending) return [];
    const { candidates, numbers } = leg.pending;
    return candidates.map((_, i) => Number.isInteger(numbers?.[i]) ? numbers[i] : i + 1);
  }

  const api = {
    MODE,
    DARTS_PER_VISIT,
    LIMITS,
    DEFAULT_CONFIG,
    normalizeConfig,
    mulberry32,
    generateCells,
    fieldLabel,
    dartText,
    newLeg,
    findCandidates,
    strikePlan,
    winningLine,
    hasPossibleLine,
    throwDart,
    selectField,
    cancelSelection,
    winsNeeded,
    nextStarter,
    describeLine,
    selectionKeys,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ConnectFour = api;
})(typeof window !== "undefined" ? window : globalThis);
