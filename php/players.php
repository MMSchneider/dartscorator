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


require_once __DIR__ . '/lib/player_name_audio.php';

try {
    $pdo = dartsPdo();
    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        tournamentEnsureGuestColumn($pdo);
        jsonResponse($pdo->query('SELECT * FROM players WHERE is_guest = 0 ORDER BY id ASC')->fetchAll());
    }
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') jsonError(405, 'Use GET or POST.');

    $data = json_decode(file_get_contents('php://input'), true);
    $name = pronunciationName($data['name'] ?? null);
    $voice = configuredPlayerNameVoice($data['voice'] ?? null);
    $stmt = $pdo->prepare('INSERT INTO players (name, email) VALUES (?, ?)');
    $stmt->execute([$name, $data['email'] ?? '']);
    $id = (int) $pdo->lastInsertId();

    $warning = 'Player saved. Retry name audio from Add / Edit Players.';
    try {
        ensurePlayerNameAudio($pdo);
        $warning = generateSavedPlayerName($pdo, $id, $name, $voice, null, $data['preview'] ?? null);
        if ($warning !== null) savePlayerNameAudio($pdo, $id, $name, $voice, null, null);
    } catch (Throwable $error) {
        error_log($error->getMessage());
    }
    jsonResponse(['success' => true, 'id' => $id, 'name_audio_warning' => $warning]);
} catch (InvalidArgumentException $error) {
    jsonError(400, $error->getMessage());
} catch (PDOException $error) {
    error_log($error->getMessage());
    jsonError(500, 'The player could not be saved.');
}
