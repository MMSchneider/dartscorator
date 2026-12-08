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

// Statistics for the e-mail reports (game summary, overall / player statistics) and the game history page.
// Everything is computed in PHP from game_history + game_player_stats, so the numbers do not depend on the
// all-time columns of the players table (which are updated asynchronously after a game).
//
// Meaning of the stored values (see js/GameData.js):
//   game_average  3-dart average of the game          game_throws  darts thrown      total_game_points  points scored
//   num_180s      rounds of exactly 180               num_140s     rounds of exactly 140
//   num_100plus   rounds of 100 or more (includes 180/140)           num_60plus  rounds of 60 or more (includes 100+)
// The winner of a game is game_history.winner_id.

const STATS_PERIODS = ['all' => 'All time', '12m' => 'Last 12 months', '30d' => 'Last 30 days'];
const STATS_MIN_DARTS = 9; // games with fewer darts do not count for averages / records

function statsConnect(): mysqli
{
    $config = require __DIR__ . '/config.php';
    mysqli_report(MYSQLI_REPORT_OFF);
    $db = new mysqli($config['host'], $config['username'], $config['password'], $config['database']);
    if ($db->connect_error) {
        throw new RuntimeException('Database connection failed: ' . $db->connect_error);
    }
    $db->set_charset('utf8mb4');
    return $db;
}

function statsPeriod($value): string
{
    return is_string($value) && isset(STATS_PERIODS[$value]) ? $value : 'all';
}

function statsPeriodSince(string $period): ?int
{
    if ($period === '12m') {
        return strtotime('-12 months');
    }
    if ($period === '30d') {
        return strtotime('-30 days');
    }
    return null;
}

// All player results of scored games, oldest game first. Cricket is included only for the game-history list;
// X01 aggregate averages and records keep their own population.
function statsLoadRows(mysqli $db, ?int $sinceTs = null, bool $includeTargetGames = false): array
{
    $filter = $includeTargetGames ? "g.game_type <> 'connect4'" : "g.game_type NOT IN ('connect4', 'cricket', 'around')";
    $sql = "SELECT g.game_id, g.game_type, g.game_format, g.checkin_rule, g.checkout_rule, g.num_sets, g.num_legs,
                   g.game_start_datetime, g.game_end_datetime, g.game_duration, g.winner_id,
                   s.player_id, p.name, p.email,
                   s.total_game_points, s.highest_total, s.checkout_opportunities, s.successful_checkouts,
                   s.game_average, s.game_throws, s.legs_won, s.legs_lost, s.sets_won, s.sets_lost,
                   s.num_180s, s.num_140s, s.num_100plus, s.num_60plus
            FROM game_history g
            JOIN game_player_stats s ON s.game_id = g.game_id
            JOIN players p ON p.id = s.player_id
            WHERE $filter
            ORDER BY g.game_end_datetime ASC, g.game_id ASC, s.id ASC";
    $result = $db->query($sql);
    if (!$result) {
        throw new RuntimeException('Cannot read the game statistics: ' . $db->error);
    }
    $rows = [];
    while ($r = $result->fetch_assoc()) {
        $row = [
            'game_id' => (string) $r['game_id'],
            'game_type' => (string) $r['game_type'],
            'game_format' => (string) $r['game_format'],
            'checkin' => (string) $r['checkin_rule'],
            'checkout' => (string) $r['checkout_rule'],
            'num_sets' => (int) $r['num_sets'],
            'num_legs' => (int) $r['num_legs'],
            'start_ts' => strtotime($r['game_start_datetime']) ?: 0,
            'end_ts' => strtotime($r['game_end_datetime']) ?: 0,
            'duration' => (int) $r['game_duration'],
            'winner_id' => $r['winner_id'] === null ? null : (int) $r['winner_id'],
            'player_id' => (int) $r['player_id'],
            'name' => (string) $r['name'],
            'email' => (string) $r['email'],
            'points' => (int) $r['total_game_points'],
            'highest' => (int) $r['highest_total'],
            'co_opps' => (int) $r['checkout_opportunities'],
            'co_hits' => (int) $r['successful_checkouts'],
            'average' => (float) $r['game_average'],
            'darts' => (int) $r['game_throws'],
            'legs_won' => (int) $r['legs_won'],
            'legs_lost' => (int) $r['legs_lost'],
            'sets_won' => (int) $r['sets_won'],
            'sets_lost' => (int) $r['sets_lost'],
            'n180' => (int) $r['num_180s'],
            'n140' => (int) $r['num_140s'],
            'n100' => (int) $r['num_100plus'],
            'n60' => (int) $r['num_60plus'],
        ];
        $row['won'] = $row['winner_id'] !== null && $row['winner_id'] === $row['player_id'];
        if ($sinceTs === null || $row['end_ts'] >= $sinceTs) {
            $rows[] = $row;
        }
    }
    return $rows;
}

