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

// Tests of the tournament repository (database) - included by run.php

require_once __DIR__ . '/../../php/lib/tournament_repo.php';

$tournamentDataDir = sys_get_temp_dir() . '/darts_test_data_' . getmypid();
@mkdir($tournamentDataDir);
putenv('DARTS_DATA_DIR=' . $tournamentDataDir);

function tournamentTestInput(array $override = []): array
{
    global $tPlayers;
    return $override + [
        'name' => 'Club night', 'format' => 'single_elim', 'boards' => 2, 'keypad_pairing' => 'both',
        'third_place' => true, 'seeding' => 'manual',
        'players' => array_map(fn($id) => ['id' => $id], $tPlayers),
        'match_settings' => [
            'default' => ['gameType' => '501', 'gameFormat' => 'First to', 'numSets' => 1, 'numLegs' => 2],
            'rounds' => [2 => ['numLegs' => 3], 3 => ['gameFormat' => 'Best of', 'numLegs' => 5]],
        ],
    ];
}

function tournamentThrows(callable $fn): ?TournamentException
{
    try {
        $fn();
    } catch (TournamentException $e) {
        return $e;
    }
    return null;
}

$tPlayers = [];
foreach (['Anna', 'Ben', 'Cris', 'Dave'] as $name) {
    $tPlayers[] = addPlayer($pdo, $name);
}

test('input is validated', function () use ($pdo, $tPlayers) {
    $bad = [
        'no name' => ['name' => ' '],
        'unknown format' => ['format' => 'ladder'],
        'five boards' => ['boards' => 5],
        'one player' => ['players' => [['id' => $tPlayers[0]]]],
        'duplicate player' => ['players' => [['id' => $tPlayers[0]], ['id' => $tPlayers[0]]]],
        'duplicate guest' => ['players' => [['guest' => 'Tom'], ['guest' => 'tom']]],
        'round robin with two' => ['format' => 'round_robin', 'players' => [['id' => $tPlayers[0]], ['id' => $tPlayers[1]]]],
        'bad game type' => ['match_settings' => ['default' => ['gameType' => '999']]],
        'best of with even legs' => ['match_settings' => ['default' => ['gameFormat' => 'Best of', 'numLegs' => 4]]],
        'bad pairing' => ['keypad_pairing' => 'telepathy'],
    ];
    foreach ($bad as $label => $override) {
        $e = tournamentThrows(fn() => tournamentCleanInput(tournamentTestInput($override)));
        check($e !== null && $e->status === 400, "refused: $label");
    }
    $e = tournamentThrows(fn() => tournamentCreate($pdo, tournamentTestInput(), '12'));
    check($e !== null, 'a PIN with two digits is refused');
    $e = tournamentThrows(fn() => tournamentCreate($pdo, tournamentTestInput(), 'abcd'));
    check($e !== null, 'a PIN with letters is refused');
    checkEquals(0, count_rows($pdo, 'tournaments'), 'nothing was stored');
});

