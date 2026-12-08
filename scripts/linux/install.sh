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

# One-shot installer for Dart Scorator on 64-bit Raspberry Pi OS, Ubuntu, Linux Mint and Debian.
# Detects the host, installs Docker, creates .env with random database passwords, builds the images
# on the machine and starts the stack.
#
# Run it from a checkout of the repository. On a fresh machine use bootstrap.sh;
# it clones public repositories directly and sets up GitHub access only for a private repository.
#   cd ~/dartscorator && bash install.sh
#
# Options:
#   --no-build   do not build; use images already loaded with scripts/build-pi-images.ps1
#   --with-ai-models  install local AI runtime and pinned calibration/tip models (optional)
#   --all        install every module: the stack already includes Vision, the USB keypad bridge,
#                commentary and LAN access, so this adds the Vision AI runtime and models
#                (same as --with-ai-models)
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
#   --build | --no-build, --with-ai-models | --no-ai-models | --all
#   --yes              use defaults and flags without prompting
#   --verbose | --quiet  choose detailed output or progress only (default quiet)
#   --dry-run          show the setup plan without changing the system
set -euo pipefail

# Keep the existing Compose entry point and dispatch the opt-in per-user installation early.
# --native may appear anywhere, so `install.sh --all --native` works like `install.sh --native --all`.
native_arguments=()
native_requested=0
for argument in "$@"; do
  if [[ $argument == --native ]]; then native_requested=1; else native_arguments+=("$argument"); fi
done
if [[ $native_requested == 1 ]]; then
  # The lifecycle action (status, stop, open, remove) must come first for the native installer.
  for index in "${!native_arguments[@]}"; do
    case ${native_arguments[index]} in
      install|open|stop|status|remove)
        action=${native_arguments[index]}
        unset 'native_arguments[index]'
        native_arguments=("$action" "${native_arguments[@]}")
        break ;;
    esac
  done
  exec bash "$(dirname -- "$0")/native.sh" "${native_arguments[@]}"
fi

BUILD=auto
WITH_AI_MODELS=auto
WIZARD=1
VERBOSE=auto
DRY_RUN=0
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
    --build) BUILD=1 ;;
    --no-ai-models) WITH_AI_MODELS=0 ;;
    --yes|--non-interactive) WIZARD=0 ;;
    --verbose) VERBOSE=yes ;;
    --quiet) VERBOSE=no ;;
    --dry-run) DRY_RUN=1 ;;
    --with-ai-models|--all) WITH_AI_MODELS=1 ;;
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
    -h|--help) sed -n '2,/^set -euo pipefail/{ /^set -euo pipefail/d; p; }' "$0"; exit 0 ;;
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

# shellcheck source=scripts/install-ui.sh
. scripts/install-ui.sh
# shellcheck source=scripts/pi/detect-platform.sh
. scripts/pi/detect-platform.sh
# shellcheck source=scripts/pi/compose-lifecycle.sh
. scripts/pi/compose-lifecycle.sh
# shellcheck source=scripts/linux/wizard.sh
. scripts/linux/wizard.sh

printf '\nFull log: %s\n' "$HOME/dartscorator-install.log"
printf 'Installing Dart Scorator from: %s\n  The app runs in Docker; its database lives in Docker volumes and host settings in /var/lib/dartscorator.\n' "$PWD"
sudo -v
trap '' HUP
start_log "$HOME/dartscorator-install.log" "$VERBOSE"
progress 1/7 'Preparing the hostname, network discovery, and host services'

# Persistent journal: if the Pi ever resets during the install, `journalctl -b -1` shows why
sudo mkdir -p /var/log/journal
sudo systemctl restart systemd-journald || true

if command -v vcgencmd >/dev/null 2>&1; then
  throttled="$(vcgencmd get_throttled 2>/dev/null | cut -d= -f2)"
  if [ -n "$throttled" ] && [ "$throttled" != "0x0" ]; then
    echo "WARNING: the Pi reports under-voltage/throttling ($throttled). Use the official 5V 2.5A power supply and a short, good cable; a weak supply makes the Pi reset during heavy installs."
  fi
fi

bash "$PWD/scripts/pi/set-hostname.sh" "${HOST_ARGS[@]}"

if [ "$REPLACE_HOST_SERVICES" -eq 1 ]; then
  echo "Stopping existing host web and database services"
  for svc in apache2 mariadb mysql; do
    if systemctl list-unit-files "$svc.service" 2>/dev/null | grep -q "$svc.service"; then
      sudo systemctl disable --now "$svc" || true
    fi
  done
else
  echo "Keeping existing host web and database services"
  echo "If port 80 or 8080 is already occupied, change WEB_PORT in .env or rerun with --replace-host-services."
fi

echo "Configuring swap"
bash "$PWD/scripts/pi/setup-swap.sh" "$SWAP_MB"

progress 2/7 'Preparing Docker'
if ! command -v docker >/dev/null 2>&1; then
  echo "Installing Docker"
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

progress 3/7 'Saving database credentials and ports'
fresh_install=0
if [ -f .env ]; then
  echo ".env already exists, keeping it."
else
  if "${DOCKER[@]}" volume inspect dartscorator-pi_dbdata >/dev/null 2>&1 ||
     "${DOCKER[@]}" volume inspect dartscorator-pi_core-data >/dev/null 2>&1; then
    echo 'An existing database volume was found. Restore its .env before running setup.' >&2
    exit 1
  fi
  bash scripts/init-db-env.sh .env .env.pi.example
  fresh_install=1
