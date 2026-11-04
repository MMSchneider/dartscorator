<?php
// Tests of Cricket on the server side (the rules are tested in tests/js/cricket_test.js) - included by run.php

require_once __DIR__ . '/../../php/game_settings_schema.php';
require_once __DIR__ . '/../../php/stats_lib.php';
require_once __DIR__ . '/../../php/lib/game_delete.php';

test('the settings of Cricket are checked: strict for a request, forgiving for stored values', function () {
    $default = ['variant' => 'standard'];
    checkEquals($default, cricketConfigClean(null), 'nothing stored: the default');
    checkEquals($default, cricketConfigClean('not json'), 'garbage stored: the default');
    checkEquals(['variant' => 'cutthroat'], cricketConfigClean(['variant' => 'cutthroat'], true), 'cut-throat');
    checkEquals(['variant' => 'cutthroat'], cricketConfigClean('{"variant":"Cut-Throat"}'), 'the label of the variant');
    checkEquals(['variant' => 'noscore'], cricketConfigClean(['variant' => 'No score'], true), 'no score');
    checkEquals($default, cricketConfigClean([], true), 'a request without a variant keeps the default');
    foreach ([['variant' => 'wild'], ['variant' => 5], ['variant' => null]] as $bad) {
        check(cricketConfigClean($bad, true) === null, 'refused: ' . json_encode($bad));
    }
    check(cricketConfigClean('not json', true) === null, 'a request without a configuration is refused');
    checkEquals($default, cricketConfigClean(['variant' => 'wild']), 'a wrong stored value is replaced');
});

test('the column cricket_config is created on an older database and keeps the JSON', function () use ($pdo) {
    $pdo->exec('ALTER TABLE game_settings DROP COLUMN cricket_config');
    check(ensureCricketConfigColumn($pdo), 'the column is added');
    $pdo->exec('DELETE FROM game_settings');
    $pdo->prepare("INSERT INTO game_settings (game_type, checkin_rule, checkout_rule, sets, legs, game_format, speech_language, speech_type, cricket_config)
                   VALUES ('cricket', '-', '-', 1, 3, 'Best of', 'English', 'WAV', ?)")->execute([json_encode(['variant' => 'cutthroat'])]);
    $row = $pdo->query('SELECT game_type, cricket_config FROM game_settings')->fetch();
    checkEquals('cricket', $row['game_type'], 'the game type fits the column (varchar 10)');
    checkEquals(['variant' => 'cutthroat'], cricketConfigClean($row['cricket_config']), 'the configuration is read back');
});

test('a game of Cricket is recorded but is no darts score, and can be deleted without touching the statistics', function () use ($pdo) {
    $a = addPlayer($pdo, 'CR A');
    $b = addPlayer($pdo, 'CR B');
    $before = player($pdo, $a);
    $info = ['gameType' => 'cricket', 'checkinRule' => '-', 'checkoutRule' => 'Standard'] + gameInfo('cr-1', $a);
    $result = finishGameRecord($pdo, $info, [
        ['id' => $a, 'name' => 'CR A', 'playerStats' => stats(['currentGameAverage' => 7.5, 'currentTotalGamePoints' => 120])],
        ['id' => $b, 'name' => 'CR B', 'playerStats' => stats(['currentGameAverage' => 5.0, 'currentTotalGamePoints' => 40, 'currentNumberOfGamesWon' => 0, 'currentNumberOfGamesLost' => 1])],
    ]);
    checkEquals('recorded', $result['status'], 'status');
    checkEquals(2, $result['players'], 'both players');
    checkEquals('cricket', $pdo->query("SELECT game_type FROM game_history WHERE game_id = 'cr-1'")->fetchColumn(), 'the game is in the history');
    checkEquals(2, count_rows($pdo, 'game_player_stats', "game_id = 'cr-1'"), 'the results of the players are kept');
    checkEquals($before, player($pdo, $a), 'the all-time darts statistics of the player are not changed');
    checkEquals(0, count_rows($pdo, 'player_averages', "game_id = 'cr-1'"), 'no average of a darts score');

    $config = dartsConfig();
    $host = getenv('DARTS_TEST_DB_HOST') ?: $config['host'];
    $db = new mysqli($host, 'root', getenv('DARTS_TEST_DB_ROOT_PASSWORD') ?: 'root', 'darts_test');
    finishGameRecord($pdo, gameInfo('cr-501', $a), [['id' => $a, 'name' => 'CR A', 'playerStats' => stats()]]);
    $ids = array_unique(array_column(statsLoadRows($db), 'game_id'));
    check(in_array('cr-501', $ids, true), 'a game of 501 is in the statistics');
    check(!in_array('cr-1', $ids, true), 'a game of Cricket is not');
    $db->close();

    $afterDarts = player($pdo, $a);
    $deleted = deleteGame($pdo, 'cr-1');
    checkEquals(1, $deleted['games'], 'deleted');
    checkEquals(0, count_rows($pdo, 'game_history', "game_id = 'cr-1'"), 'game gone');
    checkEquals($afterDarts, player($pdo, $a), 'the all-time values are unchanged by deleting a Cricket game');
});
