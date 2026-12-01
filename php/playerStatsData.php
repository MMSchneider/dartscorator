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

// Data for the Player Statistics page (playerStats.html).
//   GET ?players=1,2,3   players to show; without it the players selected for the game, or the most active ones
//       &period=all|12m|30d
// Returns the picker list of all players, the profiles of the shown players, the head-to-head records between them,
// the activity per month and their recent games.

header('Content-Type: application/json');
header('Cache-Control: no-store');
ini_set('display_errors', 0);

require_once __DIR__ . '/stats_profiles.php';

try {
    $db = statsConnect();
    $period = statsPeriod($_GET['period'] ?? 'all');
    $rows = statsLoadRows($db, statsPeriodSince($period));
    $agg = statsAggregatePlayers($rows);

    // All players for the picker (also those without games in the period)
    $all = [];
    $result = $db->query('SELECT id, name FROM players ORDER BY name');
    while ($result && ($r = $result->fetch_assoc())) {
        $id = (int) $r['id'];
        $all[] = ['id' => $id, 'name' => $r['name'], 'games' => $agg[$id]['games'] ?? 0];
    }

    // Which players to show
    $requested = array_values(array_unique(array_filter(array_map('intval', explode(',', (string) ($_GET['players'] ?? ''))))));
    $source = 'url';
    if (!$requested) {
        $source = 'selected';
        $result = $db->query('SELECT player_id FROM selected_players ORDER BY position');
        while ($result && ($r = $result->fetch_assoc())) {
            $requested[] = (int) $r['player_id'];
        }
    }
    if (!$requested) {
        $source = 'active';
        $active = $agg;
        uasort($active, function ($a, $b) { return $b['games'] <=> $a['games']; });
        $requested = array_slice(array_keys($active), 0, 3);
    }
    $known = array_column($all, 'id');
    $requested = array_values(array_filter($requested, function ($id) use ($known) { return in_array($id, $known, true); }));

    $profiles = statsBuildProfiles($rows, $requested);
    $shown = array_column($profiles, 'id');

    $pairs = [];
    foreach (statsHeadToHead($rows) as $pair) {
        if (in_array($pair['a'], $shown, true) && in_array($pair['b'], $shown, true)) {
            $pairs[] = $pair;
        }
    }

    // Games per month of the shown players (each game once)
    $activity = [];
    foreach (statsMonthKeys(12) as $key => $m) {
        $activity[$key] = $m + ['games' => 0];
    }
    foreach (statsGroupByGame($rows) as $game) {
        if (!array_intersect(array_column($game['rows'], 'player_id'), $shown)) {
            continue;
        }
        $key = date('Y-m', $game['game']['end_ts']);
        if (isset($activity[$key])) {
            $activity[$key]['games']++;
        }
    }

    // Tournament record of the shown players (empty when the tournament tables do not exist yet)
    $tournaments = (object) [];
    try {
        require_once __DIR__ . '/lib/tournament_stats.php';
        $tournaments = (object) tournamentPlayerRecords(dartsPdo(), $shown);
    } catch (Throwable $e) {
        error_log('playerStatsData.php: tournament record: ' . $e->getMessage());
    }

    echo json_encode([
        'period' => $period,
        'periods' => STATS_PERIODS,
        'source' => $source,
        'all_players' => $all,
        'selected' => $requested,
        'profiles' => $profiles,
        'tournaments' => $tournaments,
        'pairs' => $pairs,
        'activity' => array_values($activity),
        'recent' => statsRecentGamesFor($rows, $shown),
        'server_time' => time(),
    ]);
} catch (Throwable $e) {
    http_response_code(500);
    echo json_encode(['error' => $e->getMessage()]);
}
