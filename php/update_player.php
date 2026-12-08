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
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') jsonError(405, 'Use POST.');
    $data = json_decode(file_get_contents('php://input'), true);
    $id = filter_var($data['id'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
    if ($id === false) jsonError(400, 'Invalid player.');
    $name = pronunciationName($data['name'] ?? null);
    $voice = isset($data['voice']) ? configuredPlayerNameVoice($data['voice']) : null;
    $pdo = dartsPdo();
    ensurePlayerNameAudio($pdo);
    $pdo->beginTransaction();
    $before = playerNameRecord($pdo, $id, true);
    if (!$before) jsonError(404, 'Player not found.');
    $stmt = $pdo->prepare('UPDATE players SET name = ?, email = ? WHERE id = ?');
    $stmt->execute([$name, $data['email'] ?? '', $id]);
    $pdo->commit();

    $voiceChanged = ($data['update_voice'] ?? false) === true && $voice !== null
        && ($voice !== $before['voice'] || !playerHasNameAudio($before));
    $warning = $before['name'] === $name && !$voiceChanged ? null : generateSavedPlayerName(
        $pdo, $id, $name, $voice ?? $before['voice'] ?? configuredPlayerNameVoice(null), $before['revision'], $data['preview'] ?? null
    );
    jsonResponse(['success' => true, 'name_audio_warning' => $warning]);
} catch (InvalidArgumentException $error) {
    jsonError(400, $error->getMessage());
} catch (PDOException $error) {
    if (isset($pdo) && $pdo->inTransaction()) $pdo->rollBack();
    error_log($error->getMessage());
    jsonError(500, 'The player could not be saved.');
}
