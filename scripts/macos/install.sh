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

# Install, open, stop or remove the macOS Docker Desktop deployment.
set -euo pipefail

usage() {
  printf '%s\n' 'Usage: bash install.sh [--open | --stop | --uninstall | --update [--branch NAME]] [--yes] [--verbose | --quiet]' \
    'With no action flag, install using Docker Desktop.' \
    '--update downloads the newest commit of a GitHub branch (default: the installed branch, else main),' \
    '  then reinstalls it with the saved settings. Data and credentials are kept.' \
    '--yes uses the saved settings or defaults and skips the setup wizard.'
}
action=install
autostart=0
details=auto
wizard=1
branch_option=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --open|--stop|--uninstall|--update)
      if [[ "$action" != install ]]; then usage >&2; exit 1; fi
      action="${1#--}" ;;
    --branch) branch_option="${2:?--branch needs a name}"; shift ;;
    --autostart)
      if [[ "$action" != install ]]; then usage >&2; exit 1; fi
      action=open
      autostart=1 ;;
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
sqlite_compose_file="$install_dir/compose.sqlite.yml"
desktop_settings="$install_dir/desktop-settings"
. "$(dirname "$0")/desktop.sh"
if [[ $autostart == 1 ]] && ! desktop_flag desktop-autostart; then exit 0; fi
export DARTSCORATOR_DESKTOP_TAG=macos

if [[ -n $branch_option && $action != update ]]; then usage >&2; exit 1; fi

# Record which commit and branch this installation was built from, so --update can look for newer changes.
# The updater passes both explicitly; otherwise a Git checkout or the COMMIT file of a GitHub archive is used.
save_build_info() {
  local commit=${DARTSCORATOR_SOURCE_COMMIT:-} branch=${DARTSCORATOR_SOURCE_BRANCH:-}
  if [[ -z $commit && -e "$root/.git" ]] && command -v git >/dev/null; then
    commit="$(git -C "$root" rev-parse HEAD 2>/dev/null || true)"
    branch="${branch:-$(git -C "$root" symbolic-ref --short -q HEAD 2>/dev/null || true)}"
  fi
  if [[ -z $commit && -f "$root/COMMIT" ]]; then commit="$(tr -d '\r\n' < "$root/COMMIT")"; fi
  if [[ ! $commit =~ ^[0-9a-f]{40}$ ]]; then rm -f "$install_dir/build-info.txt"; return 0; fi
  {
    printf 'commit=%s\n' "$commit"
    if [[ $branch =~ ^[0-9A-Za-z][0-9A-Za-z._/-]{0,99}$ ]]; then printf 'branch=%s\n' "$branch"; fi
  } >"$install_dir/build-info.txt"
}

