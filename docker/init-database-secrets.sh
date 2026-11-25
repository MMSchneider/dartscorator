#!/bin/sh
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
