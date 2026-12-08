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

// Tests of js/vision31Text.js, the plain-language wording used by the Vision workspace.
// No framework, no dependencies: node tests/js/vision_text_test.js
"use strict";

const assert = require("assert");
const T = require("../../js/vision31Text.js");

assert.strictEqual(T.hitName("T20"), "Triple 20");
assert.strictEqual(T.hitName("D16"), "Double 16");
assert.strictEqual(T.hitName("S5"), "Single 5");
assert.strictEqual(T.hitName("Bull"), "Bullseye");
assert.strictEqual(T.hitName("Outer Bull"), "Outer bull");
assert.strictEqual(T.hitName("Miss"), "Miss", "unknown codes pass through");
assert.strictEqual(T.hitName(undefined), "", "missing code yields an empty string");

// Board axes: x grows to the right, y grows downward, so a negative y is above the bull.
assert.strictEqual(T.offsetWords(0.5, 0.5), "right on target");
assert.strictEqual(T.offsetWords(0, -10), "about 10 mm above");
assert.strictEqual(T.offsetWords(10, 0), "about 10 mm to the right");
assert.strictEqual(T.offsetWords(-7, -7), "about 10 mm to the upper left");
assert.strictEqual(T.offsetWords(3, 4), "about 5 mm to the lower right");
assert.strictEqual(T.offsetWords(NaN, 1), "right on target", "bad input never prints NaN");

assert.deepStrictEqual(T.throwEngine({ method: "opencv" }).kind, "opencv");
assert.strictEqual(T.throwEngine({ method: "ai" }).label, "AI model");
assert.strictEqual(T.throwEngine({ method: "hybrid" }).label, "OpenCV + AI");
assert.match(T.throwEngine({ method: "opencv", ai_missed: true }).note, /AI model found nothing/);
assert.match(T.throwEngine({ method: "opencv", ai_disagreement: true }).note, /pointed elsewhere/);
assert.match(T.throwEngine({ method: "opencv", ai_tip: [1, 2], ai_disagreement: false }).note, /never changed|did not change/);
assert.strictEqual(T.throwEngine({ method: "unknown" }).kind, "opencv", "an unknown method falls back to OpenCV");

assert.strictEqual(T.trustWords("confirmed", false).tone, "ok");
assert.strictEqual(T.trustWords("disputed", false).tone, "bad");
assert.strictEqual(T.trustWords("uncertain", false).tone, "warn");
assert.strictEqual(T.trustWords("confirmed", true).tone, "warn", "a wire hit always asks for a look");

assert.deepStrictEqual(T.missingCoverage([]), ["top", "bottom", "left", "right"]);
assert.deepStrictEqual(T.missingCoverage([{ x: 0, y: -100 }, { x: 90, y: 0 }]), ["bottom", "left"]);
assert.deepStrictEqual(T.missingCoverage([{ x: 0, y: -100 }, { x: 0, y: 100 }, { x: -100, y: 0 }, { x: 100, y: 0 }]), []);

console.log("vision_text_test: all checks passed");
