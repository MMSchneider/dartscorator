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

# Turns the Pi into a kiosk: on every boot it starts a minimal X session (Xorg + Openbox) with Chromium
# in kiosk mode showing the Dart Scorator. No desktop environment or display manager is needed.
# Safe to re-run. Run it from a checkout of the repository.
#
#   bash scripts/pi/setup-kiosk.sh [--url URL] [--user NAME] [--uninstall]
#
#   --url URL     page to show (default http://localhost:<WEB_PORT>/index.html)
#   --user NAME   user that runs the browser (default: the current user)
#   --prepare     only create the shared display settings folder (the installer does this before starting the containers)
#   --uninstall   remove the kiosk service (installed packages are kept)
set -euo pipefail

URL=""
KIOSK_USER="${USER:-$(id -un)}"
USER_SET=0
UNINSTALL=0
PREPARE=0
while [ $# -gt 0 ]; do
  case "$1" in
    --url) URL="${2:?--url needs a value}"; shift ;;
    --user) KIOSK_USER="${2:?--user needs a value}"; USER_SET=1; shift ;;
    --prepare) PREPARE=1 ;;
    --uninstall) UNINSTALL=1 ;;
    -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
  shift
done

if [ "$(id -u)" -eq 0 ] && [ "$USER_SET" -eq 0 ]; then
  echo "Run as a normal user (it uses sudo where needed), not as root." >&2
  exit 1
fi

log() { printf '\n==> %s\n' "$*"; }
here="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
root="$(cd "$here/../.." && pwd)"

# Folder shared with the web container (mounted as data/display): the settings page writes display.conf,
# the kiosk session writes xrandr.txt. Group 33 is www-data inside the container.
DISPLAY_DIR=/var/lib/dartscorator/display
prepare_display_dir() {
  sudo install -d -o "$KIOSK_USER" -g 33 -m 2775 "$DISPLAY_DIR"
  if [ ! -f "$DISPLAY_DIR/display.conf" ]; then
    printf 'output=auto\nmode=auto\nrotation=normal\n' | sudo tee "$DISPLAY_DIR/display.conf" >/dev/null
  fi
  sudo chown "$KIOSK_USER":33 "$DISPLAY_DIR/display.conf"
  sudo chmod 664 "$DISPLAY_DIR/display.conf"
}

if [ "$PREPARE" -eq 1 ]; then
  prepare_display_dir
  exit 0
fi

if [ "$UNINSTALL" -eq 1 ]; then
  sudo systemctl disable --now dartscorator-display.path dartscorator-kiosk.service 2>/dev/null || true
  sudo rm -f /etc/systemd/system/dartscorator-kiosk.service /usr/local/bin/dartscorator-kiosk-session \
        /usr/local/libexec/dartscorator-browser-power.py \
        /etc/X11/xorg.conf.d/99-dartscorator-vc4.conf \
        /etc/systemd/system/dartscorator-display.path /etc/systemd/system/dartscorator-display.service
  sudo systemctl daemon-reload
  echo "Kiosk service removed (/etc/default/dartscorator-kiosk was kept)."
  exit 0
fi

if [ -z "$URL" ]; then
  port=$(sed -n 's/^WEB_PORT=//p' "$root/.env" 2>/dev/null | tail -n 1)
  URL="http://localhost:${port:-80}/index.html"
fi

if dpkg -s chromium >/dev/null 2>&1; then chromium_pkg=chromium
elif dpkg -s chromium-browser >/dev/null 2>&1; then chromium_pkg=chromium-browser
else
  sudo apt-get update -qq
  if apt-cache show chromium >/dev/null 2>&1; then chromium_pkg=chromium; else chromium_pkg=chromium-browser; fi
fi
packages=(xserver-xorg-core xserver-xorg-input-libinput xserver-xorg-legacy xinit x11-xserver-utils
  openbox "$chromium_pkg" curl fonts-dejavu-core xinput python3)
missing=()
for p in "${packages[@]}"; do dpkg -s "$p" >/dev/null 2>&1 || missing+=("$p"); done
if [ "${#missing[@]}" -gt 0 ]; then
  log "Installing the kiosk packages: ${missing[*]}"
  sudo apt-get update -qq
  sudo apt-get install -y -qq --no-install-recommends "${missing[@]}"
fi

# Optional: lets the pointer disappear while it is not used (Settings, Display); the kiosk works without it
if ! dpkg -s unclutter-xfixes >/dev/null 2>&1; then
  sudo apt-get install -y -qq --no-install-recommends unclutter-xfixes >/dev/null 2>&1 ||
    echo "Note: unclutter-xfixes could not be installed; the pointer will always be visible."
fi

# Let a systemd-started X server run for the kiosk user
printf 'allowed_users=anybody\nneeds_root_rights=yes\n' | sudo tee /etc/X11/Xwrapper.config >/dev/null

