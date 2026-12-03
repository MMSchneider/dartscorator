#!/bin/sh
# Dart Scorator - Your darts night, on the big screen.
# Copyright (C) 2026 Mike Schneider
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation, either version 3 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program.  If not, see <https://www.gnu.org/licenses/>.

# Populate the persistent sound library and restore the host mixer before starting the selected command.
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
    case "${DARTSCORATOR_SQLITE_MODE:-legacy}" in
        fresh|imported)
            DARTS_DATA_DIR=/var/www/html/data node /opt/dartscorator/core/dist/core/src/services/restore-mixer-volume.js || true
            ;;
        legacy)
            if [ "${DARTSCORATOR_PUBLIC_WEB:-0}" != 1 ]; then
                php /var/www/html/scripts/restore-mixer-volume.php || true
            fi
            ;;
    esac
fi

if [ "${DARTSCORATOR_PUBLIC_WEB:-0}" != 1 ]; then exec docker-php-entrypoint "$@"; fi
exec "$@"
