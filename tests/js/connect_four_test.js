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

// Tests of js/connectFour.js (the rules of Connect Four Darts). No framework, no dependencies; run with node (the dev stack has none, use docker):
//   docker run --rm -v "${PWD}:/app" -w /app node:20-alpine node tests/js/connect_four_test.js
"use strict";

const assert = require("assert");
const C = require("../../js/connectFour.js");

let checks = 0;
const check = (condition, message) => {
  checks++;
  assert.ok(condition, message);
};
const equal = (actual, expected, message) => {
  checks++;
  assert.deepStrictEqual(actual, expected, message);
};

// A leg with fixed fields. rows x columns, `numbers` in row-major order, all singles unless a cell is given as "D20" / "T19"
function legWith(rows, columns, labels, config = {}, players = 2, starter = 0) {
  const cfg = C.normalizeConfig({ rows, columns, ...config });
  const leg = C.newLeg(cfg, players, starter, C.mulberry32(1));
  assert.strictEqual(labels.length, rows * columns);
  leg.cells = labels.map((l) => {
    const m = /^[DT]/.test(String(l)) ? String(l)[0] : "S";
    return { n: Number(String(l).replace(/^[DT]/, "")), m };
  });
  return { leg, cfg };
}
// 20 different numbers for 4 x 5 (every dart claims exactly one field)
const ONE_EACH = Array.from({ length: 20 }, (_, i) => i + 1);
const throwN = (leg, cfg, n, m = "S", players = 2) => C.throwDart(leg, cfg, players, n, m);
const own = (leg, indices, player) => indices.forEach((i) => (leg.owners[i] = player));

// ---- configuration
{
  equal(C.normalizeConfig(), { rows: 4, columns: 5, singles: true, doubles: false, triples: false, multipliersCountAsSingles: true, multiStrike: false }, "defaults: 4 x 5, singles");
  equal(C.normalizeConfig({ rows: 3, columns: 9 }).rows, 4, "rows are at least 4");
  equal(C.normalizeConfig({ rows: 3, columns: 9 }).columns, 8, "columns are at most 8");
  equal(C.normalizeConfig({ rows: "6", columns: "7" }).columns, 7, "numbers as text");
  const none = C.normalizeConfig({ singles: false, doubles: false, triples: false });
  check(none.singles, "at least one kind of target stays on");
  equal(C.normalizeConfig({ singles: false, doubles: true }).singles, false, "doubles only is allowed");
  equal(C.normalizeConfig({ multipliersCountAsSingles: "0" }).multipliersCountAsSingles, false, "text flags");
  equal(C.normalizeConfig({ rows: "x", columns: null }).rows, 4, "garbage falls back to the default");
  const strike = C.normalizeConfig({ multiStrike: true, multipliersCountAsSingles: false });
  equal([strike.multiStrike, strike.multipliersCountAsSingles], [true, true], "strike several includes counting as singles");
}

// ---- matrix generation, all sizes and kinds
{
  for (let rows = 4; rows <= 8; rows++) {
    for (let columns = 4; columns <= 8; columns++) {
      for (const kind of [{ singles: true }, { singles: false, doubles: true }, { singles: false, triples: true }, { singles: true, doubles: true, triples: true }]) {
        const config = C.normalizeConfig({ rows, columns, ...kind });
        const cells = C.generateCells(config, C.mulberry32(rows * 100 + columns));
        equal(cells.length, rows * columns, `${rows}x${columns} has ${rows * columns} fields`);
        check(cells.every((c) => ((c.n >= 1 && c.n <= 20) || (c.n === 25 && c.m !== "T")) && ["S", "D", "T"].includes(c.m)), "valid fields (the bull has no triple)");
        check(cells.every((c) => (c.m === "S" ? config.singles : c.m === "D" ? config.doubles : config.triples)), "only the chosen kinds");
        const counts = {};
        cells.forEach((c) => (counts[c.m + c.n] = (counts[c.m + c.n] || 0) + 1));
        const pool = 21 * (Number(config.singles) + Number(config.doubles)) + 20 * Number(config.triples);
        const cap = Math.ceil((rows * columns) / pool) + 1;
        check(Math.max(...Object.values(counts)) <= cap, "no target is used too often");
      }
    }
  }
  // duplicates exist in the default matrix (otherwise the field selection would never happen) - over many matrices
  let duplicates = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const cells = C.generateCells({}, C.mulberry32(seed));
    if (new Set(cells.map((c) => c.n)).size < cells.length) duplicates++;
  }
  check(duplicates > 150, "the default matrix usually has duplicates");
  equal(C.generateCells({}, C.mulberry32(5)), C.generateCells({}, C.mulberry32(5)), "the same seed gives the same matrix");
  // the bull is a target: it shows up in the matrices (and as a double, never as a triple)
  let bulls = 0;
  let doubleBulls = 0;
  for (let seed = 1; seed <= 300; seed++) {
    C.generateCells({ singles: true }, C.mulberry32(seed)).forEach((c) => c.n === 25 && bulls++);
    C.generateCells({ singles: false, doubles: true }, C.mulberry32(seed)).forEach((c) => c.n === 25 && doubleBulls++);
    check(!C.generateCells({ singles: true, triples: true }, C.mulberry32(seed)).some((c) => c.n === 25 && c.m === "T"), "no T25");
  }
  check(bulls > 100 && doubleBulls > 100, "the bull appears regularly");
  equal(C.fieldLabel({ n: 25, m: "S" }), "25", "bull label");
  equal(C.fieldLabel({ n: 25, m: "D" }), "D25", "double bull label");
  equal(C.fieldLabel({ n: 20, m: "S" }), "20", "singles are plain numbers");
  equal(C.fieldLabel({ n: 20, m: "D" }), "D20", "doubles keep the D");
  equal(C.fieldLabel({ n: 19, m: "T" }), "T19", "triples keep the T");
  equal(C.dartText(20, "D"), "D20", "dart text");
  equal(C.dartText(25, "S"), "25", "bull text");
  equal(C.dartText(0, "S"), "0", "miss text");
}

