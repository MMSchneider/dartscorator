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

// Data for the game report page (gameCompletionStats.html): one finished game with the comparison to the history of its
// players. GET ?gameId=... (without it: the most recent game). Built on statsGameReport(), the same source as the e-mail.

header('Content-Type: application/json');
header('Cache-Control: no-store');
ini_set('display_errors', 0);

require_once __DIR__ . '/stats_lib.php';
require_once __DIR__ . '/cricket_report.php';

const REPORT_SERIES_GAMES = 20;

try {
    $db = statsConnect();
    $requestedId = trim((string) ($_GET['gameId'] ?? ''));
    if ($requestedId !== '') {
        $targetReport = statsAroundReport($db, $requestedId) ?? cricketReport($db, $requestedId);
        if ($targetReport !== null) {
            echo json_encode($targetReport);
            exit;
        }
    }
    $rows = statsLoadRows($db);
    $games = statsGroupByGame($rows);
    if (!$games) {
        http_response_code(404);
        echo json_encode(['error' => 'No games have been played yet.']);
        exit;
    }

    $gameId = trim((string) ($_GET['gameId'] ?? ''));
    $ids = array_keys($games);
    if ($gameId === '') {
        $gameId = (string) end($ids);
    }
    $report = statsGameReport($db, $gameId);
    if ($report === null) {
        http_response_code(404);
        echo json_encode(['error' => 'Game not found: ' . $gameId]);
        exit;
    }

    $g = $report['game'];
    $position = array_search($gameId, array_map('strval', $ids), true);
    $standingOrder = array_column($report['standings'], 'id');

    $players = [];
    foreach ($report['players'] as $r) {
        $prev = $r['prev'];
        $total = $r['total'];
        $series = [];
        foreach ($rows as $x) {
            if ($x['player_id'] === $r['player_id'] && $x['end_ts'] <= $g['end_ts'] && $x['darts'] >= STATS_MIN_DARTS) {
                $series[] = [
                    'ts' => $x['end_ts'], 'avg' => round($x['average'], 2), 'won' => $x['won'],
                    'type' => $x['game_type'], 'current' => $x['game_id'] === $gameId,
                ];
            }
        }
        $rounds = $r['darts'] / 3;
        $players[] = [
            'id' => $r['player_id'], 'name' => $r['name'], 'rank' => $r['rank'], 'won' => $r['won'],
            'average' => round($r['average'], 2), 'points' => $r['points'], 'darts' => $r['darts'], 'highest' => $r['highest'],
            'n180' => $r['n180'], 'n140' => $r['n140'], 'n100' => $r['n100'], 'n60' => $r['n60'],
            'co_opps' => $r['co_opps'], 'co_hits' => $r['co_hits'], 'co_rate' => round($r['co_rate'], 1),
            'legs_won' => $r['legs_won'], 'legs_lost' => $r['legs_lost'], 'sets_won' => $r['sets_won'], 'sets_lost' => $r['sets_lost'],
            'distribution' => [
                'rounds' => (int) round($rounds), 'r180' => $r['n180'], 'r100' => max(0, $r['n100'] - $r['n180']),
                'r60' => max(0, $r['n60'] - $r['n100']), 'rest' => max(0, (int) round($rounds) - $r['n60']),
            ],
            'prev' => $prev ? [
                'games' => $prev['games'], 'wins' => $prev['wins'], 'win_rate' => round($prev['win_rate'], 1),
                'average' => round($prev['average'], 2), 'best_avg' => round($prev['best_avg'], 2),
                'highest' => $prev['highest'], 'co_rate' => round($prev['co_rate'], 1), 'co_opps' => $prev['co_opps'],
            ] : null,
            'total' => $total ? [
                'games' => $total['games'], 'wins' => $total['wins'], 'losses' => $total['losses'],
                'win_rate' => round($total['win_rate'], 1), 'average' => round($total['average'], 2),
                'best_avg' => round($total['best_avg'], 2), 'highest' => $total['highest'], 'n180' => $total['n180'],
                'form' => $total['form'], 'streak' => $total['streak'],
                'standing' => array_search($r['player_id'], $standingOrder, true) + 1,
            ] : null,
            'series' => array_slice($series, -REPORT_SERIES_GAMES),
        ];
    }

    $pairs = [];
    $pids = array_column($players, 'id');
    for ($i = 0; $i < count($pids); $i++) {
        for ($j = $i + 1; $j < count($pids); $j++) {
            $h = statsHeadToHeadFor($report['pairs'], $pids[$i], $pids[$j]);
            $pairs[] = ['a' => $pids[$i], 'b' => $pids[$j], 'games' => $h['games'], 'a_wins' => $h['wins'], 'b_wins' => $h['losses']];
        }
    }

    $points = array_sum(array_column($players, 'points'));
    $darts = array_sum(array_column($players, 'darts'));

    echo json_encode([
        'game' => [
            'id' => $g['game_id'], 'type' => $g['game_type'], 'format' => $g['game_format'],
            'sets' => $g['num_sets'], 'legs' => $g['num_legs'], 'checkin' => $g['checkin'], 'checkout' => $g['checkout'],
            'start_ts' => $g['start_ts'], 'end_ts' => $g['end_ts'], 'duration' => $g['duration'], 'winner_id' => $g['winner_id'],
            'legs_total' => $g['legs_total'], 'darts_total' => $g['darts_total'],
            'average' => $darts > 0 ? round($points / $darts * 3, 2) : 0,
            'n180' => array_sum(array_column($players, 'n180')),
            'highest' => max(array_column($players, 'highest')),
        ],
        'avg_duration' => $report['avg_duration'] ? (int) round($report['avg_duration']) : null,
        'similar_games' => $report['similar_games'],
        'players' => $players,
        'pairs' => $pairs,
        'insights' => $report['insights'],
        'nav' => [
            'prev' => $position > 0 ? (string) $ids[$position - 1] : null,
            'next' => $position < count($ids) - 1 ? (string) $ids[$position + 1] : null,
            'number' => $position + 1,
            'total' => count($ids),
        ],
    ]);
} catch (Throwable $e) {
    http_response_code(500);
    echo json_encode(['error' => $e->getMessage()]);
}
