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

if [[ "${1:-}" == --help || "${1:-}" == -h ]]; then
  echo 'Usage: bash uninstall.sh'
  echo 'Removes the Linux or Raspberry Pi installation and keeps its data for reinstallation.'
  exit 0
fi
if [ "$#" -ne 0 ]; then
  echo 'Usage: bash uninstall.sh' >&2
  exit 1
fi
if [ "$(id -u)" -eq 0 ]; then
  echo 'Run as the installation user. The uninstaller uses sudo where needed.' >&2
  exit 1
fi

cd "$(cd "$(dirname "$0")/../.." && pwd)"
if [ ! -f .env ] || ! grep -Eq '^COMPOSE_FILE=docker-compose\.pi\.yml(:|$)' .env; then
  echo 'Run this from the checkout used by the Linux installer. Its installation settings were not found.' >&2
  exit 1
fi

if systemctl is-active --quiet dartscorator-update.service dartscorator-os-update.service; then
  echo 'An update is running. Wait for it to finish before uninstalling Dart Scorator.' >&2
  exit 1
fi

sudo -v
if docker info >/dev/null 2>&1; then DOCKER=(docker); else DOCKER=(sudo docker); fi
bash scripts/pi/setup-updates.sh --uninstall
bash scripts/pi/setup-kiosk.sh --uninstall
if command -v python3 >/dev/null 2>&1; then
  python3 scripts/pi/desktop-launcher.py --remove
fi
"${DOCKER[@]}" compose --project-name dartscorator-pi --env-file .env -f docker-compose.pi.yml down --remove-orphans
echo 'Dart Scorator removed. Docker volumes, credentials, and installation files were kept for reinstallation.'
