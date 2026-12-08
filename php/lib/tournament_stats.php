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

// Statistics of tournaments (see docs/tournament.md, section 9): per player, highlights, paths through the draw, the hall of fame
// and the tournament record of players. The games of a tournament are ordinary rows of game_history / game_player_stats (linked by
// game_history.tournament_id), so everything is calculated from the same numbers as the other statistics.

require_once __DIR__ . '/tournament_repo.php';

const TOURNAMENT_STATS_MIN_DARTS = 9; // games with fewer darts do not count for averages / records (as in php/stats_lib.php)

function tournamentStatsRatio(float $a, float $b): float
{
    return $b > 0 ? $a / $b : 0.0;
}

// One row per player and finished game of the tournament
function tournamentGameRows(PDO $pdo, int $id): array
{
    try {
        $stmt = $pdo->prepare(
            'SELECT g.game_id, g.tournament_match_id AS match_id, g.winner_id, g.game_duration,
                    s.player_id, s.total_game_points, s.highest_total, s.checkout_opportunities, s.successful_checkouts,
                    s.game_average, s.game_throws, s.legs_won, s.legs_lost, s.num_180s, s.num_140s, s.num_100plus, s.num_60plus
             FROM game_history g JOIN game_player_stats s ON s.game_id = g.game_id
             WHERE g.tournament_id = ? ORDER BY g.game_end_datetime, g.game_id, s.id'
        );
        $stmt->execute([$id]);
        return $stmt->fetchAll();
    } catch (PDOException $e) {
        return []; // the tournament columns do not exist yet: no tournament game was played
    }
}

/**
 * Everything for the statistics part of tournament.html.
 * players:      one entry per player (all of the tournament, also those without a recorded game)
 * highlights:   [{icon, title, text, player_id}]
 * match_stats:  match id => [{player_id, average, darts, highest, n180}]
 * path:         player id => [{match_id, round_name, opponent, opponent_id, result W|L|-, score}]
 */
