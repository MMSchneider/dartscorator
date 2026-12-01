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

# Bootstrap for a fresh 64-bit Raspberry Pi OS, Ubuntu, Linux Mint or Debian system. It checks
# whether the GitHub repository is public, requests read-only access only when it is private, clones
# it and runs install.sh.
# (which installs Docker, creates .env, builds and starts the app).
#
# Copy this one file to the target machine:
#   scp bootstrap.sh <user>@dartscorator.local:
#   ssh <user>@dartscorator.local
#   bash bootstrap.sh
#
# Options:
#   --repo OWNER/NAME   GitHub repository (default MMSchneider/dartscorator)
#   --dir PATH          checkout folder (default ~/dartscorator)
#   --branch NAME       branch to check out (default main)
#   --https             use a personal access token over HTTPS instead of an SSH deploy key
#   --hostname NAME     set the machine's hostname (reachable as NAME.local)
#   --keep-hostname     do not ask, keep the current hostname
#   --yes               use defaults and flags without the setup wizard
#   --verbose | --quiet  choose detailed output or progress only
#   --                  everything after this is passed to install.sh (e.g. -- --with-ai-models)
set -euo pipefail

REPO="MMSchneider/dartscorator"
DIR="$HOME/dartscorator"
BRANCH="main"
MODE="ssh"
INSTALL_ARGS=()
BOOTSTRAP_VERBOSE=0
while [ $# -gt 0 ]; do
  case "$1" in
    --repo) REPO="${2:?--repo needs a value}"; shift ;;
    --dir) DIR="${2:?--dir needs a value}"; shift ;;
    --branch) BRANCH="${2:?--branch needs a value}"; shift ;;
    --https) MODE="https" ;;
    --hostname) INSTALL_ARGS+=(--hostname "${2:?--hostname needs a value}"); shift ;;
    --keep-hostname) INSTALL_ARGS+=(--keep-hostname) ;;
    --yes|--non-interactive) INSTALL_ARGS+=("$1") ;;
    --verbose) BOOTSTRAP_VERBOSE=1; INSTALL_ARGS+=("$1") ;;
    --quiet) BOOTSTRAP_VERBOSE=0; INSTALL_ARGS+=("$1") ;;
    --) shift; INSTALL_ARGS+=("$@"); break ;;
    -h|--help) sed -n '2,/^set -euo pipefail/{ /^set -euo pipefail/d; p; }' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
  shift
done
for arg in "${INSTALL_ARGS[@]}"; do
  case "$arg" in
    --verbose) BOOTSTRAP_VERBOSE=1 ;;
    --quiet) BOOTSTRAP_VERBOSE=0 ;;
  esac
done

if [ "$(id -u)" -eq 0 ]; then
  echo "Run as a normal user (it uses sudo where needed), not as root." >&2
  exit 1
fi
if [ "$(uname -s)" != "Linux" ] || [ ! -r /etc/os-release ]; then
  echo "This setup requires Linux (Ubuntu, Linux Mint, Debian or Raspberry Pi OS)." >&2
  exit 1
fi
# shellcheck disable=SC1091
. /etc/os-release
case "${ID:-}:${ID_LIKE:-}" in
  ubuntu:*|linuxmint:*|debian:*|raspbian:*|*:ubuntu*|*:debian*) ;;
  *) echo "Unsupported Linux distribution: ${PRETTY_NAME:-${ID:-unknown}}." >&2; exit 1 ;;
esac
case "$(uname -m)" in
  x86_64|amd64|aarch64|arm64) ;;
  *) echo "Unsupported architecture '$(uname -m)'. A 64-bit x86_64 or aarch64 OS is required." >&2; exit 1 ;;
esac

if [[ -t 1 && ${TERM:-dumb} != dumb && -z ${NO_COLOR:-} ]]; then
  log() { printf '\n\033[1;36m%s\033[0m\n' "$*"; }
else
  log() { printf '\n%s\n' "$*"; }
