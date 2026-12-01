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

// Player management and game audio use the same local app access as players.php.
try {
    $method = $_SERVER['REQUEST_METHOD'];
    if ($method === 'POST') {
        $data = json_decode(file_get_contents('php://input'), true);
        if (!is_array($data)) jsonError(400, 'Invalid request.');
        $voice = configuredPlayerNameVoice($data['voice'] ?? null);
        if (($data['action'] ?? null) === 'preview') {
            $name = pronunciationName($data['name'] ?? null);
            $wav = synthesizePlayerName($name, $voice);
            jsonResponse(['preview' => savePlayerPreview($name, $voice, $wav), 'audio' => base64_encode($wav)]);
        }
        if (($data['action'] ?? null) !== 'save') jsonError(400, 'Invalid action.');
    } elseif (!in_array($method, ['GET', 'HEAD'], true)) {
        jsonError(405, 'Unsupported request.');
    }
    header('Cache-Control: no-store');
    if ($method === 'GET' && isset($_GET['config'])) jsonResponse(['tts' => playerNameTtsConfig()]);
    $id = filter_var($data['id'] ?? $_GET['id'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
    if ($id === false) jsonError(400, 'Invalid player.');
    $pdo = dartsPdo();
    ensurePlayerNameAudio($pdo);
    $serveWav = $method !== 'POST' && isset($_GET['wav']);
    $record = playerNameRecord($pdo, $id, false, $serveWav && $method === 'GET');
    if (!$record) jsonError(404, 'Player not found.');

    if ($serveWav) {
        if (!playerHasNameAudio($record)) jsonError(404, 'Name audio is not available.');
        header('Content-Type: audio/wav');
        header('Content-Disposition: inline; filename="player-' . $id . '-' . $record['revision'] . '.wav"');
        if ($method === 'GET') {
            header('Content-Length: ' . strlen($record['wav']));
            echo $record['wav'];
        }
        exit;
    }
    if ($method === 'POST') {
        if (($data['revision'] ?? null) !== $record['revision'] || ($data['name'] ?? null) !== $record['name']) {
            jsonError(409, 'The player or pronunciation changed. Reopen the form and try again.');
        }
        $wav = playerPreview($data['preview'] ?? null, $record['name'], $voice) ?? synthesizePlayerName($record['name'], $voice);
        if (!savePlayerNameAudio($pdo, $id, $record['name'], $voice, $wav, $record['revision'])) {
            jsonError(409, 'The player or pronunciation changed. Reopen the form and try again.');
        }
        $record = playerNameRecord($pdo, $id);
    }
    $voice = $record['voice'];
    $engine = playerNameVoiceEngine($voice);
    $config = playerNameTtsConfig();
    jsonResponse(['name' => $record['name'], 'voice' => $voice ?? array_key_first($config['voices']),
        'saved_voice_label' => $engine === null ? null : PLAYER_NAME_TTS[$engine]['voices'][$voice],
        'saved_engine_label' => $engine === null ? null : PLAYER_NAME_TTS[$engine]['label'],
        'tts' => $config,
        'has_audio' => playerHasNameAudio($record), 'revision' => $record['revision']]);
} catch (InvalidArgumentException $error) {
    jsonError(400, $error->getMessage());
} catch (PDOException $error) {
    error_log($error->getMessage());
    jsonError(500, 'Name audio could not be accessed. Try again.');
} catch (RuntimeException $error) {
    jsonError(503, $error->getMessage());
}
