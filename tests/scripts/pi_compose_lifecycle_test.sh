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


# Test the Pi listener selection and backup dispatch without starting host services.
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=scripts/pi/compose-lifecycle.sh
. "$root/scripts/pi/compose-lifecycle.sh"

calls="$(mktemp)"
trap 'rm -f -- "$calls"' EXIT

# Stand in for Compose so the test observes service selection and failure ordering.
fixture_docker() {
  printf '%s\n' "$*" >>"$calls"
  case "$*" in
    'compose -f docker-compose.pi.yml config --environment')
      printf 'COMPOSE_FILE=%s\nDARTSCORATOR_SQLITE_MODE=imported\n' "$fixture_files"
      ;;
    'compose exec -T web sh -c '*) printf 'fresh\n' ;;
    'compose up '*) return "${fixture_start_status:-0}" ;;
  esac
}

fixture_files="docker-compose.pi.yml:docker-compose.no-audio.yml:/fixture/docker-compose.sqlite.yml"
[ "$(pi_compose_files fixture_docker)" = "$fixture_files" ]
[ "$(pi_active_database_mode $'db\nweb' fixture_docker)" = fresh ]
[ "$(pi_active_database_mode db fixture_docker)" = imported ]

pi_start_compose fixture_docker
grep -Fxq 'compose up -d --no-build --wait --wait-timeout 600 web vision keyserver' "$calls"
[ "$(tail -n1 "$calls")" = 'compose stop backup db' ]

: >"$calls"
fixture_start_status=1
if pi_start_compose fixture_docker; then
  echo 'A failed SQLite start must fail the install' >&2
  exit 1
fi
! grep -q '^compose stop' "$calls"

fixture_start_status=0
fixture_files="docker-compose.pi.yml:docker-compose.no-audio.yml"
pi_start_compose fixture_docker
[ "$(tail -n1 "$calls")" = 'compose up -d --no-build --wait --wait-timeout 600' ]
printf '%s\n' 'Pi Compose mode and service selection passed'
