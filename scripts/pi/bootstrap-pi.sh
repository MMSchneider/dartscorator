#!/usr/bin/env bash
# Bootstrap for a fresh Raspberry Pi (64-bit Raspberry Pi OS) when the GitHub repository is PRIVATE.
# It gives the Pi read-only access to the repository, clones it and runs scripts/pi/install-pi.sh
# (which installs Docker, creates .env, builds and starts the app).
#
# Copy this one file to the Pi (the repository is private, so it cannot be downloaded without a login):
#   scp scripts/pi/bootstrap-pi.sh <user>@dartscorator.local:
#   ssh <user>@dartscorator.local
#   bash bootstrap-pi.sh
#
# Options:
#   --repo OWNER/NAME   GitHub repository (default MMSchneider/dartscorator2)
#   --dir PATH          checkout folder (default ~/dartscorator)
#   --branch NAME       branch to check out (default main)
#   --https             use a personal access token over HTTPS instead of an SSH deploy key
#   --hostname NAME     set the Pi's hostname (reachable as NAME.local); without it you are asked
#   --keep-hostname     do not ask, keep the current hostname
#   --                  everything after this is passed to install-pi.sh (e.g. -- --no-build)
set -euo pipefail

REPO="MMSchneider/dartscorator2"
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
if [ "$(uname -m)" != "aarch64" ]; then
  echo "This is a $(uname -m) system. A 64-bit OS (aarch64) is required: re-flash Raspberry Pi OS Lite (64-bit)." >&2
  exit 1
fi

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
  if [ "$MODE" = "ssh" ]; then
    KEY="$HOME/.ssh/dartscorator_deploy"
    ALIAS="github-dartscorator"
    mkdir -p "$HOME/.ssh"; chmod 700 "$HOME/.ssh"

    if [ ! -f "$KEY" ]; then
      log "Creating a deploy key"
      ssh-keygen -t ed25519 -N "" -C "dartscorator-pi-$(hostname)" -f "$KEY" >/dev/null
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
Add this key to GitHub so the Pi can read the private repository:

  1. Open https://github.com/$REPO/settings/keys/new
  2. Title: dartscorator-pi   (leave "Allow write access" UNCHECKED)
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
  else
    cat <<EOF

Create a fine-grained personal access token at https://github.com/settings/personal-access-tokens/new
  Repository access: only $REPO   |   Permissions: Contents = Read-only
EOF
    read -r -s -p "Paste the token (input is hidden): " TOKEN </dev/tty; echo
    [ -n "$TOKEN" ] || { echo "No token given." >&2; exit 1; }
    git config --global credential.helper store
    touch "$HOME/.git-credentials"; chmod 600 "$HOME/.git-credentials"
    printf 'https://%s:%s@github.com\n' "$OWNER" "$TOKEN" >> "$HOME/.git-credentials"
    URL="https://github.com/$REPO.git"
  fi

  log "Cloning $REPO into $DIR"
  git clone --branch "$BRANCH" "$URL" "$DIR"
fi

log "Running the installer"
cd "$DIR"
exec bash scripts/pi/install-pi.sh "${INSTALL_ARGS[@]}"
