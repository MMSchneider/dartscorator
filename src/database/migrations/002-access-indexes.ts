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