test('a tournament is created with players, draw and per round settings', function () use ($pdo, $tPlayers) {
    $input = tournamentTestInput([
        'players' => [['id' => $tPlayers[0]], ['id' => $tPlayers[1]], ['id' => $tPlayers[2]], ['id' => $tPlayers[3]], ['guest' => 'Guest Gina', 'email' => 'g@example.org']],
    ]);
    $id = tournamentCreate($pdo, $input, '4711');
    $t = tournamentLoad($pdo, $id);
    checkEquals('setup', $t['tournament']['status'], 'status');
    checkEquals(5, count($t['players']), 'players');
    check($t['players'][4]['guest'] === true && $t['players'][4]['name'] === 'Guest Gina', 'the guest is a player flagged as guest');
    checkEquals(7 + 1, count($t['matches']), 'seven matches and the third place match');
    checkEquals(3, count($t['rounds']), 'three rounds');
    checkEquals(['Quarter finals', 'Semi finals', 'Final'], array_column($t['rounds'], 'name'), 'round names');
    checkEquals(3, count(array_filter($t['matches'], fn($m) => $m['status'] === 'bye')), 'three byes for five players');
    $byRound = [];
    foreach ($t['matches'] as $m) {
        $byRound[$m['round']] = $m['settings'];
    }
    checkEquals(2, $byRound[1]['numLegs'], 'round 1 uses the default');
    checkEquals(3, $byRound[2]['numLegs'], 'round 2 override');
    checkEquals(['Best of', 5], [$byRound[3]['gameFormat'], $byRound[3]['numLegs']], 'final override');
    check(!isset($t['tournament']['admin_pin_hash']) && !str_contains(json_encode($t), 'pin_hash'), 'the PIN hash is never sent');
    $hash = $pdo->query("SELECT admin_pin_hash FROM tournaments WHERE id = $id")->fetchColumn();
    check($hash !== '4711' && password_verify('4711', $hash), 'the PIN is stored as a hash');
    checkEquals(1, count_rows($pdo, 'players', 'is_guest = 1'), 'one guest in the players table');
    $orphans = (int) $pdo->query(
        "SELECT COUNT(*) FROM tournament_matches m WHERE m.tournament_id = $id
         AND ((m.p1_from IS NOT NULL AND m.p1_from NOT IN (SELECT id FROM (SELECT id FROM tournament_matches) x))
           OR (m.p2_from IS NOT NULL AND m.p2_from NOT IN (SELECT id FROM (SELECT id FROM tournament_matches) x)))"
    )->fetchColumn();
    checkEquals(0, $orphans, 'every feeder match exists');
});

test('the preview does not store anything and uses temporary ids for guests', function () use ($pdo, $tPlayers) {
    $before = count_rows($pdo, 'tournaments');
    $guestsBefore = count_rows($pdo, 'players', 'is_guest = 1');
    $p = tournamentPreview($pdo, tournamentTestInput(['players' => [['id' => $tPlayers[0]], ['guest' => 'Preview Pete'], ['id' => $tPlayers[1]]]]));
    checkEquals(3, count($p['players']), 'players');
    check($p['players'][1]['id'] < 0, 'temporary guest id');
    checkEquals(3, count($p['matches']), 'draw for three players: three matches, no third place match');
    checkEquals($before, count_rows($pdo, 'tournaments'), 'no tournament');
    checkEquals($guestsBefore, count_rows($pdo, 'players', 'is_guest = 1'), 'no guest');
});

test('a tournament that is not started can be changed, a started one cannot', function () use ($pdo, $tPlayers) {
    $id = tournamentCreate($pdo, tournamentTestInput([
        'name' => 'Edit me', 'players' => [['id' => $tPlayers[0]], ['id' => $tPlayers[1]], ['guest' => 'Edit Eve'], ['guest' => 'Edit Eric']],
    ]), '2468');
    $before = tournamentLoad($pdo, $id);
    $eve = $before['players'][2]['id'];
    $guests = count_rows($pdo, 'players', 'is_guest = 1');

    // other format, other players (Eve stays, Eric goes, a new guest comes), other boards, a new PIN
    tournamentUpdate($pdo, $id, tournamentTestInput([
        'name' => 'Edited', 'format' => 'round_robin', 'boards' => 1, 'third_place' => false,
        'players' => [['id' => $tPlayers[2]], ['id' => $eve], ['id' => $tPlayers[0]], ['guest' => 'Edit Nora']],
        'match_settings' => ['default' => ['gameType' => '301', 'numLegs' => 1], 'rounds' => []],
    ]), '9753');
    $t = tournamentLoad($pdo, $id);
    checkEquals('Edited', $t['tournament']['name'], 'name');
    checkEquals('round_robin', $t['tournament']['format'], 'format');
    checkEquals(1, $t['tournament']['boards'], 'boards');
    checkEquals('setup', $t['tournament']['status'], 'still not started');
    checkEquals(4, count($t['players']), 'players');
    checkEquals([$tPlayers[2], $eve, $tPlayers[0]], array_slice(array_column($t['players'], 'id'), 0, 3), 'seed order follows the input');
    checkEquals(6, count($t['matches']), 'the draw is made again: round robin of four');
    checkEquals('301', $t['matches'][0]['settings']['gameType'], 'match settings');
    check($t['tournament']['version'] > $before['tournament']['version'], 'version is raised');
    checkEquals(0, count_rows($pdo, 'players', "name = 'Edit Eric'"), 'the guest that was removed is deleted');
    checkEquals($guests, count_rows($pdo, 'players', 'is_guest = 1'), 'one guest out, one in');
    $hash = $pdo->query("SELECT admin_pin_hash FROM tournaments WHERE id = $id")->fetchColumn();
    check(password_verify('9753', $hash) && !password_verify('2468', $hash), 'the PIN was changed');

    // without a new PIN the old one stays; invalid input changes nothing
    tournamentUpdate($pdo, $id, tournamentTestInput(['name' => 'Edited again']));
    $hash = $pdo->query("SELECT admin_pin_hash FROM tournaments WHERE id = $id")->fetchColumn();
    check(password_verify('9753', $hash), 'the PIN stays without a new one');
    $e = tournamentThrows(fn() => tournamentUpdate($pdo, $id, tournamentTestInput(['name' => ' '])));
    checkEquals(400, $e ? $e->status : 0, 'invalid input is refused');
    $e = tournamentThrows(fn() => tournamentUpdate($pdo, $id, tournamentTestInput(), '12'));
    checkEquals(400, $e ? $e->status : 0, 'a bad new PIN is refused');
    checkEquals('Edited again', tournamentLoad($pdo, $id)['tournament']['name'], 'refused updates changed nothing');

    tournamentStart($pdo, $id);
    $e = tournamentThrows(fn() => tournamentUpdate($pdo, $id, tournamentTestInput(['name' => 'Too late'])));
    checkEquals(409, $e ? $e->status : 0, 'a started tournament cannot be changed');
    tournamentDelete($pdo, $id);
    $pdo->exec("DELETE FROM players WHERE name IN ('Edit Eve', 'Edit Nora')");
});

