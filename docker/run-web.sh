#!/bin/bash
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

# Start the public compatibility server and the core against one configured data source.
set -eu

cd /var/www/html
case "${DARTSCORATOR_SQLITE_MODE:-legacy}" in
    legacy)
        a2disconf dartscorator-sqlite >/dev/null
        ;;
    fresh|imported)
        export DARTSCORATOR_DB_PATH="${DARTSCORATOR_SQLITE_FILE:-/var/lib/dartscorator-core/installed.db}"
        filename=${DARTSCORATOR_DB_PATH##*/}
        # Installed databases and their app ZIPs belong to the private core-data volume.
        if [ "$DARTSCORATOR_DB_PATH" != "/var/lib/dartscorator-core/$filename" ] || [ -L "$DARTSCORATOR_DB_PATH" ]; then
            echo "Choose a SQLite database file in /var/lib/dartscorator-core." >&2
            exit 1
        fi
        case "$filename" in
            ?*.db) ;;
            *) echo "The installed SQLite filename must end in .db." >&2; exit 1 ;;
        esac
        if [ "$DARTSCORATOR_SQLITE_MODE" = imported ] && [ ! -s "$DARTSCORATOR_DB_PATH" ]; then
            echo "Install the validated SQLite import at $DARTSCORATOR_DB_PATH before enabling imported mode." >&2
            exit 1
        fi
        export DARTSCORATOR_AUTO_BACKUP=1
        a2enconf dartscorator-sqlite >/dev/null
        ;;
    *)
        echo "DARTSCORATOR_SQLITE_MODE must be legacy, fresh or imported." >&2
        exit 1
        ;;
esac
runuser -u www-data -- env NODE_ENV=production DARTSCORATOR_CORE_HOST=127.0.0.1 DARTSCORATOR_CORE_PORT=3000 \
    node /opt/dartscorator/core/dist/core/src/server/main.js &
core=$!
runuser -u www-data -- node commentary/server.js &
commentary=$!
apache2-foreground &
apache=$!

stop() {
    kill -TERM "$apache" "$commentary" "$core" 2>/dev/null || true
    wait "$apache" 2>/dev/null || true
    wait "$commentary" 2>/dev/null || true
    wait "$core" 2>/dev/null || true
}
trap 'stop; exit 0' INT TERM

# An exited core or Apache process requires a restart. Commentary stays optional.
result=0
wait -n "$apache" "$core" || result=$?
stop
exit "$result"
