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

# Verify a release archive in a disposable Compose project.
set -euo pipefail

cd "${1:?Pass the extracted release folder}"
url="http://127.0.0.1:${WEB_PORT:-8088}"
project="dartscorator-release-smoke-$$"
manifest=compose.yaml
if [[ "${2:-}" == --legacy ]]; then manifest=compose.legacy.yaml; fi
compose=(docker compose --project-name "$project" -f "$manifest")
overrides="$(mktemp -d .release-smoke.XXXXXX)"

# Remove only the uniquely named fixture project. Capture logs before teardown on a failure.
cleanup() {
    local result=$?
    if [ "$result" -ne 0 ]; then "${compose[@]}" logs --tail 80 >&2 || true; fi
    "${compose[@]}" down --volumes --remove-orphans || true
    rm -f -- "$overrides/tts.yaml"
    rmdir -- "$overrides"
}
trap cleanup EXIT

if [[ "${DARTSCORATOR_SMOKE_SKIP_TTS:-0}" == 1 ]]; then
    cat > "$overrides/tts.yaml" <<'YAML'
services:
  tts-init:
    entrypoint: ["sh", "-ec", "test -r /var/www/html/docker/install-tts.sh"]
YAML
    compose+=(-f "$overrides/tts.yaml")
fi

"${compose[@]}" up -d --wait --wait-timeout 180 --pull never
curl --fail --silent --show-error "$url/php/load_settings.php" >/dev/null
curl --fail --silent --show-error "$url/api/health" | grep -q '"service":"dartscorator-core"'
curl --fail --silent --show-error "$url/php/version.php" | grep -q '"version"'
"${compose[@]}" exec -T web test ! -f /var/www/html/php/version.php
"${compose[@]}" exec -T web test ! -e /run/dart-root/password
if [[ "$manifest" == compose.legacy.yaml ]]; then
    "${compose[@]}" run --rm -T --no-deps --entrypoint sh init -ec '
        [ "$(wc -c </app-secret/password)" -eq 64 ]
        [ "$(wc -c </root-secret/password)" -eq 64 ]
        ! cmp -s /app-secret/password /root-secret/password
    '
else
    "${compose[@]}" exec -T web sh -ec '
        ! command -v php && ! command -v apache2 && ! command -v mariadb
    '
fi

curl --fail --silent --show-error -H 'Content-Type: application/json' \
    --data '{"name":"Release smoke test","email":""}' "$url/php/players.php" | grep -q '"success":true'
"${compose[@]}" down
"${compose[@]}" up -d --wait --wait-timeout 180 --pull never
curl --fail --silent --show-error "$url/php/players.php" | grep -q 'Release smoke test'
if [[ "$manifest" == compose.legacy.yaml ]]; then
    "${compose[@]}" exec -T backup sh -ec '
        for attempt in 1 2 3 4 5 6 7 8 9 10; do
            set -- /var/www/html/data/database_backups/automatic-*.zip
            [ ! -s "$1" ] || exit 0
            sleep 1
        done
        exit 1
    '
    # Check the Node release against this real legacy volume without restarting its services.
    guard=(docker compose --project-name "$project" -f compose.yaml)
    if output="$("${guard[@]}" run --rm -T --no-deps sqlite-check 2>&1)"; then
        echo 'Fresh SQLite was accepted over an existing MariaDB volume.' >&2
        exit 1
    fi
    grep -q 'Existing MariaDB volume found' <<< "$output"
else
    # The Node app schedules its own private backups.
    curl --fail --silent --show-error "$url/php/database_backup.php" | grep -q '"engine":"sqlite"'
    for attempt in {1..10}; do
        if curl --fail --silent --show-error "$url/php/database_backup.php" | grep -q '"automatic":true'; then
            exit 0
        fi
        sleep 1
    done
    exit 1
fi
