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

// Tests of double elimination and groups + knock-out (engine only, no database) - included by run.php

require_once __DIR__ . '/../../php/lib/tournament_engine.php';

// Plays every ready match (the first one) until nothing is left; $pick(match) chooses the winner
function simulateTournament(array $matches, callable $pick, array $options = []): array
{
    for ($guard = 0; $guard < 800; $guard++) {
        $ready = array_values(array_filter($matches, fn($m) => $m['status'] === 'ready'));
        if (!$ready) {
            return $matches;
        }
        $m = $ready[0];
        $winner = $pick($m);
        $matches = tournamentApplyResult($matches, $m['id'], $winner, $winner === $m['p1_id'] ? 2 : 1, $winner === $m['p1_id'] ? 1 : 2, null, null, $options);
    }
    throw new RuntimeException('the tournament does not end');
}

function played(array $matches): array
{
    return array_values(array_filter($matches, fn($m) => $m['status'] === 'finished'));
}

// The better seed (lower id) wins
$better = fn($m) => min($m['p1_id'], $m['p2_id']);

test('double elimination: the structure for 8 players', function () {
    $m = tournamentDoubleElimination(range(1, 8));
    $count = function (string $stage, ?int $round = null) use ($m) {
        return count(array_filter($m, fn($x) => $x['stage'] === $stage && ($round === null || $x['round'] === $round)));
    };
    checkEquals(7, $count('W'), 'winners bracket: 4 + 2 + 1');
    checkEquals([2, 2, 1, 1], [$count('L', 1), $count('L', 2), $count('L', 3), $count('L', 4)], 'losers bracket rounds');
    checkEquals(1, $count('F', 1), 'grand final');
    checkEquals(1, $count('F', 2), 'bracket reset');
    checkEquals(7 + 6 + 2, count($m), '15 matches');
    $ready = array_filter($m, fn($x) => $x['status'] === 'ready');
    checkEquals(4, count($ready), 'only the first winners round can be played');
    $nobody = tournamentDoubleElimination(range(1, 8), false);
    checkEquals(0, count(array_filter($nobody, fn($x) => $x['stage'] === 'F' && $x['round'] === 2)), 'no reset match without the option');
    $error = null;
    try {
        tournamentDoubleElimination([1, 2, 3]);
    } catch (InvalidArgumentException $e) {
        $error = $e;
    }
    check($error !== null, 'at least 4 players');
});

test('double elimination: the better seed wins everything, the reset is not needed', function () use ($better) {
    $m = simulateTournament(tournamentDoubleElimination(range(1, 8)), $better);
    check(tournamentIsFinished($m), 'finished');
    $reset = array_values(array_filter($m, fn($x) => $x['stage'] === 'F' && $x['round'] === 2))[0];
    checkEquals('bye', $reset['status'], 'the reset is skipped');
    $ranks = tournamentFinalRanks('double_elim', range(1, 8), $m);
    checkEquals(1, $ranks[1], 'seed 1 wins');
    checkEquals(2, $ranks[2], 'seed 2 is second');
    checkEquals(8, count($ranks), 'everybody has a place');
    checkEquals(7 + 6 + 1, count(played($m)), 'every player but the winner lost twice: 2n-2 = 14 games (the winner has no loss)');
});

test('double elimination: the player from the losers bracket wins the grand final, the reset decides', function () {
    // seed 8 beats everybody he meets
    $pick = fn($m) => in_array(8, [$m['p1_id'], $m['p2_id']], true) ? 8 : min($m['p1_id'], $m['p2_id']);
    $m = simulateTournament(tournamentDoubleElimination(range(1, 8)), $pick);
    // seed 8 won every match, so he is in the winners bracket: use another player from the losers bracket instead
    check(tournamentIsFinished($m), 'finished');

    $loserWins = function ($m) {
        if ($m['stage'] === 'F' && $m['round'] === 1) {
            return $m['p2_id']; // the one from the losers bracket
        }
        return min($m['p1_id'], $m['p2_id']);
    };
    $m = simulateTournament(tournamentDoubleElimination(range(1, 8)), $loserWins);
    check(tournamentIsFinished($m), 'finished after the reset');
    $reset = array_values(array_filter($m, fn($x) => $x['stage'] === 'F' && $x['round'] === 2))[0];
    checkEquals('finished', $reset['status'], 'the reset was played');
    checkEquals([$reset['p1_id'], $reset['p2_id']], [array_values(array_filter($m, fn($x) => $x['stage'] === 'F' && $x['round'] === 1))[0]['p1_id'], array_values(array_filter($m, fn($x) => $x['stage'] === 'F' && $x['round'] === 1))[0]['p2_id']], 'the same two players');
    $ranks = tournamentFinalRanks('double_elim', range(1, 8), $m);
    checkEquals($reset['winner_id'], array_search(1, $ranks, true), 'the winner of the reset is first');
    // the reset winner: p1 (from the winners bracket, seed 1) wins because of min(); so seed 1 is first, the other finalist second
    checkEquals(8, count($ranks), 'everybody has a place');
});

