#!/usr/bin/env bash
# One-shot installer for Dart Scorator on 64-bit Raspberry Pi OS, Ubuntu, Linux Mint and Debian.
# Detects the host, installs Docker, creates .env with random database passwords, builds the images
# on the machine and starts the stack. The historical filename is kept for existing Pi installs.
#
# Run it from a checkout of the repository. On a fresh machine use scripts/pi/bootstrap-pi.sh;
# it clones public repositories directly and sets up GitHub access only for a private repository.
#   cd ~/dartscorator && bash scripts/pi/install-pi.sh
#
# Options:
#   --no-build   do not build; use images already loaded with scripts/build-pi-images.ps1
#   --with-ai-models  install local AI runtime and pinned calibration/tip models (optional)
#   --swap MB    swap size to configure (default: automatic by RAM, 1 GB -> 1024, 2 GB -> 512, 4 GB+ -> none; 0 = leave unchanged)
#   --hostname N set the hostname to N without asking (reachable as N.local); without it you are asked
#   --keep-hostname  do not ask, keep the current hostname (mDNS is still installed)
#   --kiosk      set up the dedicated Chromium kiosk (the default on Raspberry Pi hardware)
#   --no-kiosk   do not set up the Chromium kiosk (the default on other Linux computers)
#   --replace-host-services  stop Apache/MySQL/MariaDB services that conflict with the app (Pi default)
#   --keep-host-services     leave existing host services running (non-Pi default)
#   --web-port N       web port on the host (default 80)
#   --keyserver-port N hardware-keypad WebSocket port on the host (default 8080)
#   --vision-port N    camera Vision HTTP port on the host (default 8001)
#   --db-port N|off    expose MariaDB on 127.0.0.1:N (default off)
#   --smtp-port N      outbound mail-server port (default 587; does not bind locally)
set -euo pipefail

BUILD=1
WITH_AI_MODELS=0
SWAP_MB=auto
KIOSK=auto
HOST_ARGS=()
HOST_OPTION_SET=0
REPLACE_HOST_SERVICES=auto
WEB_PORT_ARG=""
KEYSERVER_PORT_ARG=""
VISION_PORT_ARG=""
DB_PORT_ARG=""
SMTP_PORT_ARG=""
while [ $# -gt 0 ]; do
  case "$1" in
    --no-build) BUILD=0 ;;
    --with-ai-models) WITH_AI_MODELS=1 ;;
    --no-kiosk) KIOSK=0 ;;
    --kiosk) KIOSK=1 ;;
    --replace-host-services) REPLACE_HOST_SERVICES=1 ;;
    --keep-host-services) REPLACE_HOST_SERVICES=0 ;;
    --web-port) WEB_PORT_ARG="${2:?--web-port needs a value}"; shift ;;
    --keyserver-port) KEYSERVER_PORT_ARG="${2:?--keyserver-port needs a value}"; shift ;;
    --vision-port) VISION_PORT_ARG="${2:?--vision-port needs a value}"; shift ;;
    --db-port) DB_PORT_ARG="${2:?--db-port needs a value}"; shift ;;
    --smtp-port) SMTP_PORT_ARG="${2:?--smtp-port needs a value}"; shift ;;
    --swap) SWAP_MB="${2:?--swap needs a value}"; shift ;;
    --hostname) HOST_ARGS=(--name "${2:?--hostname needs a value}"); HOST_OPTION_SET=1; shift ;;
    --keep-hostname) HOST_ARGS=(--keep); HOST_OPTION_SET=1 ;;
    -h|--help) sed -n '2,24p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
  shift
done

if [ "$WITH_AI_MODELS" -eq 1 ] && [ "$BUILD" -eq 0 ]; then
  echo "--with-ai-models requires a Vision image built with the AI runtime; rerun without --no-build." >&2
  exit 1
fi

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
# shellcheck source=scripts/pi/detect-platform.sh
. "$PWD/scripts/pi/detect-platform.sh"
echo "Detected: $DARTSCORATOR_DISTRO_NAME ($DARTSCORATOR_ARCH); Raspberry Pi hardware: $([ "$DARTSCORATOR_IS_PI" -eq 1 ] && echo yes || echo no)"
if [ "$KIOSK" = auto ]; then KIOSK="$DARTSCORATOR_IS_PI"; fi
if [ "$REPLACE_HOST_SERVICES" = auto ]; then REPLACE_HOST_SERVICES="$DARTSCORATOR_IS_PI"; fi
# Renaming a workstation is surprising. Preserve the old interactive Pi behavior, but keep the
# existing hostname by default on Ubuntu/Mint/Debian computers.
if [ "$HOST_OPTION_SET" -eq 0 ] && [ "$DARTSCORATOR_IS_PI" -eq 0 ]; then HOST_ARGS=(--keep); fi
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

