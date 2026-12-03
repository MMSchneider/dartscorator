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

# Updates Dart Scorator on the Pi: backs up the database, pulls the latest code, rebuilds and restarts.
#   bash scripts/pi/update-pi.sh [--no-backup]
#   dartscorator-update [--no-backup]        (same thing, installed by setup-updates.sh)
# Also runs as root (started from the settings page): git then runs as the owner of the checkout.
set -euo pipefail

BACKUP=1
[ "${1:-}" = "--no-backup" ] && BACKUP=0

cd "$(cd "$(dirname "$(readlink -f "$0")")/../.." && pwd)"
OWNER="$(stat -c %U .)"
HOME_DIR="$(getent passwd "$OWNER" | cut -d: -f6)"
if [ "$(id -u)" -eq 0 ]; then
  AS_OWNER=(runuser -u "$OWNER" -- env HOME="$HOME_DIR")
else
  AS_OWNER=()
fi
if docker info >/dev/null 2>&1; then DOCKER=(docker); else DOCKER=(sudo docker); fi
# shellcheck source=scripts/pi/compose-lifecycle.sh
. scripts/pi/compose-lifecycle.sh

if [ "$BACKUP" -eq 1 ]; then
  running_services="$("${DOCKER[@]}" compose ps --status running --services)"
  case "$(pi_active_database_mode "$running_services" "${DOCKER[@]}")" in
    fresh|imported)
      pi_backup_sqlite "${DOCKER[@]}"
      ;;
    legacy)
      if grep -qx db <<<"$running_services"; then
        mkdir -p "$HOME_DIR/dartscorator-backups"
        file="$HOME_DIR/dartscorator-backups/backup-$(date +%F-%H%M).sql"
        echo "==> Backing up the database to $file"
        "${DOCKER[@]}" compose exec -T db sh -c 'mariadb-dump --single-transaction --routines --triggers -udart -p"$MARIADB_PASSWORD" darts' > "$file"
        if [ "$(id -u)" -eq 0 ]; then chown -R "$OWNER": "$HOME_DIR/dartscorator-backups"; fi
      fi
      ;;
    *) echo "Could not identify the active Dart Scorator database." >&2; exit 1 ;;
  esac
fi

if [ -n "${DARTSCORATOR_TARGET_BRANCH:-}" ]; then
  echo "==> Switching to update channel ${DARTSCORATOR_TARGET_BRANCH}"
  "${AS_OWNER[@]}" git fetch --quiet origin "$DARTSCORATOR_TARGET_BRANCH"
  if "${AS_OWNER[@]}" git show-ref --verify --quiet "refs/heads/$DARTSCORATOR_TARGET_BRANCH"; then
    "${AS_OWNER[@]}" git switch "$DARTSCORATOR_TARGET_BRANCH"
  else
    "${AS_OWNER[@]}" git switch --track -c "$DARTSCORATOR_TARGET_BRANCH" "origin/$DARTSCORATOR_TARGET_BRANCH"
  fi
  "${AS_OWNER[@]}" git merge --ff-only "origin/$DARTSCORATOR_TARGET_BRANCH"
elif [ -n "${DARTSCORATOR_TARGET_REF:-}" ]; then
  echo "==> Selecting release ${DARTSCORATOR_TARGET_REF}"
  "${AS_OWNER[@]}" git fetch --quiet --tags origin
  "${AS_OWNER[@]}" git switch --detach "$DARTSCORATOR_TARGET_REF"
else
  echo "==> Pulling the latest code"
  branch="$("${AS_OWNER[@]}" git symbolic-ref --short -q HEAD || true)"
  if [ -z "$branch" ]; then
    echo "The checkout is pinned to a release. Select another release from Settings before updating." >&2
    exit 1
  fi
  "${AS_OWNER[@]}" git pull --ff-only
fi

# Shared folders for the display settings and the update buttons (mounted into the web container)
bash scripts/pi/setup-kiosk.sh --prepare --user "$OWNER"
bash scripts/pi/setup-updates.sh --prepare --user "$OWNER"

echo "==> Rebuilding images"
bash scripts/pi/build-images.sh "${DOCKER[@]}"
echo "==> Restarting with the rebuilt images"
pi_start_compose "${DOCKER[@]}"
"${DOCKER[@]}" image prune -f >/dev/null

# The app stores its state in data/ (live state, keypad keys, the secret for the tournament admin tokens): make sure the web server may write there
echo "==> Checking the data folder"
"${DOCKER[@]}" compose exec -T web sh -c 'su -s /bin/sh www-data -c "test -w /var/www/html/data" || { chown www-data:www-data /var/www/html/data && echo "Fixed the permissions of the data folder"; }; [ ! -e /var/www/html/data/tournament_secret ] || chown www-data:www-data /var/www/html/data/tournament_secret' \
  || echo "The data folder could not be checked (continuing)."

echo "==> Updating the update tooling"
bash scripts/pi/setup-updates.sh --user "$OWNER"

# 1 GB RAM is tight: make sure there is swap (does nothing when there is enough)
echo "==> Checking swap"
bash scripts/pi/setup-swap.sh || echo "Swap could not be set up (continuing)."

# Refresh the kiosk only on installations using it.
if systemctl is-enabled --quiet dartscorator-kiosk.service 2>/dev/null ||
   systemctl is-active --quiet dartscorator-kiosk.service 2>/dev/null; then
  echo "==> Updating the kiosk"
  bash scripts/pi/setup-kiosk.sh --user "$OWNER"
elif command -v python3 >/dev/null 2>&1; then
  "${AS_OWNER[@]}" python3 scripts/pi/desktop-launcher.py --install
fi
"${DOCKER[@]}" compose ps
