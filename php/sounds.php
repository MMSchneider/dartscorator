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

// Caller packs supply recordings and event defaults. Uploaded clips live in a shared library.
header('Content-Type: application/json');

require_once __DIR__ . '/lib/alsa_mixer.php';
require_once __DIR__ . '/lib/sound_library.php';
require_once __DIR__ . '/lib/player_name_tts.php';

const RANDOM_FILE = '*';
const OUTPUT_MODES = ['auto', 'server', 'browser', 'both'];
const X01_SCORE_MODES = ['default', 'off', 'WAV', 'Hybrid', 'AI'];

// Event labels are shared by all caller packs.
const SOUND_EVENTS = [
    'game_start' => ['label' => 'Game started', 'description' => 'When a new game begins with multiple players'],
    'practice_start' => ['label' => 'Solo game started', 'description' => 'When a new game begins with one player'],
    'bust' => ['label' => 'Bust', 'description' => 'A player throws more than the remaining score'],
    'leg_win' => ['label' => 'Leg won', 'description' => 'A player wins a leg'],
    'set_win' => ['label' => 'Set won', 'description' => 'A player wins a set'],
    'game_win' => ['label' => 'Game won', 'description' => 'A player wins the game'],
    'score_180' => ['label' => '180', 'description' => 'Maximum score of 180 in one round'],
    'score_140' => ['label' => '140', 'description' => 'Exactly 140 points in one round'],
    'score_100plus' => ['label' => '100+', 'description' => 'More than 100 points in one round'],
    'classical' => ['label' => 'Klassiker', 'description' => '5, 20 and 1 in one round'],
    'big_fish' => ['label' => 'Big Fish', 'description' => 'T20, T20 and Bull in one round'],
    'champagne' => ['label' => 'Champagne', 'description' => 'Bull, Bull and D16 in one round'],
    'shanghai' => ['label' => 'Shanghai', 'description' => 'T20, 20 and D20 in one round'],
    'x01_next_player' => ['label' => 'X01: next player', 'description' => 'When the turn passes to another player'],
    'x01_no_score' => ['label' => 'X01: no score', 'description' => 'The recorded score call for a completed visit worth zero points'],
    'checkout' => ['label' => 'X01: checkout available', 'description' => 'At the start of a turn when the player can finish the leg'],
    'cricket_open' => ['label' => 'Cricket: number open', 'description' => 'Cricket: a player closes a number that is still open for the others (points can be scored)'],
    'cricket_closed' => ['label' => 'Cricket: number closed', 'description' => 'Cricket: the last player closes a number, it is dead'],
    'cricket_turn_end' => ['label' => 'Cricket: next player', 'description' => 'After three darts in Cricket, when the next player is on turn'],
    'cricket_no_score' => ['label' => 'Cricket: no score', 'description' => 'After a visit with zero marks and zero points'],
    'cricket_bull' => ['label' => 'Cricket: bull', 'description' => 'When a dart hits the outer bull'],
    'cricket_bullseye' => ['label' => 'Cricket: bullseye', 'description' => 'When a dart hits the inner bull'],
    'connect_four_next_player' => ['label' => 'Next player', 'description' => 'When the turn passes to another player in Connect Four'],
    'connect_four_claim' => ['label' => 'Field claimed', 'description' => 'When a dart or field selection claims a box in Connect Four'],
    'around_hit' => ['label' => 'Around the World: target hit', 'description' => 'When a dart advances to the next target. The usual win sound plays when the leg ends.'],
    'around_turn' => ['label' => 'Around the World: next turn', 'description' => 'After the third dart, when the next turn begins'],
];

// Existing generated packs keep these files under extras. Several phrases also suit other modes.
const EVENT_EXTRA_FILES = [
    'game_start' => ['extras/general/start.wav', 'extras/x01/game_on.wav'],
    'practice_start' => ['extras/general/practice.wav'],
    'leg_win' => ['extras/x01/game_shot.wav'],
    'set_win' => ['extras/x01/game_shot.wav'],
    'game_win' => ['extras/x01/game_shot.wav', 'extras/general/well_played.wav', 'extras/general/game_over.wav'],
    'x01_no_score' => ['extras/x01/no_score.wav'],
    'checkout' => ['extras/x01/you_require.wav'],
    'cricket_no_score' => ['extras/cricket/no_score.wav'],
    'cricket_bull' => ['extras/cricket/bull.wav'],
    'cricket_bullseye' => ['extras/cricket/bullseye.wav'],
    'x01_next_player' => ['events/cricket_turn_end/next_player.wav'],
    'around_turn' => ['events/cricket_turn_end/next_player.wav'],
    'connect_four_next_player' => ['events/cricket_turn_end/next_player.wav'],
];

