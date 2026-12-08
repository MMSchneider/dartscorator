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

# Sets the hostname of this Pi and makes sure mDNS (Avahi) is installed and running, so the Pi is
# reachable as <hostname>.local. Refuses a name that another device on the network already answers to.
#
#   bash scripts/pi/set-hostname.sh                 ask for a name (default: current hostname)
#   bash scripts/pi/set-hostname.sh --name darts2   set a name without asking
#   bash scripts/pi/set-hostname.sh --keep          keep the hostname, only ensure mDNS works
#   --force                                         accept a name even if the network already uses it
#   --ipv4-mdns                                     advertise the hostname over IPv4 mDNS only
set -euo pipefail

NAME=""; KEEP=0; FORCE=0; IPV4_MDNS=0
while [ $# -gt 0 ]; do
  case "$1" in
    --name) NAME="${2:?--name needs a value}"; shift ;;
    --keep) KEEP=1 ;;
    --force) FORCE=1 ;;
    --ipv4-mdns) IPV4_MDNS=1 ;;
    -h|--help) sed -n '2,9p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
  shift
done

if [ "$(id -u)" -eq 0 ]; then
  echo "Run as a normal user (it uses sudo where needed), not as root." >&2
  exit 1
fi

log() { printf '\n==> %s\n' "$*"; }
valid() { [[ "$1" =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]]; }
current="$(hostname)"

log "Installing mDNS (avahi-daemon)"
sudo apt-get update -qq
sudo env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq avahi-daemon avahi-utils libnss-mdns
sudo systemctl enable --now avahi-daemon

# Prints the IPv4 address another host answers with for <name>.local, nothing if the name is free
mdns_lookup() { timeout 6 avahi-resolve -4 -n "$1.local" 2>/dev/null | awk '{print $2}' | head -n 1 || true; }
# True if the address belongs to this Pi
is_mine() { for ip in $(hostname -I); do [ "$ip" = "$1" ] && return 0; done; return 1; }

# 0 = free or ours, 1 = used by another device
name_free() {
  local ip; ip="$(mdns_lookup "$1")"
  [ -z "$ip" ] || is_mine "$ip"
}

if [ "$KEEP" -eq 1 ]; then
  NAME="$current"
elif [ -z "$NAME" ]; then
    if [ ! -t 0 ]; then
    NAME="$current"
  else
    while :; do
      read -r -p "Hostname for this computer [$current]: " NAME
      NAME="${NAME:-$current}"
      if [ "$NAME" = "$current" ]; then break; fi
      valid "$NAME" || { echo "Use lowercase letters, digits and '-' only (e.g. dartscorator-test)."; continue; }
      if name_free "$NAME" || [ "$FORCE" -eq 1 ]; then break; fi
      echo "'$NAME.local' is already used by another device ($(mdns_lookup "$NAME")). Choose a different name."
    done
  fi
fi

if [ "$NAME" != "$current" ]; then
  valid "$NAME" || { echo "Invalid hostname '$NAME': use lowercase letters, digits and '-'." >&2; exit 1; }
  if ! name_free "$NAME" && [ "$FORCE" -ne 1 ]; then
    echo "'$NAME.local' is already used by another device ($(mdns_lookup "$NAME")). Pick another name with --name, or use --force." >&2
    exit 2
  fi
  log "Renaming '$current' -> '$NAME'"
  sudo hostnamectl set-hostname "$NAME"
  if grep -q '^127\.0\.1\.1' /etc/hosts; then
    sudo sed -i "s/^127\.0\.1\.1.*/127.0.1.1\t$NAME/" /etc/hosts
  else
    printf '127.0.1.1\t%s\n' "$NAME" | sudo tee -a /etc/hosts >/dev/null
  fi
  # Newer images use cloud-init, which would reset the hostname on the next boot
  if [ -d /etc/cloud/cloud.cfg.d ]; then
    echo "preserve_hostname: true" | sudo tee /etc/cloud/cloud.cfg.d/99-dartscorator-hostname.cfg >/dev/null
  fi
fi

name_changed=0
if [ "$NAME" != "$current" ]; then name_changed=1; fi
NAME="${NAME%%.*}"
log "Announcing $NAME.local"
changed_avahi=0
if [ "$IPV4_MDNS" -eq 1 ]; then
  config=/etc/avahi/avahi-daemon.conf
  previous="$(mktemp)"
  revised="$(mktemp)"
  trap 'rm -f "$previous" "$revised"' EXIT
  sudo cat "$config" > "$previous"
  awk '
    /^[[:space:]]*\[/ {
      section = $0
      sub(/^[[:space:]]*\[/, "", section)
      sub(/\].*$/, "", section)
      print
      if (section == "server") { print "use-ipv4=yes\nuse-ipv6=no"; server = 1 }
      if (section == "publish") { print "publish-aaaa-on-ipv4=no"; publish = 1 }
      next
    }
    section == "server" && /^[[:space:]]*#?[[:space:]]*use-ipv[46][[:space:]]*=/ { next }
    section == "publish" && /^[[:space:]]*#?[[:space:]]*publish-aaaa-on-ipv4[[:space:]]*=/ { next }
    { print }
    END {
      if (!server) print "\n[server]\nuse-ipv4=yes\nuse-ipv6=no"
      if (!publish) print "\n[publish]\npublish-aaaa-on-ipv4=no"
    }
  ' "$previous" > "$revised"
  if ! cmp -s "$previous" "$revised"; then
    if ! sudo test -e "$config.dartscorator-backup"; then
      sudo cp -a "$config" "$config.dartscorator-backup"
    fi
    sudo tee "$config" < "$revised" > /dev/null
    changed_avahi=1
  fi
fi
if ! sudo systemctl restart avahi-daemon; then
  if [ "$changed_avahi" -eq 1 ]; then
    sudo tee "$config" < "$previous" > /dev/null
    echo "Could not apply IPv4-only mDNS. Restored the previous Avahi configuration." >&2
    sudo systemctl restart avahi-daemon
  fi
  exit 1
fi
announced=""
for _ in $(seq 1 10); do
  ip="$(mdns_lookup "$NAME")"
  if [ -n "$ip" ] && is_mine "$ip"; then announced="$ip"; break; fi
  sleep 1
done

if [ -n "$announced" ]; then
  echo "OK: $NAME.local -> $announced"
else
  echo "WARNING: $NAME.local could not be verified (another device may use the name, Avahi may have chosen $NAME-2.local)." >&2
  echo "         Check with: avahi-resolve -4 -n $NAME.local" >&2
fi
if [ "$name_changed" -eq 1 ]; then
  echo "Note: the SSH name changed. Reconnect with: ssh $USER@$NAME.local (or use the IP address $(hostname -I | awk '{print $1}'))."
fi
