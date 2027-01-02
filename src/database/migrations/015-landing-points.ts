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

/** Store measured positions in millimetres, relative to bull, positive right/up.
 * Practice is independent of match results and disappears with the directory player. */
export const landingPoints = `
ALTER TABLE game_throws ADD COLUMN hit_x REAL;
ALTER TABLE game_throws ADD COLUMN hit_y REAL CHECK (
  (hit_x IS NULL) = (hit_y IS NULL) AND hit_x*hit_x + hit_y*hit_y <= 115600
);
CREATE TABLE practice_throws (
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  recorded_at INTEGER NOT NULL DEFAULT (unixepoch()),
  segment INTEGER NOT NULL,
  multiplier INTEGER NOT NULL,
  hit_x REAL NOT NULL,
  hit_y REAL NOT NULL,
  target TEXT,
  PRIMARY KEY (player_id, session_id, ordinal)
) STRICT, WITHOUT ROWID;
CREATE INDEX practice_period ON practice_throws(player_id, recorded_at);
`;
