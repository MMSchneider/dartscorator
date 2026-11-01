#!/usr/bin/env bash
# One-shot installer for Dart Scorator on a Raspberry Pi 3/4/5 (64-bit Raspberry Pi OS).
# Installs Docker, creates .env with random database passwords, builds the images on the Pi and starts the stack.
#
# Run it from a checkout of the repository on the Pi. For a private repository on a fresh Pi use
# scripts/pi/bootstrap-pi.sh instead, which sets up GitHub access, clones and calls this script.
#   cd ~/dartscorator && bash scripts/pi/install-pi.sh
#
# Options:
#   --no-build   do not build; use images already loaded with scripts/build-pi-images.ps1
#   --swap MB    swap size to configure (default: automatic by RAM, 1 GB -> 1024, 2 GB -> 512, 4 GB+ -> none; 0 = leave unchanged)
#   --hostname N set the hostname to N without asking (reachable as N.local); without it you are asked
#   --keep-hostname  do not ask, keep the current hostname (mDNS is still installed)
#   --no-kiosk   do not set up the Chromium kiosk (use this on a headless Pi)
set -euo pipefail

BUILD=1
SWAP_MB=auto
KIOSK=1
HOST_ARGS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --no-build) BUILD=0 ;;
    --no-kiosk) KIOSK=0 ;;
    --swap) SWAP_MB="${2:?--swap needs a value}"; shift ;;
    --hostname) HOST_ARGS=(--name "${2:?--hostname needs a value}"); shift ;;
    --keep-hostname) HOST_ARGS=(--keep) ;;
    -h|--help) sed -n '2,15p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
  shift
done

if [ "$(id -u)" -eq 0 ]; then
  echo "Run as a normal user (it uses sudo where needed), not as root." >&2
  exit 1
fi

cd "$(cd "$(dirname "$0")/../.." && pwd)"
if [ ! -f docker-compose.pi.yml ]; then
  echo "docker-compose.pi.yml not found. Run this script from a checkout of the repository." >&2
  exit 1
fi

# Keep running if the SSH session drops, and keep a log: tail -f ~/dartscorator-install.log
LOG="$HOME/dartscorator-install.log"
trap '' HUP
exec > >(tee --output-error=warn -a "$LOG") 2>&1

log() { printf '\n==> %s\n' "$*"; }

log "Checking the system"
if [ "$(uname -m)" != "aarch64" ]; then
  echo "This is a $(uname -m) system. A 64-bit OS (aarch64) is required: re-flash Raspberry Pi OS Lite (64-bit)." >&2
  exit 1
fi
mem_mb=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
echo "RAM: ${mem_mb} MB"

# Persistent journal: if the Pi ever resets during the install, `journalctl -b -1` shows why
sudo mkdir -p /var/log/journal
sudo systemctl restart systemd-journald || true

if command -v vcgencmd >/dev/null 2>&1; then
  throttled="$(vcgencmd get_throttled 2>/dev/null | cut -d= -f2)"
  if [ -n "$throttled" ] && [ "$throttled" != "0x0" ]; then
    echo "WARNING: the Pi reports under-voltage/throttling ($throttled). Use the official 5V 2.5A power supply and a short, good cable; a weak supply makes the Pi reset during heavy installs."
  fi
fi

log "Hostname and mDNS"
bash "$PWD/scripts/pi/set-hostname.sh" "${HOST_ARGS[@]}"

log "Freeing ports 80 and 8080 (classic install, if present)"
for svc in apache2 mariadb mysql; do
  if systemctl list-unit-files "$svc.service" 2>/dev/null | grep -q "$svc.service"; then
    sudo systemctl disable --now "$svc" || true
  fi
done

log "Swap"
bash "$PWD/scripts/pi/setup-swap.sh" "$SWAP_MB"

if ! command -v docker >/dev/null 2>&1; then
  log "Installing Docker"
  curl -fsSL https://get.docker.com | sudo sh
fi
if ! id -nG "$USER" | grep -qw docker; then
  sudo usermod -aG docker "$USER"
  echo "Added $USER to the docker group (active after the next login; this script uses sudo meanwhile)."
fi
sudo systemctl enable --now docker

# The group membership is not active in this shell yet, so fall back to sudo
if docker info >/dev/null 2>&1; then DOCKER=(docker); else DOCKER=(sudo docker); fi
"${DOCKER[@]}" compose version >/dev/null

log "Creating .env"
if [ -f .env ]; then
  echo ".env already exists, keeping it."
else
  rand() { head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 24; }
  cp .env.pi.example .env
  sed -i "s/^DB_ROOT_PASSWORD=.*/DB_ROOT_PASSWORD=$(rand)/; s/^DB_PASSWORD=.*/DB_PASSWORD=$(rand)/" .env
  chmod 600 .env
  echo "Created .env with random database passwords. Edit it for SMTP / keypad settings: nano .env"
fi
grep -q '^COMPOSE_FILE=' .env || echo "COMPOSE_FILE=docker-compose.pi.yml" >> .env

if [ "$BUILD" -eq 1 ]; then
  log "Building the images (10-20 minutes on a Pi 3)"
  "${DOCKER[@]}" compose build
fi

log "Starting the containers"
# The web container mounts these folders, they must exist with the right owner before the first start
bash "$PWD/scripts/pi/setup-kiosk.sh" --prepare
bash "$PWD/scripts/pi/setup-updates.sh" --prepare
"${DOCKER[@]}" compose up -d

# A USB serial adapter (Dartkeypad) that is already plugged in: enable the keypad bridge
if ls /dev/serial/by-id/* >/dev/null 2>&1; then
  log "USB serial device found: enabling the Dartkeypad bridge"
  bash "$PWD/scripts/pi/setup-keypad.sh" || echo "Keypad bridge not enabled (continuing); run scripts/pi/setup-keypad.sh later."
fi
for _ in $(seq 1 60); do
  state=$("${DOCKER[@]}" compose ps --format '{{.Service}} {{.Health}}' db 2>/dev/null || true)
  case "$state" in *healthy*) break ;; esac
  sleep 5
done
"${DOCKER[@]}" compose ps

log "Installing the update tooling (command: dartscorator-update, update button in the settings)"
bash "$PWD/scripts/pi/setup-updates.sh"

if [ "$KIOSK" -eq 1 ]; then
  log "Setting up the Chromium kiosk (starts automatically on boot)"
  bash "$PWD/scripts/pi/setup-kiosk.sh"
fi

port=$(sed -n 's/^WEB_PORT=//p' .env | tail -n 1)
port=${port:-80}
ip=$(hostname -I | awk '{print $1}')
suffix=""; [ "$port" != "80" ] && suffix=":$port"
log "Done"
echo "Open  http://${ip}${suffix}/   or   http://$(hostname).local${suffix}/"
[ "$KIOSK" -eq 1 ] && echo "The kiosk browser starts on the Pi's screen on every boot (settings: /etc/default/dartscorator-kiosk)."
echo "Commands (run in $(pwd)):  docker compose ps | logs -f web | stop | up -d"
