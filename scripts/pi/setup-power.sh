#!/usr/bin/env bash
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