// ---- winning lines
{
  // 5 x 5 so that every direction fits
  const win = (indices, expectedDirection) => {
    const { leg } = legWith(5, 5, Array.from({ length: 25 }, (_, i) => (i % 20) + 1));
    own(leg, indices, 0);
    const line = C.winningLine(leg, indices[indices.length - 1]);
    equal(line, [...indices].sort((a, b) => a - b), `${expectedDirection}: the line`);
    return leg;
  };
  win([5, 6, 7, 8], "horizontal");
  win([1, 6, 11, 16], "vertical");
  const down = win([0, 6, 12, 18], "diagonal down-right");
  equal(C.describeLine({ ...down, winLine: [0, 6, 12, 18], columns: 5 }).direction, "diagonal down-right", "described");
  win([3, 7, 11, 15], "diagonal down-left (top right to bottom left)");
  win([20, 16, 12, 8], "diagonal up-right (bottom left to top right)");
  {
    const { leg } = legWith(5, 5, Array.from({ length: 25 }, (_, i) => (i % 20) + 1));
    own(leg, [5, 6, 7], 0);
    equal(C.winningLine(leg, 7), [], "three in a row are no win");
    own(leg, [1, 6, 11], 0);
    equal(C.winningLine(leg, 11), [], "three in a column are no win");
    own(leg, [8], 1);
    own(leg, [9], 0);
    equal(C.winningLine(leg, 9), [], "an opponent field breaks the line");
    own(leg, [5, 6, 7, 8, 9], 0);
    equal(C.winningLine(leg, 9).length, 5, "a run of five shows all five");
    equal(C.winningLine(leg, 12), [], "an empty field has no line");
  }
  {
    // lines do not wrap around the edge: the last two of a row and the first two of the next row
    const { leg } = legWith(4, 5, ONE_EACH);
    own(leg, [3, 4, 5, 6], 0);
    equal(C.winningLine(leg, 6), [], "no wrap around the edge");
    own(leg, [4, 8, 12, 16], 1);
    equal(C.winningLine(leg, 16), [4, 8, 12, 16], "a column of 4 rows (4 x 5 is possible)");
  }
}

