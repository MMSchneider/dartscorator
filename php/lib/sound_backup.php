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


require_once __DIR__ . '/sound_library.php';
require_once __DIR__ . '/player_name_tts.php';
require_once __DIR__ . '/app_backup_settings.php';

const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
const MAX_SOUND_SETTINGS_BYTES = 1024 * 1024;

function writeAppBackup(string $archive, string $sql): void
{
    $lock = lockSoundLibrary();
    try {
        $settings = json_encode(loadSoundSettings(), JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR);
        [$appSettings, $references] = captureAppBackupSettings();
        $library = soundFiles('events/library', 'library');
        if (strlen($settings) > MAX_SOUND_SETTINGS_BYTES
            || strlen($appSettings) > MAX_APP_SETTINGS_BYTES
            || filesize($sql) + strlen($settings) + strlen($appSettings)
                + array_sum(array_map('strlen', $references)) + array_sum(array_column($library, 'size')) > MAX_ARCHIVE_BYTES
            || array_filter($library, static fn($file) => $file['size'] > MAX_SOUND_BYTES)) {
            throw new RuntimeException('The database and sound library exceed the backup size limits.');
        }
        $zip = new ZipArchive();
        if ($zip->open($archive, ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) {
            throw new RuntimeException('Could not create the backup archive.');
        }
        $ok = $zip->addFile($sql, 'database.sql')
            && $zip->addFromString('sound-settings.json', $settings)
            && $zip->addFromString('app-settings.json', $appSettings);
        foreach ($references as $name => $image) {
            $ok = $zip->addFromString('vision-references/' . $name, $image) && $ok;
        }
        foreach ($library as $file) {
            $ok = $zip->addFile(soundLibraryDir() . '/' . $file['name'], 'sound-library/' . $file['name']) && $ok;
        }
        if (!$zip->close() || !$ok) throw new RuntimeException('Could not finish the backup archive.');
        clearstatcache(true, $archive);
        if (filesize($archive) > MAX_ARCHIVE_BYTES) throw new RuntimeException('The backup archive is larger than 256 MB.');
    } finally {
        fclose($lock);
    }
}

function validateBackupSoundSettings(array $settings): array
{
    foreach (['_pack_choices', '_library_choices'] as $field) {
        if (isset($settings[$field]) && !is_array($settings[$field])) {
            throw new InvalidArgumentException('Invalid audio assignments in the backup.');
        }
    }
    foreach ($settings['_pack_choices'] ?? [] as $choices) {
        if (!is_array($choices)) throw new InvalidArgumentException('Invalid caller choices in the backup.');
        foreach ($choices as $choice) {
            if (!is_string($choice)) throw new InvalidArgumentException('Invalid caller choice in the backup.');
        }
    }
    foreach ($settings['_library_choices'] ?? [] as $name) {
        if (!is_string($name) || !validSoundName($name)) {
            throw new InvalidArgumentException('Invalid library assignment in the backup.');
        }
    }
    foreach (['_caller', '_output', '_score_style'] as $key) {
        if (isset($settings[$key]) && !is_string($settings[$key])) {
            throw new InvalidArgumentException('Invalid sound setting in the backup.');
        }
    }
    if (isset($settings['_announce_player_names'])) {
        if (!is_array($settings['_announce_player_names'])) {
            throw new InvalidArgumentException('Invalid player name settings in the backup.');
        }
        foreach ($settings['_announce_player_names'] as $enabled) {
            if (!is_bool($enabled)) throw new InvalidArgumentException('Invalid player name setting in the backup.');
        }
    }
    if (isset($settings['_name_tts_engine'])
        && (!is_string($settings['_name_tts_engine']) || !isset(PLAYER_NAME_TTS[$settings['_name_tts_engine']]))) {
        throw new InvalidArgumentException('Invalid name audio engine in the backup.');
    }
    if (isset($settings['_score_tts_voices'])) {
        if (!is_array($settings['_score_tts_voices'])) throw new InvalidArgumentException('Invalid score voices in the backup.');
        foreach ($settings['_score_tts_voices'] as $engine => $voice) {
            if (!isset(PLAYER_NAME_TTS[$engine]) || playerNameVoiceEngine($voice) !== $engine) {
                throw new InvalidArgumentException('Invalid score voice in the backup.');
            }
        }
    }
    $settings['_library_migrated'] = true;
    return $settings;
}

function stageBackupArchive(string $archive, string $sql, string $library): array
{
    if (filesize($archive) > MAX_ARCHIVE_BYTES) {
        throw new InvalidArgumentException('The backup archive is larger than 256 MB.');
    }
    $zip = new ZipArchive();
    if ($zip->open($archive, ZipArchive::RDONLY) !== true) {
        throw new InvalidArgumentException('Could not open the backup ZIP.');
    }
    $seen = [];
    $total = 0;
    $settings = null;
    $appSettings = null;
    $expectedReferences = [];
    $references = [];
    try {
        for ($index = 0; $index < $zip->numFiles; $index++) {
            $entry = $zip->statIndex($index);
            if ($entry === false || isset($seen[$entry['name']])) {
                throw new InvalidArgumentException('The backup ZIP contains an invalid or duplicate entry.');
            }
            $name = $entry['name'];
            $seen[$name] = true;
            $total += $entry['size'];
            if ($total > MAX_ARCHIVE_BYTES) throw new InvalidArgumentException('The unpacked backup is larger than 256 MB.');
            if ($name === 'app-settings.json' && $entry['size'] <= MAX_APP_SETTINGS_BYTES) {
                $data = json_decode((string) $zip->getFromIndex($index, MAX_APP_SETTINGS_BYTES), true);
                if (!is_array($data)) throw new InvalidArgumentException('Invalid app settings in the backup.');
                $expectedReferences = validateAppBackupSettings($data);
                $appSettings = $data;
                continue;
            }
            if (preg_match('~^vision-references/([A-Za-z0-9-]{1,80}\.jpg)$~D', $name, $match)
                && $entry['size'] <= MAX_VISION_REFERENCE_BYTES && count($references) < 3) {
                $image = $zip->getFromIndex($index, MAX_VISION_REFERENCE_BYTES);
                if ($image === false || strlen($image) !== $entry['size'] || !str_starts_with($image, "\xff\xd8\xff")) {
                    throw new InvalidArgumentException('Invalid calibration reference image in the backup.');
                }
                $references[$match[1]] = $image;
                continue;
            }
            if ($name === 'sound-settings.json') {
                if ($entry['size'] > MAX_SOUND_SETTINGS_BYTES) throw new InvalidArgumentException('Sound settings are too large.');
                $data = json_decode((string) $zip->getFromIndex($index, MAX_SOUND_SETTINGS_BYTES), true);
                if (!is_array($data)) throw new InvalidArgumentException('Invalid sound settings in the backup.');
                $settings = validateBackupSoundSettings($data);
                continue;
            }
            $filename = substr($name, strlen('sound-library/'));
            if ($name === 'database.sql' && $entry['size'] <= MAX_BACKUP_BYTES) {
                $target = $sql;
            } elseif (str_starts_with($name, 'sound-library/') && validSoundName($filename)
                && $entry['size'] <= MAX_SOUND_BYTES) {
                $target = $library . '/' . $filename;
            } else {
                throw new InvalidArgumentException('The backup ZIP contains an unexpected or oversized file.');
            }
            $input = $zip->getStream($name);
            $output = fopen($target, 'wb');
            try {
                if (!$input || !$output || stream_copy_to_stream($input, $output, $entry['size'] + 1) !== $entry['size']) {
                    throw new InvalidArgumentException('Could not extract a file from the backup.');
                }
            } finally {
                if ($input) fclose($input);
                if ($output) fclose($output);
            }
            if ($target !== $sql && !isSoundWav($target)) {
                throw new InvalidArgumentException('The sound library contains an invalid WAV file.');
            }
        }
    } finally {
        $zip->close();
    }
    if (!isset($seen['database.sql']) || $settings === null) {
        throw new InvalidArgumentException('The backup ZIP is missing the database or sound settings.');
    }
    if (count($references) !== count($expectedReferences) || array_diff($expectedReferences, array_keys($references))) {
        throw new InvalidArgumentException('The backup ZIP has missing or unexpected calibration references.');
    }
    return [$settings, $appSettings, $references];
}

function removeSoundBackupStage(string $dir): void
{
    foreach (glob($dir . '/*') ?: [] as $file) {
        if (is_file($file) || is_link($file)) @unlink($file);
    }
    @rmdir($dir);
}

function restoreSoundLibrary(string $staged, array $settings): void
{
    $lock = lockSoundLibrary();
    try {
        $library = ensureSoundLibrary();
        $previous = $staged . '-previous';
        if (!rename($library, $previous)) throw new RuntimeException('Could not preserve the current sound library.');
        if (!rename($staged, $library)) {
            rename($previous, $library);
            throw new RuntimeException('Could not activate the restored sound library.');
        }
        try {
            saveSoundSettings($settings);
        } catch (Throwable $error) {
            rename($library, $staged);
            rename($previous, $library);
            throw $error;
        }
        removeSoundBackupStage($previous);
    } finally {
        fclose($lock);
    }
}