function tournamentStats(PDO $pdo, int $id): array
{
    $data = tournamentLoad($pdo, $id);
    $rows = tournamentGameRows($pdo, $id);
    $seeds = [];
    $names = [];
    $players = [];
    foreach ($data['players'] as $p) {
        $seeds[$p['id']] = $p['seed'];
        $names[$p['id']] = $p['name'];
        $players[$p['id']] = [
            'id' => $p['id'], 'name' => $p['name'], 'seed' => $p['seed'], 'final_rank' => $p['final_rank'], 'guest' => $p['guest'],
            'matches' => 0, 'wins' => 0, 'losses' => 0, 'legs_won' => 0, 'legs_lost' => 0,
            'games' => 0, 'darts' => 0, 'points' => 0, 'highest' => 0, 'n180' => 0, 'n140' => 0, 'n100' => 0, 'n60' => 0,
            'co_opps' => 0, 'co_hits' => 0, 'best_avg' => null, 'worst_avg' => null, 'fastest_win' => null,
        ];
    }

    $nameOf = fn(array $m): string => $m['round_name'] ?? ('Round ' . $m['round']);

    $byId = [];
    $path = [];
    foreach ($data['matches'] as $m) {
        $byId[$m['id']] = $m;
        if ($m['status'] === 'bye') {
            continue;
        }
        foreach ([1, 2] as $side) {
            $me = $m["p{$side}_id"];
            $other = $m['p' . (3 - $side) . '_id'];
            if ($me === null || !isset($players[$me])) {
                continue;
            }
            $finished = $m['status'] === 'finished';
            $mine = $m["p{$side}_legs"];
            $theirs = $m['p' . (3 - $side) . '_legs'];
            if ($finished && $other !== null) {
                $players[$me]['matches']++;
                $players[$me][$m['winner_id'] === $me ? 'wins' : 'losses']++;
                $players[$me]['legs_won'] += (int) $mine;
                $players[$me]['legs_lost'] += (int) $theirs;
            }
            $path[$me][] = [
                'match_id' => $m['id'], 'round_name' => $nameOf($m), 'stage' => $m['stage'], 'status' => $m['status'],
                'opponent_id' => $other, 'opponent' => $other !== null ? ($names[$other] ?? '?') : null,
                'result' => $finished ? ($m['winner_id'] === $me ? 'W' : 'L') : '-',
                'score' => $finished && $mine !== null ? "$mine-$theirs" : '',
            ];
        }
    }

    $matchStats = [];
    $games = []; // single games of players for the highlights
    foreach ($rows as $r) {
        $pid = (int) $r['player_id'];
        if (!isset($players[$pid])) {
            continue;
        }
        $p = &$players[$pid];
        $darts = (int) $r['game_throws'];
        $avg = (float) $r['game_average'];
        $won = $r['winner_id'] !== null && (int) $r['winner_id'] === $pid;
        $p['games']++;
        $p['darts'] += $darts;
        $p['points'] += (int) $r['total_game_points'];
        $p['highest'] = max($p['highest'], (int) $r['highest_total']);
        foreach (['n180' => 'num_180s', 'n140' => 'num_140s', 'n100' => 'num_100plus', 'n60' => 'num_60plus', 'co_opps' => 'checkout_opportunities', 'co_hits' => 'successful_checkouts'] as $key => $column) {
            $p[$key] += (int) $r[$column];
        }
        if ($darts >= TOURNAMENT_STATS_MIN_DARTS) {
            $p['best_avg'] = $p['best_avg'] === null ? $avg : max($p['best_avg'], $avg);
            $p['worst_avg'] = $p['worst_avg'] === null ? $avg : min($p['worst_avg'], $avg);
            $games[] = ['player_id' => $pid, 'match_id' => (int) $r['match_id'], 'average' => $avg, 'darts' => $darts, 'highest' => (int) $r['highest_total'], 'won' => $won];
            if ($won && ($p['fastest_win'] === null || $darts < $p['fastest_win'])) {
                $p['fastest_win'] = $darts;
            }
        }
        unset($p);
        $matchStats[(int) $r['match_id']][] = [
            'player_id' => $pid, 'average' => round($avg, 2), 'darts' => $darts, 'highest' => (int) $r['highest_total'], 'n180' => (int) $r['num_180s'],
        ];
    }

    foreach ($players as &$p) {
        $p['average'] = $p['darts'] > 0 ? round(tournamentStatsRatio($p['points'], $p['darts']) * 3, 2) : null;
        $p['co_rate'] = $p['co_opps'] > 0 ? round(tournamentStatsRatio($p['co_hits'], $p['co_opps']) * 100, 1) : null;
        $p['best_avg'] = $p['best_avg'] === null ? null : round($p['best_avg'], 2);
        $p['worst_avg'] = $p['worst_avg'] === null ? null : round($p['worst_avg'], 2);
        $p['leg_diff'] = $p['legs_won'] - $p['legs_lost'];
    }
    unset($p);

    // ----- highlights
    $highlights = [];
    $add = function (string $icon, string $title, string $text, ?int $playerId) use (&$highlights) {
        $highlights[] = ['icon' => $icon, 'title' => $title, 'text' => $text, 'player_id' => $playerId];
    };
    $round1 = fn(float $v) => number_format($v, 1, '.', '');

    if ($games) {
        usort($games, fn($a, $b) => $b['average'] <=> $a['average']);
        $g = $games[0];
        $m = $byId[$g['match_id']] ?? null;
        $add('star', 'Best average', "{$names[$g['player_id']]} averaged {$round1($g['average'])} in a game" . ($m ? ' (' . $nameOf($m) . ')' : ''), $g['player_id']);

        usort($games, fn($a, $b) => $b['highest'] <=> $a['highest']);
        if ($games[0]['highest'] > 0) {
            $add('bullseye', 'Highest round', "{$names[$games[0]['player_id']]} scored {$games[0]['highest']} in one round", $games[0]['player_id']);
        }
    }
    $most180 = array_values($players);
    usort($most180, fn($a, $b) => $b['n180'] <=> $a['n180']);
    if ($most180 && $most180[0]['n180'] > 0) {
        $n = $most180[0]['n180'];
        $add('fire', 'Most 180s', "{$most180[0]['name']} threw $n x 180" . ($n === 1 ? '' : 's'), $most180[0]['id']);
    }
    $fast = array_values(array_filter($players, fn($p) => $p['fastest_win'] !== null));
    usort($fast, fn($a, $b) => $a['fastest_win'] <=> $b['fastest_win']);
    if ($fast) {
        $add('clock', 'Fastest win', "{$fast[0]['name']} won a game with only {$fast[0]['fastest_win']} darts", $fast[0]['id']);
    }
    // upset: the winner of a match had a clearly worse seed than the loser
    $upset = null;
    foreach ($data['matches'] as $m) {
        if ($m['status'] !== 'finished' || $m['winner_id'] === null || $m['p1_id'] === null || $m['p2_id'] === null) {
            continue;
        }
        $loser = $m['winner_id'] === $m['p1_id'] ? $m['p2_id'] : $m['p1_id'];
        $gap = ($seeds[$m['winner_id']] ?? 0) - ($seeds[$loser] ?? 0);
        if ($gap >= 2 && ($upset === null || $gap > $upset['gap'])) {
            $upset = ['gap' => $gap, 'winner' => $m['winner_id'], 'loser' => $loser, 'match' => $m];
        }
    }
    if ($upset) {
        $stage = $upset['match']['stage'];
        $roundText = $stage === 'RR' ? 'in round ' . $upset['match']['round'] : (preg_match('/^G\d+$/', $stage) ? 'in ' . $nameOf($upset['match']) : 'in the ' . strtolower($nameOf($upset['match'])));
        $add('up', 'Biggest upset', "{$names[$upset['winner']]} (seed {$seeds[$upset['winner']]}) beat {$names[$upset['loser']]} (seed {$seeds[$upset['loser']]}) $roundText", $upset['winner']);
    }
    $coPlayers = array_values(array_filter($players, fn($p) => $p['co_opps'] >= 3));
    usort($coPlayers, fn($a, $b) => $b['co_rate'] <=> $a['co_rate']);
    if ($coPlayers && $coPlayers[0]['co_rate'] > 0) {
        $add('target', 'Best checkout rate', "{$coPlayers[0]['name']} hit {$round1($coPlayers[0]['co_rate'])}% of the checkout chances ({$coPlayers[0]['co_hits']}/{$coPlayers[0]['co_opps']})", $coPlayers[0]['id']);
    }

    // order of the table: final rank when known, otherwise the tournament average / wins
    $list = array_values($players);
    usort($list, function ($a, $b) {
        $ra = $a['final_rank'] ?? PHP_INT_MAX;
        $rb = $b['final_rank'] ?? PHP_INT_MAX;
        return [$ra, $b['wins'], $b['leg_diff'], $b['average'] ?? 0] <=> [$rb, $a['wins'], $a['leg_diff'], $a['average'] ?? 0];
    });

    return [
        'tournament' => [
            'id' => $id, 'name' => $data['tournament']['name'], 'status' => $data['tournament']['status'], 'format' => $data['tournament']['format'],
            'started_at' => $data['tournament']['started_at'], 'finished_at' => $data['tournament']['finished_at'], 'boards' => $data['tournament']['boards'],
        ],
        'players' => $list,
        'highlights' => $highlights,
        'match_stats' => (object) $matchStats,
        'path' => (object) $path,
        'games_recorded' => count(array_unique(array_column($rows, 'game_id'))),
    ];
}

