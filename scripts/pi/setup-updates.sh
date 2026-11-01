#!/usr/bin/env bash
# Sets up the update tooling on the Pi (safe to re-run):
#   - the command  dartscorator-update  (runs scripts/pi/update-pi.sh from anywhere)
#   - the systemd units that serve the "Check for updates" / "Install update" buttons of the settings page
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
}

if [ "$PREPARE" -eq 1 ]; then
  prepare_update_dir
  exit 0
fi

if [ "$UNINSTALL" -eq 1 ]; then
  sudo systemctl disable --now dartscorator-update.path 2>/dev/null || true
  sudo rm -f /etc/systemd/system/dartscorator-update.path /etc/systemd/system/dartscorator-update.service \
        /usr/local/bin/dartscorator-update /usr/local/bin/dartscorator-diagnose /usr/local/bin/dartscorator-import-db
  echo "Update tooling removed."
  exit 0
fi

prepare_update_dir
sudo ln -sf "$root/scripts/pi/update-pi.sh" /usr/local/bin/dartscorator-update
sudo ln -sf "$root/scripts/pi/diagnose-kiosk.sh" /usr/local/bin/dartscorator-diagnose
sudo ln -sf "$root/scripts/pi/import-db.sh" /usr/local/bin/dartscorator-import-db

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

sudo systemctl daemon-reload
sudo systemctl enable --now dartscorator-update.path
echo "Update tooling installed: run 'dartscorator-update' on the Pi, or use Settings > General > Software update."
