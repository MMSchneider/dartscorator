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

// Tests of double elimination and groups + knock-out through the database - included by run.php

$fPlayers = [];
foreach (range(1, 8) as $i) {
    $fPlayers[] = addPlayer($pdo, "F$i");
}

// Plays every ready match through the repository (results entered by the admin); the better seed (first in the list) wins
function playOutTournament(PDO $pdo, int $id, callable $pick): array
{
    for ($guard = 0; $guard < 200; $guard++) {
        $ready = array_values(array_filter(tournamentLoad($pdo, $id)['matches'], fn($m) => $m['status'] === 'ready'));
        if (!$ready) {
            break;
        }
        $m = $ready[0];
        $winner = $pick($m);
        tournamentSetResult($pdo, $id, $m['id'], $winner, $winner === $m['p1_id'] ? 2 : 0, $winner === $m['p1_id'] ? 0 : 2);
    }
    return tournamentLoad($pdo, $id);
}

test('double elimination through the database', function () use ($pdo, $fPlayers) {
    $input = tournamentTestInput([
        'name' => 'Double', 'format' => 'double_elim', 'grand_final_reset' => true, 'players' => array_map(fn($id) => ['id' => $id], array_slice($fPlayers, 0, 6)),
        'match_settings' => ['default' => ['gameType' => '501', 'gameFormat' => 'First to', 'numSets' => 1, 'numLegs' => 2], 'rounds' => ['L2' => ['numLegs' => 3], 'F1' => ['numLegs' => 5]]],
    ]);
    $id = tournamentCreate($pdo, $input, '1111');
    $t = tournamentLoad($pdo, $id);
    checkEquals('double_elim', $t['tournament']['format'], 'format');
    check(isset($t['matches'][0]['round_name']) && $t['matches'][0]['round_name'] !== '', 'matches have a round name');
    $names = array_column($t['rounds'], 'name');
    check(in_array('Losers final', $names, true) && in_array('Grand final', $names, true), 'rounds: ' . implode(', ', $names));
    $final = array_values(array_filter($t['matches'], fn($m) => $m['stage'] === 'F' && $m['round'] === 1))[0];
    checkEquals(5, $final['settings']['numLegs'], 'settings of the grand final');
    $l2 = array_values(array_filter($t['matches'], fn($m) => $m['stage'] === 'L' && $m['round'] === 2))[0];
    checkEquals(3, $l2['settings']['numLegs'], 'settings of losers round 2');
    $first = array_values(array_filter($t['matches'], fn($m) => $m['stage'] === 'W' && $m['round'] === 1))[0];
    checkEquals(2, $first['settings']['numLegs'], 'default settings');

    tournamentStart($pdo, $id);
    $t = playOutTournament($pdo, $id, fn($m) => min($m['p1_id'], $m['p2_id']));
    checkEquals('finished', $t['tournament']['status'], 'finished');
    checkEquals($fPlayers[0], $t['tournament']['winner_id'], 'the best seed wins');
    $ranks = array_column($t['players'], 'final_rank', 'id');
    checkEquals(6, count(array_filter($ranks, fn($r) => $r !== null)), 'everybody has a place');
    checkEquals($t['tournament']['progress']['total'], $t['tournament']['progress']['done'], 'all matches that count are played (the reset is not)');
    $reset = array_values(array_filter($t['matches'], fn($m) => $m['stage'] === 'F' && $m['round'] === 2))[0];
    checkEquals('bye', $reset['status'], 'the reset was skipped');
});

test('double elimination: a reset decides when the losers bracket wins the grand final', function () use ($pdo, $fPlayers) {
    $input = tournamentTestInput(['name' => 'Reset', 'format' => 'double_elim', 'grand_final_reset' => true, 'players' => array_map(fn($id) => ['id' => $id], array_slice($fPlayers, 0, 4))]);
    $id = tournamentCreate($pdo, $input, '1111');
    tournamentStart($pdo, $id);
    $second = null;
    $t = playOutTournament($pdo, $id, function ($m) use (&$second) {
        if ($m['stage'] === 'F' && $m['round'] === 1) {
            return $m['p2_id'];
        }
        return min($m['p1_id'], $m['p2_id']);
    });
    checkEquals('finished', $t['tournament']['status'], 'finished');
    $reset = array_values(array_filter($t['matches'], fn($m) => $m['stage'] === 'F' && $m['round'] === 2))[0];
    checkEquals('finished', $reset['status'], 'the reset was played');
    checkEquals($reset['winner_id'], $t['tournament']['winner_id'], 'the winner of the reset wins the tournament');
    $default = tournamentCreate($pdo, tournamentTestInput(['name' => 'Default one final', 'format' => 'double_elim', 'players' => array_map(fn($id) => ['id' => $id], array_slice($fPlayers, 0, 4))]), '1111');
    checkEquals(0, count(array_filter(tournamentLoad($pdo, $default)['matches'], fn($m) => $m['stage'] === 'F' && $m['round'] === 2)), 'one grand final is the default');
    $without = tournamentCreate($pdo, tournamentTestInput(['name' => 'No reset', 'format' => 'double_elim', 'grand_final_reset' => false, 'players' => array_map(fn($id) => ['id' => $id], array_slice($fPlayers, 0, 4))]), '1111');
    checkEquals(0, count(array_filter(tournamentLoad($pdo, $without)['matches'], fn($m) => $m['stage'] === 'F' && $m['round'] === 2)), 'without the option there is no reset match');
});

