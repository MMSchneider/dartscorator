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

// Which slides the displays show, in which order and for how long (Settings > Display > Slides).
// Two profiles: the displays of a tournament (top level of the settings) and the display of a single game (key "game").
// Stored in data/display_slides.json; js/displayTournament.js and js/displayGame.js read it, js/slideSettings.js edits it.

const DISPLAY_SLIDE_KEYS = ['live', 'bracket', 'table', 'highlights', 'stats'];
const DISPLAY_GAME_SLIDE_KEYS = ['live', 'highlights', 'stats', 'versus', 'records'];
const DISPLAY_SLIDE_MIN_SECONDS = 3;
const DISPLAY_SLIDE_MAX_SECONDS = 300;
const DISPLAY_BOARD_MODES = ['off', 'idle', 'always'];

function displaySlidesDefaults(): array
{
    return [
        'order' => DISPLAY_SLIDE_KEYS,
        'slides' => [
            'live' => ['on' => true, 'seconds' => 40],
            'bracket' => ['on' => true, 'seconds' => 12],
            'table' => ['on' => true, 'seconds' => 8],
            'highlights' => ['on' => true, 'seconds' => 10],
            'stats' => ['on' => true, 'seconds' => 12],
            'final' => ['on' => true, 'seconds' => 15],
        ],
        'board_mode' => 'idle',
        'game' => [
            'order' => DISPLAY_GAME_SLIDE_KEYS,
            'slides' => [
                'live' => ['on' => true, 'seconds' => 60],
                'highlights' => ['on' => true, 'seconds' => 10],
                'stats' => ['on' => true, 'seconds' => 12],
                'versus' => ['on' => true, 'seconds' => 10],
                'records' => ['on' => true, 'seconds' => 10],
            ],
            'mode' => 'always',
        ],
    ];
}

/** Order (all known keys once, unknown ones dropped) and slides (on / seconds, limited) of one profile. */
function displaySlidesNormalizeProfile($input, array $keys, array $defaultSlides): array
{
    $input = is_array($input) ? $input : [];

    $order = [];
    foreach ((array) ($input['order'] ?? []) as $key) {
        if (in_array($key, $keys, true) && !in_array($key, $order, true)) {
            $order[] = $key;
        }
    }
    foreach ($keys as $key) {
        if (!in_array($key, $order, true)) {
            $order[] = $key;
        }
    }

    $slides = [];
    foreach ($defaultSlides as $key => $default) {
        $given = is_array($input['slides'][$key] ?? null) ? $input['slides'][$key] : [];
        $seconds = isset($given['seconds']) && is_numeric($given['seconds']) ? (int) round((float) $given['seconds']) : $default['seconds'];
        $slides[$key] = [
            'on' => isset($given['on']) ? (bool) $given['on'] : $default['on'],
            'seconds' => max(DISPLAY_SLIDE_MIN_SECONDS, min(DISPLAY_SLIDE_MAX_SECONDS, $seconds)),
        ];
    }
    return ['order' => $order, 'slides' => $slides];
}

/** Valid settings from any input: unknown or missing values are replaced by the defaults, seconds are limited. */
function displaySlidesNormalize($input): array
{
    $defaults = displaySlidesDefaults();
    $input = is_array($input) ? $input : [];

    $tournament = displaySlidesNormalizeProfile($input, DISPLAY_SLIDE_KEYS, $defaults['slides']);
    $mode = $input['board_mode'] ?? $defaults['board_mode'];

    $gameInput = is_array($input['game'] ?? null) ? $input['game'] : [];
    $game = displaySlidesNormalizeProfile($gameInput, DISPLAY_GAME_SLIDE_KEYS, $defaults['game']['slides']);
    $gameMode = $gameInput['mode'] ?? $defaults['game']['mode'];

    return $tournament + [
        'board_mode' => in_array($mode, DISPLAY_BOARD_MODES, true) ? $mode : $defaults['board_mode'],
        'game' => $game + ['mode' => in_array($gameMode, DISPLAY_BOARD_MODES, true) ? $gameMode : $defaults['game']['mode']],
    ];
}

function displaySlidesFile(?string $dir = null): string
{
    return ($dir ?? (getenv('DARTS_DATA_DIR') ?: __DIR__ . '/../../data')) . '/display_slides.json';
}

function displaySlidesLoad(?string $dir = null): array
{
    $file = displaySlidesFile($dir);
    $json = is_file($file) ? json_decode((string) file_get_contents($file), true) : null;
    return displaySlidesNormalize($json);
}

function displaySlidesSave($input, ?string $dir = null): array
{
    $settings = displaySlidesNormalize($input);
    $file = displaySlidesFile($dir);
    $tmp = $file . '.tmp';
    if (file_put_contents($tmp, json_encode($settings, JSON_PRETTY_PRINT), LOCK_EX) === false || !rename($tmp, $file)) {
        throw new RuntimeException('Cannot store the slide settings (no write permission for the data folder)');
    }
    return $settings;
}
