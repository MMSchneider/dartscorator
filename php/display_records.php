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

// Data for the slides "Head to head" and "Records" of the display of a single game (js/displayGame.js).
//   GET                    the players selected for the game (selected_players), the records of the club
//   GET ?players=1,2,3     these players
//   GET ?names=Mike,Max    the players with these names (the players of the running game)
//
// {
//   players:     [{id, name, rank, players_total, games, wins, win_rate, average, best_avg, highest, n180, co_rate, form: [W|L...], streak}],
//   pairs:       [{a, b, games, a_wins, b_wins}]   head to head of the players among each other (only pairs that played)
//   records:     {best_average, highest_round, most_180s, best_checkout, longest_game, shortest_game, most_wins}: {value, name, ts}
//   club:        {games, players}
// }

header('Content-Type: application/json');
header('Cache-Control: no-store');
ini_set('display_errors', 0);

require_once __DIR__ . '/stats_profiles.php';

try {
    $db = statsConnect();
    $rows = statsLoadRows($db);
    $agg = statsAggregatePlayers($rows);

    $requested = array_values(array_unique(array_filter(array_map('intval', explode(',', (string) ($_GET['players'] ?? ''))))));
    // ?names=Mike,Max (the players of the running game) is looked up by name
    $wanted = array_values(array_filter(array_map('trim', explode(',', (string) ($_GET['names'] ?? '')))));
    if (!$requested && $wanted) {
        $result = $db->query('SELECT id, name FROM players');
        $byName = [];
        while ($result && ($r = $result->fetch_assoc())) {
            $byName[mb_strtolower($r['name'])] = (int) $r['id'];
        }
        foreach ($wanted as $name) {
            if (isset($byName[mb_strtolower($name)])) {
                $requested[] = $byName[mb_strtolower($name)];
            }
        }
    }
    if (!$requested) {
        $result = $db->query('SELECT player_id FROM selected_players ORDER BY position');
        while ($result && ($r = $result->fetch_assoc())) {
            $requested[] = (int) $r['player_id'];
        }
    }
    $requested = array_slice($requested, 0, 8);

    $names = [];
    $result = $db->query('SELECT id, name FROM players');
    while ($result && ($r = $result->fetch_assoc())) {
        $names[(int) $r['id']] = $r['name'];
    }

    $profiles = [];
    foreach (statsBuildProfiles($rows, $requested) as $p) {
        $profiles[(int) $p['id']] = [
            'id' => (int) $p['id'], 'name' => $p['name'], 'rank' => $p['rank'], 'players_total' => $p['players_total'],
            'games' => $p['games'], 'wins' => $p['wins'], 'win_rate' => round($p['win_rate'], 1),
            'average' => round($p['average'], 1), 'best_avg' => round($p['best_avg'], 1), 'highest' => $p['highest'], 'n180' => $p['n180'],
            'co_rate' => round($p['co_rate'], 1), 'form' => array_slice($p['form'], -5), 'streak' => $p['streak'],
        ];
    }
    // the players of the game in their order, also those without any game
    $players = [];
    foreach ($requested as $id) {
        if (!isset($names[$id])) {
            continue;
        }
        $players[] = $profiles[$id] ?? [
            'id' => $id, 'name' => $names[$id], 'rank' => null, 'players_total' => count($agg), 'games' => 0, 'wins' => 0, 'win_rate' => 0,
            'average' => 0, 'best_avg' => 0, 'highest' => 0, 'n180' => 0, 'co_rate' => 0, 'form' => [], 'streak' => null,
        ];
    }

    $shown = array_column($players, 'id');
    $pairs = [];
    foreach (statsHeadToHead($rows) as $pair) {
        if (in_array($pair['a'], $shown, true) && in_array($pair['b'], $shown, true) && $pair['games'] > 0) {
            $pairs[] = $pair;
        }
    }

    $records = [];
    foreach (statsRecords($rows) as $key => $record) {
        $records[$key] = ['value' => $record['value'], 'name' => $record['name'] ?? null, 'names' => $record['names'] ?? null, 'ts' => $record['ts']];
    }
    $wins = statsLeaderboard($agg);
    if ($wins && $wins[0]['wins'] > 0) {
        $records['most_wins'] = ['value' => $wins[0]['wins'], 'name' => $wins[0]['name'], 'names' => null, 'ts' => null];
    }

    echo json_encode([
        'players' => $players,
        'pairs' => $pairs,
        'records' => (object) $records,
        'club' => ['games' => count(statsGroupByGame($rows)), 'players' => count($agg)],
        'server_time' => time(),
    ]);
} catch (Throwable $e) {
    error_log('display_records.php: ' . $e->getMessage());
    http_response_code(500);
    echo json_encode(['error' => 'The records are not available']);
}
