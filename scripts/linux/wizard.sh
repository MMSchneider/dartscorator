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

# shellcheck shell=bash

if [[ ! -t 0 || ! -t 1 ]]; then WIZARD=0; fi
current_hostname="$(hostname)"
printf '\n%sDart Scorator setup%s\n  %s (%s)\n\n' "$heading" "$reset" "$DARTSCORATOR_DISTRO_NAME" "$DARTSCORATOR_ARCH"

option() {
  local selected="$1" label="$2" default="$3" answer="$3"
  if [[ "$selected" != auto ]]; then printf '%s\n' "$selected"; return; fi
  if [[ "$WIZARD" == 1 ]]; then answer="$(ask_yes_no "$label" "$default")" || return 1; fi
  if [[ "$answer" == yes ]]; then printf '1\n'; else printf '0\n'; fi
}

if [[ "$HOST_OPTION_SET" == 0 ]]; then
  HOST_ARGS=(--keep)
  if [[ "$WIZARD" == 1 ]]; then
    printf '  The hostname sets the .local address for this computer.\n'
    name="$(ask 'Computer hostname' "$current_hostname")"
    if [[ "$name" != "$current_hostname" ]]; then HOST_ARGS=(--name "$name"); fi
  fi
fi
while [[ "${HOST_ARGS[0]}" == --name && "${HOST_ARGS[1]}" != "$current_hostname" ]]; do
  if [[ "${HOST_ARGS[1]}" =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]]; then break; fi
  printf '  %sUse lowercase letters, digits, and hyphens for the hostname.%s\n' "$warning" "$reset" >&2
  if [[ "$WIZARD" == 0 || "$HOST_OPTION_SET" == 1 ]]; then exit 1; fi
  HOST_ARGS[1]="$(ask 'Computer hostname' "$current_hostname")"
done
if [[ "${HOST_ARGS[0]}" == --name && "${HOST_ARGS[1]}" == "$current_hostname" ]]; then HOST_ARGS=(--keep); fi

pi_default=no
if [[ "$DARTSCORATOR_IS_PI" == 1 ]]; then pi_default=yes; fi
KIOSK="$(option "$KIOSK" 'Start a full-screen kiosk at boot (takes over the local display)' "$pi_default")"
REPLACE_HOST_SERVICES="$(option "$REPLACE_HOST_SERVICES" 'Stop existing Apache, MySQL, and MariaDB services' "$pi_default")"
BUILD="$(option "$BUILD" 'Build Docker images (choose no if they are already loaded)' yes)"
if [[ "$BUILD" == 1 ]]; then
  WITH_AI_MODELS="$(option "$WITH_AI_MODELS" 'Install optional Vision AI runtime and camera models' no)"
elif [[ "$WITH_AI_MODELS" == 1 ]]; then
  echo 'Vision AI models require building the Docker images.' >&2
  exit 1
else
  WITH_AI_MODELS=0
fi
if [[ "$WIZARD" == 1 && "$SWAP_MB" == auto ]]; then
  while :; do
    SWAP_MB="$(ask 'Swap size in MB (auto, or 0 to keep current swap)' auto)"
    if [[ "$SWAP_MB" == auto || "$SWAP_MB" =~ ^[0-9]+$ ]]; then break; fi
    printf '  Enter auto or a nonnegative number of MB.\n' >&2
  done
fi
if [[ "$SWAP_MB" != auto && ! "$SWAP_MB" =~ ^[0-9]+$ ]]; then
  echo 'Swap size must be auto or a nonnegative number of MB.' >&2
  exit 1
fi

configured_port() {
  local value=""
  if [[ -f .env ]]; then value="$(sed -n "s/^$1=//p" .env | tail -n 1)"; fi
  printf '%s\n' "${value:-$2}"
}

