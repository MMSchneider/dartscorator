#!/bin/sh
set -eu

default_sound_dir="${DEFAULT_SOUND_DIR:-/opt/dartscorator-default-sounds}"
sound_dir="${SOUND_DIR:-/var/www/html/audio/events}"

mkdir -p "$sound_dir"

# The production sounds directory is a persistent Docker volume. Docker only copies
# image contents into a volume when the volume is first created, so add shipped files
# that appeared in later releases without replacing uploads or edited files.
if [ -d "$default_sound_dir" ]; then
    find "$default_sound_dir" -type f | while IFS= read -r source; do
        relative_path=${source#"$default_sound_dir"/}
        target="$sound_dir/$relative_path"
        if [ ! -e "$target" ]; then
            mkdir -p "$(dirname "$target")"
            cp -p "$source" "$target"
        fi
    done
fi

chown -R www-data:www-data "$sound_dir"

# ALSA does not reliably preserve a mixer setting across a Pi reboot. Restore
# the level saved by Settings > Sounds after the sound device is available.
if [ -r /var/www/html/data/sound_settings.json ]; then
    php /var/www/html/scripts/restore-mixer-volume.php || true
fi

exec docker-php-entrypoint "$@"