const EVENT_FACTORY_FILES = [
    'connect_four_next_player' => 'nextPlayer.wav',
    'connect_four_claim' => 'dart_hit.wav',
];

const EXTRA_EVENT_DEFAULTS = [
    'game_start' => 'start.wav',
    'practice_start' => 'practice.wav',
    'x01_no_score' => 'no_score.wav',
    'checkout' => 'you_require.wav',
    'cricket_no_score' => 'no_score.wav',
    'cricket_bull' => 'bull.wav',
    'cricket_bullseye' => 'bullseye.wav',
    'connect_four_next_player' => 'next_player.wav',
];

function fail(int $status, string $message): void
{
    http_response_code($status);
    echo json_encode(['error' => $message]);
    exit;
}

function validEvent(mixed $event): string
{
    if (!is_string($event) || !isset(SOUND_EVENTS[$event])) fail(400, 'Unknown event');
    return $event;
}

function isX01SoundEvent(string $event): bool
{
    return isset(SOUND_EVENTS[$event]) && !str_starts_with($event, 'cricket_')
        && !str_starts_with($event, 'around_') && !str_starts_with($event, 'connect_four_');
}

function x01SoundPreferences(array $settings): array
{
    $saved = $settings['_x01_sound'] ?? [];
    $mode = $saved['score_mode'] ?? 'default';
    $muted = is_array($saved['muted_events'] ?? null) ? $saved['muted_events'] : [];
    return [
        'score_mode' => in_array($mode, X01_SCORE_MODES, true) ? $mode : 'default',
        'player_names' => is_bool($saved['player_names'] ?? null) ? $saved['player_names'] : null,
        'muted_events' => array_values(array_filter($muted, static fn($event) => is_string($event) && isX01SoundEvent($event))),
    ];
}

function applyX01SoundPreferences(array $preferences, array $input): array
{
    if (isset($input['score_mode'])) {
        if (!in_array($input['score_mode'], X01_SCORE_MODES, true)) fail(400, 'Unknown X01 score announcement mode.');
        $preferences['score_mode'] = $input['score_mode'];
    }
    if (isset($input['player_names'])) {
        if (!in_array($input['player_names'], ['0', '1'], true)) fail(400, 'Invalid player-name setting.');
        $preferences['player_names'] = $input['player_names'] === '1';
    }
    $changes = $input['events'] ?? [];
    if (!is_array($changes)) fail(400, 'Invalid X01 event settings.');
    $muted = array_fill_keys($preferences['muted_events'], true);
    foreach ($changes as $event => $enabled) {
        if (!isX01SoundEvent((string) $event) || !in_array($enabled, ['0', '1'], true)) {
            fail(400, 'Invalid X01 event setting.');
        }
        if ($enabled === '0') $muted[$event] = true;
        else unset($muted[$event]);
    }
    $preferences['muted_events'] = array_keys($muted);
    return $preferences;
}

function activeCaller(array $settings, array $packs): array
{
    return $packs[$settings['_caller'] ?? DEFAULT_CALLER_PACK] ?? $packs[DEFAULT_CALLER_PACK];
}

function callerEventFiles(string $caller, string $event): array
{
    $dir = 'packs/' . $caller;
    $files = array_column(soundFiles($dir . '/events/' . $event, 'pack'), null, 'id');
    foreach (EVENT_EXTRA_FILES[$event] ?? [] as $relative) {
        $name = basename($relative);
        $id = 'pack:' . $name;
        $path = $dir . '/' . $relative;
        $absolute = soundRoot() . '/' . $path;
        if (!isset($files[$id]) && is_file($absolute) && !is_link($absolute)) {
            $files[$id] = ['id' => $id, 'name' => $name, 'path' => 'audio/' . $path, 'size' => filesize($absolute)];
        }
    }
    if (isset(EVENT_FACTORY_FILES[$event])) {
        $name = EVENT_FACTORY_FILES[$event];
        $id = 'pack:' . $name;
        $path = soundRoot() . '/library/' . $name;
        if (!isset($files[$id]) && is_file($path)) {
            $files[$id] = ['id' => $id, 'name' => $name, 'path' => 'audio/library/' . $name, 'size' => filesize($path)];
        }
    }
    return array_values($files);
}

