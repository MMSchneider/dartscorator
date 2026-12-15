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

// The Cricket settings (numbers and bull rule) as saved by the settings API: src/games/settings.ts.
const assert = require("node:assert/strict");
const test = require("node:test");
const { normalizedSettings, updatedSettings } = require("../../dist/core/src/games/settings.js");

// updatedSettings returns the values of the INSERT; the Cricket JSON is the 11th
const saved = (cricketConfig) => JSON.parse(updatedSettings({ cricketConfig })[10]);

test("a Cricket request keeps the numbers and the bull rule", () => {
  assert.deepEqual(saved({ variant: "cutthroat", numbers: "custom", customNumbers: [3, 12, 7, 20, 1, 9], bullLast: true }), {
    variant: "cutthroat", numbers: "custom", customNumbers: [20, 12, 9, 7, 3, 1], bullLast: true,
  });
  assert.equal(saved({ numbers: "random" }).numbers, "random");
});

test("a Cricket request without the new fields is classic", () => {
  assert.deepEqual(saved({ variant: "noscore" }), {
    variant: "noscore", numbers: "classic", customNumbers: [20, 19, 18, 17, 16, 15], bullLast: false,
  });
});

test("an invalid Cricket request is refused, a stored one falls back", () => {
  for (const bad of [{ numbers: "weird" }, { customNumbers: [1, 2, 3] }, { customNumbers: [1, 1, 2, 3, 4, 5] }, { customNumbers: [0, 1, 2, 3, 4, 21] }, { bullLast: "maybe" }]) {
    assert.throws(() => saved(bad), { status: 400 }, JSON.stringify(bad));
  }
  const row = normalizedSettings({ cricket_config: JSON.stringify({ numbers: "custom", customNumbers: [1, 2], bullLast: "x" }) });
  assert.deepEqual(row.cricket_config, { variant: "standard", numbers: "classic", customNumbers: [20, 19, 18, 17, 16, 15], bullLast: false });
});
