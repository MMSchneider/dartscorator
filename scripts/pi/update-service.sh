#!/usr/bin/env bash
# Host side of the "Software update" buttons in the settings page. Started as root by dartscorator-update.service
# when the web app writes a request ("check" or "install") into the shared folder.
#
#   check    git fetch and write the result (current version, new commits) to status.txt
#   install  run scripts/pi/update-pi.sh, then check again
#
# Shared folder (mounted into the web container as data/update): request (written by the web app),
# status.txt and update.log (written here, read by the web app).
set -uo pipefail

REPO="${DARTSCORATOR_DIR:?DARTSCORATOR_DIR is not set}"
DIR="${DARTS_UPDATE_DIR:-/var/lib/dartscorator/update}"
REQ="$DIR/request"
STATUS="$DIR/status.txt"
LOG="$DIR/update.log"

OWNER="$(stat -c %U "$REPO")"
HOME_DIR="$(getent passwd "$OWNER" | cut -d: -f6)"
# git runs as the owner of the checkout: the GitHub deploy key belongs to that user
OWN=(runuser -u "$OWNER" -- env HOME="$HOME_DIR")
git_() { "${OWN[@]}" git -C "$REPO" "$@"; }

# A second request while one is running is ignored; the page shows the running one
exec 9>"${DARTS_UPDATE_LOCK:-/run/dartscorator-update.lock}"
flock -n 9 || exit 0

action="$(tr -dc 'a-z' < "$REQ" 2>/dev/null | head -c 20)"
[ -n "$action" ] || exit 0
: > "$REQ"

# write_status STATE MESSAGE [extra key=value lines...]; replaced atomically so the web app never reads half a file
write_status() {
  local state="$1" message="$2"; shift 2
  {
    echo "state=$state"
    echo "message=$(printf '%s' "$message" | tr -d '\r\n' | cut -c1-300)"
    echo "time=$(date -Iseconds)"
    for line in "$@"; do printf '%s\n' "$line" | tr -d '\r' | cut -c1-300; done
  } > "$STATUS.tmp"
  chmod 644 "$STATUS.tmp"
  mv -f "$STATUS.tmp" "$STATUS"
}

do_check() {
  local success_message="${1:-}" out branch current remote behind ahead commits=()
  write_status checking "Checking GitHub..."
  if ! out="$(timeout 90 "${OWN[@]}" git -C "$REPO" fetch --quiet origin 2>&1)"; then
    write_status error "Cannot reach GitHub: ${out//$'\n'/ }"
    return 1
  fi
  branch="$(git_ rev-parse --abbrev-ref HEAD)"
  if [ "$branch" = HEAD ] || ! git_ rev-parse --verify -q "origin/$branch" >/dev/null; then
    write_status error "The checkout is not on a branch that exists on GitHub ($branch)"
    return 1
  fi
  current="$(git_ log -1 --format='%h %cs %s' HEAD)"
  remote="$(git_ log -1 --format='%h %cs %s' "origin/$branch")"
  behind="$(git_ rev-list --count "HEAD..origin/$branch")"
  ahead="$(git_ rev-list --count "origin/$branch..HEAD")"
  while IFS= read -r line; do commits+=("commit=$line"); done \
    < <(git_ log "HEAD..origin/$branch" -n 15 --format='%h %cs %s')
  write_status idle "$success_message" "branch=$branch" "current=$current" "remote=$remote" \
    "behind=$behind" "ahead=$ahead" "${commits[@]}"
}

case "$action" in
  check)
    do_check
    ;;
  install)
    write_status updating "Installing the update. The app restarts; this takes up to 20 minutes depending on your Pi. Do not switch the Pi off."
    if bash "$REPO/scripts/pi/update-pi.sh" > "$LOG" 2>&1; then
      do_check "Update installed."
    else
      write_status error "The update failed, see the log below"
    fi
    chmod 644 "$LOG" 2>/dev/null || true
    ;;
  *)
    write_status error "Unknown request '$action'"
    ;;
esac

# Failures are reported through status.txt, the unit itself did its job
exit 0