test('admin PIN: token, wrong PIN and lock', function () use ($pdo) {
    $id = (int) $pdo->query('SELECT id FROM tournaments ORDER BY id LIMIT 1')->fetchColumn();
    $token = tournamentUnlock($pdo, $id, '4711');
    check(tournamentTokenValid($token, $id), 'token of the right PIN is valid');
    check(!tournamentTokenValid($token, $id + 1), 'token is bound to its tournament');
    check(!tournamentTokenValid($token . 'x', $id), 'a changed token is refused');
    check(!tournamentTokenValid($token, $id, time() + TOURNAMENT_TOKEN_SECONDS + 5), 'token expires');
    check(!tournamentTokenValid(null, $id) && !tournamentTokenValid('abc', $id), 'garbage is refused');

    for ($i = 1; $i <= 4; $i++) {
        $e = tournamentThrows(fn() => tournamentUnlock($pdo, $id, '0000'));
        checkEquals(403, $e ? $e->status : 0, "wrong PIN $i");
    }
    $e = tournamentThrows(fn() => tournamentUnlock($pdo, $id, '0000'));
    checkEquals(403, $e ? $e->status : 0, 'fifth wrong PIN');
    $e = tournamentThrows(fn() => tournamentUnlock($pdo, $id, '4711'));
    checkEquals(429, $e ? $e->status : 0, 'locked: even the right PIN is refused for a while');
    $pdo->exec("UPDATE tournaments SET pin_locked_until = NULL WHERE id = $id");
    check(tournamentTokenValid(tournamentUnlock($pdo, $id, '4711'), $id), 'after the lock the right PIN works');
    checkEquals(0, (int) $pdo->query("SELECT pin_failures FROM tournaments WHERE id = $id")->fetchColumn(), 'failures are reset');
});

test('a tournament is started once and results need a running tournament', function () use ($pdo) {
    $id = (int) $pdo->query('SELECT id FROM tournaments ORDER BY id LIMIT 1')->fetchColumn();
    $t = tournamentLoad($pdo, $id);
    $ready = array_values(array_filter($t['matches'], fn($m) => $m['status'] === 'ready'))[0];
    $e = tournamentThrows(fn() => tournamentSetResult($pdo, $id, $ready['id'], $ready['p1_id'], 2, 0));
    checkEquals(409, $e ? $e->status : 0, 'no result before the start');
    $version = $t['tournament']['version'];
    tournamentStart($pdo, $id);
    $running = tournamentLoad($pdo, $id);
    checkEquals('running', $running['tournament']['status'], 'running');
    check($running['tournament']['version'] > $version, 'version is raised');
    $e = tournamentThrows(fn() => tournamentStart($pdo, $id));
    checkEquals(409, $e ? $e->status : 0, 'cannot start twice');
});

