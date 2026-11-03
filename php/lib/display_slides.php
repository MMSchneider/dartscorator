<?php
// Which slides the displays of a tournament show, in which order and for how long (Settings > Display > Slides).
// Stored in data/display_slides.json; js/displayTournament.js reads it, js/slideSettings.js edits it.

const DISPLAY_SLIDE_KEYS = ['live', 'bracket', 'table', 'highlights', 'stats'];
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
    ];
}

/** Valid settings from any input: unknown or missing values are replaced by the defaults, seconds are limited. */
function displaySlidesNormalize($input): array
{
    $defaults = displaySlidesDefaults();
    $input = is_array($input) ? $input : [];

    $order = [];
    foreach ((array) ($input['order'] ?? []) as $key) {
        if (in_array($key, DISPLAY_SLIDE_KEYS, true) && !in_array($key, $order, true)) {
            $order[] = $key;
        }
    }
    foreach (DISPLAY_SLIDE_KEYS as $key) {
        if (!in_array($key, $order, true)) {
            $order[] = $key;
        }
    }

    $slides = [];
    foreach ($defaults['slides'] as $key => $default) {
        $given = is_array($input['slides'][$key] ?? null) ? $input['slides'][$key] : [];
        $seconds = isset($given['seconds']) && is_numeric($given['seconds']) ? (int) round((float) $given['seconds']) : $default['seconds'];
        $slides[$key] = [
            'on' => isset($given['on']) ? (bool) $given['on'] : $default['on'],
            'seconds' => max(DISPLAY_SLIDE_MIN_SECONDS, min(DISPLAY_SLIDE_MAX_SECONDS, $seconds)),
        ];
    }

    $mode = $input['board_mode'] ?? $defaults['board_mode'];
    return [
        'order' => $order,
        'slides' => $slides,
        'board_mode' => in_array($mode, DISPLAY_BOARD_MODES, true) ? $mode : $defaults['board_mode'],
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