function availableScores(string $directory, string $prefix = ''): array
{
    $scores = [];
    $pattern = '/^' . preg_quote($prefix, '/') . '(0|[1-9][0-9]{0,2})\\.wav$/D';
    foreach (glob(soundRoot() . '/' . $directory . '/' . $prefix . '*.wav') ?: [] as $path) {
        if (is_file($path) && preg_match($pattern, basename($path), $match)
            && (int) $match[1] <= 501) {
            $scores[] = (int) $match[1];
        }
    }
    return $scores;
}

function buildList(array $settings, array $packs): array
{
    $caller = activeCaller($settings, $packs);
    $id = $caller['id'];
    $dir = 'packs/' . $id;
    $library = soundFiles('events/library', 'library');
    $libraryById = array_column($library, null, 'id');
    $output = $settings['_output'] ?? 'auto';
    $volume = $settings['_volume'] ?? 100;
    $afterNameScores = availableScores($dir . '/extras/after_name');
    $events = [];
    foreach (SOUND_EVENTS as $event => $info) {
        $files = callerEventFiles($id, $event);
        $byId = array_column($files, null, 'id');
        $default = $byId['pack:' . ($caller['events'][$event] ?? EXTRA_EVENT_DEFAULTS[$event] ?? '')]
            ?? $byId['pack:' . (EVENT_FACTORY_FILES[$event] ?? '')] ?? null;
        $libraryId = 'library:' . ($settings['_library_choices'][$event] ?? '');
        $choice = isset($libraryById[$libraryId]) ? $libraryId : ($settings['_pack_choices'][$id][$event] ?? 'default');
        if ($choice !== '' && $choice !== RANDOM_FILE && !isset($byId[$choice]) && !isset($libraryById[$choice])) {
            $choice = 'default';
        }
        $events[] = $info + [
            'id' => $event,
            'x01' => isX01SoundEvent($event),
            'files' => $files,
            'selected' => $choice,
            'default' => $default,
            'playback' => $choice === 'default' ? $default : ($libraryById[$choice] ?? $byId[$choice] ?? null),
        ];
    }
    return [
        'callers' => array_values(array_map(static fn($pack) => ['id' => $pack['id'], 'name' => $pack['name']], $packs)),
        'caller' => [
            'id' => $id,
            'scores' => availableScores($dir . '/scores'),
            'after_name_scores' => $afterNameScores,
            'checkout_scores' => availableScores($dir . '/extras/checkout', 'you_require_'),
        ],
        'announce_player_names' => $afterNameScores !== [] && !empty($settings['_announce_player_names'][$id]),
        'name_tts_engine' => playerNameTtsEngine($settings),
        'name_tts_engines' => array_map(static fn($profile) => $profile['label'], PLAYER_NAME_TTS),
        'score_tts_voice' => configuredScoreTtsVoice($settings),
        'score_tts_voices' => PLAYER_NAME_TTS[playerNameTtsEngine($settings)]['voices'],
        'output' => in_array($output, OUTPUT_MODES, true) ? $output : 'auto',
        'volume' => is_numeric($volume) ? max(0, min(100, (int) $volume)) : 100,
        'x01_sound' => x01SoundPreferences($settings),
        'display_sound' => !empty($settings['_display_sound']),
        'mixer' => alsaMixerState(),
        'library' => $library,
        'events' => $events,
    ];
}

function uploadErrorMessage(int $code): string
{
    switch ($code) {
        case UPLOAD_ERR_INI_SIZE:
        case UPLOAD_ERR_FORM_SIZE:
            return 'File is larger than the server allows (upload_max_filesize=' . ini_get('upload_max_filesize') . ')';
        case UPLOAD_ERR_PARTIAL:
            return 'Upload was interrupted';
        case UPLOAD_ERR_NO_TMP_DIR:
        case UPLOAD_ERR_CANT_WRITE:
            return 'Server cannot store the upload';
        default:
            return 'Upload failed (code ' . $code . ')';
    }
}

