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

# Recover a Vision container that failed to start or became unhealthy after boot.
set -euo pipefail

cd "$(cd "$(dirname "$(readlink -f "$0")")/../.." && pwd)"
exec 9>/run/dartscorator-vision-watchdog.lock
flock -n 9 || exit 0

# The updater may be replacing the image or container right now.
if systemctl is-active --quiet dartscorator-update.service; then exit 0; fi

container="$(docker compose ps -a -q vision 2>/dev/null || true)"
if [ -z "$container" ]; then
  echo "Vision container is missing; starting it"
  docker compose up -d --no-build vision
  exit 0
fi

state="$(docker inspect --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$container")"
case "$state" in
  'running healthy'|'running starting') exit 0 ;;
  running*)
    echo "Vision container is unhealthy ($state); restarting it"
    docker compose restart vision
    ;;
  *)
    echo "Vision container is stopped ($state); starting it"
    docker compose up -d --no-build vision
    ;;
esac