// [game_id => ['game' => first row of the game, 'rows' => [player rows]]], in chronological order
function statsGroupByGame(array $rows): array
{
    $games = [];
    foreach ($rows as $row) {
        if (!isset($games[$row['game_id']])) {
            $games[$row['game_id']] = ['game' => $row, 'rows' => []];
        }
        $games[$row['game_id']]['rows'][] = $row;
    }
    return $games;
}

function statsAroundReport(mysqli $db, string $gameId): ?array
{
    $type = $db->prepare("SELECT 1 FROM game_history WHERE game_id = ? AND game_type = 'around'");
    $type->bind_param('s', $gameId);
    $type->execute();
    if (!$type->get_result()->fetch_column()) {
        return null;
    }

    $rows = array_filter(statsLoadRows($db, null, true), fn($row) => $row['game_type'] === 'around');
    $games = statsGroupByGame($rows);
    if (!isset($games[$gameId])) {
        return null;
    }
    $game = $games[$gameId]['game'];
    $players = $games[$gameId]['rows'];
    usort($players, fn($a, $b) => [$b['won'], $b['sets_won'], $b['legs_won'], $b['points']] <=> [$a['won'], $a['sets_won'], $a['legs_won'], $a['points']]);
    $ids = array_map('strval', array_keys($games));
    $position = array_search($gameId, $ids, true);
    return [
        'game' => [
            'id' => $gameId, 'type' => 'around', 'format' => $game['game_format'],
            'direction' => $game['checkin'], 'finish' => $game['checkout'],
            'sets' => $game['num_sets'], 'legs' => $game['num_legs'],
            'end_ts' => $game['end_ts'], 'duration' => $game['duration'],
            'legs_total' => array_sum(array_column($players, 'legs_won')),
            'darts_total' => array_sum(array_column($players, 'darts')),
        ],
        'players' => array_map(fn($p) => [
            'id' => $p['player_id'], 'name' => $p['name'], 'email' => $p['email'], 'won' => $p['won'],
            'hits' => $p['points'], 'darts' => $p['darts'], 'legs_won' => $p['legs_won'], 'sets_won' => $p['sets_won'],
        ], $players),
        'nav' => ['prev' => $ids[$position - 1] ?? null, 'next' => $ids[$position + 1] ?? null,
            'number' => $position + 1, 'total' => count($ids)],
    ];
}

function statsRatio(float $a, float $b): float
{
    return $b > 0 ? $a / $b : 0.0;
}

