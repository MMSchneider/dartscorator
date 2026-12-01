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

// Tests of the Swiss system (engine only) - included by run.php

require_once __DIR__ . '/../../php/lib/tournament_engine.php';

function swissOptions(int $n): array
{
    return ['points_win' => 2, 'seeds' => array_combine(range(1, $n), range(1, $n))];
}

// Number of times every pair met and the byes of every player
function swissHistory(array $matches): array
{
    $meetings = [];
    $byes = [];
    foreach ($matches as $m) {
        if ($m['stage'] !== 'S') {
            continue;
        }
        if ($m['status'] === 'bye' && $m['winner_id'] !== null) {
            $byes[$m['winner_id']] = ($byes[$m['winner_id']] ?? 0) + 1;
        } elseif ($m['p1_id'] !== null && $m['p2_id'] !== null) {
            $key = min($m['p1_id'], $m['p2_id']) . '-' . max($m['p1_id'], $m['p2_id']);
            $meetings[$key] = ($meetings[$key] ?? 0) + 1;
        }
    }
    return [$meetings, $byes];
}

test('swiss: structure and the first round', function () {
    $m = tournamentSwiss(range(1, 8), 3);
    checkEquals(12, count($m), '3 rounds of 4 matches');
    $first = array_values(array_filter($m, fn($x) => $x['round'] === 1));
    checkEquals([[1, 5], [2, 6], [3, 7], [4, 8]], array_map(fn($x) => [$x['p1_id'], $x['p2_id']], $first), 'upper half against lower half');
    checkEquals(4, count(array_filter($m, fn($x) => $x['status'] === 'ready')), 'only round 1 can be played');
    foreach (array_filter($m, fn($x) => $x['round'] > 1) as $x) {
        check($x['status'] === 'pending' && $x['p1_id'] === null && $x['p1_ref'] === 'S', 'later rounds wait to be paired');
    }
    $odd = tournamentSwiss(range(1, 7), 3);
    checkEquals(12, count($odd), '3 rounds of 3 matches and a bye slot');
    $bye = array_values(array_filter($odd, fn($x) => $x['round'] === 1 && $x['stage'] === 'S' && $x['p2_id'] === null))[0];
    checkEquals(['bye', 7], [$bye['status'], $bye['winner_id']], 'the lowest seed has the bye of round 1');
    check(tournamentIsByeSlot($bye) && !tournamentIsByeSlot($first[0]), 'bye slots are recognised');
    foreach ([[3, 2], [8, 8], [8, 1], [33, 3]] as [$n, $rounds]) {
        $e = null;
        try {
            tournamentSwiss(range(1, $n), $rounds);
        } catch (InvalidArgumentException $x) {
            $e = $x;
        }
        check($e !== null, "refused: $n players, $rounds rounds");
    }
    checkEquals([2, 3, 3, 4, 5], [tournamentDefaultSwissRounds(4), tournamentDefaultSwissRounds(5), tournamentDefaultSwissRounds(8), tournamentDefaultSwissRounds(12), tournamentDefaultSwissRounds(32)], 'default rounds');
});

test('swiss: a round is paired when the round before is finished, by points', function () {
    $options = swissOptions(8);
    $m = tournamentSwiss(range(1, 8), 3);
    $better = fn($x) => min($x['p1_id'], $x['p2_id']);
    // play three of the four matches of round 1: round 2 must wait
    for ($i = 0; $i < 3; $i++) {
        $ready = array_values(array_filter($m, fn($x) => $x['status'] === 'ready'));
        $m = tournamentApplyResult($m, $ready[0]['id'], $better($ready[0]), 2, 1, null, null, $options);
    }
    checkEquals(0, count(array_filter($m, fn($x) => $x['round'] === 2 && $x['p1_id'] !== null)), 'round 2 is not paired yet');
    $ready = array_values(array_filter($m, fn($x) => $x['status'] === 'ready'));
    $m = tournamentApplyResult($m, $ready[0]['id'], $better($ready[0]), 2, 1, null, null, $options);
    $second = array_values(array_filter($m, fn($x) => $x['round'] === 2));
    // winners 1-4 (2 points) meet each other, the losers 5-8 meet each other
    $pairs = array_map(fn($x) => [$x['p1_id'], $x['p2_id']], $second);
    $topPairs = array_filter($pairs, fn($p) => $p[0] <= 4);
    foreach ($pairs as [$a, $b]) {
        check(($a <= 4) === ($b <= 4), "paired by points: $a v $b");
    }
    foreach ($second as $x) {
        checkEquals('ready', $x['status'], 'the paired round can be played');
    }
    $played = [[1, 5], [2, 6], [3, 7], [4, 8]];
    foreach ($pairs as [$a, $b]) {
        check(!in_array([min($a, $b), max($a, $b)], $played, true), "no rematch of round 1: $a v $b");
    }
});

