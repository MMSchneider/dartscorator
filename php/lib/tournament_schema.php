<?php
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
    $done = true;
}