// Aggregated statistics per player (key = player id) from chronologically ordered rows
function statsAggregatePlayers(array $rows): array
{
    $players = [];
    foreach ($rows as $r) {
        $id = $r['player_id'];
        if (!isset($players[$id])) {
            $players[$id] = [
                'id' => $id, 'name' => $r['name'], 'email' => $r['email'],
                'games' => 0, 'wins' => 0, 'darts' => 0, 'points' => 0, 'highest' => 0,
                'n180' => 0, 'n140' => 0, 'n100' => 0, 'n60' => 0, 'co_opps' => 0, 'co_hits' => 0,
                'legs_won' => 0, 'legs_lost' => 0, 'sets_won' => 0, 'sets_lost' => 0,
                'best_avg' => 0.0, 'best_avg_game' => null, 'first_ts' => $r['end_ts'], 'last_ts' => $r['end_ts'],
                'results' => [], 'series' => [], 'best_streak' => 0, 'run' => 0,
            ];
        }
        $p = &$players[$id];
        $p['name'] = $r['name'];
        $p['email'] = $r['email'] !== '' ? $r['email'] : $p['email'];
        $p['games']++;
        $p['wins'] += $r['won'] ? 1 : 0;
        foreach (['darts', 'points', 'n180', 'n140', 'n100', 'n60', 'co_opps', 'co_hits', 'legs_won', 'legs_lost', 'sets_won', 'sets_lost'] as $key) {
            $p[$key] += $r[$key];
        }
        $p['highest'] = max($p['highest'], $r['highest']);
        $p['last_ts'] = $r['end_ts'];
        $p['results'][] = $r['won'] ? 'W' : 'L';
        if ($r['darts'] >= STATS_MIN_DARTS) {
            $p['series'][] = ['ts' => $r['end_ts'], 'avg' => $r['average']];
            if ($r['average'] > $p['best_avg']) {
                $p['best_avg'] = $r['average'];
                $p['best_avg_game'] = $r['game_id'];
            }
        }
        $p['run'] = $r['won'] ? $p['run'] + 1 : 0;
        $p['best_streak'] = max($p['best_streak'], $p['run']);
        unset($p);
    }
    foreach ($players as &$p) {
        $p['losses'] = $p['games'] - $p['wins'];
        $p['win_rate'] = statsRatio($p['wins'], $p['games']) * 100;
        $p['average'] = statsRatio($p['points'], $p['darts']) * 3;
        $p['rounds'] = $p['darts'] / 3;
        $p['co_rate'] = statsRatio($p['co_hits'], $p['co_opps']) * 100;
        $p['rate60'] = statsRatio($p['n60'], $p['rounds']) * 100;
        $p['rate100'] = statsRatio($p['n100'], $p['rounds']) * 100;
        $p['form'] = array_slice($p['results'], -5);
        $p['streak'] = ['type' => '', 'length' => 0];
        for ($i = count($p['results']) - 1; $i >= 0; $i--) {
            if ($p['streak']['length'] === 0) {
                $p['streak'] = ['type' => $p['results'][$i], 'length' => 1];
            } elseif ($p['results'][$i] === $p['streak']['type']) {
                $p['streak']['length']++;
            } else {
                break;
            }
        }
        $lastAverages = array_slice(array_column($p['series'], 'avg'), -5);
        $p['recent_avg'] = $lastAverages ? array_sum($lastAverages) / count($lastAverages) : null;
    }
    unset($p);
    return $players;
}

// Head-to-head records. Key "a|b" with a < b: games = games both played, wins = [a => n, b => n]
function statsHeadToHead(array $rows): array
{
    $pairs = [];
    foreach (statsGroupByGame($rows) as $game) {
        $ids = array_column($game['rows'], 'player_id');
        sort($ids);
        $winner = $game['game']['winner_id'];
        for ($i = 0; $i < count($ids); $i++) {
            for ($j = $i + 1; $j < count($ids); $j++) {
                $key = $ids[$i] . '|' . $ids[$j];
                if (!isset($pairs[$key])) {
                    $pairs[$key] = ['a' => $ids[$i], 'b' => $ids[$j], 'games' => 0, 'a_wins' => 0, 'b_wins' => 0];
                }
                $pairs[$key]['games']++;
                if ($winner === $ids[$i]) {
                    $pairs[$key]['a_wins']++;
                } elseif ($winner === $ids[$j]) {
                    $pairs[$key]['b_wins']++;
                }
            }
        }
    }
    return $pairs;
}

// Record of $a against $b: ['games' => n, 'wins' => n, 'losses' => n]
function statsHeadToHeadFor(array $pairs, int $a, int $b): array
{
    $key = min($a, $b) . '|' . max($a, $b);
    if (!isset($pairs[$key])) {
        return ['games' => 0, 'wins' => 0, 'losses' => 0];
    }
    $aIsFirst = $pairs[$key]['a'] === $a;
    return [
        'games' => $pairs[$key]['games'],
        'wins' => $aIsFirst ? $pairs[$key]['a_wins'] : $pairs[$key]['b_wins'],
        'losses' => $aIsFirst ? $pairs[$key]['b_wins'] : $pairs[$key]['a_wins'],
    ];
}

// Opponent names of one row in a game: "Sam", "Sam & Alex"
function statsOpponents(array $gameRows, int $playerId): array
{
    $names = [];
    foreach ($gameRows as $r) {
        if ($r['player_id'] !== $playerId) {
            $names[] = $r['name'];
        }
    }
    return $names;
}

