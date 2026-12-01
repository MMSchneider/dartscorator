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

// Server copy of the running game ("checkpoint"). The browser keeps its own copy in localStorage (js/activeGame.js); this
// copy lets another device resume the game and survives a lost or cleared browser storage.
//
// One row per game key ("main" for the normal single game). Every save carries the version the client last saw; a save
// with an older version is refused (conflict), so two devices never overwrite each other silently.

require_once __DIR__ . '/db.php';

const ACTIVE_GAME_MAX_BYTES = 1500000;

function activeGameEnsureTable(PDO $pdo): void
{
    static $done = false;
    if ($done) {
        return;
    }
    $pdo->exec(
        "CREATE TABLE IF NOT EXISTS active_games (
            game_key   VARCHAR(40) NOT NULL PRIMARY KEY,
            state      LONGTEXT NOT NULL,
            version    INT NOT NULL DEFAULT 1,
            client_id  VARCHAR(40) NOT NULL DEFAULT '',
            game_id    VARCHAR(50) NOT NULL DEFAULT '',
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"
    );
    $done = true;
}

function activeGameValidKey(string $key): bool
{
    return (bool) preg_match('/^[A-Za-z0-9_-]{1,40}$/', $key);
}

function activeGameValidClient(string $clientId): bool
{
    return (bool) preg_match('/^[A-Za-z0-9_-]{8,40}$/', $clientId);
}

// The saved game or null
function activeGameGet(PDO $pdo, string $key): ?array
{
    activeGameEnsureTable($pdo);
    $stmt = $pdo->prepare('SELECT state, version, client_id, game_id, updated_at FROM active_games WHERE game_key = ?');
    $stmt->execute([$key]);
    $row = $stmt->fetch();
    if (!$row) {
        return null;
    }
    return [
        'key' => $key,
        'version' => (int) $row['version'],
        'client_id' => $row['client_id'],
        'game_id' => $row['game_id'],
        'updated_at' => $row['updated_at'],
        'state' => json_decode($row['state'], true),
    ];
}

/**
 * @param int|null $baseVersion version the client saw last (null = it thinks no saved game exists)
 * @param bool     $force       overwrite whatever is stored (a new game that is started on purpose)
 * @return array{status: string, version?: int, client_id?: string}  status: saved | conflict | gone
 */
function activeGameSave(PDO $pdo, string $key, string $clientId, array $state, ?int $baseVersion, bool $force = false): array
{
    activeGameEnsureTable($pdo);
    $json = json_encode($state);
    if ($json === false || strlen($json) > ACTIVE_GAME_MAX_BYTES) {
        throw new InvalidArgumentException('The game state is too large');
    }
    $gameId = substr((string) ($state['state']['gameId'] ?? ''), 0, 50);

    $pdo->beginTransaction();
    try {
        $stmt = $pdo->prepare('SELECT version, client_id FROM active_games WHERE game_key = ? FOR UPDATE');
        $stmt->execute([$key]);
        $row = $stmt->fetch();

        if ($row) {
            if (!$force && $baseVersion !== (int) $row['version']) {
                $pdo->rollBack();
                return ['status' => 'conflict', 'version' => (int) $row['version'], 'client_id' => $row['client_id']];
            }
            $version = (int) $row['version'] + 1;
            $pdo->prepare('UPDATE active_games SET state = ?, version = ?, client_id = ?, game_id = ? WHERE game_key = ?')
                ->execute([$json, $version, $clientId, $gameId, $key]);
        } else {
            if (!$force && $baseVersion !== null) {
                // the game was finished or discarded on another device meanwhile; do not bring it back
                $pdo->rollBack();
                return ['status' => 'gone'];
            }
            $version = 1;
            $pdo->prepare('INSERT INTO active_games (game_key, state, version, client_id, game_id) VALUES (?, ?, ?, ?, ?)')
                ->execute([$key, $json, $version, $clientId, $gameId]);
        }
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
    return ['status' => 'saved', 'version' => $version];
}

function activeGameDelete(PDO $pdo, string $key): void
{
    activeGameEnsureTable($pdo);
    $pdo->prepare('DELETE FROM active_games WHERE game_key = ?')->execute([$key]);
}

// Time of the newest change (for check_updates.php), 0 if nothing is saved. Does not create the table: it is polled often.
function activeGameLastUpdate(PDO $pdo): int
{
    $value = $pdo->query('SELECT MAX(updated_at) FROM active_games')->fetchColumn();
    return $value ? (int) strtotime($value) : 0;
}
