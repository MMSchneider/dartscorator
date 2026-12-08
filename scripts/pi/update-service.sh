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

# Host side of the "Software update" buttons in the settings page. Started as root by dartscorator-update.service
# when the web app writes a request ("check" or "install") into the shared folder.
#
#   check             git fetch and write the result (current version, new commits) to status.txt
#   install           run scripts/pi/update-pi.sh, then check again
#   install-release:X select tag X, run scripts/pi/update-pi.sh, then check again
#   install-branch:X  switch to an allowed update channel branch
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

action="$(tr -d '\r\n' < "$REQ" 2>/dev/null | head -c 120)"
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
  local success_message="${1:-}" out branch current app_version remote behind ahead main_behind commits=()
  write_status checking "Checking GitHub..."
  if ! out="$(timeout 90 "${OWN[@]}" git -C "$REPO" fetch --quiet --tags origin 2>&1)"; then
    write_status error "Cannot reach GitHub: ${out//$'\n'/ }"
    return 1
  fi
  branch="$(git_ rev-parse --abbrev-ref HEAD)"
  current="$(git_ log -1 --format='%h %cs %s' HEAD)"
  app_version="$(git_ show HEAD:VERSION 2>/dev/null | tr -d '\r\n' || true)"
  main_behind="$(git_ rev-list --count HEAD..origin/main 2>/dev/null || printf '0')"
  local releases=() channels=("channel=main|Latest changes (preview)")
  while IFS=$'\t' read -r tag date subject; do
    [ -n "$tag" ] || continue
    releases+=("release=$tag|$date|$subject")
  done < <(git_ for-each-ref --sort=-version:refname --format='%(refname:short)%09%(creatordate:short)%09%(subject)' refs/tags/v* | head -n 20)
  while IFS= read -r channel_branch; do
    [ -n "$channel_branch" ] || continue
    channel_branch="${channel_branch#origin/}"
    # origin/HEAD is only a pointer and main is already listed first
    case "$channel_branch" in origin|HEAD|main) continue ;; esac
    channels+=("channel=$channel_branch|Preview branch")
  done < <(git_ for-each-ref --sort=refname --format='%(refname:short)' 'refs/remotes/origin/*')
  if [ "$branch" = HEAD ]; then
    local current_release
    current_release="$(git_ describe --tags --exact-match --match 'v*' HEAD 2>/dev/null || true)"
    write_status idle "$success_message" "branch=detached" "current=$current" "app_version=$app_version" "current_release=$current_release" \
      "remote=$current" "behind=0" "ahead=0" "main_behind=$main_behind" "${channels[@]}" "${releases[@]}"
    return
  fi
  if ! git_ rev-parse --verify -q "origin/$branch" >/dev/null; then
    write_status error "The checkout is not on a branch that exists on GitHub ($branch)"
    return 1
  fi
  remote="$(git_ log -1 --format='%h %cs %s' "origin/$branch")"
  behind="$(git_ rev-list --count "HEAD..origin/$branch")"
  ahead="$(git_ rev-list --count "origin/$branch..HEAD")"
  while IFS= read -r line; do commits+=("commit=$line"); done \
    < <(git_ log "HEAD..origin/$branch" -n 15 --format='%h %cs %s')
  write_status idle "$success_message" "branch=$branch" "current=$current" "app_version=$app_version" "remote=$remote" \
    "behind=$behind" "ahead=$ahead" "main_behind=$main_behind" "${channels[@]}" "${releases[@]}" "${commits[@]}"
}

case "$action" in
  check)
    do_check
    ;;
  install)
    write_status updating "Installing the update. The app restarts; this can take several minutes. Do not switch the Linux system off."
    if bash "$REPO/scripts/pi/update-pi.sh" > "$LOG" 2>&1; then
      do_check "Update installed."
    else
      write_status error "The update failed, see the log below"
    fi
    chmod 644 "$LOG" 2>/dev/null || true
    ;;
  install-release:*)
    tag="${action#install-release:}"
    if ! git_ check-ref-format "refs/tags/$tag" >/dev/null 2>&1 || [[ "$tag" != v* ]]; then
      write_status error "Invalid release tag '$tag'"
    elif ! version_file="$(git_ show "$tag:VERSION" 2>/dev/null | tr -d '\r\n')" || [ "$version_file" != "${tag#v}" ]; then
      write_status error "Release $tag is missing a matching VERSION file (expected ${tag#v})"
    else
      write_status updating "Installing release $tag. The app restarts; do not switch the Pi off."
      if DARTSCORATOR_TARGET_REF="$tag" bash "$REPO/scripts/pi/update-pi.sh" > "$LOG" 2>&1; then
        do_check "Release $tag installed."
      else
        write_status error "The release update failed, see the log below"
      fi
      chmod 644 "$LOG" 2>/dev/null || true
    fi
    ;;
  install-branch:*)
    target_branch="${action#install-branch:}"
    if [[ ! "$target_branch" =~ ^[0-9A-Za-z][0-9A-Za-z._/-]{0,99}$ || "$target_branch" == *..* || "$target_branch" == *// ]]; then
      write_status error "Invalid update channel '$target_branch'"
      exit 0
    fi
    if ! git_ rev-parse --verify -q "origin/$target_branch" >/dev/null; then
      write_status error "Update channel '$target_branch' does not exist on GitHub"
    else
      write_status updating "Switching to update channel $target_branch. The app restarts; do not switch the Linux system off."
      if DARTSCORATOR_TARGET_BRANCH="$target_branch" bash "$REPO/scripts/pi/update-pi.sh" > "$LOG" 2>&1; then
        do_check "Update channel $target_branch installed."
      else
        write_status error "The update-channel switch failed, see the log below"
      fi
      chmod 644 "$LOG" 2>/dev/null || true
    fi
    ;;
  *)
    write_status error "Unknown request '$action'"
    ;;
esac

# Failures are reported through status.txt, the unit itself did its job
exit 0
