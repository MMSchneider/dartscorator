<?php

const SCORE_TTS_CLIP_TTL = 900;

function scoreTtsClipPath(mixed $token): ?string
{
    if (!is_string($token) || !preg_match('/^[a-f0-9]{32}$/D', $token)) return null;
    $path = sys_get_temp_dir() . '/dartscorator-score-' . $token . '.wav';
    $modified = is_file($path) && !is_link($path) ? @filemtime($path) : false;
    return $modified !== false && $modified >= time() - SCORE_TTS_CLIP_TTL ? $path : null;
}

function storeScoreTtsClip(string $wav): string
{
    $prefix = sys_get_temp_dir() . '/dartscorator-score-';
    foreach (glob($prefix . '*.wav') ?: [] as $file) {
        $modified = @filemtime($file);
        if ($modified !== false && $modified < time() - SCORE_TTS_CLIP_TTL) @unlink($file);
    }
    $token = bin2hex(random_bytes(16));
    $path = $prefix . $token . '.wav';
    if (file_put_contents($path, $wav, LOCK_EX) !== strlen($wav)) {
        @unlink($path);
        throw new RuntimeException('Could not store the generated WAV.');
    }
    return 'php/audio/announceScoreAI.php?clip=' . $token;
}
