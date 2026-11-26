<?php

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
