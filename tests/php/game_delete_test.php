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

// Tests of deleting games and tournaments (php/lib/game_delete.php) - included by run.php

require_once __DIR__ . '/../../php/lib/game_delete.php';

function allTimeOf(PDO $pdo, int $id): array
{
    return array_filter(player($pdo, $id), fn($key) => str_starts_with($key, 'allTime'), ARRAY_FILTER_USE_KEY);
}

test('deleting a game takes it out of the statistics of every player', function () use ($pdo) {
    $a = addPlayer($pdo, 'Del A');
    $b = addPlayer($pdo, 'Del B');
    finishGameRecord($pdo, gameInfo('d1', $a), [
        ['id' => $a, 'name' => 'Del A', 'playerStats' => stats(['currentHighestTotal' => 100, 'currentGameAverage' => 40.5])],
        ['id' => $b, 'name' => 'Del B', 'playerStats' => stats(['currentNumberOfGamesWon' => 0, 'currentNumberOfGamesLost' => 1, 'currentGameAverage' => 30.0])],
    ]);
    $afterFirstA = allTimeOf($pdo, $a);
    $afterFirstB = allTimeOf($pdo, $b);
    finishGameRecord($pdo, gameInfo('d2', $b), [
        ['id' => $a, 'name' => 'Del A', 'playerStats' => stats(['currentNumberOfGamesWon' => 0, 'currentNumberOfGamesLost' => 1, 'currentHighestTotal' => 180, 'currentGameAverage' => 50.0, 'currentNumberOf180s' => 3])],
        ['id' => $b, 'name' => 'Del B', 'playerStats' => stats(['currentHighestTotal' => 60, 'currentGameAverage' => 70.0])],
    ]);
    checkEquals(180, player($pdo, $a)['allTimeHighestTotal'], 'the second game set the highest round of A');

    $result = deleteGame($pdo, 'd2');
    checkEquals(1, $result['games'], 'one game deleted');
    check($result['tournament_id'] === null, 'no tournament');
    checkEquals(0, count_rows($pdo, 'game_history', "game_id = 'd2'"), 'game row gone');
    checkEquals(0, count_rows($pdo, 'game_player_stats', "game_id = 'd2'"), 'statistics rows gone');
    checkEquals(0, count_rows($pdo, 'player_averages', "game_id = 'd2'"), 'average rows gone');
    checkEquals($afterFirstA, allTimeOf($pdo, $a), 'A is back to the state after the first game (highest round recalculated)');
    checkEquals($afterFirstB, allTimeOf($pdo, $b), 'B is back to the state after the first game');
    checkEquals(1, count_rows($pdo, 'game_history', "game_id = 'd1'"), 'the other game stays');

    deleteGame($pdo, 'd1');
    $zero = allTimeOf($pdo, $a);
    checkEquals(0, $zero['allTimeGamesPlayed'], 'no games left');
    checkEquals(0, $zero['allTimeTotalGamePoints'], 'no points left');
    checkEquals(0, $zero['allTimeAverage'], 'no average left');
    checkEquals(0, $zero['allTimeHighestTotal'], 'no highest round left');
    checkEquals(0, $zero['allTimeGamesWon'], 'no wins left');
});

test('the average of the remaining games is exact', function () use ($pdo) {
    $a = addPlayer($pdo, 'Del Avg');
    foreach ([['x1', 30.0], ['x2', 40.0], ['x3', 53.0]] as [$id, $average]) {
        finishGameRecord($pdo, gameInfo($id, $a), [['id' => $a, 'name' => 'Del Avg', 'playerStats' => stats(['currentGameAverage' => $average])]]);
    }
    deleteGame($pdo, 'x2');
    checkEquals(41.5, player($pdo, $a)['allTimeAverage'], 'average of 30 and 53');
    checkEquals(2, player($pdo, $a)['allTimeGamesPlayed'], 'two games left');
});

test('a game that does not exist is reported, nothing changes', function () use ($pdo) {
    $e = tournamentThrows(fn() => deleteGame($pdo, 'no-such-game'));
    checkEquals(404, $e ? $e->status : 0, 'not found');
    $e = tournamentThrows(fn() => deleteTournamentWithGames($pdo, 999999));
    checkEquals(404, $e ? $e->status : 0, 'unknown tournament');
    check(!$pdo->inTransaction(), 'no open transaction');
});

