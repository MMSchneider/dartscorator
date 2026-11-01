<?php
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
        'remote' => '', 'behind' => 0, 'ahead' => 0, 'commits' => []];
    foreach (preg_split('/\R/', $text) as $line) {
        if (!preg_match('/^([a-z]+)=(.*)$/', $line, $m)) {
            continue;
        }
        [, $key, $value] = $m;
        if ($key === 'commit') {
            $status['commits'][] = $value;
        } elseif (in_array($key, ['behind', 'ahead'], true)) {
            $status[$key] = (int) $value;
        } elseif (array_key_exists($key, $status)) {
            $status[$key] = $value;
        }
    }
    return $status;
}

function buildState(): array
{
    global $requestFile, $statusFile, $logFile;
    $state = is_file($statusFile) ? parseStatus((string) file_get_contents($statusFile)) : parseStatus('');
    $state['available'] = is_file($requestFile) && is_writable($requestFile);
    $busy = in_array($state['state'], ['checking', 'updating'], true);
    if ($busy && is_file($statusFile) && time() - filemtime($statusFile) > BUSY_TIMEOUT_SECONDS) {
        $state['state'] = 'error';
        $state['message'] = 'The last request got no answer from the Pi';
    }
    if ($state['state'] === 'error' && is_file($logFile) && strpos($state['message'], 'The update failed') === 0) {
        $lines = file($logFile, FILE_IGNORE_NEW_LINES) ?: [];
        $state['log_tail'] = implode("\n", array_slice($lines, -15));
    }
    return $state;
}

$action = $_POST['action'] ?? $_GET['action'] ?? 'status';

if ($action === 'status') {
    echo json_encode(buildState());
    exit;
}

if (($action === 'check' || $action === 'install') && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $state = buildState();
    if (!$state['available']) {
        fail(409, 'Updates can only be started on the Raspberry Pi installation (shared folder not found)');
    }
    if (in_array($state['state'], ['checking', 'updating'], true)) {
        fail(409, 'Another check or update is still running');
    }
    if ($action === 'install' && ($state['state'] !== 'idle' || $state['behind'] < 1)) {
        fail(409, 'There is no update to install. Check for updates first');
    }
    // Written in place: the Pi watches the file and starts the work when it is closed
    if (file_put_contents($requestFile, $action . "\n", LOCK_EX) === false) {
        fail(500, 'Cannot write the request (no permission for the shared folder)');
    }
    echo json_encode(['ok' => true]);
    exit;
}

fail(400, 'Unknown action');
