#!/usr/bin/env bash
# Sets the hostname of this Pi and makes sure mDNS (Avahi) is installed and running, so the Pi is
# reachable as <hostname>.local. Refuses a name that another device on the network already answers to.
#
#   bash scripts/pi/set-hostname.sh                 ask for a name (default: current hostname)
#   bash scripts/pi/set-hostname.sh --name darts2   set a name without asking
#   bash scripts/pi/set-hostname.sh --keep          keep the hostname, only ensure mDNS works
#   --force                                         accept a name even if the network already uses it
set -euo pipefail

NAME=""; KEEP=0; FORCE=0
while [ $# -gt 0 ]; do
  case "$1" in
    --name) NAME="${2:?--name needs a value}"; shift ;;
    --keep) KEEP=1 ;;
    --force) FORCE=1 ;;
    -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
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
sudo apt-get install -y -qq avahi-daemon avahi-utils libnss-mdns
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
  if [ ! -r /dev/tty ]; then
    NAME="$current"
  else
    while :; do
      read -r -p "Hostname for this Pi [$current]: " NAME </dev/tty
      NAME="${NAME:-$current}"
      valid "$NAME" || { echo "Use lowercase letters, digits and '-' only (e.g. dartscorator-test)."; continue; }
      if name_free "$NAME" || [ "$FORCE" -eq 1 ]; then break; fi
      echo "'$NAME.local' is already used by another device ($(mdns_lookup "$NAME")). Choose a different name."
    done
  fi
fi

valid "$NAME" || { echo "Invalid hostname '$NAME': use lowercase letters, digits and '-'." >&2; exit 1; }
if ! name_free "$NAME" && [ "$FORCE" -ne 1 ]; then
  echo "'$NAME.local' is already used by another device ($(mdns_lookup "$NAME")). Pick another name with --name, or use --force." >&2
  exit 2
fi

if [ "$NAME" != "$current" ]; then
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

log "Announcing $NAME.local"
sudo systemctl restart avahi-daemon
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
if [ "$NAME" != "$current" ]; then
  echo "Note: the SSH name changed. Reconnect with: ssh $USER@$NAME.local (or use the IP address $(hostname -I | awk '{print $1}'))."
fi
