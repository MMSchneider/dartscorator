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

// PHP tests without a framework. Run inside the web container of the dev stack (they use their own database "darts_test",
// the normal data is never touched):
//
//   docker compose exec -T db printenv MARIADB_ROOT_PASSWORD | docker compose exec -T web php tests/php/run.php
//
// DARTS_TEST_DB_ROOT_PASSWORD overrides the password read from standard input.
// DARTS_TEST_DB_HOST defaults to the host in php/config.php.

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
ini_set('error_log', '/dev/null'); // the tests provoke logged errors (wrong PINs)

require_once __DIR__ . '/../../php/lib/game_finish.php';

$GLOBALS['failures'] = 0;
$GLOBALS['checks'] = 0;

function check(bool $condition, string $message): void
{
    $GLOBALS['checks']++;
    if (!$condition) {
        $GLOBALS['failures']++;
        echo "  FAIL: $message\n";
    }
}

function checkEquals($expected, $actual, string $message): void
{
    check($expected == $actual, "$message (expected " . json_encode($expected) . ", got " . json_encode($actual) . ')');
}

function test(string $name, callable $body): void
{
    echo "- $name\n";
    try {
        $body();
    } catch (Throwable $e) {
        $GLOBALS['failures']++;
        echo '  ERROR: ' . get_class($e) . ': ' . $e->getMessage() . "\n";
    }
}

// ---------------------------------------------------------------- test database
$config = dartsConfig();
$host = getenv('DARTS_TEST_DB_HOST') ?: $config['host'];
$testPassword = getenv('DARTS_TEST_DB_ROOT_PASSWORD');
if ($testPassword === false) {
    // Windows PowerShell can put a UTF-8 BOM at the start of a native command's piped input.
    $testPassword = rtrim((string) fgets(STDIN), "\r\n");
    if (str_starts_with($testPassword, "\xEF\xBB\xBF")) {
        $testPassword = substr($testPassword, 3);
    }
}
if ($testPassword === '') {
    fwrite(STDERR, "Supply the test database root password on stdin or through DARTS_TEST_DB_ROOT_PASSWORD.\n");
    exit(1);
}
$root = new PDO("mysql:host=$host;charset=utf8mb4", 'root', $testPassword, [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
]);
$root->exec('DROP DATABASE IF EXISTS darts_test');
$root->exec('CREATE DATABASE darts_test CHARACTER SET utf8mb4');
$pdo = dartsPdo(['host' => $host, 'username' => 'root', 'password' => $testPassword, 'database' => 'darts_test']);
$pdo->exec((string) file_get_contents(__DIR__ . '/../../sql/schema.sql'));

function testDatabaseMysqli(): mysqli
{
    global $host, $testPassword;
    return new mysqli($host, 'root', $testPassword, 'darts_test');
}

function addPlayer(PDO $pdo, string $name): int
{
    $pdo->prepare("INSERT INTO players (name, email) VALUES (?, '')")->execute([$name]);
    return (int) $pdo->lastInsertId();
}

function player(PDO $pdo, int $id): array
{
    $stmt = $pdo->prepare('SELECT * FROM players WHERE id = ?');
    $stmt->execute([$id]);
    return $stmt->fetch();
}

function count_rows(PDO $pdo, string $table, string $where = '1', array $params = []): int
{
    $stmt = $pdo->prepare("SELECT COUNT(*) FROM $table WHERE $where");
    $stmt->execute($params);
    return (int) $stmt->fetchColumn();
}

function gameInfo(string $id, int $winner): array
{
    return [
        'gameId' => $id, 'gameType' => '501', 'gameFormat' => 'First to', 'checkinRule' => 'Straight',
        'checkoutRule' => 'Double', 'numSets' => 1, 'numLegs' => 2,
        'gameStartDateTime' => '2026-10-25T18:00:00.000Z', 'gameEndDateTime' => '2026-10-25T18:20:00.000Z',
        'gameDuration' => 1200, 'winnerId' => $winner,
    ];
}

function stats(array $override = []): array
{
    return $override + [
        'currentTotalGamePoints' => 1002, 'currentHighestTotal' => 100, 'currentCheckoutOpportunities' => 4,
        'currentCheckoutQuote' => 25.0, 'currentSuccessfulCheckouts' => 1, 'currentGameAverage' => 40.5,
        'currentGameThrows' => 75, 'currentNumberOfLegsPlayed' => 3, 'currentNumberOfSetsPlayed' => 1,
        'currentNumberOfLegsLost' => 1, 'currentNumberOfSetsLost' => 0, 'currentNumberOfLegsWon' => 2,
        'currentNumberOfSetsWon' => 1, 'currentNumberOfGamesWon' => 1, 'currentNumberOfGamesLost' => 0,
        'currentNumberOfGamesPlayed' => 1, 'currentNumberOf180s' => 1, 'currentNumberOf140s' => 0,
        'currentNumberOf100plus' => 2, 'currentNumberOf60plus' => 5,
    ];
}

$a = addPlayer($pdo, 'Test A');
$b = addPlayer($pdo, 'Test B');

