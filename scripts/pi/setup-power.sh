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

# Set up the local power controls for the Linux installer and updater.
set -euo pipefail

owner="${1:?Installation user required}"
mode="${2:-install}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
dir=/var/lib/dartscorator/power

if [ "$mode" = --uninstall ]; then
  sudo systemctl disable --now dartscorator-power.path 2>/dev/null || true
  sudo rm -f /etc/systemd/system/dartscorator-power.{path,service} /usr/local/libexec/dartscorator-power
  sudo rm -f "$dir/request" "$dir/kiosk-token"
  sudo systemctl daemon-reload
  exit 0
fi

# www-data can read the grants and write existing request files. It cannot create grants.
sudo install -d -o root -g 33 -m 2751 "$dir"
sudo install -d -o "$owner" -g 33 -m 2750 "$dir/sessions"
if ! sudo test -s "$dir/kiosk-token"; then
  sudo install -o "$owner" -g 33 -m 0640 /dev/null "$dir/kiosk-token"
  od -An -N32 -tx1 /dev/urandom | tr -d '[:space:]' | sudo tee "$dir/kiosk-token" >/dev/null
fi
if ! sudo test -e "$dir/request"; then
  sudo install -o root -g 33 -m 0660 /dev/null "$dir/request"
fi
[ "$mode" != --prepare ] || exit 0

sudo install -D -m 0755 "$here/power-service.sh" /usr/local/libexec/dartscorator-power
sudo tee /etc/systemd/system/dartscorator-power.service >/dev/null <<'EOF'
[Unit]
Description=Dart Scorator local power request

[Service]
Type=oneshot
ExecStart=/usr/local/libexec/dartscorator-power
EOF

sudo tee /etc/systemd/system/dartscorator-power.path >/dev/null <<EOF
[Unit]
Description=Watch for local Dart Scorator power requests

[Path]
PathChanged=$dir/request

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now dartscorator-power.path
