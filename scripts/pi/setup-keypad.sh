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

# Compatibility/helper command for the Dartkeypad bridge. New installations
# start the bridge automatically and select the port in Settings > Keypad.
#
#   bash scripts/pi/setup-keypad.sh [--device /dev/serial/by-id/usb-XXXX] [--off]
#
#   --device PATH   preselect a device from the command line
#   --off           stop the bridge until the next `docker compose up`
set -euo pipefail

DEVICE=""
OFF=0
while [ $# -gt 0 ]; do
  case "$1" in
    --device) DEVICE="${2:?--device needs a value}"; shift ;;
    --off) OFF=1 ;;
    -h|--help) sed -n '2,9p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
  shift
done

cd "$(cd "$(dirname "$(readlink -f "$0")")/../.." && pwd)"
[ -f .env ] || { echo "No .env here: run the installer first." >&2; exit 1; }
if docker info >/dev/null 2>&1; then DOCKER=(docker); else DOCKER=(sudo docker); fi

if [ "$OFF" -eq 1 ]; then
  "${DOCKER[@]}" compose stop keyserver
  echo "Keypad bridge stopped. It starts again with the app or the command without --off."
  exit 0
fi

"${DOCKER[@]}" compose up -d --build keyserver

if [ -n "$DEVICE" ]; then
  [ -e "$DEVICE" ] || { echo "Serial device not found: $DEVICE" >&2; exit 1; }
  case "$DEVICE" in
    /dev/*) CONTAINER_DEVICE="/host/dev/${DEVICE#/dev/}" ;;
    *) echo "Use a device below /dev (prefer /dev/serial/by-id/...)." >&2; exit 1 ;;
  esac
  "${DOCKER[@]}" compose exec -T keyserver node -e \
    'require("fs").writeFileSync("/app/data/keypad.json", JSON.stringify({port: process.argv[1]}, null, 2) + "\n")' \
    "$CONTAINER_DEVICE"
  "${DOCKER[@]}" compose restart keyserver
fi

"${DOCKER[@]}" compose logs --tail 12 keyserver || true
echo "Done. Open Settings > Keypad to select the port and test the buttons."
