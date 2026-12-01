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


const DEFAULT_CALLER_PACK = 'classic';
const MAX_SOUND_BYTES = 10 * 1024 * 1024;

function soundRoot(): string
{
    return realpath(__DIR__ . '/../../audio') ?: __DIR__ . '/../../audio';
}

function soundLibraryDir(): string
{
    // Keep the existing Docker sounds volume so upgrades retain legacy uploads.
    return soundRoot() . '/events/library';
}

function soundSettingsPath(): string
{
    return __DIR__ . '/../../data/sound_settings.json';
}

function lockSoundLibrary()
{
    $lock = fopen(dirname(soundSettingsPath()) . '/.sound-library.lock', 'c');
    if ($lock === false || !flock($lock, LOCK_EX)) {
        throw new RuntimeException('Could not lock the sound library.');
    }
    return $lock;
}

function validSoundName(string $name): bool
{
    return preg_match('/^[A-Za-z0-9][A-Za-z0-9._ ()-]{0,79}\.wav$/iD', $name) === 1;
}

function isSoundWav(string $path): bool
{
    $header = file_get_contents($path, false, null, 0, 12);
    return is_string($header) && substr($header, 0, 4) === 'RIFF' && substr($header, 8, 4) === 'WAVE';
}

function soundFiles(string $relativeDir, string $source): array
{
    $files = [];
    foreach (glob(soundRoot() . '/' . $relativeDir . '/*') ?: [] as $path) {
        $name = basename($path);
        if (is_file($path) && !is_link($path) && validSoundName($name)) {
            $files[] = ['id' => $source . ':' . $name, 'name' => $name,
                'path' => 'audio/' . $relativeDir . '/' . $name, 'size' => filesize($path)];
        }
    }
    usort($files, static fn($a, $b) => strcasecmp($a['name'], $b['name']));
    return $files;
}

function callerPacks(): array
{
    $packs = [];
    foreach (glob(soundRoot() . '/packs/*/pack.json') ?: [] as $manifest) {
        $id = basename(dirname($manifest));
        $pack = json_decode((string) file_get_contents($manifest), true);
        if (preg_match('/^[a-z0-9][a-z0-9-]{0,39}$/D', $id) && is_string($pack['name'] ?? null)
            && is_file(dirname($manifest) . '/scores/0.wav') && is_file(dirname($manifest) . '/scores/180.wav')) {
            $packs[$id] = ['id' => $id, 'name' => $pack['name'],
                'events' => is_array($pack['events'] ?? null) ? $pack['events'] : []];
        }
    }
    return $packs;
}

function ensureSoundLibrary(): string
{
    $dir = soundLibraryDir();
    if (!is_dir($dir) && !mkdir($dir, 0775, true) && !is_dir($dir)) {
        throw new RuntimeException('Could not create the sound library.');
    }
    return $dir;
}

function soundLibraryFilename(string $name, ?string $source = null): string
{
    $dir = ensureSoundLibrary();
    $candidate = $name;
    for ($suffix = 2; file_exists($dir . '/' . $candidate); $suffix++) {
        if ($source !== null && hash_file('sha256', $source) === hash_file('sha256', $dir . '/' . $candidate)) {
            return $candidate;
        }
        $ending = '-' . $suffix . '.wav';
        $candidate = substr(pathinfo($name, PATHINFO_FILENAME), 0, 84 - strlen($ending)) . $ending;
    }
    return $candidate;
}

function saveSoundSettings(array $settings): void
{
    $path = soundSettingsPath();
    $temp = tempnam(dirname($path), '.sounds-');
    if ($temp === false) {
        throw new RuntimeException('Could not prepare the sound settings.');
    }
    try {
        if (file_put_contents($temp, json_encode($settings, JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR)) === false
            || !rename($temp, $path)) {
            throw new RuntimeException('Could not save the sound settings.');
        }
    } finally {
        if (is_file($temp)) unlink($temp);
    }
}

function loadSoundSettings(): array
{
    $path = soundSettingsPath();
    $settings = is_file($path) ? json_decode((string) file_get_contents($path), true) : [];
    $settings = is_array($settings) ? $settings : [];
    if (!empty($settings['_library_migrated'])) return $settings;

    // The old volume contains both the original shipped files and any local files.
    // Copy uploads before changing their assignments. Repeating the migration reuses identical files.
    $root = soundRoot();
    $legacyDefaults = callerPacks()[DEFAULT_CALLER_PACK]['events'] ?? [];
    $hasLegacyDirectories = false;
    foreach (glob($root . '/events/*', GLOB_ONLYDIR) ?: [] as $dir) {
        $event = basename($dir);
        if ($event === 'library' || !preg_match('/^[a-z0-9_]+$/D', $event)) continue;
        $hasLegacyDirectories = true;
        foreach (soundFiles('events/' . $event, 'legacy') as $file) {
            $source = $dir . '/' . $file['name'];
            $bundled = $root . '/packs/classic/events/' . $event . '/' . $file['name'];
            if (is_file($bundled) && hash_file('sha256', $bundled) === hash_file('sha256', $source)) continue;
            $name = soundLibraryFilename($file['name'], $source);
            $dest = soundLibraryDir() . '/' . $name;
            if (!is_file($dest)) {
                $temp = tempnam(soundLibraryDir(), '.migration-');
                try {
                    if ($temp === false || !copy($source, $temp) || !chmod($temp, 0644) || !rename($temp, $dest)) {
                        throw new RuntimeException('Could not migrate a legacy audio upload.');
                    }
                } finally {
                    if ($temp !== false && is_file($temp)) unlink($temp);
                }
            }
            if (($settings[$event] ?? $legacyDefaults[$event] ?? null) === $file['name']) {
                $settings['_library_choices'][$event] = $name;
                unset($settings[$event]);
            }
        }
    }
    foreach ($settings as $event => $choice) {
        if (str_starts_with($event, '_') || !is_string($choice)) continue;
        $settings['_pack_choices'][DEFAULT_CALLER_PACK][$event] =
            $choice === '*' || $choice === '' ? $choice : 'pack:' . $choice;
        unset($settings[$event]);
    }
    $settings['_library_migrated'] = true;
    if ($hasLegacyDirectories) saveSoundSettings($settings);
    return $settings;
}