if [ "$REPLACE_HOST_SERVICES" -eq 1 ]; then
  log "Freeing ports 80 and 8080 (classic install, if present)"
  for svc in apache2 mariadb mysql; do
    if systemctl list-unit-files "$svc.service" 2>/dev/null | grep -q "$svc.service"; then
      sudo systemctl disable --now "$svc" || true
    fi
  done
else
  log "Keeping existing host web and database services"
  echo "If port 80 or 8080 is already occupied, change WEB_PORT in .env or rerun with --replace-host-services."
fi

log "Swap"
bash "$PWD/scripts/pi/setup-swap.sh" "$SWAP_MB"

if ! command -v docker >/dev/null 2>&1; then
  log "Installing Docker"
  bash "$PWD/scripts/pi/install-docker.sh"
elif ! docker compose version >/dev/null 2>&1; then
  echo "Docker is installed, but the Docker Compose plugin is missing." >&2
  echo "Install 'docker-compose-plugin' for this Docker installation, then run setup again." >&2
  exit 1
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
ENV_CREATED=0
if [ -f .env ]; then
  echo ".env already exists, keeping it."
else
  ENV_CREATED=1
  rand() { head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 24; }
  cp .env.pi.example .env
  sed -i "s/^DB_ROOT_PASSWORD=.*/DB_ROOT_PASSWORD=$(rand)/; s/^DB_PASSWORD=.*/DB_PASSWORD=$(rand)/" .env
  chmod 600 .env
  echo "Created .env with random database passwords. Edit it for SMTP settings: nano .env"
fi

env_get() { sed -n "s/^$1=//p" .env | tail -n 1; }
env_set() {
  local key="$1" value="$2"
  if grep -q "^${key}=" .env; then
    sed -i "s|^${key}=.*|${key}=${value}|" .env
  else
    printf '%s=%s\n' "$key" "$value" >> .env
  fi
}
valid_port() { [[ "$1" =~ ^[0-9]+$ ]] && [ "$1" -ge 1 ] && [ "$1" -le 65535 ]; }
port_in_use() {
  local hex
  hex="$(printf '%04X' "$1")"
  awk -v suffix=":$hex" '$4 == "0A" && substr($2, length($2) - 4) == suffix { found=1 } END { exit !found }' \
    /proc/net/tcp /proc/net/tcp6 2>/dev/null
}
port_owned_by_stack() {
  local service="$1" target="$2" port="$3" mapping
  mapping="$("${DOCKER[@]}" compose port "$service" "$target" 2>/dev/null || true)"
  printf '%s\n' "$mapping" | grep -Eq ":${port}$"
}
RESERVED_PORTS=""
port_reserved() { case " $RESERVED_PORTS " in *" $1 "*) return 0 ;; *) return 1 ;; esac; }
next_free_port() {
  local candidate="$1"
  while [ "$candidate" -le 65535 ]; do
    if ! port_in_use "$candidate" && ! port_reserved "$candidate"; then printf '%s' "$candidate"; return 0; fi
    candidate=$((candidate + 1))
  done
  return 1
}
choose_host_port() {
  local label="$1" current="$2" service="$3" target="$4" requested="$5" ask_new="$6"
  local chosen answer suggested
  chosen="${requested:-$current}"
  while :; do
    valid_port "$chosen" || { echo "$label port '$chosen' is invalid; use a number from 1 to 65535." >&2; return 1; }
    if { port_in_use "$chosen" && ! port_owned_by_stack "$service" "$target" "$chosen"; } || port_reserved "$chosen"; then
      suggested="$(next_free_port "$((chosen + 1))")" || { echo "No free TCP port found after $chosen." >&2; return 1; }
      echo "$label port $chosen is already in use." >&2
      if [ -r /dev/tty ] && [ -w /dev/tty ]; then
        read -r -p "Choose another $label port [$suggested]: " answer </dev/tty
        chosen="${answer:-$suggested}"
      else
        chosen="$suggested"
        echo "No interactive terminal; using free port $chosen." >&2
      fi
      continue
    fi
    if [ "$ask_new" -eq 1 ] && [ -z "$requested" ] && [ -r /dev/tty ] && [ -w /dev/tty ]; then
      read -r -p "$label port [$chosen]: " answer </dev/tty
      ask_new=0
      chosen="${answer:-$chosen}"
      continue
    fi
    printf '%s' "$chosen"
    return 0
  done
}

log "Network ports"
current_web="$(env_get WEB_PORT)"; current_web="${current_web:-80}"
web_port="$(choose_host_port Web "$current_web" web 80 "$WEB_PORT_ARG" "$ENV_CREATED")"
RESERVED_PORTS="$RESERVED_PORTS $web_port"
env_set WEB_PORT "$web_port"

current_keyserver="$(env_get KEYSERVER_PORT)"; current_keyserver="${current_keyserver:-8080}"
keyserver_port="$(choose_host_port Keypad "$current_keyserver" keyserver 8080 "$KEYSERVER_PORT_ARG" "$ENV_CREATED")"
RESERVED_PORTS="$RESERVED_PORTS $keyserver_port"
env_set KEYSERVER_PORT "$keyserver_port"

