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

// The Linux desktop launcher creates this shared preference for non-kiosk installs.
header('Content-Type: application/json');
header('Cache-Control: no-store');

$file = __DIR__ . '/../data/update/desktop-autostart';
$method = $_SERVER['REQUEST_METHOD'];

function reply(array $body, int $status = 200): void
{
    http_response_code($status);
    echo json_encode($body);
    exit;
}

if ($method !== 'GET' && $method !== 'POST') {
    header('Allow: GET, POST');
    reply(['error' => 'Method not allowed.'], 405);
}

$available = is_file($file) && !is_link($file) && is_writable($file);
if (!$available) {
    if ($method === 'POST') {
        reply(['error' => 'Desktop autostart is unavailable on this installation.'], 409);
    }
    reply(['available' => false, 'enabled' => false]);
}

if ($method === 'POST') {
    if (strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '', 2)[0])) !== 'application/json') {
        reply(['error' => 'Send a JSON setting.'], 415);
    }
    $body = json_decode(file_get_contents('php://input'), true);
    if (!is_bool($body['enabled'] ?? null)) {
        reply(['error' => 'Choose whether desktop autostart is enabled.'], 400);
    }
    $handle = @fopen($file, 'r+');
    if (!$handle || !flock($handle, LOCK_EX)) {
        reply(['error' => 'Could not open the desktop autostart setting.'], 500);
    }
    $enabled = $body['enabled'];
    $saved = fwrite($handle, $enabled ? '1' : '0') === 1 && fflush($handle);
    fclose($handle);
    if (!$saved) {
        reply(['error' => 'Could not save the desktop autostart setting.'], 500);
    }
} else {
    $value = @file_get_contents($file, false, null, 0, 1);
    if ($value === false) {
        reply(['error' => 'Could not read the desktop autostart setting.'], 500);
    }
    $enabled = $value === '1';
}

reply(['available' => true, 'enabled' => $enabled]);
