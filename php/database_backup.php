<?php

require_once __DIR__ . '/lib/db.php';

const MAX_BACKUP_BYTES = 64 * 1024 * 1024;
const MAX_STORED_BACKUPS = 20;
const MAX_AUTOMATIC_BACKUPS = 8;

$backupDir = __DIR__ . '/../data/database_backups';

function backupFail(int $status, string $message): void
{
    jsonError($status, $message);
}

function ensureBackupDir(): string
{
    global $backupDir;
    if (!is_dir($backupDir) && !mkdir($backupDir, 0770, true)) {
        backupFail(500, 'Cannot create the database backup folder');
    }
    return $backupDir;
}

function lockDatabaseBackup(): mixed
{
    $handle = fopen(ensureBackupDir() . '/.lock', 'c');
    if ($handle === false || !flock($handle, LOCK_EX | LOCK_NB)) {
        backupFail(409, 'Another database backup or restore is already running');
    }
    return $handle; // Kept alive until the request ends.
}

function shortDatabaseError(string $error): string
{
    return substr(preg_replace('/\s+/', ' ', trim($error)), 0, 600);
}

function backupFileName(string $prefix = 'dartscorator'): string
{
    return $prefix . '-' . date('Y-m-d-His') . '.sql';
}

function validBackupName(?string $name): string
{
    $name = basename((string) $name);
    if (!preg_match('/^(?:dartscorator|before-restore|automatic)-[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{6}\.sql$/', $name)) {
        backupFail(400, 'Invalid backup name');
    }
    return $name;
}

function databaseClientConfig(): string
{
    $config = dartsConfig();
    $escape = static fn($value) => str_replace(["\\", '"', "\r", "\n"], ["\\\\", '\\"', '', ''], (string) $value);
    $file = tempnam(sys_get_temp_dir(), 'darts-db-');
    if ($file === false) {
        backupFail(500, 'Cannot create a temporary database configuration');
    }
    $content = "[client]\n"
        . 'host="' . $escape($config['host']) . "\"\n"
        . 'user="' . $escape($config['username']) . "\"\n"
        . 'password="' . $escape($config['password']) . "\"\n"
        . "default-character-set=utf8mb4\n";
    if (($config['ssl'] ?? null) === false) {
        $content .= "skip-ssl\n";
    }
    if (file_put_contents($file, $content, LOCK_EX) === false) {
        @unlink($file);
        backupFail(500, 'Cannot prepare the database connection');
    }
    chmod($file, 0600);
    return $file;
}

function runDatabaseCommand(array $command, ?string $input = null, ?string $output = null): array
{
    $descriptors = [
        0 => $input === null ? ['pipe', 'r'] : ['file', $input, 'r'],
        1 => $output === null ? ['pipe', 'w'] : ['file', $output, 'a'],
        2 => ['pipe', 'w'],
    ];
    $process = proc_open($command, $descriptors, $pipes);
    if (!is_resource($process)) {
        return [127, 'Could not start the database tool'];
    }
    if ($input === null) fclose($pipes[0]);
    $stdout = $output === null ? stream_get_contents($pipes[1]) : '';
    if ($output === null) fclose($pipes[1]);
    $stderr = stream_get_contents($pipes[2]);
    fclose($pipes[2]);
    $status = proc_close($process);
    return [$status, trim($stderr ?: $stdout)];
}

function createDatabaseBackup(string $prefix = 'dartscorator'): array
{
    $dir = ensureBackupDir();
    $name = backupFileName($prefix);
    $path = $dir . '/' . $name;
    $credentials = databaseClientConfig();
    $config = dartsConfig();
    file_put_contents($path, "-- Dart Scorator database backup\n", LOCK_EX);
    try {
        [$status, $error] = runDatabaseCommand([
            'mariadb-dump', '--defaults-extra-file=' . $credentials,
            '--single-transaction', '--quick', '--routines', '--triggers', '--events',
            '--add-drop-table', '--hex-blob', '--no-tablespaces', $config['database'],
        ], null, $path);
    } finally {
        @unlink($credentials);
    }
    if ($status !== 0 || !is_file($path) || filesize($path) < 100) {
        @unlink($path);
        backupFail(500, 'Could not create the database backup' . ($error ? ': ' . shortDatabaseError($error) : ''));
    }
    chmod($path, 0660);
    pruneBackups();
    return ['name' => $name, 'path' => $path, 'size' => filesize($path), 'created' => filemtime($path)];
}

function importDatabase(string $path): array
{
    $credentials = databaseClientConfig();
    $config = dartsConfig();
    try {
        return runDatabaseCommand([
            'mariadb', '--defaults-extra-file=' . $credentials, '--database=' . $config['database'],
        ], $path);
    } finally {
        @unlink($credentials);
    }
}

