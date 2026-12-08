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

// Tests of playing tournament matches on several devices (claims, finishing, keypads) - included by run.php

require_once __DIR__ . '/../../php/lib/tournament_play.php';

function playTournament(PDO $pdo, array $override = []): array
{
    $id = tournamentCreate($pdo, tournamentTestInput($override + ['name' => 'Play ' . uniqid()]), '2468');
    tournamentStart($pdo, $id);
    return [$id, array_values(array_filter(tournamentLoad($pdo, $id)['matches'], fn($m) => $m['status'] === 'ready'))];
}

function matchRow(PDO $pdo, int $matchId): array
{
    $stmt = $pdo->prepare('SELECT * FROM tournament_matches WHERE id = ?');
    $stmt->execute([$matchId]);
    return $stmt->fetch();
}

function matchPlayers(array $m, int $winner): array
{
    $players = [];
    foreach ([$m['p1_id'], $m['p2_id']] as $playerId) {
        $won = $playerId === $winner;
        $players[] = ['id' => $playerId, 'name' => "P$playerId", 'playerStats' => stats([
            'currentNumberOfLegsWon' => $won ? 2 : 1, 'currentNumberOfSetsWon' => $won ? 1 : 0,
            'currentNumberOfGamesWon' => $won ? 1 : 0, 'currentNumberOfGamesLost' => $won ? 0 : 1,
        ])];
    }
    return $players;
}

test('a device claims a match and gets a board; a second device has to wait', function () use ($pdo) {
    [$id, $ready] = playTournament($pdo);
    [$m1, $m2] = $ready;
    $claim = tournamentClaim($pdo, $id, $m1['id'], 'device-aaaa1', 'iPad Bar', null, false);
    checkEquals(1, $claim['board'], 'first free board');
    checkEquals('running', matchRow($pdo, $m1['id'])['status'], 'match is running');

    $e = tournamentThrows(fn() => tournamentClaim($pdo, $id, $m1['id'], 'device-bbbb2', 'Phone', null, false));
    checkEquals(409, $e ? $e->status : 0, 'taken by another device');
    checkEquals('iPad Bar', $e ? $e->data['claim_label'] : null, 'the answer says who holds it');

    $again = tournamentClaim($pdo, $id, $m1['id'], 'device-aaaa1', 'iPad Bar', null, false);
    checkEquals(1, $again['board'], 'the same device may claim again (reload)');

    $e = tournamentThrows(fn() => tournamentClaim($pdo, $id, $m2['id'], 'device-aaaa1', 'iPad Bar', null, false));
    checkEquals(409, $e ? $e->status : 0, 'one match per device');

    $e = tournamentThrows(fn() => tournamentClaim($pdo, $id, $m2['id'], 'device-bbbb2', 'Phone', 1, false));
    checkEquals(409, $e ? $e->status : 0, 'board 1 is in use');
    $claim2 = tournamentClaim($pdo, $id, $m2['id'], 'device-bbbb2', 'Phone', null, false);
    checkEquals(2, $claim2['board'], 'second match goes to the free board');

    $e = tournamentThrows(fn() => tournamentClaim($pdo, $id, 99999, 'device-cccc3', 'x', null, false));
    checkEquals(404, $e ? $e->status : 0, 'unknown match');
    $e = tournamentThrows(fn() => tournamentCleanClientId('bad id!'));
    checkEquals(400, $e ? $e->status : 0, 'client ids are validated');
});

test('a lost device loses its match after the lease and another device can resume', function () use ($pdo) {
    [$id, $ready] = playTournament($pdo);
    $m = $ready[0];
    tournamentClaim($pdo, $id, $m['id'], 'device-aaaa1', 'iPad Bar', null, false);
    tournamentHeartbeat($pdo, $id, $m['id'], 'device-aaaa1');
    $e = tournamentThrows(fn() => tournamentHeartbeat($pdo, $id, $m['id'], 'device-bbbb2'));
    checkEquals(409, $e ? $e->status : 0, 'only the holder may send heartbeats');

    $pdo->prepare('UPDATE tournament_matches SET claim_expires = DATE_SUB(NOW(), INTERVAL 1 SECOND) WHERE id = ?')->execute([$m['id']]);
    $claim = tournamentClaim($pdo, $id, $m['id'], 'device-bbbb2', 'Phone', null, false);
    check($claim['taken_over'], 'taken over after the lease');
    checkEquals(1, $claim['board'], 'keeps its board');
    $e = tournamentThrows(fn() => tournamentHeartbeat($pdo, $id, $m['id'], 'device-aaaa1'));
    checkEquals(409, $e ? $e->status : 0, 'the old device learns that it lost the match');

    tournamentRelease($pdo, $id, $m['id'], 'device-aaaa1');
    check(matchRow($pdo, $m['id'])['claimed_by'] === 'device-bbbb2', 'release of a stranger changes nothing');
    tournamentRelease($pdo, $id, $m['id'], 'device-bbbb2');
    $row = matchRow($pdo, $m['id']);
    check($row['claimed_by'] === null && $row['status'] === 'running', 'release keeps the match running');

    $forced = tournamentClaim($pdo, $id, $m['id'], 'device-cccc3', 'Admin', null, true);
    checkEquals(1, $forced['board'], 'claim after release');
    tournamentResetMatch($pdo, $id, $m['id']);
    $row = matchRow($pdo, $m['id']);
    check($row['status'] === 'ready' && $row['claimed_by'] === null && $row['board'] === null, 'reset by the admin');
});

