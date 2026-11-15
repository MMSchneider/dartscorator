#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
detector="$root/scripts/pi/detect-platform.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

check_platform() {
  local id="$1" id_like="$2" arch="$3" model="$4" expected="$5"
  cat > "$tmp/os-release" <<EOF
ID=$id
ID_LIKE="$id_like"
PRETTY_NAME="Test $id"
VERSION_CODENAME=bookworm
UBUNTU_CODENAME=noble
EOF
  printf '%s\0' "$model" > "$tmp/model"
  (
    export DARTSCORATOR_UNAME_S=Linux DARTSCORATOR_UNAME_M="$arch"
    export DARTSCORATOR_OS_RELEASE_FILE="$tmp/os-release"
    export DARTSCORATOR_MODEL_FILE="$tmp/model" DARTSCORATOR_CPUINFO_FILE=/dev/null
    # shellcheck source=/dev/null
    . "$detector"
    actual="$DARTSCORATOR_DISTRO_ID|$DARTSCORATOR_APT_FAMILY|$DARTSCORATOR_ARCH_FAMILY|$DARTSCORATOR_IS_PI"
    [ "$actual" = "$expected" ] || { echo "Expected $expected, got $actual" >&2; exit 1; }
  )
}

check_platform ubuntu "debian" x86_64 "Generic PC" "ubuntu|ubuntu|amd64|0"
check_platform linuxmint "ubuntu debian" x86_64 "Generic PC" "linuxmint|ubuntu|amd64|0"
check_platform debian "" aarch64 "Generic ARM server" "debian|debian|arm64|0"
check_platform raspbian "debian" aarch64 "Raspberry Pi 5 Model B" "raspbian|debian|arm64|1"

cat > "$tmp/os-release" <<'EOF'
ID=fedora
PRETTY_NAME=Fedora
EOF
if DARTSCORATOR_UNAME_S=Linux DARTSCORATOR_UNAME_M=x86_64 \
   DARTSCORATOR_OS_RELEASE_FILE="$tmp/os-release" DARTSCORATOR_MODEL_FILE=/dev/null \
   DARTSCORATOR_CPUINFO_FILE=/dev/null bash -c '. "$1"' _ "$detector" 2>/dev/null; then
  echo "Unsupported Fedora test unexpectedly succeeded" >&2
  exit 1
fi

if DARTSCORATOR_UNAME_S=Linux DARTSCORATOR_UNAME_M=armv7l \
   DARTSCORATOR_OS_RELEASE_FILE="$tmp/os-release" DARTSCORATOR_MODEL_FILE=/dev/null \
   DARTSCORATOR_CPUINFO_FILE=/dev/null bash -c '. "$1"' _ "$detector" 2>/dev/null; then
  echo "Unsupported 32-bit architecture test unexpectedly succeeded" >&2
  exit 1
fi

echo "Platform detection tests passed."
