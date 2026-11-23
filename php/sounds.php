<?php
// Sound settings: which wav files are played for which game event.
// Every event has its own folder audio/events/<event>/ with the selectable wav files.
// The selection is stored in data/sound_settings.json (not part of the code, survives deployments).
//
//   GET  ?action=list                      events, their files and the current selection
//   POST action=select  event, file        file = a file name, "*" (random file) or "" (no sound)
//   POST action=output  output             auto | server | browser | both (where sounds are played)
//   POST action=volume  volume             0-100, the volume of the sounds (device speaker and browser)
//   POST action=display_sound  enabled     1 | 0, also play the sounds on the beamer display (display.html)
//   POST action=upload  event, sound[]     upload one or more wav files into the event folder
//   POST action=delete  event, file        delete a file from the event folder

header('Content-Type: application/json');

require_once __DIR__ . '/lib/alsa_mixer.php';

const RANDOM_FILE = '*';
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
// Where sounds are played: the speaker of the device that runs the app, the browser, the speaker
// with the browser as fallback when the device has no working sound card, or both at the same time
const OUTPUT_MODES = ['auto', 'server', 'browser', 'both'];

// Events with the file that is selected as long as nothing else was chosen
const SOUND_EVENTS = [
    'bust' => ['label' => 'Bust', 'description' => 'A player throws more than the remaining score', 'default' => 'bust3.wav'],
    'leg_win' => ['label' => 'Leg won', 'description' => 'A player wins a leg', 'default' => 'winning.wav'],
    'set_win' => ['label' => 'Set won', 'description' => 'A player wins a set', 'default' => 'winner.wav'],
    'game_win' => ['label' => 'Game won', 'description' => 'A player wins the game', 'default' => 'winner.wav'],
    'score_180' => ['label' => '180', 'description' => 'Maximum score of 180 in one round', 'default' => '180_russ_bray2.wav'],
    'score_140' => ['label' => '140', 'description' => 'Exactly 140 points in one round', 'default' => '140.wav'],
    'score_100plus' => ['label' => '100+', 'description' => 'More than 100 points in one round', 'default' => ''],
    'classical' => ['label' => 'Klassiker', 'description' => '5, 20 and 1 in one round', 'default' => 'classical.wav'],
    'big_fish' => ['label' => 'Big Fish', 'description' => 'T20, T20 and Bull in one round', 'default' => ''],
    'champagne' => ['label' => 'Champagne', 'description' => 'Bull, Bull and D16 in one round', 'default' => ''],
    'shanghai' => ['label' => 'Shanghai', 'description' => 'T20, 20 and D20 in one round', 'default' => 'shanghai.wav'],
    'cricket_open' => ['label' => 'Cricket: number open', 'description' => 'Cricket: a player closes a number that is still open for the others (points can be scored)', 'default' => 'open2.wav'],
    'cricket_closed' => ['label' => 'Cricket: number closed', 'description' => 'Cricket: the last player closes a number, it is dead', 'default' => 'closed2.wav'],
    'cricket_turn_end' => ['label' => 'Cricket: next player', 'description' => 'After three darts in Cricket, when the next player is on turn', 'default' => ''],
    'around_hit' => ['label' => 'Around the World: target hit', 'description' => 'When a dart advances to the next target. The usual win sound plays when the leg ends.', 'default' => ''],
    'around_turn' => ['label' => 'Around the World: next turn', 'description' => 'After the third dart, when the next turn begins', 'default' => ''],
];

$audioRoot = realpath(__DIR__ . '/../audio') ?: (__DIR__ . '/../audio');
$settingsFile = __DIR__ . '/../data/sound_settings.json';

function fail(int $status, string $message): void
{
    http_response_code($status);
    echo json_encode(['error' => $message]);
    exit;
}

function eventDir(string $event): string
{
    global $audioRoot;
    return $audioRoot . '/events/' . $event;
}

function validEvent(?string $event): string
{
    if ($event === null || !isset(SOUND_EVENTS[$event])) {
        fail(400, 'Unknown event');
    }
    return $event;
}

function validFileName(?string $name): string
{
    $name = basename((string) $name);
    if (!preg_match('/^[A-Za-z0-9][A-Za-z0-9._ \-()]{0,79}\.wav$/i', $name)) {
        fail(400, 'Invalid file name');
    }
    return $name;
}

function listFiles(string $event): array
{
    $files = [];
    foreach (glob(eventDir($event) . '/*') ?: [] as $path) {
        if (is_file($path) && preg_match('/\.wav$/i', $path)) {
            $files[] = ['name' => basename($path), 'size' => filesize($path)];
        }
    }
    usort($files, fn($a, $b) => strcasecmp($a['name'], $b['name']));
    return $files;
}

function loadSettings(): array
{
    global $settingsFile;
    $data = is_file($settingsFile) ? json_decode((string) file_get_contents($settingsFile), true) : null;
    return is_array($data) ? $data : [];
}

function saveSettings(array $settings): void
{
    global $settingsFile;
    $dir = dirname($settingsFile);
    if (!is_dir($dir) && !mkdir($dir, 0775, true)) {
        fail(500, 'Cannot create the data folder');
    }
    if (file_put_contents($settingsFile, json_encode($settings, JSON_PRETTY_PRINT), LOCK_EX) === false) {
        fail(500, 'Cannot save the sound settings (no write permission for the data folder)');
    }
}

