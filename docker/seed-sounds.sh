#!/bin/sh
set -eu

sound_dir="${SOUND_DIR:-/var/www/html/audio/events}"

# This volume only stores uploads. Caller packs are served from the image.
mkdir -p "$sound_dir/library"
chown www-data:www-data "$sound_dir" "$sound_dir/library"

# ALSA does not reliably preserve a mixer setting across a Pi reboot. Restore
# the level saved by Settings > Sounds after the sound device is available.
if [ -r /var/www/html/data/sound_settings.json ]; then
    php /var/www/html/scripts/restore-mixer-volume.php || true
fi

exec docker-php-entrypoint "$@"
