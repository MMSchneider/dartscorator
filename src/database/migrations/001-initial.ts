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

// Preserve the legacy relationship model, including its intentionally soft references.
// The four legacy DECIMAL columns store scaled integers (2 or 6 decimal places).
export const initialSchema = `
CREATE TABLE players (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL CHECK (length(name) <= 255),
    email TEXT NOT NULL CHECK (length(email) <= 255),
    allTimeTotalGamePoints INTEGER DEFAULT 0,
    allTimeHighestTotal INTEGER DEFAULT 0,
    allTimeCheckoutOpportunities INTEGER DEFAULT 0,
    allTimeCheckoutQuote INTEGER DEFAULT 0 CHECK (allTimeCheckoutQuote BETWEEN -99999 AND 99999),
    allTimeSuccessfulCheckouts INTEGER DEFAULT 0,
    allTimeAverage INTEGER DEFAULT 0 CHECK (allTimeAverage BETWEEN -99999 AND 99999),
    allTimeThrows INTEGER DEFAULT 0,
    allTimeLegsPlayed INTEGER DEFAULT 0,
    allTimeSetsPlayed INTEGER DEFAULT 0,
    allTimeGamesPlayed INTEGER DEFAULT 0,
    allTimeLegsLost INTEGER DEFAULT 0,
    allTimeSetsLost INTEGER DEFAULT 0,
    allTimeGamesLost INTEGER DEFAULT 0,
    allTimeLegsWon INTEGER DEFAULT 0,
    allTimeSetsWon INTEGER DEFAULT 0,
    allTimeGamesWon INTEGER DEFAULT 0,
    allTime180s INTEGER DEFAULT 0,
    allTime140s INTEGER DEFAULT 0,
    allTime100plus INTEGER DEFAULT 0,
    allTime60plus INTEGER DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT,
    is_guest INTEGER NOT NULL DEFAULT 0 CHECK (is_guest IN (0, 1))
) STRICT;

CREATE TABLE game_settings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_type TEXT NOT NULL CHECK (length(game_type) <= 10),
    checkin_rule TEXT NOT NULL CHECK (length(checkin_rule) <= 20),
    checkout_rule TEXT NOT NULL CHECK (length(checkout_rule) <= 20),
    sets INTEGER NOT NULL,
    legs INTEGER NOT NULL,
    game_format TEXT NOT NULL CHECK (length(game_format) <= 20),
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT,
    speech_language TEXT NOT NULL CHECK (length(speech_language) <= 20),
    speech_type TEXT NOT NULL CHECK (length(speech_type) <= 10),
    email_summary INTEGER NOT NULL DEFAULT 0 CHECK (email_summary IN (0, 1)),
    connect_config TEXT CHECK (connect_config IS NULL OR json_valid(connect_config)),
    cricket_config TEXT CHECK (cricket_config IS NULL OR json_valid(cricket_config)),
    around_config TEXT CHECK (around_config IS NULL OR json_valid(around_config))
) STRICT;

CREATE TABLE selected_players (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id INTEGER NOT NULL,
    player_id INTEGER NOT NULL,
    position INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE TABLE game_history (
    game_id TEXT COLLATE NOCASE PRIMARY KEY CHECK (length(game_id) <= 50),
    game_type TEXT COLLATE NOCASE NOT NULL CHECK (length(game_type) <= 10),
    game_format TEXT NOT NULL CHECK (length(game_format) <= 20),
    checkin_rule TEXT NOT NULL CHECK (length(checkin_rule) <= 20),
    checkout_rule TEXT NOT NULL CHECK (length(checkout_rule) <= 20),
    num_sets INTEGER NOT NULL,
    num_legs INTEGER NOT NULL,
    game_start_datetime TEXT NOT NULL,
    game_end_datetime TEXT NOT NULL,
    game_duration INTEGER NOT NULL,
    winner_id INTEGER,
    tournament_id INTEGER,
    tournament_match_id INTEGER
) STRICT;

CREATE TABLE game_player_stats (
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
    game_won INTEGER NOT NULL CHECK (game_won IN (0, 1)),
    game_lost INTEGER NOT NULL CHECK (game_lost IN (0, 1)),
    num_180s INTEGER NOT NULL,
    num_140s INTEGER NOT NULL,
    num_100plus INTEGER NOT NULL,
    num_60plus INTEGER NOT NULL,
    UNIQUE (game_id, player_id)
) STRICT;

CREATE TABLE player_averages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id INTEGER NOT NULL REFERENCES players(id),
    player_name TEXT NOT NULL CHECK (length(player_name) <= 255),
    game_id TEXT COLLATE NOCASE NOT NULL CHECK (length(game_id) <= 255),
    date_time TEXT NOT NULL,
    game_average REAL NOT NULL
) STRICT;

CREATE TABLE cricket_player_stats (
    game_id TEXT COLLATE NOCASE NOT NULL CHECK (length(game_id) <= 50)
        REFERENCES game_history(game_id) ON DELETE CASCADE,
    player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    marks INTEGER NOT NULL DEFAULT 0,
    target_hits TEXT NOT NULL CHECK (json_valid(target_hits)),
    PRIMARY KEY (game_id, player_id)
) STRICT;

CREATE TABLE player_name_audio (
    player_id INTEGER PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    recorded_name TEXT NOT NULL CHECK (length(recorded_name) <= 255),
    voice TEXT NOT NULL CHECK (length(voice) <= 32),
    revision TEXT NOT NULL CHECK (length(revision) <= 32),
    wav BLOB
) STRICT, WITHOUT ROWID;

CREATE TABLE active_games (
    game_key TEXT COLLATE NOCASE PRIMARY KEY CHECK (length(game_key) <= 40),
    state TEXT NOT NULL CHECK (json_valid(state)),
    version INTEGER NOT NULL DEFAULT 1,
    client_id TEXT COLLATE NOCASE NOT NULL DEFAULT '' CHECK (length(client_id) <= 40),
    game_id TEXT COLLATE NOCASE NOT NULL DEFAULT '' CHECK (length(game_id) <= 50),
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;

CREATE TABLE tournaments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL CHECK (length(name) <= 100),
    format TEXT COLLATE NOCASE NOT NULL CHECK (length(format) <= 20),
    status TEXT COLLATE NOCASE NOT NULL DEFAULT 'setup' CHECK (length(status) <= 12),
    boards INTEGER NOT NULL DEFAULT 1,
    admin_pin_hash TEXT NOT NULL CHECK (length(admin_pin_hash) <= 255),
    pin_failures INTEGER NOT NULL DEFAULT 0,
    pin_locked_until TEXT,
    keypad_pairing TEXT COLLATE NOCASE NOT NULL DEFAULT 'both' CHECK (length(keypad_pairing) <= 8),
    settings TEXT NOT NULL CHECK (json_valid(settings)),
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    started_at TEXT,
    finished_at TEXT,
    winner_id INTEGER
) STRICT;

CREATE TABLE tournament_players (
    tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    seed INTEGER NOT NULL,
    group_no INTEGER,
    final_rank INTEGER,
    PRIMARY KEY (tournament_id, player_id)
) STRICT;

CREATE TABLE tournament_matches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    stage TEXT COLLATE NOCASE NOT NULL CHECK (length(stage) <= 8),
    round INTEGER NOT NULL,
    slot INTEGER NOT NULL,
    p1_id INTEGER,
    p2_id INTEGER,
    p1_from INTEGER,
    p2_from INTEGER,
    p1_kind TEXT CHECK (length(p1_kind) <= 1),
    p2_kind TEXT CHECK (length(p2_kind) <= 1),
    status TEXT COLLATE NOCASE NOT NULL DEFAULT 'pending' CHECK (length(status) <= 10),
    board INTEGER,
    settings TEXT NOT NULL CHECK (json_valid(settings)),
    game_id TEXT COLLATE NOCASE CHECK (length(game_id) <= 50),
    winner_id INTEGER,
    p1_legs INTEGER,
    p2_legs INTEGER,
    p1_sets INTEGER,
    p2_sets INTEGER,
    started_at TEXT,
    finished_at TEXT,
    claimed_by TEXT COLLATE NOCASE CHECK (length(claimed_by) <= 40),
    claim_label TEXT CHECK (length(claim_label) <= 40),
    claim_expires TEXT,
    p1_ref TEXT CHECK (length(p1_ref) <= 8),
    p2_ref TEXT CHECK (length(p2_ref) <= 8)
) STRICT;

CREATE TABLE tournament_board_clients (
    tournament_id INTEGER NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    board_no INTEGER NOT NULL,
    role TEXT COLLATE NOCASE NOT NULL CHECK (length(role) <= 8),
    client_id TEXT COLLATE NOCASE NOT NULL CHECK (length(client_id) <= 40),
    label TEXT CHECK (length(label) <= 40),
    last_seen TEXT NOT NULL,
    PRIMARY KEY (tournament_id, board_no, role, client_id)
) STRICT;

CREATE INDEX idx_game_player_stats_player ON game_player_stats (player_id);
CREATE INDEX idx_player_averages_player_date ON player_averages (player_id, date_time, id);
CREATE INDEX idx_cricket_stats_player ON cricket_player_stats (player_id);
CREATE INDEX idx_tournament_players_player ON tournament_players (player_id);
CREATE INDEX idx_tournament_matches_status ON tournament_matches (tournament_id, status);

CREATE TRIGGER touch_players AFTER UPDATE ON players
WHEN NEW.updated_at IS OLD.updated_at AND (
    NEW.id, NEW.name, NEW.email, NEW.allTimeTotalGamePoints, NEW.allTimeHighestTotal,
    NEW.allTimeCheckoutOpportunities, NEW.allTimeCheckoutQuote, NEW.allTimeSuccessfulCheckouts,
    NEW.allTimeAverage, NEW.allTimeThrows, NEW.allTimeLegsPlayed, NEW.allTimeSetsPlayed,
    NEW.allTimeGamesPlayed, NEW.allTimeLegsLost, NEW.allTimeSetsLost, NEW.allTimeGamesLost,
    NEW.allTimeLegsWon, NEW.allTimeSetsWon, NEW.allTimeGamesWon, NEW.allTime180s,
    NEW.allTime140s, NEW.allTime100plus, NEW.allTime60plus, NEW.created_at, NEW.is_guest
) IS NOT (
    OLD.id, OLD.name, OLD.email, OLD.allTimeTotalGamePoints, OLD.allTimeHighestTotal,
    OLD.allTimeCheckoutOpportunities, OLD.allTimeCheckoutQuote, OLD.allTimeSuccessfulCheckouts,
    OLD.allTimeAverage, OLD.allTimeThrows, OLD.allTimeLegsPlayed, OLD.allTimeSetsPlayed,
    OLD.allTimeGamesPlayed, OLD.allTimeLegsLost, OLD.allTimeSetsLost, OLD.allTimeGamesLost,
    OLD.allTimeLegsWon, OLD.allTimeSetsWon, OLD.allTimeGamesWon, OLD.allTime180s,
    OLD.allTime140s, OLD.allTime100plus, OLD.allTime60plus, OLD.created_at, OLD.is_guest
)
BEGIN
    UPDATE players SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
END;

CREATE TRIGGER touch_game_settings AFTER UPDATE ON game_settings
WHEN NEW.updated_at IS OLD.updated_at AND (
    NEW.id, NEW.game_type, NEW.checkin_rule, NEW.checkout_rule, NEW.sets, NEW.legs, NEW.game_format,
    NEW.created_at, NEW.speech_language, NEW.speech_type, NEW.email_summary,
    NEW.connect_config, NEW.cricket_config, NEW.around_config
) IS NOT (
    OLD.id, OLD.game_type, OLD.checkin_rule, OLD.checkout_rule, OLD.sets, OLD.legs, OLD.game_format,
    OLD.created_at, OLD.speech_language, OLD.speech_type, OLD.email_summary,
    OLD.connect_config, OLD.cricket_config, OLD.around_config
)
BEGIN
    UPDATE game_settings SET updated_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
END;

CREATE TRIGGER touch_active_games AFTER UPDATE ON active_games
WHEN NEW.updated_at IS OLD.updated_at AND (
    NEW.game_key COLLATE BINARY, NEW.state, NEW.version, NEW.client_id COLLATE BINARY, NEW.game_id COLLATE BINARY
) IS NOT (OLD.game_key, OLD.state, OLD.version, OLD.client_id, OLD.game_id)
BEGIN
    UPDATE active_games SET updated_at = CURRENT_TIMESTAMP WHERE game_key = NEW.game_key;
END;
`;
