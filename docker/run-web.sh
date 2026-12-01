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

set -eu

cd /var/www/html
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
