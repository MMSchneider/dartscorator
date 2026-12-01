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

# Installs (or removes with --uninstall) the audio watchdog on the Raspberry Pi. Run as root:
#   sudo ./install-audio-watchdog.sh
set -eu

if [ "$(id -u)" -ne 0 ]; then
  echo "Please run as root: sudo $0 $*" >&2
  exit 1
fi

here="$(cd "$(dirname "$0")" && pwd)"

if [ "${1:-}" = "--uninstall" ]; then
  systemctl disable --now audio-watchdog.timer 2>/dev/null || true
  rm -f /etc/systemd/system/audio-watchdog.service /etc/systemd/system/audio-watchdog.timer \
        /usr/local/sbin/audio-watchdog.sh
  systemctl daemon-reload
  echo "Audio watchdog removed (settings in /etc/default/audio-watchdog were kept)."
  exit 0
fi

if ! command -v play >/dev/null 2>&1; then
  echo "SoX is missing, the app needs it to play sounds: sudo apt install sox libsox-fmt-all" >&2
  exit 1
fi

install -m 0755 "$here/audio-watchdog.sh" /usr/local/sbin/audio-watchdog.sh
install -m 0644 "$here/audio-watchdog.service" /etc/systemd/system/audio-watchdog.service
install -m 0644 "$here/audio-watchdog.timer" /etc/systemd/system/audio-watchdog.timer

if [ ! -f /etc/default/audio-watchdog ]; then
  cat >/etc/default/audio-watchdog <<'EOF'
# Settings of the audio watchdog (see docs/pi-audio-watchdog.md)
# User that plays the sounds (the web server user)
PLAY_USER=www-data
# Allow step 3, a reboot of the Pi, when restarting the audio subsystem did not help (at most once per 6 hours)
ALLOW_REBOOT=no
# Sound kernel modules that are reloaded in step 2 (only loaded ones are touched)
SND_MODULES="snd_usb_audio snd_bcm2835"
EOF
fi

systemctl daemon-reload
systemctl enable --now audio-watchdog.timer
echo "Audio watchdog installed. Status: systemctl status audio-watchdog.timer"
echo "Log:                          journalctl -u audio-watchdog -f"
