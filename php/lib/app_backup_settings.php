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


require_once __DIR__ . '/../mail_config.php';
require_once __DIR__ . '/display_slides.php';

const MAX_APP_SETTINGS_BYTES = 4 * 1024 * 1024;
const MAX_VISION_REFERENCE_BYTES = 10 * 1024 * 1024;

function appBackupSettingPaths(): array
{
    $data = dirname(MAIL_SETTINGS_FILE);
    $vision = getenv('DARTS_VISION_DATA_DIR');
    $autostart = $data . '/update/desktop-autostart';
    return [
        'mail' => MAIL_SETTINGS_FILE,
        'commentary' => $data . '/commentary_settings.json',
        'slides' => displaySlidesFile(),
        'display' => is_dir($data . '/display') ? $data . '/display/display.conf' : null,
        'keypad' => $data . '/keypad.json',
        'desktop-autostart' => is_file($autostart) && !is_link($autostart) ? $autostart : null,
        'vision' => $vision ? $vision . '/config.json' : null,
        'vision-ai' => $vision ? $vision . '/ai-settings.json' : null,
    ];
}

function readBackupSetting(string $path, int $limit): ?string
{
    if (!file_exists($path) && !is_link($path)) return null;
    $contents = !is_link($path) && is_file($path) ? @file_get_contents($path, false, null, 0, $limit + 1) : false;
    if ($contents === false || strlen($contents) > $limit) {
        throw new RuntimeException('Cannot read backup data from ' . basename($path) . '.');
    }
    return $contents;
}

function validateAppBackupSettings(array $settings): array
{
    $keys = array_keys(appBackupSettingPaths());
    if (array_diff(array_keys($settings), $keys) || array_diff(['mail', 'slides', 'keypad'], array_keys($settings))) {
        throw new InvalidArgumentException('The backup contains an invalid app settings file.');
    }

    $references = [];
    foreach ($settings as $key => $value) {
        if ($value === null) continue;
        if (!is_string($value)) throw new InvalidArgumentException('Invalid saved setting in the backup.');
        if ($key === 'desktop-autostart') {
            if (!in_array($value, ['0', '1'], true)) {
                throw new InvalidArgumentException('Invalid desktop autostart setting in the backup.');
            }
            continue;
        }
        if ($key === 'display') {
            foreach (preg_split('/\R/', trim($value)) as $line) {
                if (!preg_match('/^(?:output=[A-Za-z0-9-]+|mode=(?:auto|[0-9]{3,5}x[0-9]{3,5})|rotation=(?:normal|left|right|inverted)|pointer=(?:show|idle))$/D', $line)) {
                    throw new InvalidArgumentException('Invalid kiosk display settings in the backup.');
                }
            }
            continue;
        }
        $object = json_decode($value);
        if (!is_object($object)) throw new InvalidArgumentException('Invalid JSON settings in the backup.');
        if ($key === 'keypad') {
            $port = $object->port ?? null;
            if (!is_string($port) || !preg_match('~^(?:|COM[0-9]+|/(?:host/)?dev/(?:[A-Za-z0-9_-][A-Za-z0-9._-]*|serial/by-id/[A-Za-z0-9_-][A-Za-z0-9._:+-]*))$~iD', $port)) {
                throw new InvalidArgumentException('Invalid keypad settings in the backup.');
            }
        }
        if ($key !== 'vision') continue;
        if (!is_array($object->cameras ?? null) || count($object->cameras) > 3) {
            throw new InvalidArgumentException('Invalid camera settings in the backup.');
        }
        foreach ($object->cameras as $camera) {
            if (!is_object($camera)) throw new InvalidArgumentException('Invalid camera settings in the backup.');
            $name = $camera->calibration->reference ?? null;
            if ($name === null) continue;
            if (!is_string($name) || !preg_match('/^[A-Za-z0-9-]{1,80}\.jpg$/D', $name)) {
                throw new InvalidArgumentException('Invalid calibration reference name in the backup.');
            }
            $references[$name] = true;
        }
    }
    return array_keys($references);
}