// ---------------------------------------------------------------- tests
test('a finished game is recorded completely', function () use ($pdo, $a, $b) {
    $result = finishGameRecord($pdo, gameInfo('t1', $a), [
        ['id' => $a, 'name' => 'Test A', 'playerStats' => stats()],
        ['id' => $b, 'name' => 'Test B', 'playerStats' => stats(['currentNumberOfGamesWon' => 0, 'currentNumberOfGamesLost' => 1, 'currentGameAverage' => 30.25, 'currentHighestTotal' => 140])],
    ]);
    checkEquals('recorded', $result['status'], 'status');
    checkEquals(2, $result['players'], 'players recorded');

    $game = $pdo->query("SELECT * FROM game_history WHERE game_id = 't1'")->fetch();
    checkEquals($a, $game['winner_id'], 'winner');
    checkEquals(1200, $game['game_duration'], 'duration');
    checkEquals(2, count_rows($pdo, 'game_player_stats', "game_id = 't1'"), 'stats rows');
    checkEquals(2, count_rows($pdo, 'player_averages', "game_id = 't1'"), 'average rows');

    $p = player($pdo, $a);
    checkEquals(1002, $p['allTimeTotalGamePoints'], 'all-time points');
    checkEquals(1, $p['allTimeGamesPlayed'], 'all-time games');
    checkEquals(1, $p['allTimeGamesWon'], 'all-time games won');
    checkEquals(40.5, $p['allTimeAverage'], 'all-time average keeps its decimals');
    checkEquals(25.0, $p['allTimeCheckoutQuote'], 'checkout quote');
    checkEquals(140, player($pdo, $b)['allTimeHighestTotal'], 'highest total of B');
    checkEquals(1, player($pdo, $b)['allTimeGamesLost'], 'games lost of B');
});

test('the same game is never counted twice', function () use ($pdo, $a, $b) {
    $before = player($pdo, $a);
    $result = finishGameRecord($pdo, gameInfo('t1', $a), [['id' => $a, 'name' => 'Test A', 'playerStats' => stats()]]);
    checkEquals('duplicate', $result['status'], 'status');
    checkEquals($before, player($pdo, $a), 'player unchanged');
    checkEquals(1, count_rows($pdo, 'game_history', "game_id = 't1'"), 'one game row');
    checkEquals(2, count_rows($pdo, 'game_player_stats', "game_id = 't1'"), 'still two stats rows');
});

test('all-time values accumulate and the average is weighted by games', function () use ($pdo, $a) {
    finishGameRecord($pdo, gameInfo('t2', $a), [['id' => $a, 'name' => 'Test A', 'playerStats' => stats(['currentGameAverage' => 50.0, 'currentHighestTotal' => 60])]]);
    $p = player($pdo, $a);
    checkEquals(2, $p['allTimeGamesPlayed'], 'games');
    checkEquals(2004, $p['allTimeTotalGamePoints'], 'points');
    checkEquals(45.25, $p['allTimeAverage'], 'weighted average of 40.5 and 50.0');
    checkEquals(100, $p['allTimeHighestTotal'], 'highest total is the maximum');
    checkEquals(8, $p['allTimeCheckoutOpportunities'], 'checkout opportunities');
    checkEquals(25.0, $p['allTimeCheckoutQuote'], 'quote = successful / opportunities');
    checkEquals(2, $p['allTime180s'], '180s');
});

test('players that are not stored are skipped, the game is still recorded', function () use ($pdo, $a) {
    $result = finishGameRecord($pdo, gameInfo('t3', $a), [
        ['id' => $a, 'name' => 'Test A', 'playerStats' => stats()],
        ['id' => 'player2', 'name' => 'Guest', 'playerStats' => stats()],
        ['id' => 999999, 'name' => 'Missing', 'playerStats' => stats()],
    ]);
    checkEquals(1, $result['players'], 'only the stored player');
    checkEquals(1, count_rows($pdo, 'game_player_stats', "game_id = 't3'"), 'one stats row');
});

test('a failing game leaves no trace (transaction rolled back)', function () use ($pdo, $a) {
    $before = player($pdo, $a);
    $failed = false;
    try {
        // the same player twice violates the unique key (game_id, player_id) after the first rows were written
        finishGameRecord($pdo, gameInfo('t4', $a), [
            ['id' => $a, 'name' => 'Test A', 'playerStats' => stats()],
            ['id' => $a, 'name' => 'Test A', 'playerStats' => stats()],
        ]);
    } catch (Throwable $e) {
        $failed = true;
    }
    check($failed, 'an exception is thrown');
    checkEquals(0, count_rows($pdo, 'game_history', "game_id = 't4'"), 'no game row');
    checkEquals(0, count_rows($pdo, 'player_averages', "game_id = 't4'"), 'no average rows');
    checkEquals($before, player($pdo, $a), 'all-time values unchanged');
    check(!$pdo->inTransaction(), 'no open transaction');
});

