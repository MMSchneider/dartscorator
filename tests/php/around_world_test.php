<?php
require_once __DIR__ . '/../../php/game_settings_schema.php';
require_once __DIR__ . '/../../php/stats_lib.php';
require_once __DIR__ . '/../../php/lib/game_delete.php';

test('Around the World settings are validated and migrate on older databases', function () use ($pdo) {
    checkEquals(AROUND_DEFAULT_CONFIG, aroundConfigClean(null), 'defaults for existing settings');
    check(aroundConfigClean(['direction' => 'sideways'], true) === null, 'reject an invalid direction');
    check(aroundConfigClean(['bull' => 2], true) === null, 'require a boolean for the Bull finish');
    check(aroundConfigClean(['announcements' => 'always'], true) === null, 'reject an invalid announcement mode');

    $settings = ['direction' => 'descending', 'bull' => false, 'announcements' => 'target'];
    $pdo->exec('ALTER TABLE game_settings DROP COLUMN around_config');
    check(ensureAroundConfigColumn($pdo), 'add the missing column');
    $stmt = $pdo->prepare("INSERT INTO game_settings (game_type, checkin_rule, checkout_rule, sets, legs, game_format, speech_language, speech_type, around_config)
        VALUES ('around', 'Straight', 'Straight', 1, 2, 'First to', 'English', 'WAV', ?)");
    $stmt->execute([json_encode(aroundConfigClean($settings, true))]);
    $stored = $pdo->query("SELECT around_config FROM game_settings WHERE game_type = 'around'")->fetchColumn();
    checkEquals($settings, aroundConfigClean($stored), 'preserve direction, finish and announcements');
});

test('recording and deleting Around the World keeps X01 statistics unchanged', function () use ($pdo) {
    $id = addPlayer($pdo, 'Around Player');
    $before = player($pdo, $id);
    $game = ['gameType' => 'around', 'checkinRule' => '20 to 1', 'checkoutRule' => 'Numbers only'] + gameInfo('around-1', $id);
    $stats = stats(['currentTotalGamePoints' => 40, 'currentGameThrows' => 47, 'currentGameAverage' => 0]);
    $result = finishGameRecord($pdo, $game, [['id' => $id, 'name' => 'Around Player', 'playerStats' => $stats]]);
    checkEquals('recorded', $result['status'], 'record the match');
    checkEquals($before, player($pdo, $id), 'keep all-time player statistics unchanged');
    checkEquals(0, count_rows($pdo, 'player_averages', "game_id = 'around-1'"), 'skip the average history');

    $host = getenv('DARTS_TEST_DB_HOST') ?: dartsConfig()['host'];
    $db = new mysqli($host, 'root', getenv('DARTS_TEST_DB_ROOT_PASSWORD') ?: 'root', 'darts_test');
    check(!in_array('around-1', array_column(statsLoadRows($db), 'game_id'), true), 'exclude the match from X01 statistics');
    check(in_array('around-1', array_column(statsLoadRows($db, null, true), 'game_id'), true), 'include the match in history');
    $report = statsAroundReport($db, 'around-1');
    checkEquals('20 to 1', $report['game']['direction'], 'report the chosen direction');
    checkEquals(40, $report['players'][0]['hits'], 'report the targets hit');
    checkEquals(47, $report['players'][0]['darts'], 'report the darts thrown');
    $db->close();

    checkEquals(1, deleteGame($pdo, 'around-1')['games'], 'delete the recorded game');
    checkEquals($before, player($pdo, $id), 'keep all-time player statistics unchanged after deletion');
});