function pruneBackups(): void
{
    global $backupDir;
    $files = glob($backupDir . '/*.sql') ?: [];
    usort($files, static fn($a, $b) => filemtime($b) <=> filemtime($a));
    $automatic = array_values(array_filter($files, static fn($file) => str_starts_with(basename($file), 'automatic-')));
    $manual = array_values(array_filter($files, static fn($file) => !str_starts_with(basename($file), 'automatic-')));
    foreach (array_merge(array_slice($automatic, MAX_AUTOMATIC_BACKUPS), array_slice($manual, MAX_STORED_BACKUPS)) as $file) {
        @unlink($file);
    }
}

function createAutomaticBackupIfDue(): ?array
{
    $dir = ensureBackupDir();
    if (glob($dir . '/automatic-' . date('Y-m-d') . '-*.sql')) {
        return null;
    }
    return createDatabaseBackup('automatic');
}

function listBackups(): array
{
    $dir = ensureBackupDir();
    $files = glob($dir . '/*.sql') ?: [];
    usort($files, static fn($a, $b) => filemtime($b) <=> filemtime($a));
    return array_map(static fn($path) => [
        'name' => basename($path),
        'size' => filesize($path),
        'created' => date(DATE_ATOM, filemtime($path)),
        'safety' => str_starts_with(basename($path), 'before-restore-'),
        'automatic' => str_starts_with(basename($path), 'automatic-'),
    ], $files);
}

function validateRestoreFile(string $path): void
{
    $size = is_file($path) ? filesize($path) : 0;
    if ($size < 100 || $size > MAX_BACKUP_BYTES) backupFail(400, 'The backup must be between 100 bytes and 64 MB');
    $head = (string) file_get_contents($path, false, null, 0, min($size, 1024 * 1024));
    if (!preg_match('/-- (?:Dart Scorator database backup|MariaDB dump|MySQL dump)/', $head)
        || stripos($head, 'DROP TABLE') === false || stripos($head, 'CREATE TABLE') === false) {
        backupFail(400, 'This is not a full Dart Scorator SQL backup');
    }
}

function restoreDatabaseBackup(string $path): array
{
    validateRestoreFile($path);
    $safety = createDatabaseBackup('before-restore');
    [$status, $error] = importDatabase($path);
    if ($status !== 0) {
        [$rollbackStatus, $rollbackError] = importDatabase($safety['path']);
        $message = 'Restore failed; the previous database was restored';
        if ($rollbackStatus !== 0) $message = 'Restore and automatic rollback failed. Safety backup: ' . $safety['name'];
        backupFail(500, $message
            . ($error ? ': ' . shortDatabaseError($error) : '')
            . ($rollbackError ? ' / ' . shortDatabaseError($rollbackError) : ''));
    }
    return $safety;
}

function sendBackup(string $name): void
{
    $path = ensureBackupDir() . '/' . validBackupName($name);
    if (!is_file($path)) backupFail(404, 'Backup not found');
    header('Content-Type: application/sql');
    header('Content-Disposition: attachment; filename="' . basename($path) . '"');
    header('Content-Length: ' . filesize($path));
    header('Cache-Control: no-store');
    readfile($path);
    exit;
}

$action = $_POST['action'] ?? $_GET['action'] ?? 'list';

if ($action === 'list' && $_SERVER['REQUEST_METHOD'] === 'GET') {
    jsonResponse(['available' => is_executable('/usr/bin/mariadb-dump') && is_executable('/usr/bin/mariadb'), 'backups' => listBackups()]);
}

if ($action === 'download' && $_SERVER['REQUEST_METHOD'] === 'GET') {
    sendBackup($_GET['file'] ?? null);
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') backupFail(405, 'Use POST');

if ($action === 'create') {
    $lock = lockDatabaseBackup();
    $backup = createDatabaseBackup();
    jsonResponse(['success' => true, 'backup' => ['name' => $backup['name'], 'size' => $backup['size']]]);
}

if ($action === 'automatic' && PHP_SAPI === 'cli') {
    $lock = lockDatabaseBackup();
    $backup = createAutomaticBackupIfDue();
    jsonResponse(['success' => true, 'created' => $backup ? $backup['name'] : null]);
}

if ($action === 'restore_stored') {
    $lock = lockDatabaseBackup();
    $name = validBackupName($_POST['file'] ?? null);
    $path = ensureBackupDir() . '/' . $name;
    if (!is_file($path)) backupFail(404, 'Backup not found');
    $safety = restoreDatabaseBackup($path);
    jsonResponse(['success' => true, 'safety_backup' => $safety['name'], 'backups' => listBackups()]);
}

if ($action === 'restore') {
    $lock = lockDatabaseBackup();
    $upload = $_FILES['backup'] ?? null;
    if (!$upload || ($upload['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
        backupFail(400, 'No SQL backup was received');
    }
    if (strtolower(pathinfo((string) $upload['name'], PATHINFO_EXTENSION)) !== 'sql') backupFail(400, 'Select an SQL backup file');
    $safety = restoreDatabaseBackup($upload['tmp_name']);
    jsonResponse(['success' => true, 'safety_backup' => $safety['name'], 'backups' => listBackups()]);
}

backupFail(400, 'Unknown action');
