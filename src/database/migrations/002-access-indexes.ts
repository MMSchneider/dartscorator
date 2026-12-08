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

export const accessIndexes = `
CREATE INDEX idx_game_history_end ON game_history (game_end_datetime, game_id);
CREATE INDEX idx_game_history_tournament_end
    ON game_history (tournament_id, game_end_datetime, game_id) WHERE tournament_id IS NOT NULL;
CREATE INDEX idx_game_settings_latest ON game_settings (created_at DESC, id DESC);
CREATE INDEX idx_selected_players_position ON selected_players (position, id);
CREATE INDEX idx_tournament_matches_claim
    ON tournament_matches (tournament_id, claimed_by, claim_expires) WHERE claimed_by IS NOT NULL;
CREATE INDEX idx_tournament_players_seed ON tournament_players (tournament_id, seed);
CREATE INDEX idx_active_games_updated ON active_games (updated_at);
`;
