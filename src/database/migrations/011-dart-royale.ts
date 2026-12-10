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

/**
 * Dart Royale: the game settings (JSON, like the other modes) and the statistics of every player of a finished game.
 * royale_player_stats.stats holds the counters of js/royale.js (newStats) plus the derived figures and the achievements.
 */
export const dartRoyale = `
ALTER TABLE game_settings ADD COLUMN royale_config TEXT CHECK (royale_config IS NULL OR json_valid(royale_config));

-- The trigger that stamps updated_at has to watch the new column as well.
DROP TRIGGER IF EXISTS touch_game_settings;
CREATE TRIGGER touch_game_settings AFTER UPDATE ON game_settings
WHEN NEW.updated_at IS OLD.updated_at AND (
    NEW.id, NEW.game_type, NEW.checkin_rule, NEW.checkout_rule, NEW.sets, NEW.legs, NEW.game_format,
    NEW.created_at, NEW.speech_language, NEW.speech_type, NEW.email_summary,
    NEW.connect_config, NEW.cricket_config, NEW.around_config, NEW.bull_off, NEW.royale_config
) IS NOT (
    OLD.id, OLD.game_type, OLD.checkin_rule, OLD.checkout_rule, OLD.sets, OLD.legs, OLD.game_format,
    OLD.created_at, OLD.speech_language, OLD.speech_type, OLD.email_summary,
    OLD.connect_config, OLD.cricket_config, OLD.around_config, OLD.bull_off, OLD.royale_config
)
BEGIN
    UPDATE game_settings SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
END;

CREATE TABLE royale_player_stats (
    game_id TEXT COLLATE NOCASE NOT NULL CHECK (length(game_id) <= 50)
        REFERENCES game_history(game_id) ON DELETE CASCADE,
    player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    banked INTEGER NOT NULL DEFAULT 0,
    stats TEXT NOT NULL CHECK (json_valid(stats)),
    PRIMARY KEY (game_id, player_id)
) STRICT;
CREATE INDEX idx_royale_player_stats_player ON royale_player_stats (player_id);
`;
