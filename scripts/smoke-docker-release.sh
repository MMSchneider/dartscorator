#!/usr/bin/env bash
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

set -euo pipefail

cd "${1:?Pass the extracted release folder}"
url="http://127.0.0.1:${WEB_PORT:-8088}"
docker compose up -d --wait --wait-timeout 180 --pull never
curl --fail --silent --show-error "$url/php/load_settings.php" >/dev/null
curl --fail --silent --show-error "$url/api/health" | grep -q '"service":"dartscorator-core"'
curl --fail --silent --show-error "$url/php/version.php" | grep -q '"version"'
docker compose exec -T web test ! -f /var/www/html/php/version.php
docker compose exec -T web test ! -e /run/dart-root/password
docker compose run --rm -T --no-deps --entrypoint sh init -ec '
    [ "$(wc -c </app-secret/password)" -eq 64 ]
    [ "$(wc -c </root-secret/password)" -eq 64 ]
    ! cmp -s /app-secret/password /root-secret/password
'

curl --fail --silent --show-error -H 'Content-Type: application/json' \
    --data '{"name":"Release smoke test","email":""}' "$url/php/players.php" | grep -q '"success":true'
docker compose down
docker compose up -d --wait --wait-timeout 180 --pull never
curl --fail --silent --show-error "$url/php/players.php" | grep -q 'Release smoke test'
docker compose exec -T backup sh -ec '
    for attempt in 1 2 3 4 5 6 7 8 9 10; do
        set -- /var/www/html/data/database_backups/automatic-*.zip
        [ ! -s "$1" ] || exit 0
        sleep 1
    done
    exit 1
'