// The selection of an event as stored value, falling back to the default file
function selectedFor(string $event, array $settings, array $files): string
{
    $names = array_column($files, 'name');
    $value = array_key_exists($event, $settings) ? $settings[$event] : SOUND_EVENTS[$event]['default'];
    if ($value === RANDOM_FILE) {
        return $names ? RANDOM_FILE : '';
    }
    return in_array($value, $names, true) ? $value : '';
}

function buildList(): array
{
    global $audioRoot;
    $settings = loadSettings();
    $output = $settings['_output'] ?? 'auto';
    $volume = $settings['_volume'] ?? 100;
    $events = [];
    foreach (SOUND_EVENTS as $id => $info) {
        $files = listFiles($id);
        $events[] = [
            'id' => $id,
            'label' => $info['label'],
            'description' => $info['description'],
            'files' => $files,
            'selected' => selectedFor($id, $settings, $files),
        ];
    }
    return [
        'audio_dir' => $audioRoot,
        'output' => in_array($output, OUTPUT_MODES, true) ? $output : 'auto',
        'volume' => is_numeric($volume) ? max(0, min(100, (int) $volume)) : 100,
        'display_sound' => !empty($settings['_display_sound']),
        'mixer' => alsaMixerState(),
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

function isWav(string $path): bool
{
    $head = (string) file_get_contents($path, false, null, 0, 12);
    return strlen($head) === 12 && substr($head, 0, 4) === 'RIFF' && substr($head, 8, 4) === 'WAVE';
}

$action = $_POST['action'] ?? $_GET['action'] ?? 'list';

if ($action === 'list') {
    echo json_encode(buildList());
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    fail(405, 'Use POST');
}

if ($action === 'output') {
    $mode = (string) ($_POST['output'] ?? '');
    if (!in_array($mode, OUTPUT_MODES, true)) {
        fail(400, 'Unknown output');
    }
    $settings = loadSettings();
    $settings['_output'] = $mode;
    saveSettings($settings);
    echo json_encode(buildList());
    exit;
}

if ($action === 'volume') {
    $volume = $_POST['volume'] ?? '';
    if (!is_numeric($volume) || $volume < 0 || $volume > 100) {
        fail(400, 'Volume must be between 0 and 100');
    }
    $settings = loadSettings();
    $settings['_volume'] = (int) round((float) $volume);
    saveSettings($settings);
    echo json_encode(buildList());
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
    $settings = loadSettings();
    $settings['_mixer_volume'] = $mixer['volume'];
    saveSettings($settings);
    echo json_encode(buildList());
    exit;
}

if ($action === 'display_sound') {
    $settings = loadSettings();
    $settings['_display_sound'] = !empty($_POST['enabled']) && $_POST['enabled'] !== '0';
    saveSettings($settings);
    echo json_encode(buildList());
    exit;
}

$event = validEvent($_POST['event'] ?? null);

if ($action === 'select') {
    $file = (string) ($_POST['file'] ?? '');
    if ($file !== '' && $file !== RANDOM_FILE) {
        $file = validFileName($file);
        if (!in_array($file, array_column(listFiles($event), 'name'), true)) {
            fail(404, 'File not found');
        }
    }
    $settings = loadSettings();
    $settings[$event] = $file;
    saveSettings($settings);
    echo json_encode(buildList());
    exit;
}

if ($action === 'upload') {
    $dir = eventDir($event);
    if (!is_dir($dir) && !mkdir($dir, 0775, true)) {
        fail(500, 'Cannot create the folder of the event');
    }
    $uploads = $_FILES['sound'] ?? null;
    if (!$uploads) {
        fail(400, 'No file received (the file may be larger than the server allows: upload_max_filesize=' . ini_get('upload_max_filesize') . ')');
    }
    $names = (array) $uploads['name'];
    $saved = [];
    foreach ($names as $i => $originalName) {
        $error = (array) $uploads['error'];
        if ($error[$i] !== UPLOAD_ERR_OK) {
            fail(400, $originalName . ': ' . uploadErrorMessage($error[$i]));
        }
        $tmp = ((array) $uploads['tmp_name'])[$i];
        if (filesize($tmp) > MAX_UPLOAD_BYTES) {
            fail(400, $originalName . ': larger than 10 MB');
        }
        if (!isWav($tmp)) {
            fail(400, $originalName . ': not a wav file');
        }
        $clean = preg_replace('/[^A-Za-z0-9._ \-()]+/', '_', basename($originalName));
        $clean = ltrim($clean, '. ');
        if (!preg_match('/\.wav$/i', $clean)) {
            $clean .= '.wav';
        }
        $clean = validFileName(substr($clean, -80));
        $target = $dir . '/' . $clean;
        $counter = 2;
        while (file_exists($target)) {
            $target = $dir . '/' . preg_replace('/\.wav$/i', '', $clean) . '-' . $counter++ . '.wav';
        }
        if (!move_uploaded_file($tmp, $target)) {
            fail(500, 'Cannot save the file (no write permission for ' . basename(dirname($dir)) . '/' . $event . ')');
        }
        @chmod($target, 0664);
        $saved[] = basename($target);
    }
    $result = buildList();
    $result['saved'] = $saved;
    echo json_encode($result);
    exit;
}

if ($action === 'delete') {
    $file = validFileName($_POST['file'] ?? null);
    $path = eventDir($event) . '/' . $file;
    if (!is_file($path)) {
        fail(404, 'File not found');
    }
    if (!unlink($path)) {
        fail(500, 'Cannot delete the file (no write permission)');
    }
    $settings = loadSettings();
    if (($settings[$event] ?? null) === $file) {
        unset($settings[$event]);
        saveSettings($settings);
    }
    echo json_encode(buildList());
    exit;
}

fail(400, 'Unknown action');