test('incomplete input is rejected', function () use ($pdo, $a) {
    $info = gameInfo('t5', $a);
    unset($info['gameType']);
    $rejected = false;
    try {
        finishGameRecord($pdo, $info, []);
    } catch (GameFinishException $e) {
        $rejected = true;
    }
    check($rejected, 'missing gameType');
    checkEquals(0, count_rows($pdo, 'game_history', "game_id = 't5'"), 'nothing stored');
});

test('browser times (UTC, ISO) are stored as server local time', function () use ($pdo) {
    $expected = (new DateTimeImmutable('2026-10-25T18:00:00.000Z'))->setTimezone(new DateTimeZone(date_default_timezone_get()))->format('Y-m-d H:i:s');
    $row = $pdo->query("SELECT game_start_datetime FROM game_history WHERE game_id = 't1'")->fetch();
    checkEquals($expected, $row['game_start_datetime'], 'start time');
});

// ---------------------------------------------------------------- server copy of the running game
require_once __DIR__ . '/../../php/lib/active_game_store.php';

test('a running game is saved, read and versioned', function () use ($pdo) {
    checkEquals(null, activeGameGet($pdo, 'main'), 'nothing saved yet');
    $first = activeGameSave($pdo, 'main', 'client-aaaaaaaa', ['state' => ['gameId' => 'g1', 'players' => [1, 2]]], null);
    checkEquals('saved', $first['status'], 'first save');
    checkEquals(1, $first['version'], 'version 1');
    $second = activeGameSave($pdo, 'main', 'client-aaaaaaaa', ['state' => ['gameId' => 'g1', 'players' => [1, 2, 3]]], 1);
    checkEquals(2, $second['version'], 'version 2');
    $game = activeGameGet($pdo, 'main');
    checkEquals('g1', $game['game_id'], 'game id');
    checkEquals([1, 2, 3], $game['state']['state']['players'], 'state round trip');
    check(activeGameLastUpdate($pdo) > 0, 'last update time');
});

test('a second device cannot overwrite a game it has not seen', function () use ($pdo) {
    $stale = activeGameSave($pdo, 'main', 'client-bbbbbbbb', ['state' => ['gameId' => 'g2']], null);
    checkEquals('conflict', $stale['status'], 'no base version although a game exists');
    checkEquals(2, $stale['version'], 'current version is reported');
    $old = activeGameSave($pdo, 'main', 'client-bbbbbbbb', ['state' => ['gameId' => 'g2']], 1);
    checkEquals('conflict', $old['status'], 'old base version');
    checkEquals('g1', activeGameGet($pdo, 'main')['game_id'], 'stored game untouched');
    $forced = activeGameSave($pdo, 'main', 'client-bbbbbbbb', ['state' => ['gameId' => 'g2']], null, true);
    checkEquals('saved', $forced['status'], 'a new game started on purpose overwrites');
    checkEquals('g2', activeGameGet($pdo, 'main')['game_id'], 'new game stored');
});

test('a game that ended elsewhere is not brought back', function () use ($pdo) {
    $row = activeGameGet($pdo, 'main');
    activeGameDelete($pdo, 'main');
    checkEquals(null, activeGameGet($pdo, 'main'), 'deleted');
    $late = activeGameSave($pdo, 'main', 'client-bbbbbbbb', ['state' => ['gameId' => 'g2']], $row['version']);
    checkEquals('gone', $late['status'], 'late save of a finished game');
    checkEquals(null, activeGameGet($pdo, 'main'), 'still nothing stored');
});

test('keys, client ids and the size are validated', function () use ($pdo) {
    check(activeGameValidKey('main') && activeGameValidKey('t12-b3'), 'valid keys');
    check(!activeGameValidKey('') && !activeGameValidKey('a b') && !activeGameValidKey('../x'), 'invalid keys');
    check(activeGameValidClient('abcdefgh-1234') && !activeGameValidClient('short'), 'client ids');
    $tooBig = false;
    try {
        activeGameSave($pdo, 'big', 'client-aaaaaaaa', ['blob' => str_repeat('x', ACTIVE_GAME_MAX_BYTES)], null);
    } catch (InvalidArgumentException $e) {
        $tooBig = true;
    }
    check($tooBig, 'too large state is refused');
});

require_once __DIR__ . '/engine_test.php';
require_once __DIR__ . '/engine_formats_test.php';
require_once __DIR__ . '/engine_swiss_test.php';
require_once __DIR__ . '/tournament_test.php';
require_once __DIR__ . '/tournament_formats_test.php';
require_once __DIR__ . '/tournament_play_test.php';
require_once __DIR__ . '/tournament_stats_test.php';
require_once __DIR__ . '/display_slides_test.php';
require_once __DIR__ . '/connect_four_test.php';
require_once __DIR__ . '/cricket_test.php';
require_once __DIR__ . '/around_world_test.php';
require_once __DIR__ . '/game_delete_test.php';

$root->exec('DROP DATABASE darts_test');

echo "\n" . $GLOBALS['checks'] . ' checks, ' . $GLOBALS['failures'] . " failures\n";
exit($GLOBALS['failures'] > 0 ? 1 : 0);