// Records over all rows: each entry has the player, the value, the game date and the opponents.
// $consider = the rows that may hold a record (e.g. only the selected players), $all = every row (for opponents).
function statsRecords(array $rows, ?array $all = null): array
{
    $games = statsGroupByGame($all ?? $rows);
    $records = [];
    $consider = function (string $key, array $row, float $value, bool $higher = true) use (&$records, $games) {
        if (!isset($records[$key]) || ($higher ? $value > $records[$key]['value'] : $value < $records[$key]['value'])) {
            $records[$key] = [
                'value' => $value, 'name' => $row['name'], 'ts' => $row['end_ts'], 'game_id' => $row['game_id'],
                'opponents' => statsOpponents($games[$row['game_id']]['rows'], $row['player_id']),
                'row' => $row,
            ];
        }
    };
    $consideredGames = [];
    foreach ($rows as $r) {
        $consideredGames[$r['game_id']] = true;
        if ($r['darts'] >= STATS_MIN_DARTS) {
            $consider('best_average', $r, $r['average']);
        }
        if ($r['highest'] > 0) {
            $consider('highest_round', $r, $r['highest']);
        }
        if ($r['n180'] > 0) {
            $consider('most_180s', $r, $r['n180']);
        }
        if ($r['co_opps'] >= 3) {
            $consider('best_checkout', $r, $r['co_hits'] / $r['co_opps'] * 100);
        }
    }
    foreach ($games as $game) {
        $g = $game['game'];
        if ($g['duration'] > 0 && isset($consideredGames[$g['game_id']])) {
            foreach (['longest_game' => true, 'shortest_game' => false] as $key => $higher) {
                if (!isset($records[$key]) || ($higher ? $g['duration'] > $records[$key]['value'] : $g['duration'] < $records[$key]['value'])) {
                    $records[$key] = [
                        'value' => $g['duration'], 'ts' => $g['end_ts'], 'game_id' => $g['game_id'],
                        'names' => array_column($game['rows'], 'name'),
                    ];
                }
            }
        }
    }
    return $records;
}

// Games per month for the last $months months (oldest first), counting every game once
function statsMonthlyActivity(array $rows, int $months = 6): array
{
    $counts = [];
    $now = new DateTime('first day of this month');
    for ($i = $months - 1; $i >= 0; $i--) {
        $m = (clone $now)->modify("-$i months");
        $counts[$m->format('Y-m')] = ['label' => $m->format('M'), 'year' => $m->format('Y'), 'games' => 0];
    }
    foreach (statsGroupByGame($rows) as $game) {
        $key = date('Y-m', $game['game']['end_ts']);
        if (isset($counts[$key])) {
            $counts[$key]['games']++;
        }
    }
    return array_values($counts);
}

// Overall figures of a set of rows
function statsTotals(array $rows): array
{
    $games = statsGroupByGame($rows);
    $totals = ['games' => count($games), 'players' => count(array_unique(array_column($rows, 'player_id'))),
        'seconds' => 0, 'darts' => 0, 'points' => 0, 'n180' => 0, 'highest' => 0, 'first_ts' => null, 'last_ts' => null];
    foreach ($games as $game) {
        $totals['seconds'] += $game['game']['duration'];
        $totals['first_ts'] = $totals['first_ts'] === null ? $game['game']['end_ts'] : min($totals['first_ts'], $game['game']['end_ts']);
        $totals['last_ts'] = $totals['last_ts'] === null ? $game['game']['end_ts'] : max($totals['last_ts'], $game['game']['end_ts']);
    }
    foreach ($rows as $r) {
        $totals['darts'] += $r['darts'];
        $totals['points'] += $r['points'];
        $totals['n180'] += $r['n180'];
        $totals['highest'] = max($totals['highest'], $r['highest']);
    }
    $totals['average'] = statsRatio($totals['points'], $totals['darts']) * 3;
    return $totals;
}

// Chart series: for each player the last $limit game averages [[ts, avg], ...]
function statsChartSeries(array $players, int $limit = 12): array
{
    $series = [];
    foreach ($players as $p) {
        if (count($p['series']) >= 1) {
            $series[] = ['name' => $p['name'], 'points' => array_slice($p['series'], -$limit)];
        }
    }
    return $series;
}

// Players with at least one game, best first: wins, then win rate, then average
function statsLeaderboard(array $players): array
{
    $list = array_values($players);
    usort($list, function ($a, $b) {
        return [$b['wins'], $b['win_rate'], $b['average']] <=> [$a['wins'], $a['win_rate'], $a['average']];
    });
    return $list;
}