test('swiss: played to the end, nobody meets twice, byes are spread', function () {
    mt_srand(5);
    foreach ([4, 5, 6, 7, 8, 9, 12, 13, 16, 17, 23, 32] as $n) {
        $rounds = tournamentDefaultSwissRounds($n);
        $options = swissOptions($n);
        $m = tournamentSwiss(range(1, $n), $rounds);
        for ($guard = 0; $guard < 500; $guard++) {
            $ready = array_values(array_filter($m, fn($x) => $x['status'] === 'ready'));
            if (!$ready) {
                break;
            }
            $x = $ready[0];
            $m = tournamentApplyResult($m, $x['id'], mt_rand(0, 1) ? $x['p1_id'] : $x['p2_id'], 2, 1, null, null, $options);
        }
        check(tournamentIsFinished($m), "n=$n rounds=$rounds: finished");
        [$meetings, $byes] = swissHistory($m);
        check(max($meetings ?: [0]) <= 1, "n=$n: nobody plays the same opponent twice");
        check(max($byes ?: [0]) <= 1, "n=$n: nobody has two byes");
        checkEquals($n % 2 === 1 ? $rounds : 0, array_sum($byes), "n=$n: byes");
        $games = array_fill_keys(range(1, $n), 0);
        foreach ($m as $x) {
            foreach (['p1_id', 'p2_id'] as $k) {
                if ($x[$k] !== null) {
                    $games[$x[$k]]++;
                }
            }
        }
        checkEquals([$rounds], array_values(array_unique($games)), "n=$n: everybody plays every round (or has the bye)");
        $ranks = tournamentFinalRanks('swiss', range(1, $n), $m, [], $options);
        checkEquals(range(1, $n), array_values(array_unique(array_values($ranks))) === range(1, $n) ? range(1, $n) : array_values($ranks), "n=$n: places 1 to $n");
    }
});

test('swiss: the most rounds still end', function () {
    mt_srand(3);
    foreach ([4, 6, 8, 11] as $n) {
        $options = swissOptions($n);
        $most = min(TOURNAMENT_MAX_SWISS_ROUNDS, $n - 1);
        $m = tournamentSwiss(range(1, $n), $most);
        for ($guard = 0; $guard < 500; $guard++) {
            $ready = array_values(array_filter($m, fn($x) => $x['status'] === 'ready'));
            if (!$ready) {
                break;
            }
            $x = $ready[0];
            $m = tournamentApplyResult($m, $x['id'], mt_rand(0, 1) ? $x['p1_id'] : $x['p2_id'], 2, 1, null, null, $options);
        }
        check(tournamentIsFinished($m), "n=$n rounds=$most: finished even when rematches cannot be avoided");
    }
});

test('swiss: the table (points, Buchholz, leg difference) and the pairing', function () {
    // 1 beats 2, 3 beats 4; byes count as a win
    $m = tournamentSwiss([1, 2, 3, 4, 5], 2);
    $options = swissOptions(5);
    foreach (array_values(array_filter($m, fn($x) => $x['status'] === 'ready')) as $x) {
        $m = tournamentApplyResult($m, $x['id'], min($x['p1_id'], $x['p2_id']), 2, 0, null, null, $options);
    }
    $standings = tournamentSwissStandings(range(1, 5), array_filter($m, fn($x) => $x['round'] === 1), 2, [], $options['seeds']);
    $byId = array_column($standings, null, 'player_id');
    checkEquals(2, $byId[5]['points'], 'the bye is a win');
    checkEquals([1, 1], [$byId[5]['byes'], $byId[5]['played']], 'and a played round');
    checkEquals(2, $byId[1]['points'], 'winner');
    checkEquals(0, $byId[1]['buchholz'], 'Buchholz of 1 = points of his opponent 3 (0)');
    checkEquals(2, $byId[3]['buchholz'], 'Buchholz of 3 = points of his opponent 1 (2)');
    checkEquals(0, $byId[5]['buchholz'], 'the bye has no opponent');
    checkEquals([1, 2, 5, 3, 4], array_column($standings, 'player_id'), 'order: points, then Buchholz, leg difference, seed');
    $result = tournamentSwissPair([1, 2, 3, 4], [1 => [2], 2 => [1], 3 => [4], 4 => [3]], []);
    checkEquals([[1, 3], [2, 4]], $result['pairs'], 'rematches are avoided');
    $result = tournamentSwissPair([1, 2, 3, 4, 5], [], [5 => true]);
    checkEquals(4, $result['bye'], 'the bye goes to the lowest player without one');
    $result = tournamentSwissPair([1, 2], [1 => [2], 2 => [1]], []);
    checkEquals([[1, 2]], $result['pairs'], 'a rematch is the last resort');
});

test('swiss: rounds and settings keys', function () {
    $m = tournamentSwiss(range(1, 6), 3);
    checkEquals(['Round 1', 'Round 2', 'Round 3'], array_column(tournamentRounds('swiss', $m), 'name'), 'rounds');
    checkEquals(['S1', 'S2', 'S3'], array_column(tournamentSettingRounds('swiss', $m), 'key'), 'setting blocks');
    checkEquals('S2', tournamentSettingsKey('swiss', array_values(array_filter($m, fn($x) => $x['round'] === 2))[0]), 'key of a match');
});