test('a finished match is stored once: statistics, history, advance of the winner', function () use ($pdo) {
    [$id, $ready] = playTournament($pdo);
    $m = $ready[0];
    $before = player($pdo, $m['p1_id']);
    tournamentClaim($pdo, $id, $m['id'], 'device-aaaa1', 'iPad Bar', null, false);
    $info = gameInfo('ignored', $m['p1_id']);

    $e = tournamentThrows(fn() => tournamentFinishMatch($pdo, $id, $m['id'], 'device-bbbb2', $info, matchPlayers($m, $m['p1_id'])));
    checkEquals(409, $e ? $e->status : 0, 'a stranger cannot finish the match');
    $e = tournamentThrows(fn() => tournamentFinishMatch($pdo, $id, $m['id'], 'device-aaaa1', ['winnerId' => 123456] + $info, matchPlayers($m, $m['p1_id'])));
    checkEquals(400, $e ? $e->status : 0, 'the winner must play in the match');
    $e = tournamentThrows(fn() => tournamentFinishMatch($pdo, $id, $m['id'], 'device-aaaa1', $info, [matchPlayers($m, $m['p1_id'])[0]]));
    checkEquals(400, $e ? $e->status : 0, 'both players are needed');
    check(!$pdo->inTransaction(), 'no open transaction after errors');
    checkEquals(0, count_rows($pdo, 'game_history', "game_id = 'T{$id}M{$m['id']}'"), 'nothing stored by the failed tries');

    $result = tournamentFinishMatch($pdo, $id, $m['id'], 'device-aaaa1', $info, matchPlayers($m, $m['p1_id']));
    checkEquals('recorded', $result['status'], 'recorded');
    $gameId = "T{$id}M{$m['id']}";
    $game = $pdo->query("SELECT * FROM game_history WHERE game_id = '$gameId'")->fetch();
    checkEquals($id, $game['tournament_id'], 'game is linked to the tournament');
    checkEquals($m['id'], $game['tournament_match_id'], 'and to the match');
    checkEquals(2, $game['num_legs'], 'settings of the match, not of the client');
    checkEquals($before['allTimeGamesPlayed'] + 1, player($pdo, $m['p1_id'])['allTimeGamesPlayed'], 'all-time statistics count');

    $row = matchRow($pdo, $m['id']);
    check($row['status'] === 'finished' && (int) $row['winner_id'] === $m['p1_id'] && $row['game_id'] === $gameId, 'match finished and linked');
    check((int) $row['p1_legs'] === 2 && (int) $row['p2_legs'] === 1 && $row['claimed_by'] === null, 'legs stored, claim cleared');
    $t = tournamentLoad($pdo, $id);
    $final = array_values(array_filter($t['matches'], fn($x) => $x['stage'] === 'W' && $x['round'] === 2))[0];
    check($final['p1_id'] === $m['p1_id'] || $final['p2_id'] === $m['p1_id'], 'the winner moved to the final');
    check(isset($t['averages'][$m['p1_id']]), 'tournament average is available');

    $again = tournamentFinishMatch($pdo, $id, $m['id'], 'device-aaaa1', $info, matchPlayers($m, $m['p1_id']));
    checkEquals('duplicate', $again['status'], 'a retry is harmless');
    checkEquals(1, count_rows($pdo, 'game_history', "game_id = '$gameId'"), 'one game row');
    checkEquals($before['allTimeGamesPlayed'] + 1, player($pdo, $m['p1_id'])['allTimeGamesPlayed'], 'statistics not counted twice');
    $e = tournamentThrows(fn() => tournamentClaim($pdo, $id, $m['id'], 'device-bbbb2', 'x', null, false));
    checkEquals(409, $e ? $e->status : 0, 'a finished match cannot be claimed');

    $e = tournamentThrows(fn() => tournamentSetResult($pdo, $id, $m['id'], $m['p2_id'], 0, 2));
    checkEquals(409, $e ? $e->status : 0, 'the result cannot be overwritten');
});