// ---------------------------------------------------------------- hall of fame and records of players

/**
 * Finished tournaments with their podium, and a table of how the players did over all tournaments.
 * Guests are not listed in the table (they are not in the normal player list either).
 */
function tournamentHallOfFame(PDO $pdo): array
{
    tournamentEnsureSchema($pdo);
    $tournaments = $pdo->query(
        "SELECT t.id, t.name, t.format, t.finished_at, t.winner_id,
                (SELECT COUNT(*) FROM tournament_players tp WHERE tp.tournament_id = t.id) AS players
         FROM tournaments t WHERE t.status = 'finished' ORDER BY t.finished_at DESC, t.id DESC"
    )->fetchAll();

    $podium = [];
    $stmt = $pdo->query(
        "SELECT tp.tournament_id, tp.player_id, tp.final_rank, p.name, p.is_guest
         FROM tournament_players tp JOIN players p ON p.id = tp.player_id
         JOIN tournaments t ON t.id = tp.tournament_id
         WHERE t.status = 'finished' AND tp.final_rank IS NOT NULL ORDER BY tp.final_rank, tp.seed"
    );
    $table = [];
    foreach ($stmt->fetchAll() as $r) {
        $rank = (int) $r['final_rank'];
        $tid = (int) $r['tournament_id'];
        if ($rank <= 3) {
            $podium[$tid][] = ['id' => (int) $r['player_id'], 'name' => $r['name'], 'rank' => $rank];
        }
        if ($r['is_guest']) {
            continue;
        }
        $pid = (int) $r['player_id'];
        $table[$pid] ??= ['id' => $pid, 'name' => $r['name'], 'played' => 0, 'titles' => 0, 'finals' => 0, 'podiums' => 0, 'best_rank' => null];
        $table[$pid]['played']++;
        $table[$pid]['titles'] += $rank === 1 ? 1 : 0;
        $table[$pid]['finals'] += $rank <= 2 ? 1 : 0;
        $table[$pid]['podiums'] += $rank <= 3 ? 1 : 0;
        $table[$pid]['best_rank'] = $table[$pid]['best_rank'] === null ? $rank : min($table[$pid]['best_rank'], $rank);
    }
    $list = array_values($table);
    usort($list, fn($a, $b) => [$b['titles'], $b['finals'], $b['podiums'], $b['played']] <=> [$a['titles'], $a['finals'], $a['podiums'], $a['played']]);

    return [
        'tournaments' => array_map(fn($t) => [
            'id' => (int) $t['id'], 'name' => $t['name'], 'format' => $t['format'], 'finished_at' => $t['finished_at'],
            'players' => (int) $t['players'], 'podium' => $podium[(int) $t['id']] ?? [],
        ], $tournaments),
        'players' => $list,
    ];
}

