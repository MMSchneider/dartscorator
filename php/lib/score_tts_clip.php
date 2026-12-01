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
