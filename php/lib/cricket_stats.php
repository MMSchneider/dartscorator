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