valid_port() { [[ "$1" =~ ^[0-9]{1,5}$ ]] && (( 10#$1 >= 1 && 10#$1 <= 65535 )); }
port_in_use() {
  local hex
  hex="$(printf '%04X' "$1")"
  awk -v suffix=":$hex" '$4 == "0A" && substr($2, length($2) - 4) == suffix { found=1 } END { exit !found }' \
    /proc/net/tcp /proc/net/tcp6 2>/dev/null
}
port_owned_by_stack() {
  local mapping
  [[ -f .env ]] && command -v docker >/dev/null || return 1
  mapping="$(docker compose port "$1" "$2" 2>/dev/null || sudo -n docker compose port "$1" "$2" 2>/dev/null || true)"
  [[ "$mapping" == *":$3" ]]
}

reserved_ports=""
port_available() {
  [[ " $reserved_ports " != *" $1 "* ]] &&
    { ! port_in_use "$1" || port_owned_by_stack "$2" "$3" "$1"; }
}
choose_port() {
  local label="$1" default="$2" supplied="$3" service="${4:-}" target="${5:-}"
  local chosen="${supplied:-$default}" suggested
  if [[ "$WIZARD" == 1 && -z "$supplied" ]]; then chosen="$(ask "$label" "$chosen")" || return 1; fi
  while :; do
    case "$chosen" in off|none|0) if [[ "$service" == db ]]; then echo off; return; fi ;; esac
    if valid_port "$chosen"; then
      chosen=$((10#$chosen))
      if [[ -z "$service" ]] || port_available "$chosen" "$service" "$target"; then echo "$chosen"; return; fi
      printf '  %sTCP port %s is already in use.%s\n' "$warning" "$chosen" "$reset" >&2
      suggested=$((chosen + 1))
      while (( suggested <= 65535 )) && ! port_available "$suggested" "$service" "$target"; do (( suggested += 1 )); done
      if (( suggested > 65535 )); then echo 'No higher port is free. Choose another port.' >&2; return 1; fi
      if [[ "$WIZARD" == 0 ]]; then echo "$suggested"; return; fi
    else
      printf '  %sEnter a port from 1 to 65535%s.%s\n' "$warning" "$([[ "$service" != db ]] || printf ' or off')" "$reset" >&2
      if [[ "$WIZARD" == 0 || -n "$supplied" ]]; then return 1; fi
      suggested="$default"
    fi
    chosen="$(ask "$label" "$suggested")" || return 1
  done
}

web_port="$(choose_port 'Web app port' "$(configured_port WEB_PORT 80)" "$WEB_PORT_ARG" web 80)"
reserved_ports="$web_port"
keyserver_port="$(choose_port 'Hardware keypad port' "$(configured_port KEYSERVER_PORT 8080)" "$KEYSERVER_PORT_ARG" keyserver 8080)"
reserved_ports+=" $keyserver_port"
vision_port="$(choose_port 'Vision camera service port' "$(configured_port VISION_PORT 8001)" "$VISION_PORT_ARG" vision 8001)"
reserved_ports+=" $vision_port"
db_port="$(choose_port 'MariaDB port (local access only, or off)' "$(configured_port DB_HOST_PORT off)" "$DB_PORT_ARG" db 3306)"
smtp_port="$(choose_port 'Outbound mail server port' "$(configured_port SMTP_PORT 587)" "$SMTP_PORT_ARG")"

if [[ "$VERBOSE" == auto ]]; then
  VERBOSE=no
  if [[ "$WIZARD" == 1 ]]; then VERBOSE="$(ask_yes_no 'Show detailed command output' no)"; fi
fi
label_choice() { if [[ "$1" == 1 ]]; then printf yes; else printf no; fi; }
printf '\n%sReview setup%s\n' "$heading" "$reset"
printf '  Hostname: %s\n  Kiosk: %s\n  Stop existing host services: %s\n  Build images: %s\n  Vision AI models: %s\n  Swap (MB): %s\n' \
  "${HOST_ARGS[1]:-$current_hostname (keep)}" "$(label_choice "$KIOSK")" "$(label_choice "$REPLACE_HOST_SERVICES")" \
  "$(label_choice "$BUILD")" "$(label_choice "$WITH_AI_MODELS")" "$SWAP_MB"
printf '  Ports: web %s, keypad %s, Vision %s, local database %s, outbound mail %s\n  Verbose output: %s\n' \
  "$web_port" "$keyserver_port" "$vision_port" "$db_port" "$smtp_port" "$VERBOSE"
if [[ "$DRY_RUN" == 1 ]]; then exit 0; fi
if [[ "$WIZARD" == 1 ]]; then
  if [[ "$(ask_yes_no 'Start installation' yes)" != yes ]]; then echo 'Setup cancelled.'; exit 0; fi
fi
if [[ "$db_port" == off ]]; then db_port=""; fi
