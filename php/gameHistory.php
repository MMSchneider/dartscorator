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

// Data for the Game History page (gameStats.html): all games, newest first, each with the results of every player,
// plus the standings of the players and the totals. Everything comes from game_history + game_player_stats.

header('Content-Type: application/json');
header('Cache-Control: no-store');
ini_set('display_errors', 0);

require_once __DIR__ . '/stats_lib.php';
require_once __DIR__ . '/lib/tournament_repo.php';

// Games that were played in a tournament (game id => tournament id) and the tournaments themselves
function historyTournaments(): array
{
    try {
        $pdo = dartsPdo();
        tournamentEnsureSchema($pdo);
        $links = $pdo->query('SELECT game_id, tournament_id FROM game_history WHERE tournament_id IS NOT NULL')->fetchAll(PDO::FETCH_KEY_PAIR);
        return [$links, tournamentList($pdo)];
    } catch (Throwable $e) {
        error_log('gameHistory.php: tournaments are not available: ' . $e->getMessage());
        return [[], []];
    }
}

try {
    $db = statsConnect();
    $rows = statsLoadRows($db);
    $totals = statsTotals($rows);
    $records = statsRecords($rows);
    [$tournamentOfGame, $tournaments] = historyTournaments();

    $games = [];
    foreach (array_reverse(statsGroupByGame(statsLoadRows($db, null, true)), true) as $game) {
        $g = $game['game'];
        $players = [];
        foreach ($game['rows'] as $r) {
            $players[] = [
                'id' => $r['player_id'], 'name' => $r['name'], 'won' => $r['won'],
                'average' => round($r['average'], 2), 'points' => $r['points'], 'darts' => $r['darts'], 'highest' => $r['highest'],
                'n180' => $r['n180'], 'n140' => $r['n140'], 'n100' => $r['n100'], 'n60' => $r['n60'],
                'co_opps' => $r['co_opps'], 'co_hits' => $r['co_hits'],
                'legs_won' => $r['legs_won'], 'legs_lost' => $r['legs_lost'], 'sets_won' => $r['sets_won'], 'sets_lost' => $r['sets_lost'],
            ];
        }
        usort($players, function ($a, $b) {
            return [(int) $b['won'], $b['sets_won'], $b['legs_won']] <=> [(int) $a['won'], $a['sets_won'], $a['legs_won']];
        });
        $games[] = [
            'id' => $g['game_id'], 'type' => $g['game_type'], 'format' => $g['game_format'],
            'sets' => $g['num_sets'], 'legs' => $g['num_legs'], 'checkin' => $g['checkin'], 'checkout' => $g['checkout'],
            'start_ts' => $g['start_ts'], 'end_ts' => $g['end_ts'], 'duration' => $g['duration'],
            'winner_id' => $g['winner_id'], 'players' => $players,
            'tournament_id' => isset($tournamentOfGame[$g['game_id']]) ? (int) $tournamentOfGame[$g['game_id']] : null,
        ];
    }

    $standings = [];
    foreach (statsLeaderboard(statsAggregatePlayers($rows)) as $p) {
        $standings[] = [
            'id' => $p['id'], 'name' => $p['name'], 'games' => $p['games'], 'wins' => $p['wins'],
            'win_rate' => round($p['win_rate'], 1), 'average' => round($p['average'], 1), 'best_avg' => round($p['best_avg'], 1),
            'n180' => $p['n180'], 'highest' => $p['highest'], 'form' => $p['form'],
        ];
    }

    echo json_encode([
        'games' => $games,
        'tournaments' => $tournaments,
        'standings' => $standings,
        'totals' => [
            'games' => $totals['games'], 'players' => $totals['players'], 'seconds' => $totals['seconds'], 'darts' => $totals['darts'],
            'average' => round($totals['average'], 1), 'n180' => $totals['n180'], 'highest' => $totals['highest'],
            'first_ts' => $totals['first_ts'], 'last_ts' => $totals['last_ts'],
        ],
        'records' => [
            'best_average' => isset($records['best_average']) ? ['value' => round($records['best_average']['value'], 1), 'name' => $records['best_average']['name']] : null,
            'highest_round' => isset($records['highest_round']) ? ['value' => (int) $records['highest_round']['value'], 'name' => $records['highest_round']['name']] : null,
        ],
        'server_time' => time(),
    ]);
} catch (Throwable $e) {
    http_response_code(500);
    echo json_encode(['error' => $e->getMessage()]);
}
