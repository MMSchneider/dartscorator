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

# Audio watchdog for the Dart Scorator Raspberry Pi.
#
# Runs every minute from audio-watchdog.timer (see install-audio-watchdog.sh). It plays a silent test sound
# the same way the app does (SoX "play", as the web server user). If that fails repeatedly, it repairs the
# audio subsystem step by step:
#   1. restart the sound servers (PulseAudio / PipeWire) and restore the ALSA mixer
#   2. reload the sound kernel modules
#   3. reboot the Pi (only if ALLOW_REBOOT=yes, at most once per REBOOT_MIN_INTERVAL seconds)
# Settings can be overridden in /etc/default/audio-watchdog. DRY_RUN=yes only logs the repair actions.

set -u

PLAY_USER="${PLAY_USER:-www-data}"          # user that plays the sounds (the web server user)
TEST_TIMEOUT="${TEST_TIMEOUT:-10}"          # seconds before the test sound counts as hanging
FAIL_THRESHOLD="${FAIL_THRESHOLD:-2}"       # consecutive failed checks before the first repair
SND_MODULES="${SND_MODULES:-snd_usb_audio snd_bcm2835}"  # kernel modules reloaded in step 2
ALLOW_REBOOT="${ALLOW_REBOOT:-no}"
REBOOT_MIN_INTERVAL="${REBOOT_MIN_INTERVAL:-21600}"      # seconds between two watchdog reboots
MIN_UPTIME="${MIN_UPTIME:-300}"             # never reboot in the first seconds after boot
DRY_RUN="${DRY_RUN:-no}"
STATE_DIR="${STATE_DIR:-/var/lib/audio-watchdog}"
FAIL_FILE="${FAIL_FILE:-/run/audio-watchdog.fails}"
LOCK_FILE="${LOCK_FILE:-/run/audio-watchdog.lock}"

log() { echo "audio-watchdog: $*"; }

run() {
  if [ "$DRY_RUN" = "yes" ]; then
    log "[dry run] $*"
  else
    "$@"
  fi
}

# Returns 0 if sound can be played. A busy device means the app is playing right now, which is fine.
audio_ok() {
  if ! command -v play >/dev/null 2>&1; then
    log "SoX 'play' is not installed, cannot check audio"
    return 0
  fi
  local output rc
  output="$(timeout "$TEST_TIMEOUT" runuser -u "$PLAY_USER" -- \
    play -q -n -c 2 synth 0.2 sine 100 vol 0 2>&1)"
  rc=$?
  if [ "$rc" -eq 0 ]; then return 0; fi
  if echo "$output" | grep -qi "busy"; then return 0; fi
  if [ "$rc" -eq 124 ]; then
    log "test sound timed out after ${TEST_TIMEOUT}s"
  else
    log "test sound failed (exit $rc): $(echo "$output" | tr '\n' ' ' | cut -c1-200)"
  fi
  return 1
}

# Names of users that have a running sound server session (PipeWire / PulseAudio run per user)
sound_session_users() {
  local dir
  for dir in /run/user/*; do
    [ -d "$dir" ] || continue
    if [ -S "$dir/pulse/native" ] || [ -S "$dir/pipewire-0" ]; then
      id -nu "$(basename "$dir")" 2>/dev/null
    fi
  done
}

restart_sound_servers() {
  local user
  log "restarting sound servers"
  if systemctl is-enabled pulseaudio.service >/dev/null 2>&1; then
    run systemctl restart pulseaudio.service
  fi
  for user in $(sound_session_users); do
    run systemctl --user --machine="${user}@" restart pipewire.service pipewire-pulse.service \
      wireplumber.service pulseaudio.service 2>/dev/null || true
  done
  if systemctl cat alsa-restore.service >/dev/null 2>&1; then
    run systemctl restart alsa-restore.service || true
  else
    run alsactl restore || true
  fi
}

reload_sound_modules() {
  local module loaded=""
  for module in $SND_MODULES; do
    if awk '{print $1}' /proc/modules | grep -qx "$module"; then
      loaded="$loaded $module"
    fi
  done
  if [ -z "$loaded" ]; then
    log "none of the sound modules ($SND_MODULES) is loaded"
    return 1
  fi
  log "reloading sound modules:$loaded"
  run systemctl stop pulseaudio.service 2>/dev/null || true
  for module in $loaded; do
    run modprobe -r "$module" || log "could not unload $module (still in use?)"
  done
  sleep 2
  for module in $loaded; do
    run modprobe "$module" || true
  done
  sleep 2
  restart_sound_servers
}

reboot_allowed() {
  [ "$ALLOW_REBOOT" = "yes" ] || return 1
  local uptime_s now last
  uptime_s="$(cut -d. -f1 /proc/uptime)"
  [ "$uptime_s" -ge "$MIN_UPTIME" ] || return 1
  now="$(date +%s)"
  last="$(cat "$STATE_DIR/last-reboot" 2>/dev/null || echo 0)"
  [ $((now - last)) -ge "$REBOOT_MIN_INTERVAL" ]
}

main() {
  mkdir -p "$STATE_DIR"
  # Only one instance at a time
  exec 9>"$LOCK_FILE"
  flock -n 9 || exit 0

  local fails
  if audio_ok; then
    if [ -f "$FAIL_FILE" ]; then
      log "audio is working again"
      rm -f "$FAIL_FILE"
    fi
    exit 0
  fi

  fails="$(cat "$FAIL_FILE" 2>/dev/null || echo 0)"
  fails=$((fails + 1))
  echo "$fails" >"$FAIL_FILE"
  if [ "$fails" -lt "$FAIL_THRESHOLD" ]; then
    log "audio check failed ($fails/$FAIL_THRESHOLD), waiting for the next check"
    exit 0
  fi

  # Repair steps over the following checks. After step 3 the cycle repeats every 15 checks.
  case $(((fails - FAIL_THRESHOLD) % 15)) in
    0)
      log "audio is down, step 1: restart sound servers"
      restart_sound_servers
      ;;
    1)
      log "audio still down, step 2: reload sound kernel modules"
      reload_sound_modules || true
      ;;
    2)
      if reboot_allowed; then
        log "audio still down, step 3: rebooting"
        date +%s >"$STATE_DIR/last-reboot"
        run systemctl reboot
      else
        log "audio still down, reboot not allowed (ALLOW_REBOOT=$ALLOW_REBOOT)"
      fi
      ;;
  esac

  if audio_ok; then
    log "audio recovered"
    rm -f "$FAIL_FILE"
  fi
}

main "$@"
