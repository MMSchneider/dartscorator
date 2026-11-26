#!/bin/sh
set -eu

sound_dir="${SOUND_DIR:-/var/www/html/audio/events}"

# Docker initializes a new volume with the factory WAVs from the image.
# The volume then stores the editable sound library, including user uploads.
mkdir -p "$sound_dir/library"
chown www-data:www-data "$sound_dir" "$sound_dir/library"

# ALSA does not reliably preserve a mixer setting across a Pi reboot. Restore
# the level saved by Settings > Sounds after the sound device is available.
if [ -r /var/www/html/data/sound_settings.json ]; then
    php /var/www/html/scripts/restore-mixer-volume.php || true
fi

exec docker-php-entrypoint "$@"
