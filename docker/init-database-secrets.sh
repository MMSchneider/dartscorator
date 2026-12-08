#!/bin/sh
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

set -eu

app_secret=/app-secret/password
root_secret=/root-secret/password
if [ -d /dbdata/mysql ] && { [ ! -s "$app_secret" ] || [ ! -s "$root_secret" ]; }; then
    echo 'Database credentials are missing. Restore the credential volumes for this database.' >&2
    exit 1
fi

create_secret() (
    target="$1"
    owner="$2"
    [ ! -s "$target" ] || exit 0
    umask 077
    tmp="$(mktemp "$target.XXXXXX")"
    trap 'rm -f "$tmp"' EXIT
    od -An -N32 -tx1 /dev/urandom | tr -d '[:space:]' >"$tmp"
    [ "$(wc -c <"$tmp")" -eq 64 ]
    chown "$owner" "$tmp"
    chmod 400 "$tmp"
    ln "$tmp" "$target"
)

create_secret "$app_secret" www-data:www-data
create_secret "$root_secret" root:root
