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

// Tests of the pure tournament engine (included by run.php)

require_once __DIR__ . '/../../php/lib/tournament_engine.php';

function engineIds(int $n): array
{
    return range(101, 100 + $n); // player ids in seed order
}

function engineWins(array $matches, int $matchId, bool $first = true, int $legsWinner = 2, int $legsLoser = 0): array
{
    foreach ($matches as $m) {
        if ($m['id'] === $matchId) {
            $winner = $first ? $m['p1_id'] : $m['p2_id'];
            return tournamentApplyResult($matches, $matchId, $winner, $first ? $legsWinner : $legsLoser, $first ? $legsLoser : $legsWinner);
        }
    }
    throw new RuntimeException('no match');
}

function engineMatch(array $matches, int $id): array
{
    foreach ($matches as $m) {
        if ($m['id'] === $id) {
            return $m;
        }
    }
    throw new RuntimeException('no match');
}

test('seed order puts the best seeds as far apart as possible', function () {
    checkEquals([1, 2], tournamentSeedOrder(2), 'size 2');
    checkEquals([1, 4, 2, 3], tournamentSeedOrder(4), 'size 4');
    checkEquals([1, 8, 4, 5, 2, 7, 3, 6], tournamentSeedOrder(8), 'size 8');
    $sixteen = tournamentSeedOrder(16);
    checkEquals(16, count(array_unique($sixteen)), 'every seed once');
    checkEquals([1, 16], [$sixteen[0], $sixteen[1]], '1 meets 16');
});

test('round names', function () {
    checkEquals('Final', tournamentRoundName(3, 3), 'final');
    checkEquals('Semi finals', tournamentRoundName(2, 3), 'semi');
    checkEquals('Quarter finals', tournamentRoundName(1, 3), 'quarter');
    checkEquals('Round of 16', tournamentRoundName(1, 4), 'round of 16');
    checkEquals('Round of 32', tournamentRoundName(1, 5), 'round of 32');
});

test('single elimination: sizes, byes and match counts for 2..32 players', function () {
    for ($n = 2; $n <= 32; $n++) {
        $matches = tournamentSingleElimination(engineIds($n));
        $size = tournamentNextPowerOfTwo($n);
        checkEquals($size - 1, count($matches), "$n players: match count");
        $byes = count(array_filter($matches, fn($m) => $m['status'] === 'bye'));
        checkEquals($size - $n, $byes, "$n players: byes");
        // every player is in exactly one first round match
        $seen = [];
        foreach ($matches as $m) {
            if ($m['round'] === 1) {
                foreach ([$m['p1_id'], $m['p2_id']] as $p) {
                    if ($p !== null) {
                        $seen[] = $p;
                    }
                }
            }
        }
        sort($seen);
        checkEquals(engineIds($n), $seen, "$n players: everybody plays round 1");
    }
});

test('single elimination: the best seeds get the byes', function () {
    $matches = tournamentSingleElimination(engineIds(6)); // size 8, seeds 7 and 8 missing
    $byePlayers = [];
    foreach ($matches as $m) {
        if ($m['status'] === 'bye') {
            $byePlayers[] = $m['winner_id'];
        }
    }
    sort($byePlayers);
    checkEquals([101, 102], $byePlayers, 'seeds 1 and 2 are free in round 1');
    // and they already stand in round 2
    $round2 = array_values(array_filter($matches, fn($m) => $m['round'] === 2));
    $inRound2 = array_filter(array_merge(array_column($round2, 'p1_id'), array_column($round2, 'p2_id')));
    check(in_array(101, $inRound2) && in_array(102, $inRound2), 'byes are fed into round 2');
});

test('single elimination: a whole tournament of 8 is played to the end', function () {
    $m = tournamentSingleElimination(engineIds(8), true);
    checkEquals(8, count($m), '7 matches + third place');
    checkEquals(4, count(array_filter($m, fn($x) => $x['status'] === 'ready')), 'four quarter finals are ready');
    foreach ([1, 2, 3, 4] as $id) {
        $m = engineWins($m, $id, true); // the better seed always wins
    }
    foreach ([5, 6] as $id) {
        check(engineMatch($m, $id)['status'] === 'ready', "semi final $id is ready");
        $m = engineWins($m, $id, true);
    }
    check(!tournamentIsFinished($m), 'not finished yet');
    $third = engineMatch($m, 8);
    checkEquals('ready', $third['status'], 'third place match is ready');
    $final = engineMatch($m, 7);
    checkEquals([101, 102], [$final['p1_id'], $final['p2_id']], 'final: 1 v 2');
    checkEquals([104, 103], [$third['p1_id'], $third['p2_id']], 'third place: losers of the semi finals');
    $m = engineWins($m, 7, true);
    $m = engineWins($m, 8, false);
    check(tournamentIsFinished($m), 'finished');
    $ranks = tournamentFinalRanks('single_elim', engineIds(8), $m);
    checkEquals(1, $ranks[101], 'champion');
    checkEquals(2, $ranks[102], 'runner-up');
    checkEquals(3, $ranks[103], 'winner of the third place match');
    checkEquals(4, $ranks[104], 'fourth');
    checkEquals(5, $ranks[105], 'quarter final loser');
});

