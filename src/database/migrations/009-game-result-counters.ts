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

/** Preserve historical win and loss counts across the signed MariaDB TINYINT range. */
export const gameResultCounters = `
CREATE TABLE game_player_stats_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id TEXT COLLATE NOCASE NOT NULL CHECK (length(game_id) <= 50)
        REFERENCES game_history(game_id) ON DELETE CASCADE,
    player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    total_game_points INTEGER NOT NULL,
    highest_total INTEGER NOT NULL,
    checkout_opportunities INTEGER NOT NULL,
    checkout_quote INTEGER NOT NULL CHECK (checkout_quote BETWEEN -99999 AND 99999),
    successful_checkouts INTEGER NOT NULL,
    game_average INTEGER NOT NULL CHECK (game_average BETWEEN -9999999999 AND 9999999999),
    game_throws INTEGER NOT NULL,
    legs_played INTEGER NOT NULL,
    sets_played INTEGER NOT NULL,
    legs_lost INTEGER NOT NULL,
    sets_lost INTEGER NOT NULL,
    legs_won INTEGER NOT NULL,
    sets_won INTEGER NOT NULL,
    game_won INTEGER NOT NULL CHECK (game_won BETWEEN -128 AND 127),
    game_lost INTEGER NOT NULL CHECK (game_lost BETWEEN -128 AND 127),
    num_180s INTEGER NOT NULL,
    num_140s INTEGER NOT NULL,
    num_100plus INTEGER NOT NULL,
    num_60plus INTEGER NOT NULL,
    UNIQUE (game_id, player_id)
) STRICT;

-- Seed the replacement's counter before copying rows to preserve IDs of previously deleted results.
INSERT INTO sqlite_sequence (name, seq)
    SELECT 'game_player_stats_new', seq FROM sqlite_sequence WHERE name = 'game_player_stats';
INSERT INTO game_player_stats_new SELECT * FROM game_player_stats;
DROP TABLE game_player_stats;
ALTER TABLE game_player_stats_new RENAME TO game_player_stats;
CREATE INDEX idx_game_player_stats_player ON game_player_stats (player_id);
`;
