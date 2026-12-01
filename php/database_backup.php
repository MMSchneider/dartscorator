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


require_once __DIR__ . '/lib/db.php';
require_once __DIR__ . '/lib/sound_backup.php';
require_once __DIR__ . '/lib/alsa_mixer.php';

const MAX_BACKUP_BYTES = 64 * 1024 * 1024;
const MAX_STORED_BACKUPS = 20;
const MAX_AUTOMATIC_BACKUPS = 8;

$backupDir = __DIR__ . '/../data/database_backups';
header('Cache-Control: no-store');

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
    $base = $prefix . '-' . date('Y-m-d-His');
    $dir = ensureBackupDir();
    $name = $base . '.zip';
    for ($number = 2; file_exists($dir . '/' . $name); $number++) {
        $name = $base . '-' . $number . '.zip';
    }
    return $name;
}

function validBackupName(?string $name): string
{
    $name = basename((string) $name);
    if (!preg_match('/^(?:dartscorator|before-restore|automatic)-[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{6}(?:-[0-9]+)?\.(?:sql|zip)$/D', $name)) {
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

function createDatabaseBackup(string $prefix = 'dartscorator', ?string $retainedSql = null): array
{
    $dir = ensureBackupDir();
    $name = backupFileName($prefix);
    $path = $dir . '/' . $name;
    $sql = $retainedSql ?? tempnam($dir, '.dump-');
    $archive = tempnam($dir, '.archive-');
    try {
        if ($sql === false || $archive === false) throw new RuntimeException('Cannot prepare the database backup.');
        $credentials = databaseClientConfig();
        $config = dartsConfig();
        try {
            if (file_put_contents($sql, "-- Dart Scorator database backup\n") === false) {
                throw new RuntimeException('Could not write the database dump.');
            }
            [$status, $error] = runDatabaseCommand([
                'mariadb-dump', '--defaults-extra-file=' . $credentials,
                '--single-transaction', '--quick', '--routines', '--triggers', '--events',
                '--add-drop-table', '--hex-blob', '--no-tablespaces', $config['database'],
            ], null, $sql);
        } finally {
            @unlink($credentials);
        }
        clearstatcache(true, $sql);
        if ($status !== 0 || filesize($sql) < 100 || filesize($sql) > MAX_BACKUP_BYTES) {
            throw new RuntimeException('Could not create the database backup (64 MB SQL limit)'
                . ($error ? ': ' . shortDatabaseError($error) : ''));
        }
        writeAppBackup($archive, $sql);
        chmod($archive, 0660);
        if (!rename($archive, $path)) throw new RuntimeException('Could not save the backup archive.');
    } finally {
        if ($retainedSql === null && is_string($sql)) @unlink($sql);
        if (is_string($archive) && is_file($archive)) @unlink($archive);
    }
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
    $files = glob($backupDir . '/*.{sql,zip}', GLOB_BRACE) ?: [];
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
    if (glob($dir . '/automatic-' . date('Y-m-d') . '-*.{sql,zip}', GLOB_BRACE)) {
        return null;
    }
    return createDatabaseBackup('automatic');
}

function listBackups(): array
{
    $dir = ensureBackupDir();
    $files = glob($dir . '/*.{sql,zip}', GLOB_BRACE) ?: [];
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
    if ($size < 100 || $size > MAX_BACKUP_BYTES) throw new InvalidArgumentException('The SQL backup must be between 100 bytes and 64 MB.');
    $head = (string) file_get_contents($path, false, null, 0, min($size, 1024 * 1024));
    if (!preg_match('/-- (?:Dart Scorator database backup|MariaDB dump|MySQL dump)/', $head)
        || stripos($head, 'DROP TABLE') === false || stripos($head, 'CREATE TABLE') === false) {
        throw new InvalidArgumentException('This is not a full Dart Scorator SQL backup.');
    }
}

function restoreDatabaseBackup(string $path, string $format): array
{
    $stage = null;
    $sql = $path;
    $appSettings = null;
    $undo = [];
    $notices = [];
    $safetySql = tempnam(ensureBackupDir(), '.rollback-');
    if ($safetySql === false) throw new RuntimeException('Cannot prepare the restore safety backup.');
    try {
        if ($format === 'zip') {
            $stage = dirname(ensureSoundLibrary()) . '/.restore-' . bin2hex(random_bytes(12));
            if (!mkdir($stage, 0700)) throw new RuntimeException('Cannot prepare the sound library for restore.');
            $sql = tempnam(ensureBackupDir(), '.restore-');
            if ($sql === false) throw new RuntimeException('Cannot stage the database backup.');
            [$sounds, $appSettings, $references] = stageBackupArchive($path, $sql, $stage);
        }
        validateRestoreFile($sql);
        $safety = createDatabaseBackup('before-restore', $safetySql);
        try {
            // Older dumps have no name-audio table and may reuse player IDs.
            dartsPdo()->exec('DROP TABLE IF EXISTS player_name_audio');
            [$status, $error] = importDatabase($sql);
            if ($status !== 0) throw new RuntimeException($error ? shortDatabaseError($error) : 'Database import failed.');
            if ($appSettings !== null) {
                $notices = restoreAppBackupSettings($appSettings, $references, $undo);
            }
            if ($stage !== null) {
                chmod($stage, 0775);
                restoreSoundLibrary($stage, $sounds);
            }
        } catch (Throwable $error) {
            $settingsRollbackFailed = false;
            foreach (array_reverse($undo) as [$file, $value, $mode]) {
                try {
                    writeBackupSetting($file, $value, $mode);
                } catch (Throwable) {
                    $settingsRollbackFailed = true;
                }
            }
            [$rollbackStatus, $rollbackError] = importDatabase($safetySql);
            $message = $rollbackStatus === 0 && !$settingsRollbackFailed
                ? 'Restore failed and the previous data was restored'
                : 'Restore and automatic rollback failed. Safety backup: ' . $safety['name'];
            throw new RuntimeException($message . ': ' . $error->getMessage()
                . ($rollbackError ? ' / ' . shortDatabaseError($rollbackError) : ''), 0, $error);
        }
        if ($stage !== null && isset($sounds['_mixer_volume']) && is_numeric($sounds['_mixer_volume'])) {
            $mixer = alsaMixerState();
            if ($mixer['available'] && !alsaMixerSet(max(0, min(100, (int) $sounds['_mixer_volume'])))['available']) {
                $notices[] = 'The saved speaker volume will be reapplied when the web service restarts.';
            }
        }
        return ['success' => true, 'safety_backup' => $safety['name'], 'backups' => listBackups(), 'notices' => $notices];
    } finally {
        @unlink($safetySql);
        if (is_string($sql) && $sql !== $path) @unlink($sql);
        if ($stage !== null && is_dir($stage)) removeSoundBackupStage($stage);
    }
}

function sendBackup(string $name): void
{
    $path = ensureBackupDir() . '/' . validBackupName($name);
    if (!is_file($path)) backupFail(404, 'Backup not found');
    header('Content-Type: ' . (str_ends_with($name, '.zip') ? 'application/zip' : 'application/sql'));
    header('Content-Disposition: attachment; filename="' . basename($path) . '"');
    header('Content-Length: ' . filesize($path));
    readfile($path);
    exit;
}

try {
    $action = $_POST['action'] ?? $_GET['action'] ?? 'list';

    if ($action === 'list' && $_SERVER['REQUEST_METHOD'] === 'GET') {
        jsonResponse(['available' => is_executable('/usr/bin/mariadb-dump') && is_executable('/usr/bin/mariadb') && class_exists(ZipArchive::class), 'backups' => listBackups()]);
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
        jsonResponse(restoreDatabaseBackup($path, pathinfo($name, PATHINFO_EXTENSION)));
    }

    if ($action === 'restore') {
        $lock = lockDatabaseBackup();
        $upload = $_FILES['backup'] ?? null;
        if (!$upload || ($upload['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
            backupFail(400, 'No backup was received');
        }
        $format = strtolower(pathinfo((string) $upload['name'], PATHINFO_EXTENSION));
        if (!in_array($format, ['sql', 'zip'], true)) backupFail(400, 'Select a ZIP or SQL backup file');
        jsonResponse(restoreDatabaseBackup($upload['tmp_name'], $format));
    }

    backupFail(400, 'Unknown action');
} catch (InvalidArgumentException $error) {
    backupFail(400, $error->getMessage());
} catch (Throwable $error) {
    backupFail(500, $error->getMessage());
}
