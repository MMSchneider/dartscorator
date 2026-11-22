<?php
// One aggregate row per player and Cricket game. No individual darts or 0 entries are stored.
function cricketEnsureStatsTable(PDO $pdo): void
{
    $pdo->exec("CREATE TABLE IF NOT EXISTS cricket_player_stats (
        game_id VARCHAR(50) NOT NULL,
        player_id INT NOT NULL,
        marks INT NOT NULL DEFAULT 0,
        target_hits TEXT NOT NULL,
        PRIMARY KEY (game_id, player_id),
        KEY cricket_player_id (player_id),
        CONSTRAINT cricket_stats_game FOREIGN KEY (game_id) REFERENCES game_history(game_id) ON DELETE CASCADE,
        CONSTRAINT cricket_stats_player FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
}

function cricketTargetHits($input): array
{
    $input = is_array($input) ? $input : [];
    $hits = [];
    foreach ([20, 19, 18, 17, 16, 15, 25] as $number) {
        $hits[(string) $number] = min(100000, max(0, (int) ($input[$number] ?? 0)));
    }
    return $hits;
}