// ---- dart entry: claim, none, selection
{
  // one matching field is claimed at once, without further input
  const { leg, cfg } = legWith(4, 5, ONE_EACH);
  const r = throwN(leg, cfg, 7);
  equal([r.ok, r.type, r.index], [true, "claimed", 6], "one match: claimed");
  equal(leg.owners[6], 0, "owned by the player on turn");
  equal([leg.mode, leg.dart, leg.current], ["THROW_ENTRY", 1, 0], "the dart is used up, the same player goes on");
  equal(leg.darts, [1, 0], "dart counted");
  // no free matching field: the dart is used up, the matrix does not change
  const owners = [...leg.owners];
  const none = throwN(leg, cfg, 7);
  equal([none.ok, none.type], [true, "none"], "the field is taken: no match");
  equal(leg.owners, owners, "nothing changes");
  equal([leg.dart, leg.darts[0]], [2, 2], "but the dart is used up");
  const miss = throwN(leg, cfg, 0);
  equal(miss.type, "none", "a miss");
  equal([leg.current, leg.dart, leg.visit.length], [1, 0, 0], "three darts: the next player");
  equal(leg.lastVisit.player, 0, "the last visit is remembered");
  equal(leg.lastVisit.darts.map((d) => d.text), ["7", "7", "0"], "texts of the darts");
  // no bull on this matrix: no field
  equal(throwN(leg, cfg, 25).type, "none", "bull: no field");
  equal(throwN(leg, cfg, 25, "D").type, "none", "double bull: no field");
  check(!throwN(leg, cfg, 25, "T").ok, "triple bull does not exist");
  check(!throwN(leg, cfg, 21).ok && !throwN(leg, cfg, -1).ok && !throwN(leg, cfg, 1.5).ok, "invalid numbers are refused");
  check(!throwN(leg, cfg, 5, "X").ok, "invalid multiplier is refused");
}
{
  // several matching fields: field selection with the numbers in row-major order
  const labels = [20, 5, 18, 20, 12, 19, 7, 16, 3, 20, 14, 10, 8, 13, 6, 20, 9, 4, 11, 17];
  const { leg, cfg } = legWith(4, 5, labels);
  const r = throwN(leg, cfg, 20);
  equal([r.ok, r.type, r.candidates], [true, "select", [0, 3, 9, 15]], "four 20s: field selection, row-major");
  equal(leg.mode, "FIELD_SELECTION", "the mode");
  equal([leg.dart, leg.darts[0]], [0, 0], "no dart is used up yet");
  equal(leg.pending.text, "20", "the pending dart");
  equal(C.selectionKeys(leg), [1, 2, 3, 4], "keys that are valid");
  check(!throwN(leg, cfg, 5).ok && throwN(leg, cfg, 5).reason === "selecting", "a dart is not accepted while a field is chosen");
  // invalid selections change nothing
  for (const bad of [0, 5, -1, 1.5, NaN, "2", undefined]) {
    const x = C.selectField(leg, cfg, 2, bad);
    check(!x.ok && x.reason === "invalid-number", `selection ${String(bad)} is refused`);
  }
  equal(leg.mode, "FIELD_SELECTION", "still selecting");
  equal(C.selectField(leg, cfg, 2, 2, leg.pending.seq + 1).reason, "stale", "an answer to another selection is refused");
  // the answer is the field number, it uses up exactly one dart
  const s = C.selectField(leg, cfg, 2, 2);
  equal([s.ok, s.type, s.index], [true, "claimed", 3], "field 2 = the second 20");
  equal(leg.owners[3], 0, "claimed");
  equal([leg.owners[0], leg.owners[9], leg.owners[15]], [null, null, null], "the other fields stay free");
  equal([leg.mode, leg.pending, leg.dart, leg.darts[0], leg.claims[0]], ["THROW_ENTRY", null, 1, 1, 1], "back to the dart entry, one dart used up");
  equal(leg.visit.map((d) => d.text), ["20"], "the selection is no second dart");
  // the same answer again is a normal dart now: the selection is over
  const again = C.selectField(leg, cfg, 2, 2);
  check(!again.ok && again.reason === "not-selecting", "a second selection command is refused");
  // cancel: no dart used up, nothing claimed
  throwN(leg, cfg, 20);
  equal(leg.mode, "FIELD_SELECTION", "selecting again");
  const cancelled = C.cancelSelection(leg);
  equal([cancelled.ok, leg.mode, leg.pending, leg.dart, leg.darts[0]], [true, "THROW_ENTRY", null, 1, 1], "cancel: no dart used up");
  check(!C.cancelSelection(leg).ok, "nothing to cancel");
  // more than nine fields: selection numbers beyond 9 (the keypad has 10 = 0 and 11-20 = A-J)
  const many = legWith(5, 5, Array(25).fill(20));
  const m = throwN(many.leg, many.cfg, 20);
  equal(m.candidates.length, 25, "25 fields with 20");
  equal(C.selectField(many.leg, many.cfg, 2, 12).index, 11, "selection number 12");
}

// ---- singles, doubles, triples and "multipliers count as singles"
{
  // singles only, option on: D20 and T20 hit the single 20
  let t = legWith(4, 5, ONE_EACH, { singles: true, multipliersCountAsSingles: true });
  equal(throwN(t.leg, t.cfg, 20, "D").index, 19, "option on: D20 claims the single 20");
  t = legWith(4, 5, ONE_EACH, { singles: true, multipliersCountAsSingles: true });
  equal(throwN(t.leg, t.cfg, 20, "T").index, 19, "option on: T20 claims the single 20");
  t = legWith(4, 5, ONE_EACH, { singles: true, multipliersCountAsSingles: true });
  equal(throwN(t.leg, t.cfg, 20, "S").index, 19, "option on: S20");
  // option off: only the single counts
  t = legWith(4, 5, ONE_EACH, { singles: true, multipliersCountAsSingles: false });
  equal(throwN(t.leg, t.cfg, 20, "D").type, "none", "option off: D20 does not claim the single 20");
  equal(throwN(t.leg, t.cfg, 20, "T").type, "none", "option off: T20 neither");
  equal(throwN(t.leg, t.cfg, 20, "S").index, 19, "option off: S20 does");
  // doubles only: a single does not claim a double field, a double does
  const dLabels = ONE_EACH.map((n) => `D${n}`);
  t = legWith(4, 5, dLabels, { singles: false, doubles: true });
  equal(throwN(t.leg, t.cfg, 20, "S").type, "none", "doubles only: S20 does not claim D20");
  equal(throwN(t.leg, t.cfg, 20, "T").type, "none", "doubles only: T20 does not claim D20");
  equal(throwN(t.leg, t.cfg, 20, "D").index, 19, "doubles only: D20 claims D20");
  // triples only
  t = legWith(4, 5, ONE_EACH.map((n) => `T${n}`), { singles: false, triples: true });
  equal(throwN(t.leg, t.cfg, 19, "D").type, "none", "triples only: D19 does not claim T19");
  equal(throwN(t.leg, t.cfg, 19, "T").index, 18, "triples only: T19 claims T19");
  // the option has no effect without single fields (doubles only, option on)
  t = legWith(4, 5, dLabels, { singles: false, doubles: true, multipliersCountAsSingles: true });
  equal(throwN(t.leg, t.cfg, 7, "T").type, "none", "no single fields: T7 hits nothing");
  // S20 and D20 both in the matrix: the exact field has precedence
  const labels = [...ONE_EACH];
  labels[0] = "D20";
  t = legWith(4, 5, labels, { singles: true, doubles: true, multipliersCountAsSingles: true });
  equal(throwN(t.leg, t.cfg, 20, "D").index, 0, "D20 claims the D20 field, not the S20 field");
  equal(throwN(t.leg, t.cfg, 20, "D").index, 19, "the D20 field is taken: the D20 dart now counts as single (option on)");
  t = legWith(4, 5, labels, { singles: true, doubles: true, multipliersCountAsSingles: false });
  equal(throwN(t.leg, t.cfg, 20, "D").index, 0, "option off: D20 claims the D20 field");
  equal(throwN(t.leg, t.cfg, 20, "D").type, "none", "option off, D20 taken: the second D20 hits nothing");
  equal(throwN(t.leg, t.cfg, 20, "S").index, 19, "the single is claimed by a single");
  // mixed: a double dart with a single and a double field of the same number free -> exactly one (the exact one)
  const same = Array.from({ length: 20 }, (_, i) => (i === 0 ? "D3" : i === 1 ? 3 : i === 2 ? 3 : i + 10));
  t = legWith(4, 5, same, { singles: true, doubles: true, multipliersCountAsSingles: true });
  const x = throwN(t.leg, t.cfg, 3, "D");
  equal([x.type, x.index], ["claimed", 0], "an exact field wins even if two single fields exist");
  const y = throwN(t.leg, t.cfg, 3, "D");
  equal([y.type, y.candidates], ["select", [1, 2]], "then the singles are the candidates (selection)");
}

