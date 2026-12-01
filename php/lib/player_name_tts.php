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


require_once __DIR__ . '/sound_library.php';

const PLAYER_NAME_TTS = [
    'piper' => ['label' => 'Piper', 'voices' => [
        'en_US-ryan-high' => 'Ryan · English (US)',
        'de_DE-thorsten-high' => 'Thorsten · German',
    ]],
    'kokoro' => ['label' => 'Kokoro', 'voices' => [
        'af_heart' => 'Heart · English (US)',
        'am_michael' => 'Michael · English (US)',
        'bf_emma' => 'Emma · English (UK)',
        'bm_george' => 'George · English (UK)',
    ]],
];

function readLocalTtsSettings(): array
{
    // Read the atomically published settings without migrating the library from a synthesis request.
    $raw = @file_get_contents(soundSettingsPath());
    $settings = is_string($raw) ? json_decode($raw, true) : null;
    return is_array($settings) ? $settings : [];
}

function playerNameTtsEngine(?array $settings = null): string
{
    $settings ??= readLocalTtsSettings();
    $engine = $settings['_name_tts_engine'] ?? null;
    return is_string($engine) && isset(PLAYER_NAME_TTS[$engine]) ? $engine : 'piper';
}

function configuredScoreTtsVoice(array $settings): ?string
{
    $engine = playerNameTtsEngine($settings);
    $voice = $settings['_score_tts_voices'][$engine] ?? null;
    return playerNameVoiceEngine($voice) === $engine ? $voice : null;
}

function playerNameTtsConfig(): array
{
    $engine = playerNameTtsEngine();
    return ['engine' => $engine] + PLAYER_NAME_TTS[$engine];
}

function playerNameVoiceEngine(mixed $voice): ?string
{
    if (!is_string($voice)) return null;
    foreach (PLAYER_NAME_TTS as $engine => $profile) {
        if (isset($profile['voices'][$voice])) return $engine;
    }
    return null;
}

function configuredPlayerNameVoice(mixed $voice): string
{
    $config = playerNameTtsConfig();
    if ($voice === null) return array_key_first($config['voices']);
    if (playerNameVoiceEngine($voice) !== $config['engine']) {
        throw new InvalidArgumentException('Choose a voice for ' . $config['label'] . '. Reopen the player form if the engine changed.');
    }
    return $voice;
}
