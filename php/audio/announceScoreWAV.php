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

// Play allowed recordings on the host speaker using the same player-name source as the web app.
require_once __DIR__ . '/../lib/speaker_playback.php';

header('Content-Type: application/json');
$stopPath = speakerStopPath($_POST['playback_id'] ?? null);
if (isset($_POST['playback_id']) && $stopPath === null) {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid playback ID']);
    exit;
}
if (($_POST['action'] ?? null) === 'stop') {
    if ($stopPath === null || !stopSpeakerPlayback($stopPath)) {
        http_response_code($stopPath === null ? 400 : 500);
        echo json_encode(['error' => 'Could not stop audio']);
    } else {
        echo json_encode(['cancelled' => true]);
    }
    exit;
}
if (is_string($_POST['file'] ?? null)) {
    $file = $_POST['file'];
    $format = [];
    $commentaryVolume = null;
    if (preg_match('/^php\/player_name_audio\.php\?id=([1-9][0-9]{0,9})&wav=1$/D', $file, $match)) {
        require_once __DIR__ . '/../lib/player_name_audio.php';
        try {
            $wav = playerNameWav(dartsPdo(), (int) $match[1]);
            if ($wav === null) jsonError(404, 'Name audio is not available.');
            $realFile = tempnam(sys_get_temp_dir(), 'played-name-');
            if ($realFile === false) jsonError(500, 'Error playing audio');
            register_shutdown_function(static fn() => @unlink($realFile));
            if (file_put_contents($realFile, $wav) !== strlen($wav)) jsonError(500, 'Error playing audio');
            $format = ['-t', 'wav'];
        } catch (PDOException $error) {
            error_log($error->getMessage());
            jsonError(500, 'Name audio is not available.');
        }
    } elseif (preg_match('/^php\/audio\/announceScoreAI\.php\?clip=([a-f0-9]{32})$/D', $file, $match)) {
        require_once __DIR__ . '/../lib/score_tts_clip.php';
        $realFile = scoreTtsClipPath($match[1]);
        if ($realFile === null) {
            http_response_code(404);
            echo json_encode(['error' => 'Generated audio is no longer available.']);
            exit;
        }
    } elseif (preg_match('/^commentary-api\/audio\/([a-f0-9]{64})\.wav$/D', $file, $match)) {
        $cacheRoot = realpath(__DIR__ . '/../../data/commentary');
        $realFile = $cacheRoot === false ? false : realpath($cacheRoot . '/' . $match[1] . '.wav');
        if ($realFile === false || dirname($realFile) !== $cacheRoot || !is_file($realFile)) {
            http_response_code(404);
            echo json_encode(['error' => 'Generated commentary is no longer available.']);
            exit;
        }
        $commentaryVolume = is_numeric($_POST['volume'] ?? null) ? max(0, min(100, (int) $_POST['volume'])) : null;
    } else {
        // Only recordings inside the audio folder may be played.
        $audioRoot = realpath(__DIR__ . '/../../audio');
        $realFile = realpath(str_starts_with($file, 'audio/') ? __DIR__ . '/../../' . $file : $file);
        if ($audioRoot === false || $realFile === false || !is_file($realFile)
            || !str_ends_with(strtolower($realFile), '.wav') || strpos($realFile, $audioRoot . DIRECTORY_SEPARATOR) !== 0) {
            echo json_encode(['error' => 'File not found']);
            exit;
        }
    }
    $windows = PHP_OS_FAMILY === 'Windows';
    if ($windows) {
        // Windows
        $source = str_replace("'", "''", $realFile);
        $script = "(New-Object System.Media.SoundPlayer '$source').PlaySync()";
        $playCommand = ['powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand',
            base64_encode(iconv('UTF-8', 'UTF-16LE', $script))];
    } else {
        // Unix-like (Linux, macOS)
        // The volume of the settings page is applied by SoX (a gain on the sound itself), so it works the same
        // for every sound card and sound server; the system volume (alsamixer) stays the maximum loudness.
        $settings = json_decode((string) @file_get_contents(__DIR__ . '/../../data/sound_settings.json'), true);
        $volume = is_array($settings) && is_numeric($settings['_volume'] ?? null)
            ? max(0, min(100, (int) $settings['_volume']))
            : 100;
        $volume = $commentaryVolume ?? $volume;
        $volumeEffect = $volume < 100 ? ['vol', number_format(($volume / 100) ** 2, 4, '.', '')] : [];
        $playCommand = ['play', ...$format, $realFile, ...$volumeEffect];
    }

    $result = runSpeakerPlayback($playCommand, $stopPath, $windows);
    if ($result === 'cancelled') {
        echo json_encode(['cancelled' => true]);
        exit;
    }
    if ($result !== 'ok') {
        echo json_encode(['error' => 'Error playing audio']);
        exit;
    }

    echo json_encode(['success' => 'Audio played successfully']);
} else {
    echo json_encode(['error' => 'No file provided']);
}