# Download the newest commit of a GitHub branch and rerun its installer. Saved settings and data are kept.
update_from_github() {
  local repository=MMSchneider/dartscorator info="$install_dir/build-info.txt" saved_commit="" saved_branch="" name commit
  if [[ -f "$info" ]]; then
    saved_commit="$(sed -n 's/^commit=//p' "$info" | head -n 1)"
    saved_branch="$(sed -n 's/^branch=//p' "$info" | head -n 1)"
  fi
  name="${branch_option:-${saved_branch:-main}}"
  if [[ ! $name =~ ^[0-9A-Za-z][0-9A-Za-z._/-]{0,99}$ || $name == *..* || $name == *//* || $name == */ || $name == *.lock ]]; then
    echo "Invalid branch name '$name'." >&2; exit 1
  fi
  if [[ ! -f "$compose_file" ]]; then echo 'Run bash install.sh from the Dart Scorator source folder first.' >&2; exit 1; fi
  echo "Checking GitHub for the newest changes on $name"
  commit="$(curl --fail --silent --show-error --max-time 30 -H 'Accept: application/vnd.github+json' \
    "https://api.github.com/repos/$repository/git/ref/heads/$name" |
    sed -n 's/.*"sha": *"\([0-9a-f]\{40\}\)".*/\1/p' | head -n 1)"
  if [[ ! $commit =~ ^[0-9a-f]{40}$ ]]; then echo 'GitHub returned an unexpected commit id.' >&2; exit 1; fi
  if [[ "$saved_commit" == "$commit" && "$saved_branch" == "$name" ]]; then
    echo "Dart Scorator is already up to date (${commit:0:7} on $name)."; return 0
  fi
  # Global on purpose: the EXIT trap runs after this function's locals are gone.
  work="$(mktemp -d)"
  trap 'rm -rf "$work"' EXIT
  mkdir "$work/source"
  echo "Downloading ${commit:0:7} from $name"
  curl --fail --silent --show-error --location --max-time 600 "https://codeload.github.com/$repository/tar.gz/$commit" -o "$work/source.tar.gz"
  tar -xzf "$work/source.tar.gz" --strip-components=1 -C "$work/source"
  if [[ ! -f "$work/source/scripts/macos/install.sh" ]]; then
    echo "$name has no macOS installer, so it cannot be installed here." >&2; exit 1
  fi
  DARTSCORATOR_SOURCE_COMMIT="$commit" DARTSCORATOR_SOURCE_BRANCH="$name" bash "$work/source/install.sh" --yes
}
if [ "$action" = update ]; then
  update_from_github
  exit 0
fi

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
compose() (
  # Use the saved database selection when reopening or upgrading an installation.
  unset DARTSCORATOR_SQLITE_MODE DARTSCORATOR_SQLITE_FILE DARTSCORATOR_SQLITE_WEB_IMAGE
  local files=(-f "$compose_file")
  if [[ -f "$sqlite_compose_file" ]]; then files+=(-f "$sqlite_compose_file"); fi
  docker_desktop compose --project-name dartscorator-macos --env-file "$env_file" "${files[@]}" "$@"
)
if [[ $action == open ]] && command -v docker >/dev/null && ! docker_desktop info >/dev/null 2>&1; then
  if open -g -a Docker; then
    for ((attempt=0; attempt<60; attempt++)); do
      if docker_desktop info >/dev/null 2>&1; then break; fi
      sleep 2
    done
  fi
fi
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
  configure_macos_desktop remove
  rm -f "$compose_file" "$sqlite_compose_file"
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
  fresh_install=0
  if [ ! -f "$env_file" ]; then
    if docker_desktop volume inspect dartscorator-macos_dbdata >/dev/null 2>&1 ||
       docker_desktop volume inspect dartscorator-macos_core-data >/dev/null 2>&1; then
      printf '%s\n' 'An existing database volume was found. Restore its .env before running setup.' >&2
      exit 1
    fi
    fresh_install=1
  fi
  mkdir -p "$install_dir"
  printf 'Full log: %s\n' "$install_dir/install.log"
  start_log "$install_dir/install.log" "${details/auto/no}"
  progress 1/3 'Saving database credentials and network settings'
  bash "$root/scripts/init-db-env.sh" "$env_file"
  if [ "$fresh_install" -eq 1 ]; then
    sqlite_mode="${DARTSCORATOR_SQLITE_MODE:-fresh}"
  else
    sqlite_mode="$(unset DARTSCORATOR_SQLITE_MODE
      docker_desktop compose --env-file "$env_file" -f "$root/scripts/desktop/compose.yml" config --environment |
        sed -n 's/^DARTSCORATOR_SQLITE_MODE=//p')"
    sqlite_mode="${sqlite_mode:-legacy}"
  fi
  case "$sqlite_mode" in
    fresh|imported|legacy) ;;
    *) echo 'DARTSCORATOR_SQLITE_MODE must be legacy, fresh or imported.' >&2; exit 1 ;;
  esac
  (
    umask 077
    next_env="$(mktemp "$env_file.XXXXXX")"
    trap 'rm -f "$next_env"' EXIT
    awk '!/^(WEB_PORT|WEB_BIND|DARTSCORATOR_SQLITE_MODE|DARTSCORATOR_SQLITE_WEB_IMAGE)=/' "$env_file" >"$next_env"
    printf 'WEB_PORT=%s\nWEB_BIND=%s\n' "$port" "$bind" >>"$next_env"
    if [[ "$sqlite_mode" != legacy ]]; then
      printf 'DARTSCORATOR_SQLITE_MODE=%s\nDARTSCORATOR_SQLITE_WEB_IMAGE=dartscorator-web:macos-sqlite\n' "$sqlite_mode" >>"$next_env"
      if [[ "$fresh_install" == 1 && -n "${DARTSCORATOR_SQLITE_FILE:-}" ]]; then
        printf 'DARTSCORATOR_SQLITE_FILE=%s\n' "$DARTSCORATOR_SQLITE_FILE" >>"$next_env"
      fi
    fi
    mv "$next_env" "$env_file"
  )
  export WEB_PORT="$port" WEB_BIND="$bind"
  progress 2/3 'Building Docker images. This can take several minutes'
  if [[ "$sqlite_mode" != legacy ]]; then
    docker_desktop build --target sqlite -f "$root/docker/Dockerfile" -t dartscorator-web:macos-sqlite "$root"
    cp "$root/docker-compose.sqlite.yml" "$sqlite_compose_file"
  else
    docker_desktop build --target prod -f "$root/docker/Dockerfile" -t dartscorator-web:macos "$root"
    docker_desktop build -f "$root/docker/db/Dockerfile" -t dartscorator-db:macos "$root"
    rm -f "$sqlite_compose_file"
  fi
  cp "$root/scripts/desktop/compose.yml" "$compose_file"
  save_build_info
  prepare_desktop_flags
  progress 3/3 'Starting Dart Scorator and waiting for its services'
else
  exec 3>&1
fi

if [[ -f "$sqlite_compose_file" ]]; then
  compose up -d --no-build --pull never --wait --wait-timeout 600 web
  compose stop backup db
else
  compose up -d --no-build --pull never --wait --wait-timeout 600
fi
port="$(compose port web 80)"
url="http://127.0.0.1:${port##*:}/"
# A newly installed image must answer on the published core route. Open also supports older images.
health="$(curl --silent --show-error --max-time 10 --write-out $'\n%{http_code}' "${url}api/health")"
status="${health##*$'\n'}"
if [[ "$status" == 404 && "$action" == open ]]; then
  curl --fail --silent --show-error --max-time 10 "${url}php/load_settings.php" >/dev/null
elif [[ "$status" != 200 || "$health" != *'"service":"dartscorator-core"'* || "$health" != *'"status":"ok"'* ]]; then
  echo 'Dart Scorator did not report a healthy core on the published port.' >&2
  exit 1
fi
printf 'Dart Scorator is ready at %s\n' "$url" >&3
if [[ "$action" == install ]]; then configure_macos_desktop install; fi
if [[ "$launch" == yes ]]; then open_macos_browser "$url"; fi
