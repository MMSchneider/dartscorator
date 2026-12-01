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

// The Linux launcher or kiosk gives its browser a capability. The host consumes
// the request via a fixed file, so PHP never runs host commands.
require_once __DIR__ . '/lib/db.php';

header('Cache-Control: no-store');
if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    jsonError(405, 'Use POST');
}

$host = (string) ($_SERVER['HTTP_HOST'] ?? '');
$scheme = !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off' ? 'https' : 'http';
if (!preg_match('/\A(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?\z/i', $host)
    || ($_SERVER['HTTP_ORIGIN'] ?? '') !== "$scheme://$host") {
    jsonError(403, 'Power controls require the local Dart Scorator launcher');
}

$dir = '/run/dartscorator-power';
$token = (string) ($_SERVER['HTTP_X_DARTSCORATOR_POWER'] ?? '');
if (!preg_match('/\A[0-9a-f]{64}\z/', $token)) {
    jsonError(403, 'Power controls require a managed browser session');
}
$kioskToken = @file_get_contents("$dir/kiosk-token", false, null, 0, 65);
$kiosk = is_string($kioskToken) && hash_equals(trim($kioskToken), $token);
$session = "$dir/sessions/$token";
if (!$kiosk && (!is_file($session) || is_link($session) || !is_writable($session)
    || time() - (int) @filemtime($session) > 20)) {
    jsonError(403, 'The managed browser session is unavailable');
}

$data = json_decode((string) file_get_contents('php://input'), true);
$action = $data['action'] ?? null;
$request = "$dir/request";
if ($action === 'status') {
    jsonResponse(['managed' => true, 'poweroff' => is_writable($request)]);
}
if ($action !== 'poweroff' && $action !== 'close') {
    jsonError(400, 'Unknown power action');
}

$desktopClose = $action === 'close' && !$kiosk;
$target = $desktopClose ? $session : $request;
$command = $action === 'close' ? 'close-kiosk' : 'poweroff';
$file = @fopen($target, 'r+');
if ($file === false || !flock($file, LOCK_EX)) {
    if (is_resource($file)) {
        fclose($file);
    }
    jsonError(503, 'The local power controls are unavailable');
}
$now = time();
$previous = fgets($file, 128) ?: '';
if (!$desktopClose && preg_match('/\A(\d+) (?:poweroff|close-kiosk)\n\z/', $previous, $matches)
    && abs($now - (int) $matches[1]) <= 30) {
    fclose($file);
    jsonError(409, 'A power request is already pending');
}
$line = $desktopClose ? "close\n" : "$now $command\n";
rewind($file);
$written = ftruncate($file, 0) && fwrite($file, $line) === strlen($line) && fflush($file);
fclose($file);
if (!$written) {
    jsonError(503, 'Could not send the power request');
}
jsonResponse(['success' => true]);
