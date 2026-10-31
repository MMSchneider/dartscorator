#!/usr/bin/env bash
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
