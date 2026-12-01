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

# Runs inside the X session started by dartscorator-kiosk.service: waits for the web app, then starts Chromium in kiosk mode.
# Settings come from /etc/default/dartscorator-kiosk (KIOSK_URL, KIOSK_EXTRA_ARGS).
URL="${KIOSK_URL:-http://localhost/index.html}"

# Display settings written by the web app (settings page, tab Display) and published modes for it
DISPLAY_DIR="${DISPLAY_SETTINGS_DIR:-/var/lib/dartscorator/display}"
DISPLAY_CONF="$DISPLAY_DIR/display.conf"

# Value of key=value from the settings file; only the file content is read, it is never executed
conf_value() { sed -n "s/^$1=//p" "$DISPLAY_CONF" 2>/dev/null | head -n 1 | tr -d '\r'; }

apply_display() {
  local out mode rot matrix args
  out="$(conf_value output)"; mode="$(conf_value mode)"; rot="$(conf_value rotation)"
  [ -z "$out" ] && out=auto
  [ -z "$mode" ] && mode=auto
  [ -z "$rot" ] && rot=normal
  [[ "$rot" =~ ^(normal|left|right|inverted)$ ]] || rot=normal
  [[ "$mode" =~ ^([0-9]{3,5}x[0-9]{3,5}|auto)$ ]] || mode=auto
  [[ "$out" =~ ^[A-Za-z0-9-]{1,32}$ ]] || out=auto
  if [ "$out" = auto ]; then
    out="$(xrandr --query | awk '$2 == "connected" {print $1; exit}')"
  fi

  if [ -n "$out" ]; then
    args=(--output "$out" --rotate "$rot")
    if [ "$mode" = auto ]; then args+=(--auto); else args+=(--mode "$mode"); fi
    # A mode the monitor rejects must not leave a black screen
    xrandr "${args[@]}" || xrandr --output "$out" --auto --rotate normal || true
  fi

  # Touchscreens do not follow the rotation by themselves
  case "$rot" in
    left) matrix="0 -1 1 1 0 0 0 0 1" ;;
    right) matrix="0 1 0 -1 0 1 0 0 1" ;;
    inverted) matrix="-1 0 1 0 -1 1 0 0 1" ;;
    *) matrix="1 0 0 0 1 0 0 0 1" ;;
  esac
  if command -v xinput >/dev/null 2>&1; then
    xinput list --short 2>/dev/null | grep -i 'touch' | grep -o 'id=[0-9]*' | cut -d= -f2 | while read -r id; do
      # shellcheck disable=SC2086
      xinput set-prop "$id" "Coordinate Transformation Matrix" $matrix 2>/dev/null || true
    done
  fi

  # The settings page reads this to offer the resolutions of the connected monitor
  xrandr --query > "$DISPLAY_DIR/xrandr.txt" 2>/dev/null || true
}

xset s off
xset -dpms
xset s noblank

apply_display

# Mouse pointer: always shown (default) or hidden after a few seconds without movement
xsetroot -cursor_name left_ptr 2>/dev/null || true
if [ "$(conf_value pointer)" = idle ] && command -v unclutter >/dev/null 2>&1; then
  unclutter --timeout 3 --jitter 3 &
fi

# The phone keypad QR code needs the LAN address, which the web container cannot see. Docker's own
# interfaces are left out; refreshed every minute in case the address changes (DHCP, WiFi).
publish_host_info() {
  local tmp="$DISPLAY_DIR/host.txt.tmp"
  {
    echo "hostname=$(hostname)"
    ip -4 -o addr show scope global 2>/dev/null |
      awk '$2 !~ /^(docker|br-|veth)/ { split($4, a, "/"); print "ip=" a[1] }'
  } > "$tmp" 2>/dev/null && mv -f "$tmp" "$DISPLAY_DIR/host.txt"
}
( while true; do publish_host_info; sleep 60; done ) &

command -v openbox >/dev/null 2>&1 && openbox &

# The containers may still be starting after a boot
for _ in $(seq 1 180); do
  curl -fs -o /dev/null --max-time 3 "$URL" && break
  sleep 2
done

BROWSER="$(command -v chromium || command -v chromium-browser || true)"
if [ -z "$BROWSER" ]; then
  echo "Chromium not found" >&2
  exit 1
fi

# Avoid the "Chromium did not shut down correctly" bubble after a power loss
PROFILE="$HOME/.config/dartscorator-kiosk"
mkdir -p "$PROFILE/Default"
# Start with an empty browser cache so a changed page is never shown from an old copy (cookies, local
# storage and the other profile data stay)
rm -rf "$PROFILE/Default/Cache" "$PROFILE/Default/Code Cache" "$PROFILE/Default/GPUCache" \
  "$PROFILE/Default/Service Worker/CacheStorage" "$PROFILE/Default/Service Worker/ScriptCache" \
  "$PROFILE/ShaderCache" "$PROFILE/GrShaderCache" "$PROFILE/GraphiteDawnCache" 2>/dev/null || true
sed -i 's/"exited_cleanly":false/"exited_cleanly":true/; s/"exit_type":"Crashed"/"exit_type":"Normal"/' \
  "$PROFILE/Default/Preferences" "$PROFILE/Local State" 2>/dev/null || true

# Boards with less than 2 GB RAM (Pi 3) get a low-memory browser; Pi 4 / Pi 5 run it normally
LOWMEM_ARGS=""
if [ "$(awk '/^MemTotal:/ {print int($2/1024)}' /proc/meminfo)" -lt 2000 ]; then
  LOWMEM_ARGS="--disable-dev-shm-usage --enable-low-end-device-mode --disk-cache-size=33554432"
fi

LAUNCH_URL="$(python3 /usr/local/libexec/dartscorator-browser-power.py "$PROFILE" "$URL")" || LAUNCH_URL="$URL"

# shellcheck disable=SC2086
exec "$BROWSER" \
  --user-data-dir="$PROFILE" \
  --kiosk \
  --noerrdialogs \
  --disable-infobars \
  --disable-session-crashed-bubble \
  --disable-features=Translate \
  --no-first-run \
  --check-for-update-interval=31536000 \
  --autoplay-policy=no-user-gesture-required \
  --password-store=basic \
  $LOWMEM_ARGS \
  $KIOSK_EXTRA_ARGS \
  "$LAUNCH_URL"