fi
bootstrap_log="$HOME/dartscorator-bootstrap.log"
(umask 077; touch "$bootstrap_log")
run() {
  if [[ "$BOOTSTRAP_VERBOSE" == 1 ]]; then
    "$@" 2>&1 | tee -a "$bootstrap_log"
  elif ! "$@" >>"$bootstrap_log" 2>&1; then
    printf 'Source preparation failed. See %s\n' "$bootstrap_log" >&2
    tail -n 12 "$bootstrap_log" >&2
    return 1
  fi
}
OWNER="${REPO%%/*}"

log "Preparing the Dart Scorator source. The setup wizard opens once the code is ready."
sudo -v
if command -v cloud-init >/dev/null 2>&1; then
  sudo cloud-init status --wait >/dev/null 2>&1 || true
fi

log "[1/2] Preparing Git and download tools"
run sudo apt-get update
run sudo env DEBIAN_FRONTEND=noninteractive apt-get install -y git curl openssh-client ca-certificates

log "[2/2] Getting Dart Scorator"
if [ -d "$DIR/.git" ]; then
  log "$DIR is already a checkout, updating it"
  run git -C "$DIR" pull --ff-only
else
  PUBLIC_URL="https://github.com/$REPO.git"
  log "Checking whether $REPO is public"
  if GIT_TERMINAL_PROMPT=0 git ls-remote "$PUBLIC_URL" >/dev/null 2>&1; then
    MODE="public"
    URL="$PUBLIC_URL"
    echo "The repository is public; no deploy key or access token is needed."
  fi

  if [ "$MODE" = "ssh" ]; then
    KEY="$HOME/.ssh/dartscorator_deploy"
    ALIAS="github-dartscorator"
    mkdir -p "$HOME/.ssh"; chmod 700 "$HOME/.ssh"

    if [ ! -f "$KEY" ]; then
      log "Creating a deploy key"
      ssh-keygen -t ed25519 -N "" -C "dartscorator-$(hostname)" -f "$KEY" >/dev/null
    fi
    if ! grep -q "^Host $ALIAS\$" "$HOME/.ssh/config" 2>/dev/null; then
      cat >> "$HOME/.ssh/config" <<EOF

Host $ALIAS
  HostName github.com
  User git
  IdentityFile $KEY
  IdentitiesOnly yes
  StrictHostKeyChecking accept-new
EOF
      chmod 600 "$HOME/.ssh/config"
    fi

    # ssh -T exits with 1 even on success, so test the greeting text, not the exit status
    can_access() {
      local out
      out="$(ssh -o BatchMode=yes -T "$ALIAS" 2>&1 || true)"
      [[ "$out" == *"successfully authenticated"* ]]
    }
    if ! can_access; then
      cat <<EOF

------------------------------------------------------------------------------
Add this key to GitHub so this machine can read the private repository:

  1. Open https://github.com/$REPO/settings/keys/new
  2. Title: dartscorator-$(hostname)   (leave "Allow write access" UNCHECKED)
  3. Paste the key below and click "Add key"

$(cat "$KEY.pub")
------------------------------------------------------------------------------
EOF
      until can_access; do
        read -r -p "Press Enter once the key is added (Ctrl+C to abort)... " _ </dev/tty
        can_access || echo "GitHub does not accept the key yet."
      done
    fi
    URL="git@$ALIAS:$REPO.git"
  elif [ "$MODE" = "https" ]; then
    cat <<EOF

Create a fine-grained personal access token at https://github.com/settings/personal-access-tokens/new
  Repository access: only $REPO   |   Permissions: Contents = Read-only
EOF
    read -r -s -p "Paste the token (input is hidden): " TOKEN </dev/tty; echo
    [ -n "$TOKEN" ] || { echo "No token given." >&2; exit 1; }
    git config --global credential.helper store
    touch "$HOME/.git-credentials"; chmod 600 "$HOME/.git-credentials"
    printf 'https://%s:%s@github.com\n' "$OWNER" "$TOKEN" >> "$HOME/.git-credentials"
    URL="$PUBLIC_URL"
  fi

  log "Cloning $REPO into $DIR"
  run git clone --branch "$BRANCH" "$URL" "$DIR"
fi

log "Running the installer"
cd "$DIR"
if [ -f install.sh ]; then
  exec bash install.sh "${INSTALL_ARGS[@]}"
fi
exec bash scripts/pi/install-pi.sh "${INSTALL_ARGS[@]}"
