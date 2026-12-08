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

require_once __DIR__ . '/stats_lib.php';
require_once __DIR__ . '/lib/db.php';
require_once __DIR__ . '/lib/cricket_stats.php';

function cricketReport(mysqli $db, string $gameId): ?array
{
    $type = $db->prepare('SELECT game_type FROM game_history WHERE game_id = ?');
    $type->bind_param('s', $gameId);
    $type->execute();
    if ($type->get_result()->fetch_column() !== 'cricket') return null;
    cricketEnsureStatsTable(dartsPdo());
    $stmt = $db->prepare("SELECT g.game_id, g.game_type, g.game_format, g.checkout_rule, g.num_sets, g.num_legs,
        g.game_start_datetime, g.game_end_datetime, g.game_duration, g.winner_id,
        s.player_id, p.name, p.email, s.total_game_points, s.game_average, s.game_throws,
        s.legs_won, s.legs_lost, s.sets_won, s.sets_lost, c.marks, c.target_hits
        FROM game_history g JOIN game_player_stats s ON s.game_id = g.game_id
        JOIN players p ON p.id = s.player_id
        LEFT JOIN cricket_player_stats c ON c.game_id = g.game_id AND c.player_id = s.player_id
        WHERE g.game_id = ? AND g.game_type = 'cricket'");
    $stmt->bind_param('s', $gameId);
    $stmt->execute();
    $rows = $stmt->get_result()->fetch_all(MYSQLI_ASSOC);
    if (!$rows) return null;
    $first = $rows[0];
    $players = [];
    foreach ($rows as $r) {
        $hits = json_decode((string) ($r['target_hits'] ?? ''), true);
        $hits = is_array($hits) ? $hits : [];
        $targetHits = [];
        foreach ([20, 19, 18, 17, 16, 15, 25] as $number) $targetHits[(string) $number] = max(0, (int) ($hits[$number] ?? 0));
        $players[] = [
            'id' => (int) $r['player_id'], 'name' => $r['name'], 'email' => $r['email'],
            'won' => (int) $r['winner_id'] === (int) $r['player_id'],
            'points' => (int) $r['total_game_points'], 'mpr' => (float) $r['game_average'],
            'darts' => (int) $r['game_throws'], 'marks' => $r['marks'] === null ? (int) round((float) $r['game_average'] * (int) $r['game_throws'] / 3) : (int) $r['marks'],
            'legs_won' => (int) $r['legs_won'], 'legs_lost' => (int) $r['legs_lost'],
            'sets_won' => (int) $r['sets_won'], 'sets_lost' => (int) $r['sets_lost'],
            'target_hits' => $targetHits,
            'target_hits_available' => $r['target_hits'] !== null,
        ];
    }
    usort($players, fn($a, $b) => [(int) $b['won'], $b['sets_won'], $b['legs_won'], $b['mpr']] <=> [(int) $a['won'], $a['sets_won'], $a['legs_won'], $a['mpr']]);
    $ids = [];
    $all = $db->query("SELECT game_id FROM game_history WHERE game_type = 'cricket' ORDER BY game_end_datetime, game_id");
    while ($row = $all->fetch_assoc()) $ids[] = $row['game_id'];
    $position = array_search($gameId, $ids, true);
    return [
        'game' => [
            'id' => $gameId, 'type' => 'cricket', 'format' => $first['game_format'],
            'variant' => $first['checkout_rule'], 'sets' => (int) $first['num_sets'], 'legs' => (int) $first['num_legs'],
            'start_ts' => strtotime($first['game_start_datetime']), 'end_ts' => strtotime($first['game_end_datetime']),
            'duration' => (int) $first['game_duration'], 'winner_id' => (int) $first['winner_id'],
            'darts_total' => array_sum(array_column($players, 'darts')),
            'legs_total' => array_sum(array_column($players, 'legs_won')),
        ],
        'players' => $players,
        'nav' => ['prev' => $position > 0 ? $ids[$position - 1] : null,
            'next' => $position < count($ids) - 1 ? $ids[$position + 1] : null,
            'number' => $position + 1, 'total' => count($ids)],
    ];
}