test('match players come in the shape of the scoring page', function () use ($pdo) {
    [$id, $ready] = playTournament($pdo);
    $data = tournamentMatchPlay($pdo, $id, $ready[0]['id']);
    checkEquals([1, 2], array_column($data['players'], 'position'), 'positions');
    check(isset($data['players'][0]['allTimeAverage']) && isset($data['players'][0]['name']), 'player rows');
    checkEquals(2, $data['settings']['numLegs'], 'settings of round 1');
    checkEquals("T{$id}M{$ready[0]['id']}", $data['game_id'], 'game id');
    $e = tournamentThrows(fn() => tournamentMatchPlay($pdo, $id, 99999));
    checkEquals(404, $e ? $e->status : 0, 'unknown match');
});

test('keypads are paired with one board and nothing else', function () use ($pdo) {
    [$id] = playTournament($pdo, ['keypad_pairing' => 'qr']);
    $e = tournamentThrows(fn() => tournamentBoardJoin($pdo, $id, 'keypad-aaaa1', 'Keypad', 1, 'keypad', 'chooser', false));
    checkEquals(403, $e ? $e->status : 0, 'chooser is not allowed in a QR tournament');
    $join = tournamentBoardJoin($pdo, $id, 'keypad-aaaa1', 'Keypad', 1, 'keypad', 'qr', false);
    check(!empty($join['token']), 'token');
    check(tournamentKeypadAllowed($pdo, $join['token'], $id, 1), 'allowed on its board');
    check(!tournamentKeypadAllowed($pdo, $join['token'], $id, 2), 'not allowed on another board');
    check(!tournamentKeypadAllowed($pdo, $join['token'], $id + 1, 1), 'not allowed in another tournament');
    check(!tournamentKeypadAllowed($pdo, 'x.y', $id, 1), 'garbage is refused');
    check(!tournamentKeypadAllowed($pdo, null, $id, 1), 'no token');
    check(!tournamentTokenValid($join['token'], $id), 'a keypad token is no admin token');
    $tampered = substr($join['token'], 0, -2) . 'xx';
    check(!tournamentKeypadAllowed($pdo, $tampered, $id, 1), 'tampered token');

    $e = tournamentThrows(fn() => tournamentBoardJoin($pdo, $id, 'keypad-aaaa1', 'Keypad', 2, 'keypad', 'qr', false));
    checkEquals(403, $e ? $e->status : 0, 'a paired keypad cannot jump to another board');
    $moved = tournamentBoardJoin($pdo, $id, 'keypad-aaaa1', 'Keypad', 2, 'keypad', 'qr', true);
    checkEquals(2, $moved['board'], 'the admin may move it');
    check(tournamentKeypadAllowed($pdo, $moved['token'], $id, 2), 'allowed on board 2');
    check(!tournamentKeypadAllowed($pdo, $join['token'], $id, 1), 'the old pairing is gone');

    tournamentBoardPing($pdo, $id, 'keypad-aaaa1', 2, 'keypad');
    $boards = tournamentBoards($pdo, $id);
    checkEquals(2, count($boards), 'two boards');
    checkEquals(1, count($boards[1]['keypads']), 'keypad shows on board 2');
    check($boards[1]['keypads'][0]['online'], 'and is online');

    tournamentBoardRemove($pdo, $id, 'keypad-aaaa1', 'keypad');
    check(!tournamentKeypadAllowed($pdo, $moved['token'], $id, 2), 'unpaired by the admin');
    $e = tournamentThrows(fn() => tournamentBoardPing($pdo, $id, 'keypad-aaaa1', 2, 'keypad'));
    checkEquals(403, $e ? $e->status : 0, 'the keypad learns that it was unpaired');

    [$id2] = playTournament($pdo, ['keypad_pairing' => 'chooser']);
    $e = tournamentThrows(fn() => tournamentBoardJoin($pdo, $id2, 'keypad-bbbb2', 'Keypad', 1, 'keypad', 'qr', false));
    checkEquals(403, $e ? $e->status : 0, 'QR is not allowed in a chooser tournament');
    $e = tournamentThrows(fn() => tournamentBoardJoin($pdo, $id2, 'keypad-bbbb2', 'Keypad', 3, 'keypad', 'chooser', false));
    checkEquals(400, $e ? $e->status : 0, 'board 3 does not exist');
});

test('the admin can assign boards to matches that are not played yet', function () use ($pdo) {
    [$id, $ready] = playTournament($pdo);
    tournamentAssignBoard($pdo, $id, $ready[1]['id'], 1);
    $claim = tournamentClaim($pdo, $id, $ready[1]['id'], 'device-aaaa1', 'iPad', null, false);
    checkEquals(1, $claim['board'], 'the match goes to the assigned board');
    $e = tournamentThrows(fn() => tournamentAssignBoard($pdo, $id, $ready[1]['id'], 2));
    checkEquals(409, $e ? $e->status : 0, 'no change while playing');
    $e = tournamentThrows(fn() => tournamentClaim($pdo, $id, $ready[0]['id'], 'device-bbbb2', 'x', 1, false));
    checkEquals(409, $e ? $e->status : 0, 'board in use');
});