fi

env_set() {
  local key="$1" value="$2"
  if grep -q "^${key}=" .env; then
    sed -i "s|^${key}=.*|${key}=${value}|" .env
  else
    printf '%s=%s\n' "$key" "$value" >> .env
  fi
}
env_set WEB_PORT "$web_port"
env_set KEYSERVER_PORT "$keyserver_port"
env_set VISION_PORT "$vision_port"
env_set DB_HOST_PORT "$db_port"
env_set SMTP_PORT "$smtp_port"
# Keep unattended kiosk and headless host startup. A desktop launcher handles normal sign-ins.
if [[ $KIOSK == 0 ]] && { compgen -G '/usr/share/xsessions/*.desktop' >/dev/null ||
    compgen -G '/usr/share/wayland-sessions/*.desktop' >/dev/null; }; then
  env_set DARTSCORATOR_WEB_RESTART_POLICY on-failure
else
  env_set DARTSCORATOR_WEB_RESTART_POLICY unless-stopped
fi
if [ "$fresh_install" -eq 1 ]; then
  env_set DARTSCORATOR_SQLITE_MODE "${DARTSCORATOR_SQLITE_MODE:-fresh}"
fi

previous_compose_files="$(pi_compose_files "${DOCKER[@]}")"
compose_files="docker-compose.pi.yml"
if [ ! -e /dev/snd ]; then
  # Headless Ubuntu/Debian systems commonly have no sound device. The application still works;
  # only server-side ALSA playback is unavailable.
  compose_files="${compose_files}:docker-compose.no-audio.yml"
  echo "No /dev/snd device found; installing without host audio passthrough."
fi
if [ -n "$db_port" ]; then compose_files="${compose_files}:docker-compose.db-port.yml"; fi
if { [ "$fresh_install" -eq 1 ] && [ "${DARTSCORATOR_SQLITE_MODE:-fresh}" != legacy ]; } ||
   pi_has_sqlite_listener "$previous_compose_files"; then
  compose_files="${compose_files}:docker-compose.sqlite.yml"
fi
env_set COMPOSE_FILE "$compose_files"

if [ "$WITH_AI_MODELS" -eq 1 ]; then
  env_set VISION_AI_RUNTIME true
  export VISION_AI_RUNTIME=true
fi

if [ "$BUILD" -eq 1 ]; then
  progress 4/7 'Building Docker images. This can take several minutes'
  bash scripts/pi/build-images.sh "${DOCKER[@]}"
else
  progress 4/7 'Using Docker images already loaded on this computer'
fi

if [ "$WITH_AI_MODELS" -eq 1 ]; then
  progress 5/7 'Downloading optional Vision AI models'
  "${DOCKER[@]}" compose run --rm --no-deps -T vision python /app/tools/install_throwvision_models.py both
  echo "Select the models and enable Hybrid mode in Settings > Vision > AI Settings."
else
  progress 5/7 'Skipping optional Vision AI model download'
fi

progress 6/7 'Starting Dart Scorator and waiting for its services'
# The web container mounts these folders, they must exist with the right owner before the first start
bash "$PWD/scripts/pi/setup-kiosk.sh" --prepare
bash "$PWD/scripts/pi/setup-updates.sh" --prepare
pi_start_compose "${DOCKER[@]}"
"${DOCKER[@]}" compose ps

progress 7/7 'Setting up updates and the local launcher'
bash "$PWD/scripts/pi/setup-updates.sh"

if [ "$KIOSK" -eq 1 ]; then
  echo "Setting up the Chromium kiosk"
  bash "$PWD/scripts/pi/setup-kiosk.sh"
elif command -v python3 >/dev/null 2>&1 &&
     ! systemctl is-enabled --quiet dartscorator-kiosk.service 2>/dev/null &&
     ! systemctl is-active --quiet dartscorator-kiosk.service 2>/dev/null; then
  echo "Setting up the desktop launcher"
  python3 scripts/pi/desktop-launcher.py --install
fi

addresses="$(hostname -I)"
ip="$(awk '{print $1}' <<<"$addresses")"
local_name="$(hostname -s).local"
mdns_ip="$(timeout 4 avahi-resolve -4 -n "$local_name" 2>/dev/null | awk 'NR == 1 {print $2}' || true)"
suffix=""
if [[ "$web_port" != 80 ]]; then suffix=":$web_port"; fi
printf '\n%sDart Scorator is ready%s\n' "$heading" "$reset" >&3
if [[ -n "$ip" ]]; then printf '  Network: http://%s%s/\n' "$ip" "$suffix" >&3; fi
if [[ -n "$mdns_ip" && " $addresses " == *" $mdns_ip "* ]]; then
  printf '  Local name: http://%s%s/\n' "$local_name" "$suffix" >&3
else
  printf '  %sCould not verify %s on this network. Use the IP address above for other devices.%s\n' \
    "$warning" "$local_name" "$reset" >&3
fi
printf '  On this computer: http://localhost%s/\n' "$suffix" >&3
if [[ "$KIOSK" == 1 ]]; then printf '  The kiosk opens automatically at boot.\n' >&3; fi
if [[ "$WITH_AI_MODELS" == 1 ]]; then printf '  Enable the installed models in Settings > Vision > AI Settings.\n' >&3; fi
printf '  Full log: %s\n' "$install_log" >&3
