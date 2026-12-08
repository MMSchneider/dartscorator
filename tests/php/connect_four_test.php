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

// Tests of Connect Four Darts on the server side (the rules are tested in tests/js/connect_four_test.js) - included by run.php

require_once __DIR__ . '/../../php/game_settings_schema.php';
require_once __DIR__ . '/../../php/stats_lib.php';

test('the settings of Connect Four are checked: strict for a request, forgiving for stored values', function () {
    $default = ['rows' => 4, 'columns' => 5, 'singles' => true, 'doubles' => false, 'triples' => false, 'multipliersCountAsSingles' => true, 'multiStrike' => false];
    checkEquals($default, connectConfigClean(null), 'nothing stored: the defaults');
    checkEquals($default, connectConfigClean('not json'), 'garbage stored: the defaults');
    checkEquals($default, connectConfigClean(json_encode($default), true), 'a full configuration');
    $custom = ['rows' => 8, 'columns' => 4, 'singles' => false, 'doubles' => true, 'triples' => true, 'multipliersCountAsSingles' => false, 'multiStrike' => false];
    checkEquals($custom, connectConfigClean($custom, true), 'any valid combination');
    checkEquals($custom, connectConfigClean(json_encode($custom)), 'as stored JSON');
    checkEquals(['rows' => 6] + $default, connectConfigClean(['rows' => '6'], true), 'text numbers, missing values keep the default');

    foreach ([['rows' => 3], ['rows' => 9], ['columns' => 'x'], ['rows' => 4.5], ['singles' => 'maybe'], ['singles' => false, 'doubles' => false, 'triples' => false]] as $bad) {
        check(connectConfigClean($bad, true) === null, 'refused: ' . json_encode($bad));
    }
    checkEquals(['multiStrike' => true, 'multipliersCountAsSingles' => true] + $default, connectConfigClean(['multiStrike' => true, 'multipliersCountAsSingles' => false], true), 'strike several includes counting as singles');
    check(connectConfigClean(['multiStrike' => 'maybe'], true) === null, 'a wrong strike flag is refused');
    check(connectConfigClean('not json', true) === null, 'a request without a configuration is refused');
    // a wrong stored value is replaced, the rest stays
    checkEquals(['rows' => 4, 'columns' => 7] + $default, connectConfigClean(['rows' => 99, 'columns' => 7]), 'stored rows 99 -> default');
    checkEquals(['singles' => true] + $default, connectConfigClean(['singles' => false, 'doubles' => false, 'triples' => false]), 'stored without any target: singles');
});

test('the column connect_config is created on an older database and keeps the JSON', function () use ($pdo) {
    $pdo->exec('ALTER TABLE game_settings DROP COLUMN connect_config');
    check(ensureConnectConfigColumn($pdo), 'the column is added');
    $config = ['rows' => 7, 'columns' => 6, 'singles' => true, 'doubles' => true, 'triples' => false, 'multipliersCountAsSingles' => false, 'multiStrike' => false];
    $pdo->exec('DELETE FROM game_settings');
    $pdo->prepare("INSERT INTO game_settings (game_type, checkin_rule, checkout_rule, sets, legs, game_format, speech_language, speech_type, connect_config)
                   VALUES ('connect4', '-', '-', 1, 3, 'Best of', 'English', 'WAV', ?)")->execute([json_encode($config)]);
    $row = $pdo->query('SELECT game_type, connect_config FROM game_settings')->fetch();
    checkEquals('connect4', $row['game_type'], 'the game type fits the column (varchar 10)');
    checkEquals($config, connectConfigClean($row['connect_config']), 'the configuration is read back');
});

test('a game of Connect Four is recorded but is no darts score', function () use ($pdo) {
    $a = addPlayer($pdo, 'C4 A');
    $b = addPlayer($pdo, 'C4 B');
    $before = player($pdo, $a);
    $info = ['gameType' => 'connect4', 'checkinRule' => '-', 'checkoutRule' => '-'] + gameInfo('c4-1', $a);
    $result = finishGameRecord($pdo, $info, [
        ['id' => $a, 'name' => 'C4 A', 'playerStats' => stats(['currentGameAverage' => 0, 'currentTotalGamePoints' => 0, 'currentNumberOfGamesWon' => 1])],
        ['id' => $b, 'name' => 'C4 B', 'playerStats' => stats(['currentGameAverage' => 0, 'currentTotalGamePoints' => 0, 'currentNumberOfGamesWon' => 0, 'currentNumberOfGamesLost' => 1])],
    ]);
    checkEquals('recorded', $result['status'], 'status');
    checkEquals(2, $result['players'], 'both players');
    checkEquals('connect4', $pdo->query("SELECT game_type FROM game_history WHERE game_id = 'c4-1'")->fetchColumn(), 'the game is in the history');
    checkEquals(2, count_rows($pdo, 'game_player_stats', "game_id = 'c4-1'"), 'the results of the players are kept');
    checkEquals($before, player($pdo, $a), 'the all-time darts statistics of the player are not changed');
    checkEquals(0, count_rows($pdo, 'player_averages', "game_id = 'c4-1'"), 'no average of a darts score');
    checkEquals('duplicate', finishGameRecord($pdo, $info, [['id' => $a, 'name' => 'C4 A', 'playerStats' => stats()]])['status'], 'recorded once');

    // the darts statistics do not count it
    $db = testDatabaseMysqli();
    $darts = finishGameRecord($pdo, gameInfo('c4-501', $a), [['id' => $a, 'name' => 'C4 A', 'playerStats' => stats()]]);
    $ids = array_unique(array_column(statsLoadRows($db), 'game_id'));
    check(in_array('c4-501', $ids, true), 'a game of 501 is in the statistics');
    check(!in_array('c4-1', $ids, true), 'a game of Connect Four is not');
    $db->close();
});
