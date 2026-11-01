#!/usr/bin/env bash
# Enables (or disables) the Dartkeypad bridge: the optional `keyserver` container that passes the USB keypad
# to the web page. Finds the USB serial adapter, writes COMPOSE_PROFILES / KEYPAD_DEVICE into .env, builds and
# starts the container. Safe to re-run.
#
#   bash scripts/pi/setup-keypad.sh [--device /dev/serial/by-id/usb-XXXX] [--off]
#
#   --device PATH   use this device instead of the first one in /dev/serial/by-id
#   --off           disable the bridge again (the keypad stays plugged in, nothing else changes)
set -euo pipefail

DEVICE=""
OFF=0
while [ $# -gt 0 ]; do
  case "$1" in
    --device) DEVICE="${2:?--device needs a value}"; shift ;;
    --off) OFF=1 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
  shift
done

cd "$(cd "$(dirname "$(readlink -f "$0")")/../.." && pwd)"
[ -f .env ] || { echo "No .env here: run the installer first." >&2; exit 1; }
if docker info >/dev/null 2>&1; then DOCKER=(docker); else DOCKER=(sudo docker); fi

# Sets key=value in .env: replaces the line, or the commented example, or appends
set_env() {
  local key="$1" value="$2"
  if grep -q "^${key}=" .env; then sed -i "s|^${key}=.*|${key}=${value}|" .env
  elif grep -q "^#${key}=" .env; then sed -i "s|^#${key}=.*|${key}=${value}|" .env
  else echo "${key}=${value}" >> .env
  fi
}

current_profiles="$(sed -n 's/^COMPOSE_PROFILES=//p' .env | tail -n 1)"

if [ "$OFF" -eq 1 ]; then
  rest="$(echo ",${current_profiles}," | sed 's/,keypad,/,/g; s/^,//; s/,$//; s/,,*/,/g')"
  if [ -n "$rest" ]; then set_env COMPOSE_PROFILES "$rest"; else sed -i '/^COMPOSE_PROFILES=/d' .env; fi
  "${DOCKER[@]}" compose rm -sf keyserver >/dev/null 2>&1 || true
  echo "Keypad bridge disabled."
  exit 0
fi

if [ -z "$DEVICE" ]; then
  DEVICE="$(ls /dev/serial/by-id/* 2>/dev/null | head -n 1 || true)"
fi
if [ -z "$DEVICE" ] || [ ! -e "$DEVICE" ]; then
  echo "No USB serial device found. Plug the keypad in and run this again." >&2
  echo "(USB devices now: $(lsusb 2>/dev/null | grep -vi 'root hub' | cut -d' ' -f6- | tr '\n' ';'))" >&2
  exit 1
fi

case ",${current_profiles}," in
  *,keypad,*) ;;
  *) set_env COMPOSE_PROFILES "${current_profiles:+${current_profiles},}keypad" ;;
esac
set_env KEYPAD_DEVICE "$DEVICE"
echo "Keypad device: $DEVICE"

"${DOCKER[@]}" compose up -d --build keyserver
sleep 3
"${DOCKER[@]}" compose logs --tail 8 keyserver || true
echo "Done. The browser connects to the keypad on port 8080 of this Pi."
