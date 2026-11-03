// Connect Four Darts: the rules as pure functions on a plain (JSON) state, without any DOM, so they can be tested in node
// (tests/js/connect_four_test.js) and the state can be saved, undone and restored like the rest of the game.
//
// A field is {n: 1..20, m: "S" | "D" | "T"}. A dart is {n: 0..25, m: "S" | "D" | "T"} (0 = miss, 25 = bull).
// The keypad is the only input: a dart is entered like in every other game. If it fits several free fields the leg is in the
// mode FIELD_SELECTION: the NEXT key press is the number of the field (1 = first in row-major order), not another dart.
//
// What a dart claims (matching, in this order - the first rule that finds a free field wins):
//   1. a free field with exactly the same number and multiplier (D20 hits a D20 field),
//   2. a free single field (S20) when "multipliers count as singles" is on and the dart was a double or a triple.
// A single never claims a double or a triple field. Fields that are already owned never match.
(function (root) {
  "use strict";

  const MODE = { THROW: "THROW_ENTRY", SELECT: "FIELD_SELECTION", COMPLETE: "LEG_COMPLETE" };
  const DARTS_PER_VISIT = 3;
  const LIMITS = { min: 4, max: 8 };
  const DEFAULT_CONFIG = { rows: 4, columns: 5, singles: true, doubles: false, triples: false, multipliersCountAsSingles: true };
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
    };
    if (!config.singles && !config.doubles && !config.triples) config.singles = true;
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

  // "20" when the matrix has only singles, otherwise S20 / D20 / T20
  function fieldLabel(cell, config) {
    const c = normalizeConfig(config);
    return cell.m === "S" && kinds(c).length === 1 ? String(cell.n) : `${cell.m}${cell.n}`;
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
      pending: null, // {n, m, text, candidates: [cell indices], seq} while the mode is FIELD_SELECTION
      seq: 0, // counts the field selections: an answer for an old selection is refused
      winner: null,
      winLine: [],
      draw: false,
      darts: Array(playerCount).fill(0), // darts used up in this leg (a field selection is no dart)
      claims: Array(playerCount).fill(0), // fields claimed in this leg
    };
  }

  // Free fields that a dart claims: indices in row-major order (the order of the numbers on the selection badges)
  function findCandidates(leg, config, n, m) {
    const c = normalizeConfig(config);
    const free = (cell, index) => leg.owners[index] === null && cell.n === n;
    const exact = [];
    const single = [];
    leg.cells.forEach((cell, index) => {
      if (!free(cell, index)) return;
      if (cell.m === m) exact.push(index);
      else if (cell.m === "S" && c.multipliersCountAsSingles && (m === "D" || m === "T")) single.push(index);
    });
    return exact.length ? exact : single;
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

  function claim(leg, playerCount, index, text) {
    const player = leg.current;
    leg.owners[index] = player;
    leg.claims[player] += 1;
    leg.pending = null;
    const line = winningLine(leg, index);
    if (line.length) {
      leg.winner = player;
      leg.winLine = line;
      leg.mode = MODE.COMPLETE;
    } else if (leg.owners.every((owner) => owner !== null)) {
      leg.draw = true;
      leg.mode = MODE.COMPLETE;
    } else {
      leg.mode = MODE.THROW;
    }
    consumeDart(leg, playerCount, { text, result: "claim", cell: index });
    return { ok: true, type: "claimed", player, index, text, complete: leg.winner !== null ? "win" : leg.draw ? "draw" : null };
  }

  // A dart from the keypad. Returns {ok: false, reason} when it is not accepted (nothing changes), otherwise what happened:
  // type "claimed" (one field), "none" (no free field: the dart is used up) or "select" (several: the mode is FIELD_SELECTION).
  function throwDart(leg, config, playerCount, n, m) {
    if (leg.mode === MODE.COMPLETE) return reject("leg-complete");
    if (leg.mode === MODE.SELECT) return reject("selecting");
    const validNumber = Number.isInteger(n) && ((n >= 0 && n <= 20) || n === 25);
    if (!validNumber || !MULTIPLIER_NAME[m] || (n === 25 && m === "T")) return reject("invalid-dart");
    const multiplier = n === 0 ? "S" : m;
    const text = dartText(n, multiplier);
    const candidates = n === 0 || n === 25 ? [] : findCandidates(leg, config, n, multiplier);
    if (candidates.length === 0) {
      consumeDart(leg, playerCount, { text, result: "none", cell: null });
      return { ok: true, type: "none", player: leg.current, text, complete: null };
    }
    if (candidates.length === 1) return claim(leg, playerCount, candidates[0], text);
    leg.seq += 1;
    leg.pending = { n, m: multiplier, text, candidates, seq: leg.seq };
    leg.mode = MODE.SELECT;
    return { ok: true, type: "select", player: leg.current, text, candidates, seq: leg.seq, complete: null };
  }

  // The answer of the keypad in FIELD_SELECTION: 1 = the first marked field. `seq` (optional) must be the one of the selection.
  function selectField(leg, config, playerCount, number, seq) {
    if (leg.mode !== MODE.SELECT || !leg.pending) return reject("not-selecting");
    if (seq !== undefined && seq !== null && seq !== leg.pending.seq) return reject("stale");
    if (!Number.isInteger(number) || number < 1 || number > leg.pending.candidates.length) return reject("invalid-number");
    return claim(leg, playerCount, leg.pending.candidates[number - 1], leg.pending.text);
  }

  // Back to the dart entry without using up a dart
  function cancelSelection(leg) {
    if (leg.mode !== MODE.SELECT) return reject("not-selecting");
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
    return leg.mode === MODE.SELECT && leg.pending ? leg.pending.candidates.map((_, i) => i + 1) : [];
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
    winningLine,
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