test('groups + knock-out through the database', function () use ($pdo, $fPlayers) {
    $input = tournamentTestInput([
        'name' => 'Groups', 'format' => 'groups_ko', 'groups' => 2, 'advance' => 2, 'third_place' => true,
        'players' => array_map(fn($id) => ['id' => $id], $fPlayers),
        'match_settings' => ['default' => ['gameType' => '501', 'gameFormat' => 'First to', 'numSets' => 1, 'numLegs' => 2], 'rounds' => ['G' => ['numLegs' => 1], 'W2' => ['numLegs' => 4]]],
    ]);
    $id = tournamentCreate($pdo, $input, '2222');
    $t = tournamentLoad($pdo, $id);
    checkEquals(2, count($t['groups']), 'two groups');
    checkEquals(['Group A', 'Group B'], array_column($t['groups'], 'name'), 'group names');
    $semi = array_values(array_filter($t['matches'], fn($m) => $m['stage'] === 'W' && $m['round'] === 1));
    checkEquals(['G1:1', 'G2:2'], [$semi[0]['p1_ref'], $semi[0]['p2_ref']], 'placeholders are stored');
    checkEquals('pending', $semi[0]['status'], 'the knock-out waits');
    $groupGame = array_values(array_filter($t['matches'], fn($m) => $m['stage'] === 'G1'))[0];
    checkEquals(1, $groupGame['settings']['numLegs'], 'group stage settings');
    checkEquals(4, array_values(array_filter($t['matches'], fn($m) => $m['stage'] === 'W' && $m['round'] === 2))[0]['settings']['numLegs'], 'final settings');
    checkEquals('Group A · Round 1', $groupGame['round_name'], 'round name of a group game');

    tournamentStart($pdo, $id);
    $pick = fn($m) => min($m['p1_id'], $m['p2_id']);
    // play only group A: its first two move into the knock-out stage, the rest waits for group B
    foreach (tournamentLoad($pdo, $id)['matches'] as $m) {
        if ($m['stage'] === 'G1') {
            tournamentSetResult($pdo, $id, $m['id'], $pick($m), 1, 0);
        }
    }
    $t = tournamentLoad($pdo, $id);
    $semi = array_values(array_filter($t['matches'], fn($m) => $m['stage'] === 'W' && $m['round'] === 1));
    checkEquals($fPlayers[0], $semi[0]['p1_id'], 'the winner of group A is in the first semi final');
    checkEquals('pending', $semi[0]['status'], 'which still waits for group B');
    $t = playOutTournament($pdo, $id, $pick);
    checkEquals('finished', $t['tournament']['status'], 'finished');
    checkEquals($fPlayers[0], $t['tournament']['winner_id'], 'the best seed wins');
    $ranks = array_column($t['players'], 'final_rank', 'id');
    checkEquals(8, count(array_filter($ranks, fn($r) => $r !== null)), 'everybody has a place');
    checkEquals(5, $ranks[$fPlayers[4]], 'the players that did not reach the knock-out follow');
});

