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

env_file="${1:-.env}"
template="${2:-}"
if [ -e "$env_file" ] || [ -L "$env_file" ]; then
  printf '%s already exists. Keeping its database credentials.\n' "$env_file"
  exit 0
fi

umask 077
temp_file="$(mktemp "${env_file}.XXXXXX")"
trap 'rm -f -- "$temp_file"' EXIT
random_password() {
  od -An -N32 -tx1 /dev/urandom | tr -d '[:space:]'
}

root_password="$(random_password)"
app_password="$(random_password)"
printf 'DB_ROOT_PASSWORD=%s\nDB_PASSWORD=%s\n' "$root_password" "$app_password" > "$temp_file"
if [ -n "$template" ]; then
  awk '!/^(DB_ROOT_PASSWORD|DB_PASSWORD)=/' "$template" >> "$temp_file"
fi
# Publish all settings at once without overwriting credentials from a concurrent setup.
ln "$temp_file" "$env_file"
printf 'Created %s with random database credentials.\n' "$env_file"