/**
 * Tournament record of players (player statistics page): played, titles, finals, podiums, best place, match record, last tournaments.
 * @param int[] $playerIds
 * @return array<int, array>
 */
function tournamentPlayerRecords(PDO $pdo, array $playerIds): array
{
    if (!$playerIds) {
        return [];
    }
    tournamentEnsureSchema($pdo);
    $marks = implode(',', array_fill(0, count($playerIds), '?'));
    $stmt = $pdo->prepare(
        "SELECT tp.player_id, tp.final_rank, t.id, t.name, t.format, t.finished_at,
                (SELECT COUNT(*) FROM tournament_players x WHERE x.tournament_id = t.id) AS players
         FROM tournament_players tp JOIN tournaments t ON t.id = tp.tournament_id
         WHERE t.status = 'finished' AND tp.player_id IN ($marks) ORDER BY t.finished_at DESC, t.id DESC"
    );
    $stmt->execute(array_values($playerIds));
    $records = [];
    foreach ($playerIds as $pid) {
        $records[(int) $pid] = ['played' => 0, 'titles' => 0, 'finals' => 0, 'podiums' => 0, 'best_rank' => null, 'wins' => 0, 'losses' => 0, 'recent' => []];
    }
    foreach ($stmt->fetchAll() as $r) {
        $rec = &$records[(int) $r['player_id']];
        $rank = $r['final_rank'] === null ? null : (int) $r['final_rank'];
        $rec['played']++;
        if ($rank !== null) {
            $rec['titles'] += $rank === 1 ? 1 : 0;
            $rec['finals'] += $rank <= 2 ? 1 : 0;
            $rec['podiums'] += $rank <= 3 ? 1 : 0;
            $rec['best_rank'] = $rec['best_rank'] === null ? $rank : min($rec['best_rank'], $rank);
        }
        if (count($rec['recent']) < 5) {
            $rec['recent'][] = [
                'id' => (int) $r['id'], 'name' => $r['name'], 'format' => $r['format'], 'finished_at' => $r['finished_at'],
                'players' => (int) $r['players'], 'rank' => $rank,
            ];
        }
        unset($rec);
    }

    $matches = $pdo->prepare(
        "SELECT m.p1_id, m.p2_id, m.winner_id FROM tournament_matches m JOIN tournaments t ON t.id = m.tournament_id
         WHERE m.status = 'finished' AND m.p1_id IS NOT NULL AND m.p2_id IS NOT NULL AND t.status = 'finished'
           AND (m.p1_id IN ($marks) OR m.p2_id IN ($marks))"
    );
    $matches->execute(array_merge(array_values($playerIds), array_values($playerIds)));
    foreach ($matches->fetchAll() as $m) {
        foreach ([(int) $m['p1_id'], (int) $m['p2_id']] as $pid) {
            if (isset($records[$pid])) {
                $records[$pid][(int) $m['winner_id'] === $pid ? 'wins' : 'losses']++;
            }
        }
    }
    return $records;
}
