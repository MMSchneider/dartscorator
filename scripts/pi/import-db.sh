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

# Imports an SQL backup (dump) into the running database of the Pi. The tables of the dump replace the current ones
# (a full dump drops and recreates them, a data-only dump empties them first).
# A backup of the current database is made first. No password is needed: it is read from the database container.
#
#   bash scripts/pi/import-db.sh backup.sql
#   dartscorator-import-db backup.sql           (same thing, installed by setup-updates.sh)
#
# Also handles dumps that were written by Windows PowerShell (UTF-16 or with a byte order mark).
set -euo pipefail

if [ $# -ne 1 ] || [ ! -f "$1" ]; then
  echo "Usage: dartscorator-import-db <backup.sql>" >&2
  exit 1
fi
FILE="$(readlink -f "$1")"

cd "$(cd "$(dirname "$(readlink -f "$0")")/../.." && pwd)"
if docker info >/dev/null 2>&1; then DOCKER=(docker); else DOCKER=(sudo docker); fi

if ! "${DOCKER[@]}" compose ps --status running --services 2>/dev/null | grep -qx db; then
  echo "The database container is not running. Start the app first: docker compose up -d" >&2
  exit 1
fi

work="$(mktemp)"
trap 'rm -f "$work"' EXIT

# Windows PowerShell writes "dump > file" as UTF-16; the database needs UTF-8 without a byte order mark
case "$(head -c 2 "$FILE" | od -An -tx1 | tr -d ' \n')" in
  fffe) echo "==> Converting the dump from UTF-16 (little endian)"; iconv -f UTF-16LE -t UTF-8 "$FILE" > "$work" ;;
  feff) echo "==> Converting the dump from UTF-16 (big endian)"; iconv -f UTF-16BE -t UTF-8 "$FILE" > "$work" ;;
  *) cp "$FILE" "$work" ;;
esac
sed -i '1s/^\xEF\xBB\xBF//' "$work"

if ! grep -qiE '^(CREATE TABLE|INSERT INTO)' "$work"; then
  echo "This does not look like an SQL dump (no CREATE TABLE / INSERT INTO found)." >&2
  exit 1
fi

# A data-only dump (mysqldump --no-create-info) has just INSERTs: empty the tables it fills first, else the
# rows that are already there make it fail with duplicate keys
if ! grep -qiE '^DROP TABLE' "$work"; then
  tables="$(sed -n 's/^INSERT INTO `\([A-Za-z0-9_]*\)`.*/\1/p' "$work" | sort -u)"
  {
    echo "SET FOREIGN_KEY_CHECKS=0;"
    for table in $tables; do echo "TRUNCATE TABLE \`$table\`;"; done
    echo "SET FOREIGN_KEY_CHECKS=1;"
    cat "$work"
  } > "$work.new" && mv "$work.new" "$work"
  echo "==> Data-only dump: the current rows of these tables are replaced:" $tables
fi

OWNER_HOME="$HOME"
if [ "$(id -u)" -eq 0 ] && [ -n "${SUDO_USER:-}" ]; then OWNER_HOME="$(getent passwd "$SUDO_USER" | cut -d: -f6)"; fi
mkdir -p "$OWNER_HOME/dartscorator-backups"
safety="$OWNER_HOME/dartscorator-backups/before-import-$(date +%F-%H%M).sql"
echo "==> Backing up the current database to $safety"
"${DOCKER[@]}" compose exec -T db sh -c 'mariadb-dump --single-transaction --routines --triggers -udart -p"$MARIADB_PASSWORD" darts' > "$safety"

echo "==> Importing $FILE"
"${DOCKER[@]}" compose exec -T db sh -c 'mariadb -udart -p"$MARIADB_PASSWORD" darts' < "$work"

echo "==> Imported. Rows now in the database:"
"${DOCKER[@]}" compose exec -T db sh -c 'mariadb -N -udart -p"$MARIADB_PASSWORD" darts -e "SELECT \"players\", COUNT(*) FROM players UNION ALL SELECT \"games\", COUNT(*) FROM game_history UNION ALL SELECT \"game results\", COUNT(*) FROM game_player_stats"'
echo "Done. The app picks the data up at once; newer columns are added automatically when they are first needed."
