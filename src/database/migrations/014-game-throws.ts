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

/** One accepted dart per game-wide ordinal. Deleting a player's result also removes their darts. */
export const gameThrows = `
CREATE TABLE game_throws (
  game_id TEXT COLLATE NOCASE NOT NULL,
  ordinal INTEGER NOT NULL CHECK (ordinal > 0),
  player_id INTEGER NOT NULL,
  set_no INTEGER NOT NULL CHECK (set_no > 0),
  leg_no INTEGER NOT NULL CHECK (leg_no > 0),
  round_no INTEGER NOT NULL CHECK (round_no > 0),
  segment INTEGER NOT NULL CHECK (segment BETWEEN 0 AND 20 OR segment = 25),
  multiplier INTEGER NOT NULL CHECK (multiplier BETWEEN 1 AND 3
    AND (segment <> 0 OR multiplier = 1) AND (segment <> 25 OR multiplier <= 2)),
  PRIMARY KEY (game_id, ordinal),
  FOREIGN KEY (game_id, player_id) REFERENCES game_player_stats(game_id, player_id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX game_throws_player ON game_throws(player_id, game_id, segment, multiplier);
`;
