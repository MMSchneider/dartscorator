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

// The game setting "bull-off" (starting order): stored in game_settings.bull_off, off by default.
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const test = require("node:test");
const { migrateDatabase } = require("../../dist/core/src/database/schema.js");
const { normalizedSettings, updatedSettings } = require("../../dist/core/src/games/settings.js");

// updatedSettings returns the values of the INSERT; bull_off is the last one
const savedBullOff = (input, row) => updatedSettings(input, row).at(-1);

test("the bull-off is off by default and saved when asked for", () => {
  assert.equal(normalizedSettings(undefined).bull_off, 0);
  assert.equal(savedBullOff({}), 0);
  assert.equal(savedBullOff({ bullOff: true }), 1);
  assert.equal(savedBullOff({ bullOff: "on" }), 1);
  assert.equal(savedBullOff({ bullOff: false }, { bull_off: 1 }), 0);
});

test("a request without the option keeps the saved one, a wrong value is refused", () => {
  assert.equal(savedBullOff({ gameType: "301" }, { bull_off: 1 }), 1);
  assert.throws(() => savedBullOff({ bullOff: "maybe" }), { status: 400 });
});

test("the migration adds the column to the settings that exist and the row keeps its updated_at logic", () => {
  const db = new DatabaseSync(":memory:");
  migrateDatabase(db);
  const columns = db.prepare("SELECT name, dflt_value FROM pragma_table_info('game_settings') WHERE name = 'bull_off'").all();
  assert.deepEqual(columns.map((c) => [c.name, c.dflt_value]), [["bull_off", "0"]]);
  db.exec(`INSERT INTO game_settings (id, game_type, checkin_rule, checkout_rule, sets, legs, game_format, speech_language, speech_type)
           VALUES (1, '501', 'Straight', 'Straight', 1, 1, 'First to', 'English', 'WAV')`);
  assert.equal(db.prepare("SELECT bull_off FROM game_settings").get().bull_off, 0);
  db.exec("UPDATE game_settings SET bull_off = 1");
  assert.ok(db.prepare("SELECT updated_at FROM game_settings").get().updated_at, "the trigger stamps the change of the new column");
  assert.throws(() => db.exec("UPDATE game_settings SET bull_off = 2"));
  db.close();
});
