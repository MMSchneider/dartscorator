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

/** A row means the scorer tracked named X01 combinations, including games with zero hits. */
export const signatureVisits = `
CREATE TABLE signature_visits (
    result_id INTEGER PRIMARY KEY REFERENCES game_player_stats(id) ON DELETE CASCADE,
    classic INTEGER NOT NULL CHECK (classic >= 0),
    shanghai INTEGER NOT NULL CHECK (shanghai >= 0),
    champagne INTEGER NOT NULL CHECK (champagne >= 0),
    big_fish INTEGER NOT NULL CHECK (big_fish >= 0)
) STRICT;
`;
