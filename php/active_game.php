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

// Server copy of the running game, so it can be resumed on another device (see php/lib/active_game_store.php).
//
//   GET  ?key=main                  {exists: false} or {exists: true, version, client_id, updated_at, state}
//   POST {action: "save", key, client_id, state, base_version, force}
//                                   {version} | 409 {error, status: "conflict" | "gone", version?, client_id?}
//   POST {action: "delete", key}    {deleted: true}

require_once __DIR__ . '/lib/active_game_store.php';

$pdo = dartsPdo();

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $key = (string) ($_GET['key'] ?? 'main');
    if (!activeGameValidKey($key)) {
        jsonError(400, 'Invalid key');
    }
    header('Cache-Control: no-store');
    $game = activeGameGet($pdo, $key);
    jsonResponse($game ? ['exists' => true] + $game : ['exists' => false]);
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    jsonError(405, 'Use GET or POST');
}

$data = json_decode((string) file_get_contents('php://input'), true);
if (!is_array($data)) {
    jsonError(400, 'Invalid JSON');
}
$key = (string) ($data['key'] ?? 'main');
if (!activeGameValidKey($key)) {
    jsonError(400, 'Invalid key');
}

try {
    if (($data['action'] ?? '') === 'delete') {
        activeGameDelete($pdo, $key);
        jsonResponse(['deleted' => true]);
    }

    if (($data['action'] ?? '') === 'save') {
        $clientId = (string) ($data['client_id'] ?? '');
        if (!activeGameValidClient($clientId) || !is_array($data['state'] ?? null)) {
            jsonError(400, 'client_id and state are required');
        }
        $base = isset($data['base_version']) && is_numeric($data['base_version']) ? (int) $data['base_version'] : null;
        $result = activeGameSave($pdo, $key, $clientId, $data['state'], $base, !empty($data['force']));
        if ($result['status'] === 'saved') {
            jsonResponse(['version' => $result['version']]);
        }
        jsonResponse(['error' => 'The game was changed on another device'] + $result, 409);
    }

    jsonError(400, 'Unknown action');
} catch (InvalidArgumentException $e) {
    jsonError(413, $e->getMessage());
} catch (Throwable $e) {
    error_log('active_game.php: ' . $e->getMessage());
    jsonError(500, 'The game could not be saved');
}