test('double elimination: any number of players from 4 to 32 plays to the end, with every result', function () {
    mt_srand(7);
    foreach ([4, 5, 6, 7, 9, 12, 16, 17, 23, 32] as $n) {
        foreach ([true, false] as $reset) {
            $m = simulateTournament(tournamentDoubleElimination(range(1, $n), $reset), fn($x) => mt_rand(0, 1) ? $x['p1_id'] : $x['p2_id']);
            check(tournamentIsFinished($m), "n=$n reset=" . (int) $reset . ': finished');
            check(count(array_filter($m, fn($x) => $x['status'] === 'pending' || $x['status'] === 'ready')) === 0, "n=$n: nothing left to play");
            $ranks = tournamentFinalRanks('double_elim', range(1, $n), $m);
            checkEquals($n, count($ranks), "n=$n: everybody has a place");
            $values = array_count_values($ranks);
            checkEquals(1, $values[1] ?? 0, "n=$n: one winner");
            checkEquals(1, $values[2] ?? 0, "n=$n: one second place");
            checkEquals(1, $values[3] ?? 0, "n=$n: one third place");
            // everybody except the winner lost at least once and nobody lost three times
            $losses = array_fill_keys(range(1, $n), 0);
            foreach (played($m) as $x) {
                $losses[$x['winner_id'] === $x['p1_id'] ? $x['p2_id'] : $x['p1_id']]++;
            }
            $champion = array_search(1, $ranks, true);
            check($losses[$champion] <= 1, "n=$n: the winner lost at most once");
            check(max($losses) <= 2, "n=$n: nobody lost more than twice");
            $others = $losses;
            unset($others[$champion]);
            check(min($others) >= 1, "n=$n: everybody else lost");
            // nobody plays the same opponent twice in a row in the losers bracket is not required, but a player never meets himself
            foreach ($m as $x) {
                check($x['p1_id'] === null || $x['p1_id'] !== $x['p2_id'], "n=$n: no match against oneself");
            }
        }
    }
});

test('groups: snake assignment and group sizes', function () {
    $groups = tournamentGroupAssignment(range(1, 8), 2);
    checkEquals([1, 4, 5, 8], $groups[0], 'group A');
    checkEquals([2, 3, 6, 7], $groups[1], 'group B');
    $groups = tournamentGroupAssignment(range(1, 11), 3);
    checkEquals([3, 4, 4], array_map('count', $groups), 'sizes differ by one at most');
    checkEquals(1, tournamentGroupAssignment(range(1, 9), 3)[0][0], 'seed 1 in group A');
    checkEquals(2, tournamentGroupAssignment(range(1, 9), 3)[1][0], 'seed 2 in group B');
    check(tournamentGroupsProblem(5, 2, 1) !== null, '5 players do not fit into 2 groups');
    check(tournamentGroupsProblem(11, 2, 1) !== null, '11 players are too many for 2 groups');
    check(tournamentGroupsProblem(8, 2, 3) !== null, 'advance 1 or 2');
    check(tournamentGroupsProblem(8, 2, 2) === null, '8 players, 2 groups, 2 advance is fine');
    checkEquals(2, tournamentDefaultGroups(6), 'default groups for 6');
    checkEquals(4, tournamentDefaultGroups(16), 'default groups for 16');
});

test('groups + knock-out: the draw of 8 players, 2 groups, 2 advance', function () {
    $m = tournamentGroupsKnockout(range(1, 8), 2, 2, true);
    $group = fn($stage) => array_values(array_filter($m, fn($x) => $x['stage'] === $stage));
    checkEquals(6, count($group('G1')), 'group A: 4 players = 6 games');
    checkEquals(6, count($group('G2')), 'group B: 6 games');
    $first = array_values(array_filter($m, fn($x) => $x['stage'] === 'W' && $x['round'] === 1));
    checkEquals(2, count($first), 'two semi finals');
    $pairs = array_map(fn($x) => [$x['p1_ref'], $x['p2_ref']], $first);
    checkEquals([['G1:1', 'G2:2'], ['G2:1', 'G1:2']], $pairs, 'crossing: A1 v B2, B1 v A2');
    check(count(array_filter($m, fn($x) => $x['stage'] === '3')) === 1, 'third place match');
    foreach ($first as $x) {
        checkEquals('pending', $x['status'], 'the knock-out waits for the groups');
    }
});