test('single elimination: without a third place match both semi final losers are third', function () {
    $m = tournamentSingleElimination(engineIds(4), false);
    checkEquals(3, count($m), 'three matches');
    foreach ([1, 2, 3] as $id) {
        $m = engineWins($m, $id, true);
    }
    $ranks = tournamentFinalRanks('single_elim', engineIds(4), $m);
    checkEquals([1, 2, 3, 3], [$ranks[101], $ranks[102], $ranks[103], $ranks[104]], 'ranks');
});

test('a result needs a ready match and one of its two players', function () {
    $m = tournamentSingleElimination(engineIds(4));
    $errors = 0;
    foreach ([
        fn() => tournamentApplyResult($m, 3, 101),       // final is still pending
        fn() => tournamentApplyResult($m, 1, 999),       // not a player of the match
        fn() => tournamentApplyResult($m, 42, 101),      // unknown match
    ] as $try) {
        try {
            $try();
        } catch (InvalidArgumentException $e) {
            $errors++;
        }
    }
    checkEquals(3, $errors, 'all three refused');
    $done = tournamentApplyResult($m, 1, 101, 2, 1);
    $again = false;
    try {
        tournamentApplyResult($done, 1, 104);
    } catch (InvalidArgumentException $e) {
        $again = true;
    }
    check($again, 'a finished match cannot get a second result');
});

test('changed matches are reported for saving', function () {
    $m = tournamentSingleElimination(engineIds(4));
    $after = tournamentApplyResult($m, 1, 101, 2, 0);
    checkEquals([1, 3], tournamentChangedMatches($m, $after), 'the match and the one it feeds');
});

test('round robin: everybody plays everybody once, nobody twice in a round', function () {
    for ($n = 3; $n <= 12; $n++) {
        $ids = engineIds($n);
        $matches = tournamentRoundRobin($ids);
        checkEquals($n * ($n - 1) / 2, count($matches), "$n players: match count");
        $pairs = [];
        $perRound = [];
        foreach ($matches as $m) {
            $pair = min($m['p1_id'], $m['p2_id']) . '-' . max($m['p1_id'], $m['p2_id']);
            $pairs[$pair] = ($pairs[$pair] ?? 0) + 1;
            foreach ([$m['p1_id'], $m['p2_id']] as $p) {
                $perRound[$m['round']][$p] = ($perRound[$m['round']][$p] ?? 0) + 1;
            }
        }
        check(max($pairs) === 1 && count($pairs) === $n * ($n - 1) / 2, "$n players: every pair exactly once");
        $twice = 0;
        foreach ($perRound as $round) {
            $twice += count(array_filter($round, fn($c) => $c > 1));
        }
        checkEquals(0, $twice, "$n players: nobody twice in a round");
        checkEquals($n % 2 === 0 ? $n - 1 : $n, count($perRound), "$n players: number of rounds");
    }
});

test('round robin with a second round plays every pair twice with swapped sides', function () {
    $matches = tournamentRoundRobin(engineIds(4), true);
    checkEquals(12, count($matches), 'matches');
    $first = array_values(array_filter($matches, fn($m) => $m['round'] <= 3));
    $second = array_values(array_filter($matches, fn($m) => $m['round'] > 3));
    checkEquals(6, count($first), 'first half');
    $swapped = 0;
    foreach ($first as $a) {
        foreach ($second as $b) {
            if ($a['p1_id'] === $b['p2_id'] && $a['p2_id'] === $b['p1_id']) {
                $swapped++;
            }
        }
    }
    checkEquals(6, $swapped, 'every pair comes back with swapped sides');
});

