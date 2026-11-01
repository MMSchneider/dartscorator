#!/usr/bin/env bash
# Runs inside the X session started by dartscorator-kiosk.service: waits for the web app, then starts Chromium in kiosk mode.
# Settings come from /etc/default/dartscorator-kiosk (KIOSK_URL, KIOSK_EXTRA_ARGS).
URL="${KIOSK_URL:-http://localhost/index.html}"

xset s off
xset -dpms
xset s noblank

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
sed -i 's/"exited_cleanly":false/"exited_cleanly":true/; s/"exit_type":"Crashed"/"exit_type":"Normal"/' \
  "$PROFILE/Default/Preferences" "$PROFILE/Local State" 2>/dev/null || true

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
  $KIOSK_EXTRA_ARGS \
  "$URL"
