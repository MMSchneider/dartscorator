<?php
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
