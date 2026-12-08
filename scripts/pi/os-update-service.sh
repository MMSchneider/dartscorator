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

# Host-side operating-system update service. It is started as root by systemd
# after the settings page writes an action into /var/lib/dartscorator/update.
set -uo pipefail

DIR="${DARTS_UPDATE_DIR:-/var/lib/dartscorator/update}"
REQ="$DIR/os-request"
STATUS="$DIR/os-status.txt"
LOG="$DIR/os-update.log"
LOCK="${DARTS_OS_UPDATE_LOCK:-/run/dartscorator-os-update.lock}"

write_status() {
  local state="$1" message="$2"; shift 2
  {
    printf 'state=%s\n' "$state"
    printf 'message=%s\n' "$(printf '%s' "$message" | tr -d '\r\n' | cut -c1-300)"
    printf 'time=%s\n' "$(date -Iseconds)"
    for line in "$@"; do printf '%s\n' "$line" | tr -d '\r' | cut -c1-300; done
  } > "$STATUS.tmp"
  chmod 644 "$STATUS.tmp"
  mv -f "$STATUS.tmp" "$STATUS"
}

reboot_required() {
  [ -e /var/run/reboot-required ] || [ -e /run/reboot-required ]
}

pending_count() {
  apt list --upgradable 2>/dev/null | awk 'NR > 1 && /upgradable from:/ { count++ } END { print count + 0 }'
}

check_updates() {
  local output count
  write_status checking "Checking operating-system updates..."
  if ! output="$(timeout 180 apt-get update 2>&1)"; then
    write_status error "Could not refresh package lists: ${output//$'\n'/ }"
    return 1
  fi
  count="$(pending_count)"
  if reboot_required; then
    write_status idle "Operating-system updates checked." "available_updates=$count" "reboot_required=1"
  else
    write_status idle "Operating-system updates checked." "available_updates=$count" "reboot_required=0"
  fi
}

install_updates() {
  local output count
  write_status updating "Installing operating-system security updates. Do not switch the machine off."
  if ! output="$(timeout 2h unattended-upgrade 2>&1)"; then
    printf '%s\n' "$output" > "$LOG"
    chmod 644 "$LOG" 2>/dev/null || true
    write_status error "The operating-system update failed; see the log below"
    return 1
  fi
  printf '%s\n' "$output" > "$LOG"
  chmod 644 "$LOG" 2>/dev/null || true
  count="$(pending_count)"
  if reboot_required; then
    write_status idle "Security updates installed. A reboot is required." "available_updates=$count" "reboot_required=1"
  else
    write_status idle "Security updates installed." "available_updates=$count" "reboot_required=0"
  fi
}

reboot_system() {
  write_status rebooting "Rebooting the operating system..."
  systemctl reboot
}

exec 9>"$LOCK"
flock -n 9 || exit 0

action="$(tr -dc 'a-z-' < "$REQ" 2>/dev/null | head -c 30)"
[ -n "$action" ] || exit 0
: > "$REQ"

case "$action" in
  check) check_updates ;;
  install) install_updates ;;
  reboot) reboot_system ;;
  *) write_status error "Unknown operating-system update request '$action'" ;;
esac

exit 0