test('round robin standings: points, leg difference, legs won', function () {
    $ids = [1, 2, 3];
    $m = tournamentRoundRobin($ids);
    // 1 beats 2 (2:0), 1 beats 3 (2:1), 2 beats 3 (2:1)
    foreach ($m as $match) {
        $pair = [$match['p1_id'], $match['p2_id']];
        sort($pair);
        [$winner, $w, $l] = match ($pair) {
            [1, 2] => [1, 2, 0], [1, 3] => [1, 2, 1], [2, 3] => [2, 2, 1],
        };
        $m = tournamentApplyResult($m, $match['id'], $winner, $winner === $match['p1_id'] ? $w : $l, $winner === $match['p1_id'] ? $l : $w);
    }
    check(tournamentIsFinished($m), 'finished');
    $table = tournamentStandings($ids, $m);
    checkEquals([1, 2, 3], array_column($table, 'player_id'), 'order');
    checkEquals([4, 2, 0], array_column($table, 'points'), 'points');
    checkEquals([3, -1, -2], array_column($table, 'leg_diff'), 'leg difference');
    checkEquals([1, 2, 3], array_column($table, 'rank'), 'ranks');
    $ranks = tournamentFinalRanks('round_robin', $ids, $m, $table);
    checkEquals([1 => 1, 2 => 2, 3 => 3], $ranks, 'final ranks come from the table');
});

test('round robin standings: head-to-head decides when points, difference and legs are equal', function () {
    $ids = [1, 2, 3];
    $m = tournamentRoundRobin($ids);
    // a circle: 1 beats 2, 2 beats 3, 3 beats 1, all 2:1 -> equal in everything, the seed decides
    foreach ($m as $match) {
        $pair = [$match['p1_id'], $match['p2_id']];
        sort($pair);
        $winner = match ($pair) { [1, 2] => 1, [2, 3] => 2, [1, 3] => 3 };
        $m = tournamentApplyResult($m, $match['id'], $winner, $winner === $match['p1_id'] ? 2 : 1, $winner === $match['p1_id'] ? 1 : 2);
    }
    $table = tournamentStandings($ids, $m);
    checkEquals([1, 2, 3], array_column($table, 'player_id'), 'a perfect circle falls back to the seed');

    // four players: 1 and 2 end equal, 2 beat 1 directly
    $ids = [1, 2, 3, 4];
    $m = tournamentRoundRobin($ids);
    $outcome = ['1-2' => 2, '1-3' => 1, '1-4' => 1, '2-3' => 2, '2-4' => 4, '3-4' => 3]; // winners per pair
    foreach ($m as $match) {
        $pair = [$match['p1_id'], $match['p2_id']];
        sort($pair);
        $winner = $outcome[$pair[0] . '-' . $pair[1]];
        $m = tournamentApplyResult($m, $match['id'], $winner, $winner === $match['p1_id'] ? 2 : 1, $winner === $match['p1_id'] ? 1 : 2);
    }
    $table = tournamentStandings($ids, $m);
    $byPlayer = array_column($table, null, 'player_id');
    checkEquals($byPlayer[1]['points'], $byPlayer[2]['points'], '1 and 2 have the same points');
    check($byPlayer[2]['rank'] < $byPlayer[1]['rank'], '2 is ahead of 1 because 2 beat 1');
});

test('standings use the average when everything else is equal', function () {
    $ids = [1, 2, 3];
    $m = tournamentRoundRobin($ids);
    foreach ($m as $match) {
        $pair = [$match['p1_id'], $match['p2_id']];
        sort($pair);
        $winner = match ($pair) { [1, 2] => 1, [2, 3] => 2, [1, 3] => 3 };
        $m = tournamentApplyResult($m, $match['id'], $winner, $winner === $match['p1_id'] ? 2 : 1, $winner === $match['p1_id'] ? 1 : 2);
    }
    $table = tournamentStandings($ids, $m, 2, 0, [1 => 40.0, 2 => 55.0, 3 => 47.0]);
    checkEquals([2, 3, 1], array_column($table, 'player_id'), 'highest average first');
});

test('player counts are limited', function () {
    $refused = 0;
    foreach ([fn() => tournamentSingleElimination([1]), fn() => tournamentSingleElimination(range(1, 33)), fn() => tournamentRoundRobin([1, 2]), fn() => tournamentRoundRobin(range(1, 13))] as $try) {
        try {
            $try();
        } catch (InvalidArgumentException $e) {
            $refused++;
        }
    }
    checkEquals(4, $refused, 'all four refused');
});
