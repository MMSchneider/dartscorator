#!/usr/bin/env bash
# Makes sure the Pi has enough swap. 1 GB of RAM is tight for Chromium + database + web server together, and
# without swap the browser tab dies with "Aw, Snap!" when memory runs out. Safe to re-run.
#
#   bash scripts/pi/setup-swap.sh [MB]      (default 1024)
set -euo pipefail

MB="${1:-1024}"
[[ "$MB" =~ ^[0-9]+$ ]] || { echo "Usage: setup-swap.sh [MB]" >&2; exit 1; }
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