function captureAppBackupSettings(): array
{
    $settings = [];
    foreach (appBackupSettingPaths() as $key => $path) {
        if ($path !== null) $settings[$key] = readBackupSetting($path, MAX_APP_SETTINGS_BYTES);
    }
    $references = [];
    $missing = [];
    foreach (validateAppBackupSettings($settings) as $name) {
        $path = getenv('DARTS_VISION_DATA_DIR') . '/references/' . $name;
        $image = readBackupSetting($path, MAX_VISION_REFERENCE_BYTES);
        if ($image !== null && str_starts_with($image, "\xff\xd8\xff")) {
            $references[$name] = $image;
        } else {
            $missing[$name] = true;
        }
    }
    if ($missing) {
        // Keep the calibration settings when its reference is already unusable.
        // This also allows the safety backup to run before restoring a valid reference.
        $vision = json_decode($settings['vision']);
        foreach ($vision->cameras as $camera) {
            if (isset($missing[$camera->calibration->reference ?? ''])) $camera->calibration->reference = null;
        }
        $settings['vision'] = json_encode($vision, JSON_THROW_ON_ERROR | JSON_PRETTY_PRINT);
    }
    return [json_encode($settings, JSON_THROW_ON_ERROR | JSON_PRETTY_PRINT), $references];
}

function writeBackupSetting(string $path, ?string $value, int $mode): void
{
    // The launcher owns this one-byte file on the host and updates its permissions.
    if (basename($path) === 'desktop-autostart' && $value !== null) {
        $handle = @fopen($path, 'r+');
        if ($handle === false) throw new RuntimeException('Could not open the desktop autostart setting.');
        try {
            if (!flock($handle, LOCK_EX) || fwrite($handle, $value) !== strlen($value) || !fflush($handle)) {
                throw new RuntimeException('Could not restore the desktop autostart setting.');
            }
        } finally {
            fclose($handle);
        }
        return;
    }
    if ($value === null) {
        if ((file_exists($path) || is_link($path)) && !@unlink($path)) {
            throw new RuntimeException('Could not reset ' . basename($path) . '.');
        }
        return;
    }

    $dir = dirname($path);
    if (!is_dir($dir) || !is_writable($dir)) {
        throw new RuntimeException('Could not write ' . basename($path) . '.');
    }
    $temp = @tempnam($dir, '.backup-setting-');
    if ($temp === false) throw new RuntimeException('Could not stage ' . basename($path) . '.');
    try {
        if (@file_put_contents($temp, $value) !== strlen($value) || !@chmod($temp, $mode) || !@rename($temp, $path)) {
            throw new RuntimeException('Could not restore ' . basename($path) . '.');
        }
    } finally {
        if (is_file($temp)) unlink($temp);
    }
}

/** Apply the file settings and keep enough state to undo them if a later step fails. */
function restoreAppBackupSettings(array $settings, array $references, array &$undo): array
{
    $paths = appBackupSettingPaths();
    $writes = [];
    $notices = [];
    if ($paths['vision'] !== null) {
        foreach ($references as $name => $image) {
            $writes[] = [dirname($paths['vision']) . '/references/' . $name, $image, 0644, MAX_VISION_REFERENCE_BYTES, 'vision'];
        }
    }
    foreach ($settings as $key => $value) {
        $path = $paths[$key];
        if ($path === null) {
            if ($value !== null) $notices[$key === 'vision-ai' ? 'vision' : $key] = true;
            continue;
        }
        // The kiosk uses a config file to detect support and watches it for changes.
        if ($key === 'display' && $value === null && is_file($path)) {
            $value = "output=auto\nmode=auto\nrotation=normal\npointer=show\n";
        }
        $mode = match ($key) {
            'display' => 0664,
            'vision', 'vision-ai' => 0644,
            default => 0600,
        };
        $writes[] = [$path, $value, $mode, MAX_APP_SETTINGS_BYTES, $key];
    }

    $changed = [];
    foreach ($writes as [$path, $value, $mode, $limit, $key]) {
        $previous = readBackupSetting($path, $limit);
        if ($previous === $value) continue;
        $previousMode = $previous === null ? $mode : fileperms($path) & 0777;
        writeBackupSetting($path, $value, $mode);
        $undo[] = [$path, $previous, $previousMode];
        $changed[$key] = true;
    }

    $messages = [];
    if (isset($notices['display'])) $messages[] = 'The target has no managed kiosk to apply the saved display settings.';
    if (isset($notices['vision'])) $messages[] = 'The target has no Vision volume to apply the saved camera settings.';
    if (isset($notices['desktop-autostart'])) $messages[] = 'The target has no desktop autostart setting to apply.';
    if (isset($changed['vision']) || isset($changed['vision-ai'])) $messages[] = 'Restart the Vision service to load the restored camera settings.';
    if (isset($changed['keypad'])) $messages[] = 'If a USB keypad bridge is running, restart it to load the restored port.';
    return $messages;
}
