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

/** Add the game setting "bull-off" (0 = off, the default): who throws first is decided by a throw at the bull before every game. */
export const gameSettingsBullOff = `
ALTER TABLE game_settings ADD COLUMN bull_off INTEGER NOT NULL DEFAULT 0 CHECK (bull_off IN (0, 1));

-- The trigger that stamps updated_at has to watch the new column as well.
DROP TRIGGER IF EXISTS touch_game_settings;
CREATE TRIGGER touch_game_settings AFTER UPDATE ON game_settings
WHEN NEW.updated_at IS OLD.updated_at AND (
    NEW.id, NEW.game_type, NEW.checkin_rule, NEW.checkout_rule, NEW.sets, NEW.legs, NEW.game_format,
    NEW.created_at, NEW.speech_language, NEW.speech_type, NEW.email_summary,
    NEW.connect_config, NEW.cricket_config, NEW.around_config, NEW.bull_off
) IS NOT (
    OLD.id, OLD.game_type, OLD.checkin_rule, OLD.checkout_rule, OLD.sets, OLD.legs, OLD.game_format,
    OLD.created_at, OLD.speech_language, OLD.speech_type, OLD.email_summary,
    OLD.connect_config, OLD.cricket_config, OLD.around_config, OLD.bull_off
)
BEGIN
    UPDATE game_settings SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
END;
`;
