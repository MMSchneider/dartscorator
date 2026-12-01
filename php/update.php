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

// Software update of the Raspberry Pi installation. The web app runs in a container without access to GitHub or
// to the Pi itself, so it only exchanges files with the Pi host through the shared folder data/update
// (host: /var/lib/dartscorator/update, see scripts/pi/setup-updates.sh and update-service.sh):
//   request      written here ("check" or "install"); the Pi notices it and starts the work
//   status.txt   written by the Pi: state, current version, new commits
//   update.log   output of the last update
//
//   GET  ?action=status
//   POST action=check | install

header('Content-Type: application/json');

$dir = __DIR__ . '/../data/update';
$requestFile = $dir . '/request';
$statusFile = $dir . '/status.txt';
$logFile = $dir . '/update.log';
$osRequestFile = $dir . '/os-request';
$osStatusFile = $dir . '/os-status.txt';
$osLogFile = $dir . '/os-update.log';
// A request that was never answered (service stopped) must not block the buttons forever
const BUSY_TIMEOUT_SECONDS = 2 * 3600;

function fail(int $status, string $message): void
{
    http_response_code($status);
    echo json_encode(['error' => $message]);
    exit;
}

function parseStatus(string $text): array
{
    $status = ['state' => 'unknown', 'message' => '', 'time' => '', 'branch' => '', 'current' => '',
        'remote' => '', 'behind' => 0, 'ahead' => 0, 'main_behind' => 0, 'commits' => [], 'available' => 0,
        'reboot_required' => 0, 'available_updates' => 0, 'app_version' => '', 'current_release' => '',
        'releases' => [], 'channels' => []];
    foreach (preg_split('/\R/', $text) as $line) {
        if (!preg_match('/^([a-z_]+)=(.*)$/', $line, $m)) {
            continue;
        }
        [, $key, $value] = $m;
        if ($key === 'commit') {
            $status['commits'][] = $value;
        } elseif ($key === 'release') {
            $parts = explode('|', $value, 3);
            $status['releases'][] = ['tag' => $parts[0] ?? '', 'date' => $parts[1] ?? '', 'subject' => $parts[2] ?? ''];
        } elseif ($key === 'channel') {
            $parts = explode('|', $value, 2);
            $status['channels'][] = ['branch' => $parts[0] ?? '', 'label' => $parts[1] ?? ''];
        } elseif (in_array($key, ['behind', 'ahead', 'main_behind', 'available', 'available_updates', 'reboot_required'], true)) {
            $status[$key] = (int) $value;
        } elseif (array_key_exists($key, $status)) {
            $status[$key] = $value;
        }
    }
    return $status;
}

function buildState(string $target = 'app'): array
{
    global $requestFile, $statusFile, $logFile, $osRequestFile, $osStatusFile, $osLogFile;
    $isOs = $target === 'os';
    $request = $isOs ? $osRequestFile : $requestFile;
    $statusFile = $isOs ? $osStatusFile : $statusFile;
    $logFile = $isOs ? $osLogFile : $logFile;
    $state = is_file($statusFile) ? parseStatus((string) file_get_contents($statusFile)) : parseStatus('');
    $state['available'] = is_file($request) && is_writable($request);
    $busy = in_array($state['state'], ['checking', 'updating', 'rebooting'], true);
    if ($busy && is_file($statusFile) && time() - filemtime($statusFile) > BUSY_TIMEOUT_SECONDS) {
        $state['state'] = 'error';
        $state['message'] = 'The host did not respond to the last request';
    }
    if ($state['state'] === 'error' && is_file($logFile)) {
        $lines = file($logFile, FILE_IGNORE_NEW_LINES) ?: [];
        $state['log_tail'] = implode("\n", array_slice($lines, -15));
    }
    return $state;
}

$action = $_POST['action'] ?? $_GET['action'] ?? 'status';
$target = $_POST['target'] ?? $_GET['target'] ?? 'app';
if (!in_array($target, ['app', 'os'], true)) {
    fail(400, 'Unknown update target');
}

$request = $target === 'os' ? $osRequestFile : $requestFile;

if ($action === 'status') {
    echo json_encode(buildState($target));
    exit;
}

if (($action === 'check' || $action === 'install' || $action === 'reboot' || $action === 'install-release' || $action === 'install-branch') && $_SERVER['REQUEST_METHOD'] === 'POST') {
    if ($action === 'reboot' && $target !== 'os') {
        fail(400, 'Reboot is only available for operating-system updates');
    }
    if ($target === 'os' && $action === 'reboot') {
        $state = buildState('os');
        if (!$state['available']) {
            fail(409, 'Operating-system updates are not available on this installation');
        }
        if ($state['reboot_required'] < 1) {
            fail(409, 'A reboot is not currently required');
        }
    } else {
        $state = buildState($target);
    }
    if (!$state['available']) {
        fail(409, 'Updates can only be started on a configured Linux installation (shared folder not found)');
    }
    if (in_array($state['state'], ['checking', 'updating'], true)) {
        fail(409, 'Another check or update is still running');
    }
    $release = trim((string) ($_POST['release'] ?? ''));
    $branch = trim((string) ($_POST['branch'] ?? ''));
    if ($target === 'app' && $action === 'install-release' && !preg_match('/^v[0-9][0-9A-Za-z._-]*$/', $release)) {
        fail(400, 'Invalid release');
    }
    if ($target === 'app' && $action === 'install-branch' && !preg_match('#^(?:main|feature/vision-[0-9A-Za-z._/-]+)$#', $branch)) {
        fail(400, 'Invalid update channel');
    }
    if ($target === 'app' && $action === 'install' && ($state['state'] !== 'idle' || $state['behind'] < 1)) {
        fail(409, 'There is no update to install. Check for updates first');
    }
    if ($target === 'os' && $action === 'install' && ($state['state'] !== 'idle' || $state['available_updates'] < 1)) {
        fail(409, 'There are no operating-system updates to install. Check for updates first');
    }
    if ($target === 'app' && $action === 'install-release' && $state['state'] !== 'idle') {
        fail(409, 'Check for releases first');
    }
    if ($target === 'app' && $action === 'install-branch' && $state['state'] !== 'idle') {
        fail(409, 'Check for update channels first');
    }
    // Written in place: the Pi watches the file and starts the work when it is closed
    $requestAction = $action === 'install-release' ? "install-release:$release" :
        ($action === 'install-branch' ? "install-branch:$branch" : $action);
    if (file_put_contents($request, $requestAction . "\n", LOCK_EX) === false) {
        fail(500, 'Cannot write the request (no permission for the shared folder)');
    }
    echo json_encode(['ok' => true]);
    exit;
}

fail(400, 'Unknown action');
