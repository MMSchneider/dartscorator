<?php
// game_settings.email_summary: "send the statistics by e-mail after each game" (0 = off, the default).
// New installations get the column from sql/schema.sql. Databases that already exist get it here, on first use,
// so no manual migration is needed after an update. information_schema works on MySQL and MariaDB alike.

function ensureEmailSummaryColumn(PDO $pdo): bool
{
    static $available = null;
    if ($available !== null) {
        return $available;
    }
    try {
        $exists = (int) $pdo->query(
            "SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'game_settings' AND COLUMN_NAME = 'email_summary'"
        )->fetchColumn();
        if ($exists === 0) {
            $pdo->exec("ALTER TABLE game_settings ADD COLUMN email_summary TINYINT(1) NOT NULL DEFAULT 0");
        }
        return $available = true;
    } catch (PDOException $e) {
        // E.g. the database user may not alter tables: the option then stays off instead of breaking the settings
        error_log('game_settings.email_summary is not available: ' . $e->getMessage());
        return $available = false;
    }
}