// ---- the bull is a field
{
  const labels = [...ONE_EACH];
  labels[19] = 25;
  let t = legWith(4, 5, labels);
  equal(throwN(t.leg, t.cfg, 25).index, 19, "the bull claims the field 25");
  t = legWith(4, 5, labels, { multipliersCountAsSingles: true });
  equal(throwN(t.leg, t.cfg, 25, "D").index, 19, "a double bull counts as single");
  check(!throwN(t.leg, t.cfg, 25, "T").ok, "T25 does not exist");
  const doubles = [...ONE_EACH.map((n) => `D${n}`)];
  doubles[0] = "D25";
  t = legWith(4, 5, doubles, { singles: false, doubles: true });
  equal(throwN(t.leg, t.cfg, 25).type, "none", "a single bull does not claim D25");
  equal(throwN(t.leg, t.cfg, 25, "D").index, 0, "the double bull claims D25");
}

// ---- "strike several": a double or a triple claims more fields
{
  const strike = { multiStrike: true };
  const twenties = (extra) => [20, 20, ...extra].concat(Array(20 - 2 - extra.length).fill(0).map((_, i) => i + 1));
  // singles, two 20s: D20 claims both, T20 claims both (only two exist)
  let t = legWith(4, 5, twenties([]), strike);
  let r = throwN(t.leg, t.cfg, 20, "D");
  equal([r.type, r.indexes, r.count, t.leg.dart, t.leg.darts[0], t.leg.claims[0]], ["claimed", [0, 1], 2, 1, 1, 2], "D20 strikes both 20s with one dart");
  equal([t.leg.owners[0], t.leg.owners[1]], [0, 0], "both are owned");
  equal(t.leg.visit[0].cells, [0, 1], "the dart remembers its fields");
  t = legWith(4, 5, twenties([]), strike);
  r = throwN(t.leg, t.cfg, 20, "T");
  equal([r.type, r.count], ["claimed", 2], "T20 with only two 20s left strikes two");
  // one 20 left: a double strikes one
  t = legWith(4, 5, twenties([]), strike);
  t.leg.owners[0] = 1;
  r = throwN(t.leg, t.cfg, 20, "D");
  equal([r.type, r.count, r.index], ["claimed", 1, 1], "D20 with one 20 left strikes one");
  // a single dart still claims one field (selection if several)
  t = legWith(4, 5, twenties([]), strike);
  r = throwN(t.leg, t.cfg, 20, "S");
  equal([r.type, r.candidates], ["select", [0, 1]], "a single chooses one field");
  // more free fields than the dart claims: one selection after the other, chosen fields are no candidates of the next
  t = legWith(4, 5, twenties([20, 20]), strike);
  r = throwN(t.leg, t.cfg, 20, "D");
  equal([r.type, r.candidates], ["select", [0, 1, 2, 3]], "D20 with four 20s: choose the first field");
  equal([t.leg.dart, t.leg.darts[0]], [0, 0], "no dart used up yet");
  r = C.selectField(t.leg, t.cfg, 2, 3);
  equal([r.type, r.candidates], ["select", [0, 1, 3]], "the second choice without the chosen field");
  equal(C.selectionKeys(t.leg), [1, 2, 4], "the remaining fields keep their numbers");
  equal(t.leg.owners[2], 0, "the first choice is owned already");
  equal(C.selectField(t.leg, t.cfg, 2, 3).reason, "invalid-number", "the spent number cannot claim another field");
  t.leg = JSON.parse(JSON.stringify(t.leg));
  r = C.selectField(t.leg, t.cfg, 2, 4);
  equal([r.type, r.indexes, r.count], ["claimed", [2, 3], 2], "both chosen fields belong to one dart");
  equal([t.leg.mode, t.leg.dart, t.leg.darts[0], t.leg.claims[0], t.leg.visit.length], ["THROW_ENTRY", 1, 1, 2, 1], "one dart, two fields");
  // cancel in the middle of a dart: the first choice is free again
  t = legWith(4, 5, twenties([20, 20]), strike);
  throwN(t.leg, t.cfg, 20, "D");
  C.selectField(t.leg, t.cfg, 2, 1);
  equal(t.leg.owners[0], 0, "the first choice is owned");
  C.cancelSelection(t.leg);
  equal([t.leg.owners[0], t.leg.claims[0], t.leg.dart, t.leg.mode, t.leg.pending], [null, 0, 0, "THROW_ENTRY", null], "cancel gives the first choice back");
  // three free 20s and a double: choose one, the remaining two are no choice? 3 free, 2 slots: choose one, then 2 free for 1 slot
  t = legWith(4, 5, twenties([20]), strike);
  r = throwN(t.leg, t.cfg, 20, "D");
  equal(r.candidates, [0, 1, 2], "three 20s: choose");
  r = C.selectField(t.leg, t.cfg, 2, 1);
  equal([r.type, r.candidates], ["select", [1, 2]], "two left for the second field");
  // triple on singles: up to three
  t = legWith(4, 5, twenties([20]), strike);
  r = throwN(t.leg, t.cfg, 20, "T");
  equal([r.type, r.indexes], ["claimed", [0, 1, 2]], "T20 strikes three 20s");
  t = legWith(4, 5, twenties([20, 20, 20]), strike);
  r = throwN(t.leg, t.cfg, 20, "T");
  equal(r.candidates.length, 5, "T20 with five 20s: choose");
  C.selectField(t.leg, t.cfg, 2, 1);
  C.selectField(t.leg, t.cfg, 2, 4);
  equal(C.selectionKeys(t.leg), [2, 3, 5], "third choice preserves its original numbers");
  r = C.selectField(t.leg, t.cfg, 2, 5);
  equal([r.type, r.indexes], ["claimed", [0, 3, 4]], "three choices, three fields");

  // doubles on the matrix: a triple claims a double plus one single
  const mixed = Array.from({ length: 20 }, (_, i) => (i === 0 ? "D20" : i === 1 ? 20 : i === 2 ? 20 : i - 2));
  t = legWith(4, 5, mixed, { singles: true, doubles: true, ...strike });
  r = throwN(t.leg, t.cfg, 20, "T");
  equal([r.type, r.candidates], ["select", [1, 2]], "T20: the double field is claimed, one of two singles is chosen");
  equal(t.leg.owners[0], 0, "the double field is owned at once");
  r = C.selectField(t.leg, t.cfg, 2, 2);
  equal([r.type, r.indexes], ["claimed", [0, 2]], "D20 field + the chosen single");
  t = legWith(4, 5, mixed, { singles: true, doubles: true, ...strike });
  r = throwN(t.leg, t.cfg, 20, "D");
  equal([r.type, r.indexes], ["claimed", [0]], "a double dart takes the exact D20 field and nothing else");
  // double field, no single of this number: the double only
  const dOnly = ONE_EACH.map((n) => `D${n}`);
  t = legWith(4, 5, dOnly, { singles: false, doubles: true, ...strike });
  r = throwN(t.leg, t.cfg, 20, "T");
  equal([r.type, r.indexes], ["claimed", [19]], "doubles only: T20 claims the D20 field");
  r = throwN(t.leg, t.cfg, 20, "D");
  equal(r.type, "none", "and nothing more of it");
  // no double field free: a triple strikes up to three singles
  const noD = [...mixed];
  t = legWith(4, 5, noD, { singles: true, doubles: true, ...strike });
  t.leg.owners[0] = 1;
  r = throwN(t.leg, t.cfg, 20, "T");
  equal([r.type, r.indexes], ["claimed", [1, 2]], "D20 field taken: T20 strikes the singles");
  // triples on the matrix: a triple adds nothing
  const tri = Array.from({ length: 20 }, (_, i) => (i === 0 ? "T20" : i === 1 ? 20 : i === 2 ? 20 : i - 2));
  t = legWith(4, 5, tri, { singles: true, triples: true, ...strike });
  r = throwN(t.leg, t.cfg, 20, "T");
  equal([r.type, r.indexes], ["claimed", [0]], "triples: T20 claims the T20 field only");
  r = throwN(t.leg, t.cfg, 20, "T");
  equal([r.type, r.candidates], ["select", [1, 2]], "T20 field taken: a single like 'count as singles', not three");
  // misses and singles are unchanged
  t = legWith(4, 5, twenties([]), strike);
  equal(throwN(t.leg, t.cfg, 0).type, "none", "a miss");
  equal(throwN(t.leg, t.cfg, 7, "D").type, "claimed", "D7 with one 7");
  // a win in the middle of a strike ends the leg at once
  t = legWith(4, 5, twenties([]), strike);
  own(t.leg, [5, 6], 0);
  t.leg.owners[2] = null;
  const w = throwN(t.leg, t.cfg, 20, "D");
  equal(w.type, "claimed", "claimed");
  equal([w.complete, t.leg.winner], [null, null], "no four yet");
  t = legWith(4, 5, [20, 20, 20, 20, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 1], strike);
  own(t.leg, [1, 2], 0);
  t.leg.owners[0] = null;
  const win = throwN(t.leg, t.cfg, 20, "T");
  equal([win.type, win.complete, t.leg.winner], ["claimed", "win", 0], "a strike that connects four wins the leg");
  equal([t.leg.mode, t.leg.current, t.leg.dart], ["LEG_COMPLETE", 0, 0], "the turn is not advanced");
  // the old behaviour without the option is unchanged
  t = legWith(4, 5, twenties([]), { multipliersCountAsSingles: true });
  r = throwN(t.leg, t.cfg, 20, "D");
  equal([r.type, r.candidates], ["select", [0, 1]], "without the option a double claims one field");
}
// ---- turns, wins, draws
{
  // three darts, then the next player; both players, three players
  let t = legWith(4, 5, ONE_EACH, {}, 3);
  const order = [];
  for (let n = 1; n <= 9; n++) {
    order.push(t.leg.current);
    throwN(t.leg, t.cfg, n, "S", 3);
  }
  equal(order, [0, 0, 0, 1, 1, 1, 2, 2, 2], "three darts each");
  equal(t.leg.current, 0, "and round again");
  equal(t.leg.darts, [3, 3, 3], "darts per player");

  // a win in the middle of a visit: the visit stops, nobody advances
  t = legWith(4, 5, ONE_EACH);
  own(t.leg, [0, 1, 2], 0);
  const win = throwN(t.leg, t.cfg, 4);
  equal([win.type, win.complete], ["claimed", "win"], "the fourth field wins");
  equal([t.leg.winner, t.leg.mode, t.leg.dart, t.leg.current], [0, "LEG_COMPLETE", 0, 0], "the leg is over, the turn is not advanced");
  equal(t.leg.winLine, [0, 1, 2, 3], "the winning fields");
  check(!throwN(t.leg, t.cfg, 5).ok, "no dart after the end");
  equal(C.describeLine(t.leg).direction, "horizontal", "described");

  // a win through a field selection
  t = legWith(4, 5, [20, 20, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
  own(t.leg, [2, 3, 4], 1);
  t.leg.current = 1;
  const sel = throwN(t.leg, t.cfg, 20);
  equal(sel.type, "select", "selection");
  const done = C.selectField(t.leg, t.cfg, 2, 3, undefined);
  equal([done.complete, t.leg.winner], [null, null], "field 3 does not connect");
  // (field 3 = index 19, no connection) - now the connecting one
  t = legWith(4, 5, [20, 20, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
  own(t.leg, [2, 3, 4], 1);
  t.leg.current = 1;
  throwN(t.leg, t.cfg, 20);
  equal(C.selectField(t.leg, t.cfg, 2, 2).complete, "win", "the chosen field connects four: the leg is won");
  equal(t.leg.winner, 1, "by the player on turn");
  equal([t.leg.mode, t.leg.dart, t.leg.current], ["LEG_COMPLETE", 0, 1], "the leg stays complete after the selection, the turn is not advanced");
  check(!throwN(t.leg, t.cfg, 5).ok, "no dart after a win through a selection");

  // all fields taken without four in a row: a draw. Checkerboard pattern pairs avoid four in a row.
  t = legWith(4, 5, ONE_EACH);
  const pattern = [0, 0, 1, 1, 0, 1, 1, 0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 0, 1];
  pattern.forEach((p, i) => i < 19 && (t.leg.owners[i] = p));
  for (let i = 0; i < 19; i++) check(C.winningLine(t.leg, i).length === 0, "the pattern has no four in a row");
  t.leg.current = pattern[19];
  const last = throwN(t.leg, t.cfg, 20, "S");
  equal([last.complete, t.leg.draw, t.leg.winner, t.leg.mode], ["draw", true, null, "LEG_COMPLETE"], "the last field without a line: a draw");
}

// ---- a draw as soon as no line of four is possible any more
{
  // 4 x 4: pairs of columns, shifted every row. No window of four has one owner only, so no line is possible at all
  const owner = (r, c) => (r % 2 === 0 ? (c < 2 ? 0 : 1) : c < 2 ? 1 : 0);
  const labels16 = Array.from({ length: 16 }, (_, i) => i + 1);
  const dead = (free) => {
    const t = legWith(4, 4, labels16);
    t.leg.owners = t.leg.owners.map((_, i) => (free.includes(i) ? null : owner(Math.floor(i / 4), i % 4)));
    return t;
  };

  check(C.hasPossibleLine(legWith(4, 5, ONE_EACH).leg), "an empty matrix has lines");
  check(C.hasPossibleLine(legWith(8, 8, Array(64).fill(1)).leg), "an empty 8 x 8 matrix has lines");
  let t = dead([1, 14]);
  check(!C.hasPossibleLine(t.leg), "every line has fields of both players: no line is possible although fields are free");
  t = dead([]);
  for (let i = 0; i < 16; i++) check(C.winningLine(t.leg, i).length === 0, "the pattern has no four in a row");
  check(!C.hasPossibleLine(t.leg), "a full matrix without four has no line");

  // a line with fields of ONE player (and free fields) is still possible - for that player
  t = dead([0, 1]);
  check(C.hasPossibleLine(t.leg), "row 0 holds only player 1 and two free fields: possible");
  t.leg.owners[2] = 0;
  check(!C.hasPossibleLine(t.leg), "now row 0 has both players");
  t = legWith(4, 5, ONE_EACH);
  t.leg.owners[0] = 0;
  t.leg.owners[1] = 1;
  check(C.hasPossibleLine(t.leg), "lines beside the mixed one are possible");
  // all lines through the taken fields of a 4 x 4 matrix: the opponent in the middle kills row, column and diagonals
  t = legWith(4, 4, labels16);
  [[0, 0], [0, 1], [0, 2], [0, 3]].forEach(([r, c], k) => (t.leg.owners[r * 4 + c] = k % 2));
  check(C.hasPossibleLine(t.leg), "other rows and columns are still free");

  // the claim that kills the last line ends the leg at once - with fields left
  t = dead([0, 1]);
  t.leg.current = 0;
  check(C.hasPossibleLine(t.leg), "before the claim a line is possible");
  const snapshot = JSON.stringify(t.leg);
  let r = throwN(t.leg, t.cfg, 1);
  equal([r.type, r.index, r.complete, t.leg.draw, t.leg.winner, t.leg.mode], ["claimed", 0, "draw", true, null, "LEG_COMPLETE"], "the dead position is a draw");
  equal(t.leg.owners.filter((o) => o === null).length, 1, "one field is still free");
  equal([t.leg.dart, t.leg.darts[0], t.leg.current], [0, 1, 0], "the dart counts, the turn is not advanced");
  check(!throwN(t.leg, t.cfg, 2).ok, "no dart after the draw");
  equal(JSON.parse(JSON.stringify(t.leg)), t.leg, "the drawn leg survives JSON");
  // undo = the snapshot before the dart: the leg is open again and the same dart gives the same draw
  const again = JSON.parse(snapshot);
  equal([again.mode, again.draw, again.owners[0]], ["THROW_ENTRY", false, null], "the snapshot before the dart is an open leg");
  r = C.throwDart(again, t.cfg, 2, 1, "S");
  equal([r.complete, again.draw], ["draw", true], "the same dart gives the same draw");
  // a dart of the other player on a field that keeps a line alive does not end the leg
  const other = JSON.parse(snapshot);
  other.current = 1;
  r = C.throwDart(other, t.cfg, 2, 1, "S");
  equal([r.complete, other.draw, other.mode], [null, false, "THROW_ENTRY"], "player 1 on field 1: row 0 is still possible for him");

  // a win has priority: the fourth field wins, it is no draw even though nothing is possible afterwards
  t = legWith(4, 4, labels16);
  t.leg.owners = t.leg.owners.map((_, i) => owner(Math.floor(i / 4), i % 4));
  t.leg.owners[3] = null;
  [0, 1, 2].forEach((i) => (t.leg.owners[i] = 0));
  t.leg.current = 0;
  r = throwN(t.leg, t.cfg, 4);
  equal([r.complete, t.leg.winner, t.leg.draw, t.leg.winLine], ["win", 0, false, [0, 1, 2, 3]], "four in a row beats the draw");
  // ... also when the same field fills the matrix
  t = legWith(4, 4, labels16);
  t.leg.owners = t.leg.owners.map(() => 1);
  t.leg.owners[0] = null;
  [5, 6, 9, 10].forEach((i) => (t.leg.owners[i] = 0));
  t.leg.current = 1;
  r = throwN(t.leg, t.cfg, 1);
  equal([r.complete, t.leg.winner, t.leg.draw], ["win", 1, false], "the last field makes four: a win, not a draw");

  // a dart with several fields: the leg ends with the first field that leaves no line (the rest is not claimed)
  const twenty = labels16.map((n, i) => (i < 2 ? 20 : n + 20));
  t = legWith(4, 4, twenty, { multiStrike: true });
  t.leg.owners = t.leg.owners.map((_, i) => (i < 2 ? null : owner(Math.floor(i / 4), i % 4)));
  t.leg.current = 0;
  r = throwN(t.leg, t.cfg, 20, "D");
  equal([r.type, r.complete, t.leg.draw, t.leg.mode], ["claimed", "draw", true, "LEG_COMPLETE"], "D20 strike ends in a draw");
  equal([r.count, t.leg.claims[0], t.leg.darts[0]], [1, 1, 1], "only the field that was claimed counts, one dart");
  equal(t.leg.pending, null, "nothing is pending");

  // a selection in the middle of a dart is undone with the leg: cancel gives the fields back and the leg is open
  t = legWith(4, 4, labels16.map((n) => (n < 4 ? 20 : n + 20)), { multiStrike: true });
  t.leg.owners = t.leg.owners.map((_, i) => (i < 3 ? null : owner(Math.floor(i / 4), i % 4)));
  t.leg.current = 0;
  r = throwN(t.leg, t.cfg, 20, "D");
  equal(r.type, "select", "three 20s for two fields: a selection");
  r = C.selectField(t.leg, t.cfg, 2, 1);
  check(r.ok, "first choice");
  check(!t.leg.draw || t.leg.mode === "LEG_COMPLETE", "a draw only completes the leg");
}

// ---- match rules
{
  equal([C.winsNeeded("First to", 1), C.winsNeeded("First to", 3)], [1, 3], "first to N");
  equal([1, 3, 5, 7, 9].map((n) => C.winsNeeded("Best of", n)), [1, 2, 3, 4, 5], "best of N: more than half (legs)");
  equal([3, 5, 7].map((n) => C.winsNeeded("Best of", n)), [2, 3, 4], "best of N: more than half (sets)");
  equal([0, 1, 2, 3].map((s) => C.nextStarter(s, 2)), [1, 0, 1, 0], "the starter alternates (2 players)");
  equal([0, 1, 2, 3].map((s) => C.nextStarter(s, 4)), [1, 2, 3, 0], "and rotates (4 players)");
  const leg = C.newLeg({}, 2, 1, C.mulberry32(3));
  equal([leg.current, leg.starter], [1, 1], "a leg starts with the given starter");
  equal(C.newLeg({}, 3, 5, C.mulberry32(3)).current, 2, "a starter beyond the players wraps");
}

// ---- state is plain data: it survives a save and a reconnect, and undo works with copies of it
{
  const labels = [20, 5, 18, 20, 12, 19, 7, 16, 3, 20, 14, 10, 8, 13, 6, 20, 9, 4, 11, 17];
  const { leg, cfg } = legWith(4, 5, labels);
  throwN(leg, cfg, 7);
  throwN(leg, cfg, 20);
  const saved = JSON.stringify(leg);
  const restored = JSON.parse(saved);
  equal(restored, leg, "the state survives JSON");
  equal(restored.mode, "FIELD_SELECTION", "even a pending selection");
  const r = C.selectField(restored, cfg, 2, 3);
  equal([r.ok, restored.owners[9]], [true, 0], "the restored state is playable");
  const legacy = JSON.parse(saved);
  delete legacy.pending.numbers;
  equal(C.selectionKeys(legacy), [1, 2, 3, 4], "a saved game without explicit numbers still accepts its visible choices");
  equal(C.selectField(legacy, cfg, 2, 3).index, 9, "an older pending choice still resolves the same field");
  equal(leg.owners[9], null, "the saved copy is not changed (snapshots are copies)");
  // undo = going back to a snapshot: the field, the dart and the player are all back
  const before = JSON.stringify(legWith(4, 5, labels).leg);
  const t = legWith(4, 5, labels);
  const snapshot = JSON.stringify(t.leg);
  throwN(t.leg, t.cfg, 7);
  throwN(t.leg, t.cfg, 5);
  throwN(t.leg, t.cfg, 3);
  equal(t.leg.current, 1, "the next player");
  const undone = JSON.parse(snapshot);
  equal(undone.owners.every((o) => o === null) && undone.current === 0 && undone.dart === 0, true, "the snapshot has no fields and the first player");
  equal(before, JSON.stringify(legWith(4, 5, labels).leg), "deterministic setup");
}

// ---- random games never break the invariants
{
  const rng = C.mulberry32(99);
  for (let game = 0; game < 300; game++) {
    const players = 2 + Math.floor(rng() * 3);
    const config = C.normalizeConfig({
      rows: 4 + Math.floor(rng() * 5), columns: 4 + Math.floor(rng() * 5),
      singles: rng() < 0.6, doubles: rng() < 0.5, triples: rng() < 0.4, multipliersCountAsSingles: rng() < 0.5, multiStrike: rng() < 0.5,
    });
    const leg = C.newLeg(config, players, Math.floor(rng() * players), rng);
    let guard = 0;
    while (leg.mode !== "LEG_COMPLETE" && guard++ < 2000) {
      if (leg.mode === "FIELD_SELECTION") {
        if (rng() < 0.1) C.cancelSelection(leg);
        else {
          const choices = C.selectionKeys(leg);
          C.selectField(leg, config, players, choices[Math.floor(rng() * choices.length)]);
        }
        check(leg.mode === "LEG_COMPLETE" || C.hasPossibleLine(leg), "a running leg always has a possible line (selection)");
        continue;
      }
      const n = rng() < 0.15 ? 0 : rng() < 0.1 ? 25 : 1 + Math.floor(rng() * 20);
      C.throwDart(leg, config, players, n, ["S", "D", "T"][Math.floor(rng() * 3)] === "T" && n === 25 ? "S" : ["S", "D", "T"][Math.floor(rng() * 3)]);
      check(leg.dart >= 0 && leg.dart < 3, "dart is 0-2");
      check(leg.current >= 0 && leg.current < players, "a valid player");
      check(leg.owners.filter((o) => o !== null).length === leg.claims.reduce((a, b) => a + b, 0), "claims add up to the owned fields");
      check(leg.mode === "LEG_COMPLETE" || C.hasPossibleLine(leg), "a running leg always has a possible line");
    }
    check(leg.mode === "LEG_COMPLETE", "the leg ended");
    check(leg.winner !== null || leg.draw, "a winner or a draw");
    if (leg.winner !== null) {
      check(leg.winLine.length >= 4 && leg.winLine.every((i) => leg.owners[i] === leg.winner), "the winning line is the winner's");
    } else {
      check(leg.draw && !C.hasPossibleLine(leg), "a draw only when no line of four is possible any more");
    }
  }
}

console.log(`connect four: ${checks} checks, 0 failures`);