// ---------------------------------------------------------------------------------------------------------------
// Report of one game with comparison to the history of the players before the game
// ---------------------------------------------------------------------------------------------------------------
function statsGameReport(mysqli $db, string $gameId): ?array
{
    $allRows = statsLoadRows($db);
    $games = statsGroupByGame($allRows);
    if (!isset($games[$gameId])) {
        return null;
    }
    $current = $games[$gameId];
    $g = $current['game'];
    $gameRows = $current['rows'];
    $playerIds = array_column($gameRows, 'player_id');

    $before = array_values(array_filter($allRows, function ($r) use ($gameId, $g) {
        return $r['game_id'] !== $gameId && $r['end_ts'] <= $g['end_ts'];
    }));
    $beforeAgg = statsAggregatePlayers($before);
    $untilNow = array_values(array_filter($allRows, function ($r) use ($g) {
        return $r['end_ts'] <= $g['end_ts'];
    }));
    $nowAgg = statsAggregatePlayers($untilNow);
    $pairs = statsHeadToHead($untilNow);

    // Podium order: winner, then sets, legs, average
    usort($gameRows, function ($a, $b) {
        return [(int) $b['won'], $b['sets_won'], $b['legs_won'], $b['average']] <=> [(int) $a['won'], $a['sets_won'], $a['legs_won'], $a['average']];
    });
    $players = [];
    foreach ($gameRows as $i => $r) {
        $rounds = $r['darts'] / 3;
        $r['rank'] = $i + 1;
        $r['rounds'] = $rounds;
        $r['co_rate'] = statsRatio($r['co_hits'], $r['co_opps']) * 100;
        $r['rate60'] = statsRatio($r['n60'], $rounds) * 100;
        $r['prev'] = $beforeAgg[$r['player_id']] ?? null;
        $r['total'] = $nowAgg[$r['player_id']] ?? null;
        $players[] = $r;
    }

    $legsTotal = array_sum(array_column($players, 'legs_won'));
    $similar = array_filter($games, function ($game) use ($gameId, $g) {
        return $game['game']['game_id'] !== $gameId && $game['game']['game_type'] === $g['game_type']
            && $game['game']['duration'] > 0 && $game['game']['end_ts'] <= $g['end_ts'];
    });
    $avgDuration = $similar ? array_sum(array_map(function ($x) { return $x['game']['duration']; }, $similar)) / count($similar) : null;

    $report = [
        'game' => $g + ['legs_total' => $legsTotal, 'darts_total' => array_sum(array_column($players, 'darts'))],
        'players' => $players,
        'pairs' => $pairs,
        'avg_duration' => $avgDuration,
        'similar_games' => count($similar),
        'series' => statsChartSeries(array_intersect_key($nowAgg, array_flip($playerIds))),
        'standings' => statsLeaderboard(array_intersect_key($nowAgg, array_flip($playerIds))),
    ];
    $report['insights'] = statsGameInsights($report);
    return $report;
}

function statsOrdinal(int $n): string
{
    $mod100 = $n % 100;
    if ($mod100 >= 11 && $mod100 <= 13) {
        return $n . 'th';
    }
    $suffix = [1 => 'st', 2 => 'nd', 3 => 'rd'][$n % 10] ?? 'th';
    return $n . $suffix;
}

function statsFormatDuration(int $seconds): string
{
    $h = intdiv($seconds, 3600);
    $m = intdiv($seconds % 3600, 60);
    $s = $seconds % 60;
    return $h > 0 ? sprintf('%d:%02d:%02d', $h, $m, $s) : sprintf('%d:%02d', $m, $s);
}

