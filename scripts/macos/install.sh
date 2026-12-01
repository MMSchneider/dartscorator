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

usage() {
  printf '%s\n' 'Usage: bash install.sh [--open | --stop | --uninstall] [--yes] [--verbose | --quiet]' \
    'With no action flag, install using Docker Desktop.' \
    '--yes uses the saved settings or defaults and skips the setup wizard.'
}
action=install
details=auto
wizard=1
while [[ $# -gt 0 ]]; do
  case "$1" in
    --open|--stop|--uninstall)
      if [[ "$action" != install ]]; then usage >&2; exit 1; fi
      action="${1#--}" ;;
    --verbose) details=yes ;;
    --quiet) details=no ;;
    --yes|--non-interactive) wizard=0 ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 1 ;;
  esac
  shift
done
if [[ ! -t 0 || ! -t 1 ]]; then wizard=0; fi
root="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=scripts/install-ui.sh
. "$root/scripts/install-ui.sh"

install_dir="${DARTSCORATOR_MACOS_INSTALL_DIR:-$HOME/Library/Application Support/Dart Scorator}"
env_file="$install_dir/.env"
compose_file="$install_dir/compose.yml"
export DARTSCORATOR_DESKTOP_TAG=macos

if [ "$action" = uninstall ] && [ ! -f "$compose_file" ]; then
  echo 'Dart Scorator is already uninstalled or was never installed.'
  exit 0
fi
if [ "$action" != install ] && { [ ! -f "$compose_file" ] || [ ! -f "$env_file" ]; }; then
  printf '%s\n' 'Run bash install.sh from the Dart Scorator source folder first.' >&2
  exit 1
fi

# Docker Desktop can install its CLI in a user directory that is not yet on PATH.
export PATH="$HOME/.docker/bin:$PATH"
docker_desktop() { docker --context desktop-linux "$@"; }
compose() {
  docker_desktop compose --project-name dartscorator-macos --env-file "$env_file" -f "$compose_file" "$@"
}
if ! command -v docker >/dev/null || ! docker_desktop info >/dev/null 2>&1; then
  printf '%s\n' 'Install and open Docker Desktop for Mac, finish its first-run prompts, then retry.' >&2
  exit 1
fi
if [ "$action" = stop ]; then
  compose stop
  exit 0
fi
if [ "$action" = uninstall ]; then
  compose down --remove-orphans
  rm -f "$compose_file"
  echo 'Dart Scorator removed. Docker volumes and database credentials were kept for reinstallation.'
  exit 0
fi

launch=yes
if [ "$action" = install ]; then
  port=8088
  bind=127.0.0.1
  if [[ -f "$env_file" ]]; then
    port="$(sed -n 's/^WEB_PORT=//p' "$env_file" | tail -n 1)"
    bind="$(sed -n 's/^WEB_BIND=//p' "$env_file" | tail -n 1)"
  fi
  port="${WEB_PORT:-${port:-8088}}"
  bind="${WEB_BIND:-${bind:-127.0.0.1}}"
  if [[ "$wizard" == 1 ]]; then
    printf '\n%sDart Scorator setup for macOS%s\n' "$heading" "$reset"
    while :; do
      port="$(ask 'Web app port' "$port")"
      if [[ "$port" =~ ^[0-9]{1,5}$ ]] && (( 10#$port >= 1024 && 10#$port <= 65535 )); then
        port=$((10#$port)); break
      fi
      echo '  Enter a port from 1024 to 65535.'
    done
    lan=no
    if [[ "$bind" == 0.0.0.0 ]]; then lan=yes; fi
    lan="$(ask_yes_no 'Allow phone keypads and displays on this network' "$lan")"
    bind=127.0.0.1
    if [[ "$lan" == yes ]]; then bind=0.0.0.0; fi
    launch="$(ask_yes_no 'Open the browser when setup finishes' yes)"
    if [[ "$details" == auto ]]; then details="$(ask_yes_no 'Show detailed command output' no)"; fi
  fi
  printf '\n%sReview setup%s\n  Web port: %s\n  Listen on: %s\n  Open browser: %s\n  Verbose output: %s\n' \
    "$heading" "$reset" "$port" "$bind" "$launch" "${details/auto/no}"
  if [[ "$wizard" == 1 && "$(ask_yes_no 'Start installation' yes)" != yes ]]; then
    echo 'Setup cancelled.'; exit 0
  fi
  if [ ! -f "$env_file" ] && docker_desktop volume inspect dartscorator-macos_dbdata >/dev/null 2>&1; then
    printf '%s\n' 'An existing database volume was found. Restore its .env before running setup.' >&2
    exit 1
  fi
  mkdir -p "$install_dir"
  printf 'Full log: %s\n' "$install_dir/install.log"
  start_log "$install_dir/install.log" "${details/auto/no}"
  progress 1/3 'Saving database credentials and network settings'
  bash "$root/scripts/init-db-env.sh" "$env_file"
  (
    umask 077
    next_env="$(mktemp "$env_file.XXXXXX")"
    trap 'rm -f "$next_env"' EXIT
    awk '!/^(WEB_PORT|WEB_BIND)=/' "$env_file" >"$next_env"
    printf 'WEB_PORT=%s\nWEB_BIND=%s\n' "$port" "$bind" >>"$next_env"
    mv "$next_env" "$env_file"
  )
  export WEB_PORT="$port" WEB_BIND="$bind"
  progress 2/3 'Building Docker images. This can take several minutes'
  docker_desktop build --target prod -f "$root/docker/Dockerfile" -t dartscorator-web:macos "$root"
  docker_desktop build -f "$root/docker/db/Dockerfile" -t dartscorator-db:macos "$root"
  cp "$root/scripts/desktop/compose.yml" "$compose_file"
  progress 3/3 'Starting Dart Scorator and waiting for its services'
else
  exec 3>&1
fi

compose up -d --no-build --pull never --wait --wait-timeout 600
port="$(compose port web 80)"
url="http://127.0.0.1:${port##*:}/"
curl --fail --silent --show-error --max-time 10 "${url}php/load_settings.php" >/dev/null
printf 'Dart Scorator is ready at %s\n' "$url" >&3
if [[ "$launch" == yes ]]; then open "$url"; fi
