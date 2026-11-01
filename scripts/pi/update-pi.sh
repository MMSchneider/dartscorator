#!/usr/bin/env bash
# Updates Dart Scorator on the Pi: backs up the database, pulls the latest code, rebuilds and restarts.
#   bash scripts/pi/update-pi.sh [--no-backup]
set -euo pipefail

BACKUP=1
[ "${1:-}" = "--no-backup" ] && BACKUP=0

cd "$(cd "$(dirname "$0")/../.." && pwd)"
if docker info >/dev/null 2>&1; then DOCKER=(docker); else DOCKER=(sudo docker); fi

if [ "$BACKUP" -eq 1 ] && "${DOCKER[@]}" compose ps --status running --services 2>/dev/null | grep -qx db; then
  mkdir -p "$HOME/dartscorator-backups"
  file="$HOME/dartscorator-backups/backup-$(date +%F-%H%M).sql"
  echo "==> Backing up the database to $file"
  "${DOCKER[@]}" compose exec -T db sh -c 'mariadb-dump --single-transaction --routines --triggers -udart -p"$MARIADB_PASSWORD" darts' > "$file"
fi

echo "==> Pulling the latest code"
git pull --ff-only

echo "==> Rebuilding and restarting"
"${DOCKER[@]}" compose up -d --build
"${DOCKER[@]}" image prune -f >/dev/null
"${DOCKER[@]}" compose ps
