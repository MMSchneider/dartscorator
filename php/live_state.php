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

// Live state of the running game for the beamer display (display.html).
// The game page (game.html) posts its state after every change, display pages read it.
//
//   POST (JSON body)      store the state, the server adds "version" and "updated_at"
//   GET                   current state at once
//   GET ?since=<version>  waits up to ~12 seconds until there is a newer version (long polling)
//   GET ?tournament=<id>  the states of all boards of a tournament in one answer: {version, boards: {1: state, ...}} (long polling too)
//
// The state is kept in data/live_state.json (not part of the code). Besides the main game (no parameter), every channel has its
// own state: ?channel=t1-b2 -> data/live_state-t1-b2.json (boards of a tournament).

header('Content-Type: application/json');
header('Cache-Control: no-store');

$channel = (string) ($_GET['channel'] ?? 'main');
if (!preg_match('/^[A-Za-z0-9_-]{1,40}$/', $channel)) {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid channel']);
    exit;
}
$file = __DIR__ . '/../data/live_state' . ($channel === 'main' ? '' : '-' . $channel) . '.json';
const MAX_STATE_BYTES = 200000;

function readState(string $file): ?array
{
    if (!is_file($file)) {
        return null;
    }
    $data = json_decode((string) file_get_contents($file), true);
    return is_array($data) ? $data : null;
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $body = (string) file_get_contents('php://input');
    if ($body === '' || strlen($body) > MAX_STATE_BYTES) {
        http_response_code(400);
        echo json_encode(['error' => 'Invalid state']);
        exit;
    }
    $state = json_decode($body, true);
    if (!is_array($state)) {
        http_response_code(400);
        echo json_encode(['error' => 'Invalid JSON']);
        exit;
    }

    $dir = dirname($file);
    if (!is_dir($dir) && !mkdir($dir, 0775, true)) {
        http_response_code(500);
        echo json_encode(['error' => 'Cannot create the data folder']);
        exit;
    }

    $handle = fopen($file, 'c+');
    if (!$handle || !flock($handle, LOCK_EX)) {
        http_response_code(500);
        echo json_encode(['error' => 'Cannot write the state']);
        exit;
    }
    $old = json_decode((string) stream_get_contents($handle), true);
    $state['version'] = (is_array($old) ? (int) ($old['version'] ?? 0) : 0) + 1;
    $state['updated_at'] = time();
    ftruncate($handle, 0);
    rewind($handle);
    fwrite($handle, json_encode($state));
    fflush($handle);
    flock($handle, LOCK_UN);
    fclose($handle);

    echo json_encode(['version' => $state['version']]);
    exit;
}

$since = isset($_GET['since']) ? (int) $_GET['since'] : null;
$deadline = time() + 12;

// All boards of a tournament (display.html?t=<id>): the version is the sum of the board versions, so it changes with every board
if (isset($_GET['tournament'])) {
    $tournamentId = (string) $_GET['tournament'];
    if (!preg_match('/^[1-9][0-9]{0,8}$/', $tournamentId)) {
        http_response_code(400);
        echo json_encode(['error' => 'Invalid tournament']);
        exit;
    }
    do {
        clearstatcache();
        $boards = [];
        $version = 0;
        for ($b = 1; $b <= 4; $b++) {
            $state = readState(__DIR__ . "/../data/live_state-t{$tournamentId}-b{$b}.json");
            if ($state) {
                $state['events'] = array_slice($state['events'] ?? [], -5);
                $boards[$b] = $state;
                $version += (int) ($state['version'] ?? 0);
            }
        }
        if ($since === null || $version !== $since) {
            break;
        }
        usleep(200000);
    } while (time() < $deadline);
    echo json_encode(['version' => $version, 'boards' => (object) $boards, 'server_time' => time()]);
    exit;
}

do {
    clearstatcache(true, $file);
    $state = readState($file);
    $version = $state ? (int) ($state['version'] ?? 0) : 0;
    if ($since === null || $version !== $since) {
        break;
    }
    usleep(200000);
} while (time() < $deadline);

$state = $state ?? ['version' => 0, 'players' => []];
$state['server_time'] = time();
echo json_encode($state);
