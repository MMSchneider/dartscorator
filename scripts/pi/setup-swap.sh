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

# Makes sure the Pi has enough swap. 1 GB of RAM is tight for Chromium + database + web server together, and
# without swap the browser tab dies with "Aw, Snap!" when memory runs out. Safe to re-run.
#
#   bash scripts/pi/setup-swap.sh [MB|auto]      (default auto: by RAM, 1 GB -> 1024, 2 GB -> 512, 4 GB and more -> none)
set -euo pipefail

MB="${1:-auto}"
if [ "$MB" = auto ]; then
  # By installed RAM: a 1 GB Pi 3 needs 1 GB swap, 2 GB boards a little, 4 GB and more none
  ram="$(awk '/^MemTotal:/ {print int($2/1024)}' /proc/meminfo)"
  if [ "$ram" -lt 1500 ]; then MB=1024; elif [ "$ram" -lt 3500 ]; then MB=512; else MB=0; fi
  echo "Swap: ${ram} MB RAM -> ${MB} MB swap wanted"
fi
[[ "$MB" =~ ^[0-9]+$ ]] || { echo "Usage: setup-swap.sh [MB|auto]" >&2; exit 1; }
SUDO=""
[ "$(id -u)" -ne 0 ] && SUDO=sudo
[ "$MB" -gt 0 ] || exit 0

if [ -f /etc/dphys-swapfile ]; then
  current="$(sed -n 's/^CONF_SWAPSIZE=//p' /etc/dphys-swapfile | tail -n 1)"
  if [ "$current" != "$MB" ]; then
    echo "Setting swap to ${MB} MB (dphys-swapfile)"
    $SUDO sed -i "s/^#\?CONF_SWAPSIZE=.*/CONF_SWAPSIZE=${MB}/; s/^#\?CONF_MAXSWAP=.*/CONF_MAXSWAP=${MB}/" /etc/dphys-swapfile
    $SUDO systemctl restart dphys-swapfile || true
  fi
  exit 0
fi

# No dphys-swapfile (newer Raspberry Pi OS): keep what exists if it is already enough, else add a swap file
have="$(awk '/^SwapTotal:/ {print int($2/1024)}' /proc/meminfo)"
if [ "$have" -ge $((MB / 2)) ]; then
  echo "Swap: ${have} MB is available, nothing to do."
  exit 0
fi

FILE=/var/swap.dartscorator
echo "Creating a ${MB} MB swap file ($FILE), ${have} MB swap were available"
if [ -f "$FILE" ]; then $SUDO swapoff "$FILE" 2>/dev/null || true; $SUDO rm -f "$FILE"; fi
$SUDO fallocate -l "${MB}M" "$FILE" 2>/dev/null || $SUDO dd if=/dev/zero of="$FILE" bs=1M count="$MB" status=none
$SUDO chmod 600 "$FILE"
$SUDO mkswap "$FILE" >/dev/null
$SUDO swapon "$FILE"
if ! grep -q "^$FILE " /etc/fstab; then
  echo "$FILE none swap sw 0 0" | $SUDO tee -a /etc/fstab >/dev/null
fi
# Prefer RAM, use swap only under pressure (gentle on the SD card)
echo 'vm.swappiness=20' | $SUDO tee /etc/sysctl.d/99-dartscorator.conf >/dev/null
$SUDO sysctl -q -p /etc/sysctl.d/99-dartscorator.conf || true
echo "Swap is now $(awk '/^SwapTotal:/ {print int($2/1024)}' /proc/meminfo) MB."
