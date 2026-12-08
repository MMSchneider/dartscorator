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

// Relay for the phone / tablet keypad (keypad.html). It works without a hardware keypad or keyserver:
// the keypad page posts the key characters of the Dartkeypad, the game page (game.html) picks them up.
//
//   POST action=press key=<char>       one of 0-9 A-K M N O Q R (see js/keyserverConnect.js)
//                                      on a tournament board (channel t<id>-b<n>) the header X-Keypad-Token of a keypad that is paired with exactly this board is required
//   GET  ?action=poll&after=<id>       keys newer than <id>; waits up to `wait` seconds (long polling, max 25)
//   GET  ?action=poll                  without `after`: only returns the current position, no old keys
//
// The keys are kept for a short time in data/remote_keys.json (not part of the code). Every channel (?channel=t1-b2, see
// js/channel.js) has its own queue (data/remote_keys-t1-b2.json); without the parameter it is the main game.

header('Content-Type: application/json');
header('Cache-Control: no-store');

$channel = (string) ($_GET['channel'] ?? 'main');
if (!preg_match('/^[A-Za-z0-9_-]{1,40}$/', $channel)) {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid channel']);
    exit;
}
$suffix = $channel === 'main' ? '' : '-' . $channel;
$file = __DIR__ . '/../data/remote_keys' . $suffix . '.json';
$lockFile = __DIR__ . '/../data/remote_keys' . $suffix . '.lock';
const KEY_PATTERN = '/^[0-9A-KMNOQR]$/';
const KEEP_SECONDS = 30;
const MAX_KEYS = 200;
const MAX_WAIT_SECONDS = 25;

function fail(int $status, string $message): void
{
    http_response_code($status);
    echo json_encode(['error' => $message]);
    exit;
}

function readQueue(string $file): array
{
    $data = is_file($file) ? json_decode((string) file_get_contents($file), true) : null;
    if (!is_array($data) || !isset($data['last']) || !is_array($data['keys'] ?? null)) {
        return ['last' => 0, 'keys' => []];
    }
    return $data;
}

// A keypad may only send keys to the board it was paired with (tournament boards; the main game stays open for every keypad)
function requireKeypadToken(int $tournamentId, int $board): void
{
    require_once __DIR__ . '/lib/tournament_play.php';
    try {
        $allowed = tournamentKeypadAllowed(dartsPdo(), $_SERVER['HTTP_X_KEYPAD_TOKEN'] ?? null, $tournamentId, $board);
    } catch (Throwable $e) {
        error_log('remote_keys.php: ' . $e->getMessage());
        fail(503, 'The keypad pairing cannot be checked');
    }
    if (!$allowed) {
        fail(403, 'This keypad is not paired with this board');
    }
}

$action = $_POST['action'] ?? $_GET['action'] ?? 'poll';

if ($action === 'press' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $key = (string) ($_POST['key'] ?? '');
    if (!preg_match(KEY_PATTERN, $key)) {
        fail(400, 'Unknown key');
    }
    if (preg_match('/^t(\d+)-b(\d)$/', $channel, $board)) {
        requireKeypadToken((int) $board[1], (int) $board[2]);
    }
    $dir = dirname($file);
    if (!is_dir($dir) && !mkdir($dir, 0775, true)) {
        fail(500, 'Cannot create the data folder');
    }
    $lock = fopen($lockFile, 'c');
    if (!$lock || !flock($lock, LOCK_EX)) {
        fail(500, 'Cannot lock the key queue');
    }
    $queue = readQueue($file);
    $now = time();
    $queue['last']++;
    $queue['keys'][] = ['id' => $queue['last'], 'key' => $key, 't' => $now];
    $queue['keys'] = array_slice(
        array_values(array_filter($queue['keys'], fn($k) => $now - ($k['t'] ?? 0) <= KEEP_SECONDS)),
        -MAX_KEYS
    );
    // Replaced atomically so a polling game page never reads half a file
    $tmp = $file . '.tmp';
    if (file_put_contents($tmp, json_encode($queue)) === false || !rename($tmp, $file)) {
        flock($lock, LOCK_UN);
        fail(500, 'Cannot store the key (no write permission for the data folder)');
    }
    flock($lock, LOCK_UN);
    fclose($lock);
    echo json_encode(['ok' => true, 'id' => $queue['last']]);
    exit;
}

if ($action === 'poll') {
    $after = isset($_GET['after']) && $_GET['after'] !== '' ? (int) $_GET['after'] : null;
    $wait = min(MAX_WAIT_SECONDS, max(0, (int) ($_GET['wait'] ?? 0)));
    set_time_limit($wait + 10);
    $deadline = microtime(true) + $wait;

    while (true) {
        clearstatcache(true, $file);
        $queue = readQueue($file);
        if ($after === null) {
            // First request of a game page: start at the current position, never replay old keys
            echo json_encode(['keys' => [], 'last' => $queue['last']]);
            exit;
        }
        // The queue was reset (data folder wiped): continue from its position
        $keys = $after > $queue['last'] ? [] : array_values(array_filter($queue['keys'], fn($k) => $k['id'] > $after));
        if ($keys || $after > $queue['last'] || microtime(true) >= $deadline) {
            echo json_encode(['keys' => $keys, 'last' => $queue['last']]);
            exit;
        }
        usleep(80000);
    }
}

fail(400, 'Unknown action');