test('deleting a Connect Four game leaves the darts statistics alone', function () use ($pdo) {
    $a = addPlayer($pdo, 'Del C4');
    finishGameRecord($pdo, gameInfo('dc-1', $a), [['id' => $a, 'name' => 'Del C4', 'playerStats' => stats()]]);
    $before = allTimeOf($pdo, $a);
    $info = ['gameType' => 'connect4', 'checkinRule' => '-', 'checkoutRule' => '-'] + gameInfo('dc-2', $a);
    finishGameRecord($pdo, $info, [['id' => $a, 'name' => 'Del C4', 'playerStats' => stats(['currentGameAverage' => 0])]]);
    deleteGame($pdo, 'dc-2');
    checkEquals(0, count_rows($pdo, 'game_history', "game_id = 'dc-2'"), 'game gone');
    checkEquals($before, allTimeOf($pdo, $a), 'all-time values unchanged');
});

test('deleting a game of a tournament deletes the tournament with all its games', function () use ($pdo) {
    [$id, $ready] = playTournament($pdo);
    $before = [];
    foreach ($ready as $m) {
        foreach ([$m['p1_id'], $m['p2_id']] as $playerId) {
            $before[$playerId] = allTimeOf($pdo, $playerId);
        }
    }
    foreach ($ready as $i => $m) {
        $client = "device-del-$i-aaaa";
        tournamentClaim($pdo, $id, $m['id'], $client, 'Del', null, false);
        tournamentFinishMatch($pdo, $id, $m['id'], $client, gameInfo('ignored', $m['p1_id']), matchPlayers($m, $m['p1_id']));
    }
    $games = count_rows($pdo, 'game_history', 'tournament_id = ?', [$id]);
    check($games >= 2, 'the tournament has games');
    $gameId = $pdo->query("SELECT game_id FROM game_history WHERE tournament_id = $id LIMIT 1")->fetchColumn();

    $result = deleteGame($pdo, (string) $gameId);
    checkEquals($id, $result['tournament_id'], 'the tournament is reported');
    checkEquals($games, $result['games'], 'all games of the tournament are deleted');
    checkEquals(0, count_rows($pdo, 'tournaments', 'id = ?', [$id]), 'tournament gone');
    checkEquals(0, count_rows($pdo, 'tournament_matches', 'tournament_id = ?', [$id]), 'matches gone');
    checkEquals(0, count_rows($pdo, 'game_history', 'tournament_id = ?', [$id]), 'games gone');
    foreach ($before as $playerId => $values) {
        checkEquals($values, allTimeOf($pdo, $playerId), "player $playerId is back to the state before the tournament");
    }
});

test('a game whose tournament was deleted before is an ordinary game', function () use ($pdo) {
    [$id, $ready] = playTournament($pdo);
    $m = $ready[0];
    $before = allTimeOf($pdo, $m['p1_id']);
    tournamentClaim($pdo, $id, $m['id'], 'device-orph-aaaa', 'Del', null, false);
    tournamentFinishMatch($pdo, $id, $m['id'], 'device-orph-aaaa', gameInfo('ignored', $m['p1_id']), matchPlayers($m, $m['p1_id']));
    $gameId = "T{$id}M{$m['id']}";
    tournamentDelete($pdo, $id); // what the tournament page does: the games stay in the history
    checkEquals(1, count_rows($pdo, 'game_history', 'game_id = ?', [$gameId]), 'the game is left behind');

    $result = deleteGame($pdo, $gameId);
    checkEquals(1, $result['games'], 'deleted');
    check($result['tournament_id'] === null, 'without a tournament');
    checkEquals(0, count_rows($pdo, 'game_history', 'game_id = ?', [$gameId]), 'game gone');
    checkEquals($before, allTimeOf($pdo, $m['p1_id']), 'statistics restored');
});

test('a tournament without games (or not started) can be deleted from the history too', function () use ($pdo) {
    $id = tournamentCreate($pdo, tournamentTestInput(['name' => 'Del empty ' . uniqid()]), '2468');
    $result = deleteTournamentWithGames($pdo, $id);
    checkEquals(0, $result['games'], 'no games');
    checkEquals(0, count_rows($pdo, 'tournaments', 'id = ?', [$id]), 'tournament gone');
});
