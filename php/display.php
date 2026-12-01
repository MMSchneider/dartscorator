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

// Display settings: resolution and rotation of the monitor that is connected to the Raspberry Pi kiosk.
// The web app runs in a container, so it only exchanges two small files with the Pi through the shared folder
// data/display (host: /var/lib/dartscorator/display, see scripts/pi/setup-kiosk.sh):
//   xrandr.txt   written by the kiosk session at start: the outputs and resolutions of the monitor
//   display.conf written here: output / mode / rotation; the Pi restarts the kiosk when it changes
//
//   GET  ?action=get                      available outputs and modes, current choice
//   POST action=save  output, mode, rotation

header('Content-Type: application/json');

const ROTATIONS = [
    'normal' => 'Landscape',
    'right' => 'Portrait, picture rotated right (90° clockwise)',
    'inverted' => 'Landscape upside down (180°)',
    'left' => 'Portrait, picture rotated left (90° counter-clockwise)',
];

const POINTERS = [
    'show' => 'Always show the mouse pointer',
    'idle' => 'Hide the pointer after a few seconds without movement',
];

$displayDir = __DIR__ . '/../data/display';
$confFile = $displayDir . '/display.conf';
$infoFile = $displayDir . '/xrandr.txt';

function fail(int $status, string $message): void
{
    http_response_code($status);
    echo json_encode(['error' => $message]);
    exit;
}

// Connected outputs from the text of `xrandr --query`: name, current rotation, modes, current and preferred mode
function parseXrandr(string $text): array
{
    $outputs = [];
    $current = null;
    foreach (preg_split('/\R/', $text) as $line) {
        if (preg_match('/^([A-Za-z0-9-]+) (connected|disconnected)\b(.*)$/', $line, $m)) {
            if ($current !== null) {
                $outputs[] = $current;
            }
            $rotation = 'normal';
            // Geometry such as "1080x1920+0+0 left (normal left ...)": the word after it is the rotation
            if ($m[2] === 'connected' && preg_match('/\d+x\d+\+\d+\+\d+\s+(left|right|inverted)\b/', $m[3], $r)) {
                $rotation = $r[1];
            }
            $current = [
                'name' => $m[1],
                'connected' => $m[2] === 'connected',
                'rotation' => $rotation,
                'modes' => [],
                'current_mode' => '',
                'preferred_mode' => '',
            ];
        } elseif ($current !== null && preg_match('/^\s+(\d{3,5}x\d{3,5})i?\s+(.*)$/', $line, $m)) {
            if (!in_array($m[1], $current['modes'], true)) {
                $current['modes'][] = $m[1];
            }
            if (strpos($m[2], '*') !== false) {
                $current['current_mode'] = $m[1];
            }
            if (strpos($m[2], '+') !== false && $current['preferred_mode'] === '') {
                $current['preferred_mode'] = $m[1];
            }
        }
    }
    if ($current !== null) {
        $outputs[] = $current;
    }
    return array_values(array_filter($outputs, fn($o) => $o['connected']));
}

function loadConf(): array
{
    global $confFile;
    $conf = ['output' => 'auto', 'mode' => 'auto', 'rotation' => 'normal', 'pointer' => 'show'];
    foreach (is_file($confFile) ? (file($confFile, FILE_IGNORE_NEW_LINES) ?: []) : [] as $line) {
        if (preg_match('/^(output|mode|rotation|pointer)=(\S+)$/', $line, $m)) {
            $conf[$m[1]] = $m[2];
        }
    }
    return $conf;
}

function readOutputs(): array
{
    global $infoFile;
    return is_file($infoFile) ? parseXrandr((string) file_get_contents($infoFile)) : [];
}

function buildState(): array
{
    global $confFile;
    $outputs = readOutputs();
    return [
        'available' => is_file($confFile) && is_writable($confFile),
        'detected' => count($outputs) > 0,
        'outputs' => $outputs,
        'rotations' => ROTATIONS,
        'pointers' => POINTERS,
        'settings' => loadConf(),
    ];
}

$action = $_POST['action'] ?? $_GET['action'] ?? 'get';

if ($action === 'get') {
    echo json_encode(buildState());
    exit;
}

if ($action === 'save' && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $state = buildState();
    if (!$state['available']) {
        fail(409, 'Display control is available on installations with a managed kiosk (shared folder not found)');
    }
    $output = (string) ($_POST['output'] ?? 'auto');
    $mode = (string) ($_POST['mode'] ?? 'auto');
    $rotation = (string) ($_POST['rotation'] ?? 'normal');
    $pointer = (string) ($_POST['pointer'] ?? 'show');

    if (!isset(ROTATIONS[$rotation])) {
        fail(400, 'Unknown rotation');
    }
    if (!isset(POINTERS[$pointer])) {
        fail(400, 'Unknown pointer option');
    }
    $names = array_column($state['outputs'], 'name');
    if ($output !== 'auto' && !in_array($output, $names, true)) {
        fail(400, 'Unknown output');
    }
    if ($mode !== 'auto') {
        $index = $output === 'auto' ? 0 : array_search($output, $names, true);
        $target = $state['outputs'][$index] ?? null;
        if ($target === null || !in_array($mode, $target['modes'], true)) {
            fail(400, 'The monitor does not support this resolution');
        }
    }

    $new = ['output' => $output, 'mode' => $mode, 'rotation' => $rotation, 'pointer' => $pointer];
    if ($new === $state['settings']) {
        echo json_encode(['ok' => true, 'changed' => false]);
        exit;
    }
    $text = '';
    foreach ($new as $key => $value) {
        $text .= "$key=$value\n";
    }
    // Written in place: the Pi watches the file and restarts the kiosk when it is closed
    if (file_put_contents($confFile, $text, LOCK_EX) === false) {
        fail(500, 'Cannot save the display settings (no write permission)');
    }
    echo json_encode(['ok' => true, 'changed' => true]);
    exit;
}

fail(400, 'Unknown action');