test('input of the new formats is validated', function () use ($pdo, $fPlayers) {
    $players = fn($n) => array_map(fn($id) => ['id' => $id], array_slice($fPlayers, 0, $n));
    $bad = [
        'double elimination with 3' => ['format' => 'double_elim', 'players' => $players(3)],
        'groups: too few players for 3 groups' => ['format' => 'groups_ko', 'groups' => 3, 'players' => $players(8)],
        'groups: too many players for 1 group' => ['format' => 'groups_ko', 'groups' => 1, 'players' => $players(8)],
        'groups: advance 3' => ['format' => 'groups_ko', 'groups' => 2, 'advance' => 3, 'players' => $players(8)],
        'bad round key' => ['format' => 'double_elim', 'players' => $players(4), 'match_settings' => ['rounds' => ['X9' => ['numLegs' => 2]]]],
    ];
    foreach ($bad as $label => $override) {
        $e = tournamentThrows(fn() => tournamentCleanInput(tournamentTestInput($override)));
        check($e !== null && $e->status === 400, "refused: $label");
    }
    $clean = tournamentCleanInput(tournamentTestInput(['format' => 'groups_ko', 'players' => $players(8)]));
    checkEquals(2, $clean['settings']['groups'], 'default number of groups for 8 players');
    checkEquals(2, $clean['settings']['advance'], 'default: two advance');
    $preview = tournamentPreview($pdo, tournamentTestInput(['format' => 'groups_ko', 'players' => $players(8), 'groups' => 2]));
    checkEquals(['G', 'W1', 'W2'], array_column($preview['setting_rounds'], 'key'), 'setting blocks in the preview');
    checkEquals(2, count($preview['groups']), 'groups in the preview');
});

test('swiss system through the database', function () use ($pdo, $fPlayers) {
    $input = tournamentTestInput([
        'name' => 'Swiss', 'format' => 'swiss', 'swiss_rounds' => 3, 'players' => array_map(fn($id) => ['id' => $id], array_slice($fPlayers, 0, 7)),
        'match_settings' => ['default' => ['gameType' => '501', 'gameFormat' => 'First to', 'numSets' => 1, 'numLegs' => 2], 'rounds' => ['S3' => ['numLegs' => 4]]],
    ]);
    $id = tournamentCreate($pdo, $input, '3333');
    $t = tournamentLoad($pdo, $id);
    checkEquals(['Round 1', 'Round 2', 'Round 3'], array_column($t['rounds'], 'name'), 'rounds');
    checkEquals(9, $t['tournament']['progress']['total'], '3 rounds x 3 matches, the byes do not count');
    $listed = array_values(array_filter(tournamentList($pdo), fn($x) => $x['id'] === $id))[0];
    checkEquals(9, $listed['total'], 'the list counts the same');
    $third = array_values(array_filter($t['matches'], fn($m) => $m['round'] === 3))[0];
    checkEquals(4, $third['settings']['numLegs'], 'settings of round 3');
    checkEquals(2, array_values(array_filter($t['matches'], fn($m) => $m['round'] === 1))[0]['settings']['numLegs'], 'default settings');
    checkEquals(7, count($t['standings']), 'standings of everybody');

    tournamentStart($pdo, $id);
    $t = tournamentLoad($pdo, $id);
    checkEquals(3, count(array_filter($t['matches'], fn($m) => $m['status'] === 'ready')), 'round 1 can be played');
    $t = playOutTournament($pdo, $id, fn($m) => min($m['p1_id'], $m['p2_id']));
    checkEquals('finished', $t['tournament']['status'], 'finished after round 3');
    checkEquals(9, $t['tournament']['progress']['done'], 'all 9 matches played');
    $ranks = array_column($t['players'], 'final_rank', 'id');
    $values = array_values($ranks);
    sort($values);
    checkEquals(range(1, 7), $values, 'places 1 to 7');
    checkEquals($fPlayers[0], $t['tournament']['winner_id'], 'the best seed wins');
    $paired = array_filter($t['matches'], fn($m) => $m['status'] !== 'bye' && ($m['p1_id'] === null || $m['p2_id'] === null));
    checkEquals(0, count($paired), 'every round was paired');
});

test('swiss input is validated', function () use ($pdo, $fPlayers) {
    $players = fn($n) => array_map(fn($id) => ['id' => $id], array_slice($fPlayers, 0, $n));
    foreach (['three players' => ['players' => $players(3)], 'one round' => ['players' => $players(6), 'swiss_rounds' => 1], 'too many rounds' => ['players' => $players(5), 'swiss_rounds' => 5]] as $label => $override) {
        $e = tournamentThrows(fn() => tournamentCleanInput(tournamentTestInput(['format' => 'swiss'] + $override)));
        check($e !== null && $e->status === 400, "refused: $label");
    }
    $clean = tournamentCleanInput(tournamentTestInput(['format' => 'swiss', 'players' => $players(8)]));
    checkEquals(3, $clean['settings']['swiss_rounds'], 'default rounds for 8 players');
    $preview = tournamentPreview($pdo, tournamentTestInput(['format' => 'swiss', 'players' => $players(6), 'swiss_rounds' => 2]));
    checkEquals(['S1', 'S2'], array_column($preview['setting_rounds'], 'key'), 'setting blocks in the preview');
});