try {
    $soundLock = lockSoundLibrary();
    $settings = loadSoundSettings();
    $packs = callerPacks();
    if (!isset($packs[DEFAULT_CALLER_PACK])) fail(500, 'The Classic caller pack is missing.');
    $action = $_POST['action'] ?? $_GET['action'] ?? 'list';

    if ($action === 'list') {
        echo json_encode(buildList($settings, $packs));
        exit;
    }
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail(405, 'Use POST');

    if ($action === 'caller') {
        $caller = (string) ($_POST['caller'] ?? '');
        if (!isset($packs[$caller])) fail(400, 'Unknown caller pack');
        $settings['_caller'] = $caller;
        saveSoundSettings($settings);
        echo json_encode(buildList($settings, $packs));
        exit;
    }

    if ($action === 'announce_player_names') {
        $caller = $_POST['caller'] ?? null;
        $enabled = $_POST['enabled'] ?? null;
        if (!is_string($caller) || !isset($packs[$caller]) || !in_array($enabled, ['0', '1'], true)
            || availableScores('packs/' . $caller . '/extras/after_name') === []) {
            fail(400, 'This caller does not support player names.');
        }
        $settings['_announce_player_names'][$caller] = $enabled === '1';
        saveSoundSettings($settings);
        echo json_encode(buildList($settings, $packs));
        exit;
    }

    if ($action === 'name_tts_engine') {
        $engine = $_POST['engine'] ?? null;
        if (!is_string($engine) || !isset(PLAYER_NAME_TTS[$engine])) fail(400, 'Unknown name audio engine.');
        $settings['_name_tts_engine'] = $engine;
        saveSoundSettings($settings);
        echo json_encode(buildList($settings, $packs));
        exit;
    }

    if ($action === 'score_tts_voice') {
        $engine = playerNameTtsEngine($settings);
        $voice = $_POST['voice'] ?? null;
        if (playerNameVoiceEngine($voice) !== $engine) fail(400, 'Choose a voice from the selected engine.');
        $settings['_score_tts_voices'][$engine] = $voice;
        saveSoundSettings($settings);
        echo json_encode(buildList($settings, $packs));
        exit;
    }

    if ($action === 'output') {
        $mode = (string) ($_POST['output'] ?? '');
        if (!in_array($mode, OUTPUT_MODES, true)) {
            fail(400, 'Unknown output');
        }
        $settings['_output'] = $mode;
        saveSoundSettings($settings);
        echo json_encode(buildList($settings, $packs));
        exit;
    }

    if ($action === 'volume' || $action === 'x01_sound') {
        if ($action === 'volume' || isset($_POST['volume'])) {
            $volume = $_POST['volume'] ?? '';
            if (!is_numeric($volume) || $volume < 0 || $volume > 100) {
                fail(400, 'Volume must be between 0 and 100');
            }
            $settings['_volume'] = (int) round((float) $volume);
        }
        if ($action === 'x01_sound') {
            $settings['_x01_sound'] = applyX01SoundPreferences(x01SoundPreferences($settings), $_POST);
        }
        saveSoundSettings($settings);
        echo json_encode(buildList($settings, $packs));
        exit;
    }

    if ($action === 'mixer_volume') {
        $volume = $_POST['volume'] ?? '';
        if (!is_numeric($volume) || $volume < 0 || $volume > 100) {
            fail(400, 'Mixer volume must be between 0 and 100');
        }
        $mixer = alsaMixerSet((int) round((float) $volume));
        if (!$mixer['available']) {
            fail(503, $mixer['reason']);
        }
        $settings['_mixer_volume'] = $mixer['volume'];
        saveSoundSettings($settings);
        echo json_encode(buildList($settings, $packs));
        exit;
    }

    if ($action === 'display_sound') {
        $settings['_display_sound'] = !empty($_POST['enabled']) && $_POST['enabled'] !== '0';
        saveSoundSettings($settings);
        echo json_encode(buildList($settings, $packs));
        exit;
    }

    if ($action === 'select') {
        $event = validEvent($_POST['event'] ?? null);
        $choice = (string) ($_POST['file'] ?? 'default');
        $id = activeCaller($settings, $packs)['id'];
        unset($settings['_library_choices'][$event]);
        if (str_starts_with($choice, 'library:')) {
            $name = substr($choice, strlen('library:'));
            if (!validSoundName($name) || !is_file(soundLibraryDir() . '/' . $name) || is_link(soundLibraryDir() . '/' . $name)) {
                fail(404, 'Library sound not found');
            }
            $settings['_library_choices'][$event] = $name;
        } elseif ($choice === 'default') {
            unset($settings['_pack_choices'][$id][$event]);
        } else {
            $files = callerEventFiles($id, $event);
            if ($choice !== '' && $choice !== RANDOM_FILE && !in_array($choice, array_column($files, 'id'), true)) {
                fail(404, 'Caller pack sound not found');
            }
            $settings['_pack_choices'][$id][$event] = $choice;
        }
        saveSoundSettings($settings);
        echo json_encode(buildList($settings, $packs));
        exit;
    }

    if ($action === 'upload') {
        $event = isset($_POST['event']) ? validEvent($_POST['event']) : null;
        $dir = ensureSoundLibrary();
        $uploads = $_FILES['sound'] ?? null;
        if (!$uploads) {
            fail(400, 'No file received (the file may be larger than the server allows: upload_max_filesize=' . ini_get('upload_max_filesize') . ')');
        }
        $files = [];
        foreach ((array) $uploads['name'] as $i => $originalName) {
            $error = ((array) $uploads['error'])[$i];
            if ($error !== UPLOAD_ERR_OK) {
                fail(400, $originalName . ': ' . uploadErrorMessage($error));
            }
            $tmp = ((array) $uploads['tmp_name'])[$i];
            if (filesize($tmp) > MAX_SOUND_BYTES) {
                fail(400, $originalName . ': larger than 10 MB');
            }
            if (!isSoundWav($tmp)) {
                fail(400, $originalName . ': not a wav file');
            }
            $clean = preg_replace('/[^A-Za-z0-9._ \-()]+/', '_', basename($originalName));
            $clean = ltrim($clean, '. ');
            if (!preg_match('/\.wav$/i', $clean)) {
                $clean .= '.wav';
            }
            $clean = substr(pathinfo($clean, PATHINFO_FILENAME), 0, 80) . '.wav';
            if (!validSoundName($clean)) fail(400, 'Invalid file name');
            $files[] = [$tmp, $clean];
        }
        if ($event !== null && count($files) !== 1) fail(400, 'Choose one WAV file to assign to the event.');
        $saved = [];
        foreach ($files as [$tmp, $name]) {
            $target = $dir . '/' . soundLibraryFilename($name);
            if (!move_uploaded_file($tmp, $target)) {
                foreach ($saved as $file) @unlink($dir . '/' . $file);
                fail(500, 'Cannot save the file to the sound library');
            }
            @chmod($target, 0664);
            $saved[] = basename($target);
        }
        if ($event !== null) {
            $settings['_library_choices'][$event] = $saved[0];
            try {
                saveSoundSettings($settings);
            } catch (RuntimeException | JsonException $error) {
                @unlink($dir . '/' . $saved[0]);
                throw $error;
            }
        }
        $result = buildList($settings, $packs);
        $result['saved'] = $saved;
        echo json_encode($result);
        exit;
    }

    if ($action === 'delete') {
        $file = (string) ($_POST['file'] ?? '');
        if (!validSoundName($file)) fail(400, 'Invalid file name');
        $path = soundLibraryDir() . '/' . $file;
        if (!is_file($path) || is_link($path)) fail(404, 'Library sound not found');
        if (!unlink($path)) fail(500, 'Cannot delete the file (no write permission)');
        foreach ($settings['_library_choices'] ?? [] as $event => $name) {
            if ($name === $file) unset($settings['_library_choices'][$event]);
        }
        saveSoundSettings($settings);
        echo json_encode(buildList($settings, $packs));
        exit;
    }

    fail(400, 'Unknown action');
} catch (RuntimeException | JsonException $error) {
    fail(500, $error->getMessage());
}
