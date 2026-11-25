#!/usr/bin/env bash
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
