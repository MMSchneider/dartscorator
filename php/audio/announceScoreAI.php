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


require_once __DIR__ . '/../lib/player_name_audio.php';
require_once __DIR__ . '/../lib/score_tts_clip.php';

header('Cache-Control: no-store');
try {
    $method = $_SERVER['REQUEST_METHOD'];
    if ($method === 'GET' || $method === 'HEAD') {
        $path = scoreTtsClipPath($_GET['clip'] ?? null);
        if ($path === null) jsonError(404, 'Generated audio is no longer available.');
        header('Content-Type: audio/wav');
        header('Content-Length: ' . filesize($path));
        if ($method === 'GET') readfile($path);
        exit;
    }
    if ($method !== 'POST') jsonError(405, 'Use POST to generate audio.');

    $action = $_POST['action'] ?? 'score';
    if (!in_array($action, ['score', 'benchmark'], true)) jsonError(400, 'Unknown speech action.');
    $settings = readLocalTtsSettings();
    $engine = playerNameTtsEngine($settings);
    $profile = PLAYER_NAME_TTS[$engine];
    $voice = configuredScoreTtsVoice($settings) ?? (
        $engine === 'piper' && ($_POST['language'] ?? null) === 'Deutsch'
            ? 'de_DE-thorsten-high' : array_key_first($profile['voices'])
    );
    $german = $voice === 'de_DE-thorsten-high';
    if ($action === 'benchmark') {
        $text = $german
            ? 'Einhundertachtzig! Der nächste Spieler benötigt einhundertsiebzig.'
            : 'One hundred and eighty! The next player requires one hundred and seventy.';
    } else {
        $input = $_POST['text'] ?? null;
        if (!is_string($input) || !preg_match('/^[^\p{C}]{1,512}$/uD', trim($input))) {
            jsonError(400, 'Enter up to 512 characters of announceable text.');
        }
        $text = trim($input);
        if ($text === '0') $text = $german ? 'Keine Punkte!' : 'No score!';
    }

    $start = hrtime(true);
    $wav = synthesizeLocalSpeech($text, $voice);
    $elapsed = (hrtime(true) - $start) / 1_000_000;
    jsonResponse([
        'file' => storeScoreTtsClip($wav),
        'generation_ms' => round($elapsed, 1),
        'engine' => $profile['label'],
        'voice' => $profile['voices'][$voice],
        'text' => $text,
    ]);
} catch (RuntimeException $error) {
    jsonError(503, $error->getMessage());
}