test('a knock-out is played to the end through the database', function () use ($pdo) {
    $id = (int) $pdo->query('SELECT id FROM tournaments ORDER BY id LIMIT 1')->fetchColumn();
    for ($guard = 0; $guard < 20; $guard++) {
        $t = tournamentLoad($pdo, $id);
        if ($t['tournament']['status'] === 'finished') {
            break;
        }
        $ready = array_values(array_filter($t['matches'], fn($m) => $m['status'] === 'ready'));
        check(count($ready) > 0, 'there is always a match to play');
        $m = $ready[0];
        tournamentSetResult($pdo, $id, $m['id'], $m['p1_id'], 2, 1);
    }
    $t = tournamentLoad($pdo, $id);
    checkEquals('finished', $t['tournament']['status'], 'finished');
    checkEquals($t['tournament']['progress']['total'], $t['tournament']['progress']['done'], 'all matches done');
    $champion = array_values(array_filter($t['players'], fn($p) => $p['final_rank'] === 1));
    checkEquals(1, count($champion), 'one champion');
    checkEquals($champion[0]['id'], $t['tournament']['winner_id'], 'winner of the tournament');
    $ranks = array_column($t['players'], 'final_rank');
    sort($ranks);
    check($ranks[0] === 1 && $ranks[1] === 2, 'places 1 and 2');
    $e = tournamentThrows(fn() => tournamentSetResult($pdo, $id, 1, 1, 2, 0));
    checkEquals(409, $e ? $e->status : 0, 'no result after the end');
});

test('round robin through the database with standings', function () use ($pdo, $tPlayers) {
    $id = tournamentCreate($pdo, tournamentTestInput(['format' => 'round_robin', 'name' => 'League', 'points_win' => 3]), '1234');
    tournamentStart($pdo, $id);
    $t = tournamentLoad($pdo, $id);
    checkEquals(6, count($t['matches']), '4 players: 6 matches');
    checkEquals(3, count($t['rounds']), '3 rounds');
    checkEquals(4, count($t['standings']), 'standings of 4');
    // the first player of the seed list wins every match
    foreach ($t['matches'] as $m) {
        $winner = $m['p1_id'] === $tPlayers[0] || $m['p2_id'] === $tPlayers[0] ? $tPlayers[0] : $m['p1_id'];
        tournamentSetResult($pdo, $id, $m['id'], $winner, $winner === $m['p1_id'] ? 2 : 0, $winner === $m['p1_id'] ? 0 : 2);
    }
    $t = tournamentLoad($pdo, $id);
    checkEquals('finished', $t['tournament']['status'], 'finished after the last match');
    checkEquals($tPlayers[0], $t['standings'][0]['player_id'], 'leader');
    checkEquals(9, $t['standings'][0]['points'], '3 wins x 3 points');
    checkEquals($tPlayers[0], $t['tournament']['winner_id'], 'winner');
});

test('abort and delete', function () use ($pdo, $tPlayers) {
    $id = tournamentCreate($pdo, tournamentTestInput(['name' => 'Short']), '5555');
    tournamentStart($pdo, $id);
    tournamentSetStatus($pdo, $id, 'aborted');
    checkEquals('aborted', tournamentLoad($pdo, $id)['tournament']['status'], 'aborted');
    $e = tournamentThrows(fn() => tournamentSetStatus($pdo, $id, 'aborted'));
    checkEquals(409, $e ? $e->status : 0, 'already over');
    $list = tournamentList($pdo);
    checkEquals(['finished', 'finished', 'aborted'], array_column($list, 'status'), 'list: running first, then finished, then aborted');
    tournamentDelete($pdo, $id);
    checkEquals(0, count_rows($pdo, 'tournament_matches', "tournament_id = $id"), 'matches deleted with it');
    $e = tournamentThrows(fn() => tournamentLoad($pdo, $id));
    checkEquals(404, $e ? $e->status : 0, 'gone');
});