test('groups + knock-out: played to the end, the groups feed the knock-out stage', function () use ($better) {
    $options = ['points_win' => 2, 'seeds' => array_combine(range(1, 8), range(1, 8))];
    $m = tournamentGroupsKnockout(range(1, 8), 2, 2, true);
    $m = simulateTournament($m, $better, $options);
    check(tournamentIsFinished($m), 'finished');
    $groups = tournamentGroupStandings($m, $options);
    checkEquals(['G1', 'G2'], array_keys($groups), 'two tables');
    checkEquals([1, 4, 5, 8], $groups['G1']['player_ids'], 'members of group A in seed order');
    checkEquals([1, 4, 5, 8], array_column($groups['G1']['standings'], 'player_id'), 'the better seed wins every game: table = seed order');
    $semi = array_values(array_filter($m, fn($x) => $x['stage'] === 'W' && $x['round'] === 1));
    checkEquals([[1, 3], [2, 4]], array_map(fn($x) => [$x['p1_id'], $x['p2_id']], $semi), 'A1 (seed 1) v B2 (seed 3), B1 (seed 2) v A2 (seed 4)');
    $ranks = tournamentFinalRanks('groups_ko', range(1, 8), $m, [], $options);
    checkEquals(8, count($ranks), 'everybody has a place');
    checkEquals(1, $ranks[1], 'seed 1 wins');
    checkEquals(2, $ranks[2], 'seed 2 is second');
    checkEquals(3, $ranks[3] ?? 0, 'third place match: seed 3 beats seed 4');
    checkEquals(4, $ranks[4], 'fourth');
    checkEquals([5, 6, 7, 8], [$ranks[5], $ranks[6], $ranks[7], $ranks[8]], 'the others follow: third of the groups first, then the fourths');
});

test('groups + knock-out: odd numbers give byes in the knock-out stage', function () {
    mt_srand(11);
    foreach ([[9, 3, 2], [11, 3, 2], [7, 2, 1], [12, 3, 1], [16, 4, 2], [20, 4, 2], [32, 8, 2], [6, 2, 2]] as [$n, $groups, $advance]) {
        $options = ['points_win' => 2, 'seeds' => array_combine(range(1, $n), range(1, $n))];
        $m = tournamentGroupsKnockout(range(1, $n), $groups, $advance, true);
        $m = simulateTournament($m, fn($x) => mt_rand(0, 1) ? $x['p1_id'] : $x['p2_id'], $options);
        check(tournamentIsFinished($m), "n=$n g=$groups a=$advance: finished");
        $ranks = tournamentFinalRanks('groups_ko', range(1, $n), $m, [], $options);
        checkEquals($n, count($ranks), "n=$n: everybody has a place");
        checkEquals(1, array_count_values($ranks)[1] ?? 0, "n=$n: one winner");
        // nobody meets a player of the own group in the first knock-out round
        foreach ($m as $x) {
            if ($x['stage'] === 'W' && $x['round'] === 1 && $x['p1_ref'] !== null && $x['p2_ref'] !== null && $advance === 2 && $groups >= 3) {
                check(strtok($x['p1_ref'], ':') !== strtok($x['p2_ref'], ':'), "n=$n: no repeat of a group game in the first knock-out round");
            }
        }
    }
});

test('groups + knock-out: the settings keys and round names', function () {
    $m = tournamentGroupsKnockout(range(1, 8), 2, 2, true);
    $rounds = tournamentRounds('groups_ko', $m);
    $names = array_column($rounds, 'name');
    check(in_array('Group A · Round 1', $names, true) && in_array('Semi finals', $names, true) && in_array('Final', $names, true), 'round names: ' . implode(', ', $names));
    checkEquals(['G', 'W1', 'W2'], array_column(tournamentSettingRounds('groups_ko', $m), 'key'), 'setting blocks: group stage, semi finals, final');
    checkEquals('G', tournamentSettingsKey('groups_ko', $m[0]), 'a group game');
    $de = tournamentDoubleElimination(range(1, 8));
    checkEquals(['W1', 'W2', 'W3', 'L1', 'L2', 'L3', 'L4', 'F1'], array_column(tournamentSettingRounds('double_elim', $de), 'key'), 'double elimination blocks');
    checkEquals('Losers final', tournamentRounds('double_elim', $de)[6]['name'], 'losers final');
    checkEquals('Winners final', tournamentRounds('double_elim', $de)[2]['name'], 'winners final');
    checkEquals(['1', '2', '3'], array_column(tournamentSettingRounds('single_elim', tournamentSingleElimination(range(1, 8))), 'key'), 'single elimination keeps the round number as key');
});
