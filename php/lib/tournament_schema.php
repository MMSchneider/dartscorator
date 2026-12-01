<?php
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

// Tables of the tournaments. New installations get them from sql/schema.sql, existing databases here on first use
// (CREATE TABLE IF NOT EXISTS), so no manual migration is needed after an update.

require_once __DIR__ . '/db.php';

function tournamentEnsureGuestColumn(PDO $pdo): void
{
    static $done = false;
    if ($done) {
        return;
    }
    $exists = (int) $pdo->query(
        "SELECT COUNT(*) FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'players' AND COLUMN_NAME = 'is_guest'"
    )->fetchColumn();
    if ($exists === 0) {
        // players created on the fly in a tournament setup; they are not offered in the normal player list
        $pdo->exec('ALTER TABLE players ADD COLUMN is_guest TINYINT(1) NOT NULL DEFAULT 0');
    }
    $done = true;
}

function tournamentEnsureSchema(PDO $pdo): void
{
    static $done = false;
    if ($done) {
        return;
    }
    tournamentEnsureGuestColumn($pdo);

    $pdo->exec(
        "CREATE TABLE IF NOT EXISTS tournaments (
            id               INT AUTO_INCREMENT PRIMARY KEY,
            name             VARCHAR(100) NOT NULL,
            format           VARCHAR(20)  NOT NULL,
            status           VARCHAR(12)  NOT NULL DEFAULT 'setup',
            boards           TINYINT      NOT NULL DEFAULT 1,
            admin_pin_hash   VARCHAR(255) NOT NULL,
            pin_failures     INT          NOT NULL DEFAULT 0,
            pin_locked_until DATETIME     NULL,
            keypad_pairing   VARCHAR(8)   NOT NULL DEFAULT 'both',
            settings         LONGTEXT     NOT NULL,
            version          INT          NOT NULL DEFAULT 1,
            created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
            started_at       DATETIME     NULL,
            finished_at      DATETIME     NULL,
            winner_id        INT          NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"
    );
    $pdo->exec(
        "CREATE TABLE IF NOT EXISTS tournament_players (
            tournament_id INT NOT NULL,
            player_id     INT NOT NULL,
            seed          INT NOT NULL,
            group_no      TINYINT NULL,
            final_rank    INT NULL,
            PRIMARY KEY (tournament_id, player_id),
            FOREIGN KEY (tournament_id) REFERENCES tournaments(id) ON DELETE CASCADE,
            FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"
    );
    $pdo->exec(
        "CREATE TABLE IF NOT EXISTS tournament_matches (
            id            INT AUTO_INCREMENT PRIMARY KEY,
            tournament_id INT NOT NULL,
            stage         VARCHAR(8) NOT NULL,
            round         INT NOT NULL,
            slot          INT NOT NULL,
            p1_id         INT NULL,
            p2_id         INT NULL,
            p1_from       INT NULL,
            p2_from       INT NULL,
            p1_kind       CHAR(1) NULL,
            p2_kind       CHAR(1) NULL,
            status        VARCHAR(10) NOT NULL DEFAULT 'pending',
            board         TINYINT NULL,
            settings      LONGTEXT NOT NULL,
            game_id       VARCHAR(50) NULL,
            winner_id     INT NULL,
            p1_legs       INT NULL,
            p2_legs       INT NULL,
            p1_sets       INT NULL,
            p2_sets       INT NULL,
            started_at    DATETIME NULL,
            finished_at   DATETIME NULL,
            KEY (tournament_id, status),
            FOREIGN KEY (tournament_id) REFERENCES tournaments(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"
    );
    $pdo->exec(
        "CREATE TABLE IF NOT EXISTS tournament_board_clients (
            tournament_id INT NOT NULL,
            board_no      TINYINT NOT NULL,
            role          VARCHAR(8) NOT NULL,
            client_id     VARCHAR(40) NOT NULL,
            label         VARCHAR(40) NULL,
            last_seen     DATETIME NOT NULL,
            PRIMARY KEY (tournament_id, board_no, role, client_id),
            FOREIGN KEY (tournament_id) REFERENCES tournaments(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"
    );
    // phase 2: claim (lease) of a match by a scoring device
    tournamentEnsureColumn($pdo, 'tournament_matches', 'claimed_by', 'VARCHAR(40) NULL');
    tournamentEnsureColumn($pdo, 'tournament_matches', 'claim_label', 'VARCHAR(40) NULL');
    tournamentEnsureColumn($pdo, 'tournament_matches', 'claim_expires', 'DATETIME NULL');
    // groups + knock-out: a slot of the knock-out stage that is filled when a group is finished ("G2:1" = first of group 2)
    tournamentEnsureColumn($pdo, 'tournament_matches', 'p1_ref', 'VARCHAR(8) NULL');
    tournamentEnsureColumn($pdo, 'tournament_matches', 'p2_ref', 'VARCHAR(8) NULL');
    // games of a tournament are ordinary games in the history, linked to their match
    try {
        tournamentEnsureColumn($pdo, 'game_history', 'tournament_id', 'INT NULL');
        tournamentEnsureColumn($pdo, 'game_history', 'tournament_match_id', 'INT NULL');
    } catch (PDOException $e) {
        error_log('game_history is not available yet: ' . $e->getMessage());
    }
    $done = true;
}

function tournamentEnsureColumn(PDO $pdo, string $table, string $column, string $definition): void
{
    $stmt = $pdo->prepare(
        'SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?'
    );
    $stmt->execute([$table, $column]);
    if ((int) $stmt->fetchColumn() === 0) {
        $pdo->exec("ALTER TABLE $table ADD COLUMN $column $definition");
    }
}
