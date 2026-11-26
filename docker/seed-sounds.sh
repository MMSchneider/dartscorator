#!/bin/sh
set -eu

sound_dir="${SOUND_DIR:-/var/www/html/audio/events}"
library_dir="$sound_dir/library"
seeded_dir="$sound_dir/.factory-seeded"

mkdir -p "$library_dir" "$seeded_dir"
chown www-data:www-data "$sound_dir" "$library_dir"

# Seed each filename once per volume. Keep the markers outside the editable library.
for wav in /var/www/html/audio/library/*.wav; do
    [ -f "$wav" ] || continue
    name="${wav##*/}"
    [ ! -f "$seeded_dir/$name" ] || continue
    target="$library_dir/$name"

    if [ ! -e "$target" ] && [ ! -L "$target" ]; then
        staged="$(mktemp "$library_dir/.factory-wav.XXXXXX")"
        trap 'rm -f -- "$staged"' EXIT
        install -o www-data -g www-data -m 0644 -- "$wav" "$staged"
        mv -nT -- "$staged" "$target"
        rm -f -- "$staged"
        trap - EXIT
    fi
    touch -- "$seeded_dir/$name"
done

# ALSA does not reliably preserve a mixer setting across a Pi reboot. Restore
# the level saved by Settings > Sounds after the sound device is available.
if [ -r /var/www/html/data/sound_settings.json ]; then
    php /var/www/html/scripts/restore-mixer-volume.php || true
fi

exec docker-php-entrypoint "$@"
