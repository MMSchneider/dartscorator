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

# Sets up the update tooling on the Pi (safe to re-run):
#   - the command  dartscorator-update  (runs scripts/pi/update-pi.sh from anywhere)
#   - the systemd units that serve the application and operating-system update buttons
#
#   bash scripts/pi/setup-updates.sh [--prepare] [--user NAME] [--uninstall]
#
#   --prepare     only create the shared folder (the installer does this before starting the containers)
#   --user NAME   owner of the checkout and shared folder (default: the current user; required when run as root)
set -euo pipefail

OWNER_USER="${USER:-$(id -un)}"
USER_SET=0
PREPARE=0
UNINSTALL=0
while [ $# -gt 0 ]; do
  case "$1" in
    --user) OWNER_USER="${2:?--user needs a value}"; USER_SET=1; shift ;;
    --prepare) PREPARE=1 ;;
    --uninstall) UNINSTALL=1 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
  shift
done

if [ "$(id -u)" -eq 0 ] && [ "$USER_SET" -eq 0 ]; then
  echo "Run as a normal user (it uses sudo where needed), not as root." >&2
  exit 1
fi

here="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
root="$(cd "$here/../.." && pwd)"
UPDATE_DIR=/var/lib/dartscorator/update

# Shared with the web container (mounted as data/update). Group 33 is www-data inside the container.
prepare_update_dir() {
  sudo install -d -o "$OWNER_USER" -g 33 -m 2775 "$UPDATE_DIR"
  sudo touch "$UPDATE_DIR/request"
  sudo chown "$OWNER_USER":33 "$UPDATE_DIR/request"
  sudo chmod 664 "$UPDATE_DIR/request"
  sudo touch "$UPDATE_DIR/os-request"
  sudo chown "$OWNER_USER":33 "$UPDATE_DIR/os-request"
  sudo chmod 664 "$UPDATE_DIR/os-request"
}

if [ "$PREPARE" -eq 1 ]; then
  prepare_update_dir
  bash "$here/setup-power.sh" "$OWNER_USER" --prepare
  exit 0
fi

if [ "$UNINSTALL" -eq 1 ]; then
  sudo systemctl disable --now dartscorator-update.path 2>/dev/null || true
  sudo systemctl disable --now dartscorator-os-update.path 2>/dev/null || true
  if systemctl is-active --quiet dartscorator-update.service dartscorator-os-update.service; then
    echo 'An update is running. Wait for it to finish before retrying the removal.' >&2
    exit 1
  fi
  sudo systemctl disable --now dartscorator-vision-watchdog.timer 2>/dev/null || true
  sudo systemctl stop dartscorator-vision-watchdog.service 2>/dev/null || true
  bash "$here/setup-power.sh" "$OWNER_USER" --uninstall
  sudo rm -f /etc/systemd/system/dartscorator-update.path /etc/systemd/system/dartscorator-update.service \
        /etc/systemd/system/dartscorator-os-update.path /etc/systemd/system/dartscorator-os-update.service \
        /etc/systemd/system/dartscorator-vision-watchdog.service /etc/systemd/system/dartscorator-vision-watchdog.timer \
        /etc/apt/apt.conf.d/20dartscorator-auto-upgrades /etc/apt/apt.conf.d/52dartscorator-security \
        /usr/local/bin/dartscorator-update /usr/local/bin/dartscorator-diagnose /usr/local/bin/dartscorator-import-db
  sudo systemctl daemon-reload
  echo "Update tooling removed."
  exit 0
fi

prepare_update_dir
bash "$here/setup-power.sh" "$OWNER_USER"
sudo ln -sf "$root/scripts/pi/update-pi.sh" /usr/local/bin/dartscorator-update
sudo ln -sf "$root/scripts/pi/diagnose-kiosk.sh" /usr/local/bin/dartscorator-diagnose
sudo ln -sf "$root/scripts/pi/import-db.sh" /usr/local/bin/dartscorator-import-db

echo "Installing the operating-system security update tooling"
sudo env DEBIAN_FRONTEND=noninteractive apt-get update -qq
sudo env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq unattended-upgrades
sudo tee /etc/apt/apt.conf.d/20dartscorator-auto-upgrades >/dev/null <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
sudo tee /etc/apt/apt.conf.d/52dartscorator-security >/dev/null <<'EOF'
// Keep automatic updates conservative: use the distribution's security origins
// and never reboot a Dart Scorator machine without an explicit user action.
Unattended-Upgrade::Automatic-Reboot "false";
Unattended-Upgrade::Automatic-Reboot-WithUsers "false";
EOF

sudo tee /etc/systemd/system/dartscorator-update.service >/dev/null <<EOF
[Unit]
Description=Dart Scorator update check / install (started from the settings page)
After=network-online.target docker.service

[Service]
Type=oneshot
Environment=DARTSCORATOR_DIR=$root
ExecStart=/bin/bash $root/scripts/pi/update-service.sh
TimeoutStartSec=2h
EOF

sudo tee /etc/systemd/system/dartscorator-update.path >/dev/null <<EOF
[Unit]
Description=Watch for update requests from the Dart Scorator settings page

[Path]
PathChanged=$UPDATE_DIR/request

[Install]
WantedBy=multi-user.target
EOF

sudo tee /etc/systemd/system/dartscorator-os-update.service >/dev/null <<EOF
[Unit]
Description=Dart Scorator operating-system update service (started from the settings page)
After=network-online.target

[Service]
Type=oneshot
ExecStart=/bin/bash $root/scripts/pi/os-update-service.sh
TimeoutStartSec=2h
EOF

sudo tee /etc/systemd/system/dartscorator-os-update.path >/dev/null <<EOF
[Unit]
Description=Watch for operating-system update requests from the settings page

[Path]
PathChanged=$UPDATE_DIR/os-request

[Install]
WantedBy=multi-user.target
EOF

sudo tee /etc/systemd/system/dartscorator-vision-watchdog.service >/dev/null <<EOF
[Unit]
Description=Check and recover Dart Scorator Vision
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
ExecStart=/bin/bash $root/scripts/pi/vision-watchdog.sh
TimeoutStartSec=90s
EOF

sudo tee /etc/systemd/system/dartscorator-vision-watchdog.timer >/dev/null <<'EOF'
[Unit]
Description=Check Dart Scorator Vision after boot and every minute

[Timer]
OnBootSec=90s
OnUnitActiveSec=1min
Unit=dartscorator-vision-watchdog.service

[Install]
WantedBy=timers.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now dartscorator-update.path
sudo systemctl enable --now dartscorator-os-update.path
sudo systemctl enable --now dartscorator-vision-watchdog.timer
echo "Update tooling installed: use Settings > General, or run 'dartscorator-update' for the application."
