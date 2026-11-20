#!/usr/bin/env bash
# Bootstrap for a fresh 64-bit Raspberry Pi OS, Ubuntu, Linux Mint or Debian system. It checks
# whether the GitHub repository is public, requests read-only access only when it is private, clones
# it and runs scripts/pi/install-pi.sh. The historical filename is kept for existing Pi instructions.
# (which installs Docker, creates .env, builds and starts the app).
#
# Copy this one file to the target machine:
#   scp scripts/pi/bootstrap-pi.sh <user>@dartscorator.local:
#   ssh <user>@dartscorator.local
#   bash bootstrap-pi.sh
#
# Options:
#   --repo OWNER/NAME   GitHub repository (default MMSchneider/dartscorator)
#   --dir PATH          checkout folder (default ~/dartscorator)
#   --branch NAME       branch to check out (default main)
#   --https             use a personal access token over HTTPS instead of an SSH deploy key
#   --hostname NAME     set the machine's hostname (reachable as NAME.local); without it you are asked on a Pi
#   --keep-hostname     do not ask, keep the current hostname
#   --                  everything after this is passed to install-pi.sh (e.g. -- --with-ai-models)
set -euo pipefail

REPO="MMSchneider/dartscorator"
DIR="$HOME/dartscorator"
BRANCH="main"
MODE="ssh"
INSTALL_ARGS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --repo) REPO="${2:?--repo needs a value}"; shift ;;
    --dir) DIR="${2:?--dir needs a value}"; shift ;;
    --branch) BRANCH="${2:?--branch needs a value}"; shift ;;
    --https) MODE="https" ;;
    --hostname) INSTALL_ARGS+=(--hostname "${2:?--hostname needs a value}"); shift ;;
    --keep-hostname) INSTALL_ARGS+=(--keep-hostname) ;;
    --) shift; INSTALL_ARGS+=("$@"); break ;;
    -h|--help) sed -n '2,19p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
  shift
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

log() { printf '\n==> %s\n' "$*"; }
OWNER="${REPO%%/*}"

log "Waiting for the first-boot setup to finish"
if command -v cloud-init >/dev/null 2>&1; then
  sudo cloud-init status --wait >/dev/null 2>&1 || true
fi

log "Installing git and curl"
sudo apt-get update -qq
sudo apt-get install -y -qq git curl openssh-client ca-certificates

if [ -d "$DIR/.git" ]; then
  log "$DIR is already a checkout, updating it"
  git -C "$DIR" pull --ff-only
else
  PUBLIC_URL="https://github.com/$REPO.git"
  log "Checking whether $REPO is public"
  if git ls-remote "$PUBLIC_URL" >/dev/null 2>&1; then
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
  git clone --branch "$BRANCH" "$URL" "$DIR"
fi

log "Running the installer"
cd "$DIR"
exec bash scripts/pi/install-pi.sh "${INSTALL_ARGS[@]}"
