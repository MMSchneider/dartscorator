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

# Build one Compose service at a time and retry temporary DNS failures.
set -euo pipefail

docker_command=("$@")
if [ "${#docker_command[@]}" -eq 0 ]; then docker_command=(docker); fi
# shellcheck source=scripts/pi/compose-lifecycle.sh
. "$(dirname "$0")/compose-lifecycle.sh"
services=()
compose_files="$(pi_compose_files "${docker_command[@]}")"
if pi_has_sqlite_listener "$compose_files"; then
  # Keep the existing rollback images and skip building the inactive database service.
  services=(web vision keyserver)
fi

build_log="$(mktemp)"
trap 'rm -f "$build_log"' EXIT
for attempt in 1 2 3; do
  if "${docker_command[@]}" compose --parallel 1 --progress plain build "${services[@]}" 2>&1 | tee "$build_log"; then
    exit 0
  fi
  if [ "$attempt" -eq 3 ] ||
      ! grep -Eiq 'could not resolve|temporary failure (in name resolution|resolving)|lookup .* (i/o timeout|server misbehaving)' "$build_log"; then
    exit 1
  fi
  delay=$((attempt * 5))
  echo "DNS lookup failed during the Docker build. Retrying in ${delay}s."
  sleep "$delay"
done