# Pi 5 (and Pi 4 with the full KMS driver): the 3D chip (v3d) is /dev/dri/card0 but draws nothing to the screen.
# Without this rule Xorg picks it and stops with "no screens found" (a blinking cursor, kiosk restarting forever).
sudo install -d /etc/X11/xorg.conf.d
sudo tee /etc/X11/xorg.conf.d/99-dartscorator-vc4.conf >/dev/null <<'EOF'
Section "OutputClass"
    Identifier "vc4"
    MatchDriver "vc4"
    Driver "modesetting"
    Option "PrimaryGPU" "true"
EndSection
EOF
sudo usermod -aG video,input,render,tty,audio "$KIOSK_USER" 2>/dev/null || sudo usermod -aG video,input,tty,audio "$KIOSK_USER"

# A desktop image would start its own display manager on the same screen
for dm in lightdm gdm3 sddm; do
  if systemctl is-enabled "$dm.service" >/dev/null 2>&1; then
    echo "Disabling $dm: the kiosk service replaces it."
    sudo systemctl disable --now "$dm.service" || true
  fi
done

log "Installing the kiosk service"
prepare_display_dir
sudo install -m 0755 "$here/kiosk-session.sh" /usr/local/bin/dartscorator-kiosk-session
sudo install -D -m 0644 "$here/browser_power.py" /usr/local/libexec/dartscorator-browser-power.py
if sudo test -f /var/lib/dartscorator/power/kiosk-token; then
  sudo chown "$KIOSK_USER":33 /var/lib/dartscorator/power/kiosk-token
fi

if [ ! -f /etc/default/dartscorator-kiosk ]; then
  sudo tee /etc/default/dartscorator-kiosk >/dev/null <<EOF
# Settings for dartscorator-kiosk.service. Apply changes with: sudo systemctl restart dartscorator-kiosk
KIOSK_URL=$URL
# Extra Chromium flags, e.g. --force-device-scale-factor=1.25
KIOSK_EXTRA_ARGS=
# Extra Xorg arguments. The mouse pointer is set in the app (Settings, Display); -nocursor would hide it for good.
KIOSK_XARGS=
EOF
else
  sudo sed -i "s|^KIOSK_URL=.*|KIOSK_URL=$URL|" /etc/default/dartscorator-kiosk
  # Older installs hid the pointer for good with -nocursor; it is a setting in the app now
  if grep -q '^KIOSK_XARGS=-nocursor$' /etc/default/dartscorator-kiosk; then
    sudo sed -i 's|^KIOSK_XARGS=-nocursor$|KIOSK_XARGS=|; s|^# Xorg arguments\. -nocursor.*|# Extra Xorg arguments. The mouse pointer is set in the app (Settings, Display); -nocursor would hide it for good.|' /etc/default/dartscorator-kiosk
  fi
fi

sudo tee /etc/systemd/system/dartscorator-kiosk.service >/dev/null <<EOF
[Unit]
Description=Dart Scorator kiosk (Xorg + Chromium)
After=systemd-user-sessions.service docker.service network-online.target
Wants=docker.service
Conflicts=getty@tty1.service
After=getty@tty1.service
StartLimitIntervalSec=0

[Service]
User=$KIOSK_USER
PAMName=login
TTYPath=/dev/tty1
TTYReset=yes
TTYVHangup=yes
TTYVTDisallocate=yes
StandardInput=tty
StandardOutput=journal
StandardError=journal
UtmpIdentifier=tty1
UtmpMode=user
EnvironmentFile=-/etc/default/dartscorator-kiosk
ExecStart=/usr/bin/xinit /usr/local/bin/dartscorator-kiosk-session -- :0 vt1 -nolisten tcp \$KIOSK_XARGS
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF

sudo tee /etc/systemd/system/dartscorator-display.service >/dev/null <<EOF
[Unit]
Description=Apply the Dart Scorator display settings (restarts the kiosk)

[Service]
Type=oneshot
ExecStart=/usr/bin/systemctl restart --no-block dartscorator-kiosk.service
EOF

sudo tee /etc/systemd/system/dartscorator-display.path >/dev/null <<EOF
[Unit]
Description=Watch the Dart Scorator display settings

[Path]
PathChanged=$DISPLAY_DIR/display.conf

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable dartscorator-kiosk.service
sudo systemctl enable --now dartscorator-display.path
sudo systemctl restart dartscorator-kiosk.service
sudo rm -f /var/lib/dartscorator/update/desktop-autostart /var/lib/dartscorator/update/desktop-fullscreen
if command -v python3 >/dev/null 2>&1; then
  if [ "$(id -un)" = "$KIOSK_USER" ]; then
    python3 "$here/desktop-launcher.py" --remove
  else
    sudo -H -u "$KIOSK_USER" python3 "$here/desktop-launcher.py" --remove
  fi
fi
sleep 3
systemctl is-active dartscorator-kiosk.service || true

echo "Kiosk enabled: Chromium opens $URL on every boot (needs a screen on the Pi)."
echo "Settings: /etc/default/dartscorator-kiosk   Logs: journalctl -u dartscorator-kiosk -f"
