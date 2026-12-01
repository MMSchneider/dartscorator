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

// Called at web-container startup. The saved sound setting is in the persistent app-data volume.
$file = __DIR__ . '/../data/sound_settings.json';
$settings = json_decode((string) @file_get_contents($file), true);
$volume = is_array($settings) ? ($settings['_mixer_volume'] ?? null) : null;
if (!is_int($volume) || $volume < 0 || $volume > 100) {
    exit(0);
}
require_once __DIR__ . '/../php/lib/alsa_mixer.php';
$mixer = alsaMixerSet($volume);
if (!$mixer['available']) {
    fwrite(STDERR, "Could not restore device mixer volume: " . $mixer['reason'] . "\n");
    exit(1);
}