// Short facts for the game report, most interesting first
function statsGameInsights(array $report): array
{
    $players = $report['players'];
    $g = $report['game'];
    $insights = [];
    $add = function (string $icon, string $text) use (&$insights) {
        $insights[] = ['icon' => $icon, 'text' => $text];
    };

    $winner = null;
    foreach ($players as $p) {
        if ($p['won']) {
            $winner = $p;
        }
    }
    if ($winner) {
        $score = $g['num_sets'] > 1
            ? $winner['sets_won'] . ' sets to ' . ($players[1]['sets_won'] ?? 0)
            : $winner['legs_won'] . ' legs to ' . ($players[1]['legs_won'] ?? 0);
        if (count($players) === 2) {
            $add('trophy', $winner['name'] . ' wins ' . $score . ' against ' . $players[1]['name'] . '.');
        } else {
            $add('trophy', $winner['name'] . ' wins the game against ' . (count($players) - 1) . ' opponents.');
        }
    }

    foreach ($players as $p) {
        $prev = $p['prev'];
        if ($prev && $prev['games'] >= 1 && $p['darts'] >= STATS_MIN_DARTS && $prev['average'] > 0) {
            $diff = $p['average'] - $prev['average'];
            if ($prev['games'] >= 3 && abs($diff) >= 0.5) {
                $add($diff > 0 ? 'up' : 'down', sprintf(
                    '%s averaged %.1f, %.1f %s the average of %.1f over the previous %d games.',
                    $p['name'], $p['average'], abs($diff), $diff > 0 ? 'above' : 'below', $prev['average'], $prev['games']
                ));
            }
            if ($p['average'] > $prev['best_avg'] && $prev['best_avg'] > 0) {
                $add('star', sprintf('New personal best average for %s: %.1f (previous best %.1f).', $p['name'], $p['average'], $prev['best_avg']));
            }
            if ($p['highest'] > $prev['highest'] && $prev['highest'] > 0) {
                $add('star', sprintf('New highest round for %s: %d (previous best %d).', $p['name'], $p['highest'], $prev['highest']));
            }
        }
    }

    $most180 = 0;
    foreach ($players as $p) {
        $most180 = max($most180, $p['n180']);
    }
    foreach ($players as $p) {
        if ($p['n180'] > 0 && $p['n180'] === $most180) {
            $add('bullseye', $p['n180'] === 1
                ? sprintf('%s hit a 180.', $p['name'])
                : sprintf('%s hit %d x 180.', $p['name'], $p['n180']));
        }
    }
    $best = null;
    foreach ($players as $p) {
        if ($p['highest'] > 0 && ($best === null || $p['highest'] > $best['highest'])) {
            $best = $p;
        }
    }
    if ($best && $best['n180'] === 0) {
        $add('bullseye', sprintf('Highest round of the game: %d by %s.', $best['highest'], $best['name']));
    }

    $bestCo = null;
    foreach ($players as $p) {
        if ($p['co_opps'] >= 2 && ($bestCo === null || $p['co_rate'] > $bestCo['co_rate'])) {
            $bestCo = $p;
        }
    }
    if ($bestCo && $bestCo['co_hits'] > 0) {
        $add('target', sprintf('Best checkout rate: %s with %.0f%% (%d of %d).', $bestCo['name'], $bestCo['co_rate'], $bestCo['co_hits'], $bestCo['co_opps']));
    }

    $shown = 0;
    $ids = array_column($players, 'player_id');
    foreach ($ids as $i => $a) {
        for ($j = $i + 1; $j < count($ids) && $shown < 3; $j++) {
            $h = statsHeadToHeadFor($report['pairs'], $a, $ids[$j]);
            if ($h['games'] >= 2) {
                $names = [];
                foreach ($players as $p) {
                    $names[$p['player_id']] = $p['name'];
                }
                $add('versus', sprintf('Head-to-head %s vs %s: %d-%d over %d games.', $names[$a], $names[$ids[$j]], $h['wins'], $h['losses'], $h['games']));
                $shown++;
            }
        }
    }

    foreach ($players as $p) {
        if ($p['total'] && $p['total']['streak']['type'] === 'W' && $p['total']['streak']['length'] >= 2) {
            $add('fire', sprintf('%s has now won %d games in a row.', $p['name'], $p['total']['streak']['length']));
        }
        if ($p['total'] && in_array($p['total']['games'], [1, 10, 25, 50, 100, 250, 500, 1000], true)) {
            $add('flag', sprintf('%s played the %s game.', $p['name'], statsOrdinal($p['total']['games'])));
        }
    }

    if ($report['avg_duration'] && $report['similar_games'] >= 3 && $g['duration'] > 0) {
        $diff = ($g['duration'] - $report['avg_duration']) / $report['avg_duration'] * 100;
        if (abs($diff) >= 10) {
            $add('clock', sprintf('The game lasted %s, %.0f%% %s than the average %s game (%s).',
                statsFormatDuration($g['duration']), abs($diff), $diff > 0 ? 'longer' : 'shorter', $g['game_type'], statsFormatDuration((int) round($report['avg_duration']))));
        }
    }
    return $insights;
}