current_vision="$(env_get VISION_PORT)"; current_vision="${current_vision:-8001}"
vision_port="$(choose_host_port Vision "$current_vision" vision 8001 "$VISION_PORT_ARG" "$ENV_CREATED")"
RESERVED_PORTS="$RESERVED_PORTS $vision_port"
env_set VISION_PORT "$vision_port"

current_db="$(env_get DB_HOST_PORT)"
db_port="${DB_PORT_ARG:-$current_db}"
case "$db_port" in off|none|0) db_port="" ;; esac
if [ "$ENV_CREATED" -eq 1 ] && [ -z "$DB_PORT_ARG" ] && [ -r /dev/tty ] && [ -w /dev/tty ]; then
  read -r -p "Database host port (loopback only; leave blank to keep private) [off]: " db_port </dev/tty
  case "$db_port" in off|none|0) db_port="" ;; esac
fi
if [ -n "$db_port" ]; then
  db_port="$(choose_host_port Database "$db_port" db 3306 "$db_port" 0)"
  RESERVED_PORTS="$RESERVED_PORTS $db_port"
fi
env_set DB_HOST_PORT "$db_port"

current_smtp="$(env_get SMTP_PORT)"; current_smtp="${current_smtp:-587}"
smtp_port="${SMTP_PORT_ARG:-$current_smtp}"
valid_port "$smtp_port" || { echo "SMTP port '$smtp_port' is invalid; use a number from 1 to 65535." >&2; exit 1; }
if [ "$ENV_CREATED" -eq 1 ] && [ -z "$SMTP_PORT_ARG" ] && [ -r /dev/tty ] && [ -w /dev/tty ]; then
  read -r -p "Outbound SMTP server port [$smtp_port]: " answer </dev/tty
  smtp_port="${answer:-$smtp_port}"
  valid_port "$smtp_port" || { echo "SMTP port '$smtp_port' is invalid; use a number from 1 to 65535." >&2; exit 1; }
fi
env_set SMTP_PORT "$smtp_port"
echo "Web: $web_port   Keypad: $keyserver_port   Vision: $vision_port   Database host access: ${db_port:-off}   SMTP destination: $smtp_port"

compose_files="docker-compose.pi.yml"
if [ ! -e /dev/snd ]; then
  # Headless Ubuntu/Debian systems commonly have no sound device. The application still works;
  # only server-side ALSA playback is unavailable.
  compose_files="${compose_files}:docker-compose.no-audio.yml"
  echo "No /dev/snd device found; installing without host audio passthrough."
fi
if [ -n "$db_port" ]; then compose_files="${compose_files}:docker-compose.db-port.yml"; fi
env_set COMPOSE_FILE "$compose_files"

if [ "$WITH_AI_MODELS" -eq 1 ]; then
  env_set VISION_AI_RUNTIME true
  export VISION_AI_RUNTIME=true
fi

if [ "$BUILD" -eq 1 ]; then
  log "Building the images (10-20 minutes on a Pi 3)"
  "${DOCKER[@]}" compose build
fi

if [ "$WITH_AI_MODELS" -eq 1 ]; then
  log "Installing optional local AI models"
  "${DOCKER[@]}" compose run --rm --no-deps -T vision python /app/tools/install_throwvision_models.py both
  echo "Select the models and enable Hybrid mode in Settings > Vision > AI Settings."
else
  echo "Local AI model download skipped. To install the optional models later, run bash scripts/pi/install-vision-ai.sh."
fi

log "Starting the containers"
# The web container mounts these folders, they must exist with the right owner before the first start
bash "$PWD/scripts/pi/setup-kiosk.sh" --prepare
bash "$PWD/scripts/pi/setup-updates.sh" --prepare
"${DOCKER[@]}" compose up -d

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
elif command -v python3 >/dev/null 2>&1 &&
     ! systemctl is-enabled --quiet dartscorator-kiosk.service 2>/dev/null &&
     ! systemctl is-active --quiet dartscorator-kiosk.service 2>/dev/null; then
  log "Setting up the desktop launcher"
  python3 scripts/pi/desktop-launcher.py --install
fi

port=$(sed -n 's/^WEB_PORT=//p' .env | tail -n 1)
port=${port:-80}
ip=$(hostname -I | awk '{print $1}')
suffix=""; [ "$port" != "80" ] && suffix=":$port"
log "Done"
echo "Open  http://${ip}${suffix}/   or   http://$(hostname).local${suffix}/"
[ "$KIOSK" -eq 1 ] && echo "The kiosk browser starts on this machine's screen on every boot (settings: /etc/default/dartscorator-kiosk)."
echo "Commands (run in $(pwd)):  docker compose ps | logs -f web | stop | up -d"
