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

# Detect the supported installation platform. This file is sourced by the installer.
# It intentionally does not change the system.

OS_RELEASE_FILE="${DARTSCORATOR_OS_RELEASE_FILE:-/etc/os-release}"
CPUINFO_FILE="${DARTSCORATOR_CPUINFO_FILE:-/proc/cpuinfo}"
MODEL_FILE="${DARTSCORATOR_MODEL_FILE:-/proc/device-tree/model}"

if [ "${DARTSCORATOR_UNAME_S:-$(uname -s)}" != "Linux" ]; then
  echo "Dart Scorator setup supports Linux only (Ubuntu, Linux Mint, Debian or Raspberry Pi OS)." >&2
  return 1
fi
if [ ! -r "$OS_RELEASE_FILE" ]; then
  echo "Cannot detect the Linux distribution: $OS_RELEASE_FILE is missing." >&2
  return 1
fi

# shellcheck disable=SC1090
. "$OS_RELEASE_FILE"
DARTSCORATOR_DISTRO_ID="${ID:-unknown}"
DARTSCORATOR_DISTRO_NAME="${PRETTY_NAME:-${NAME:-$DARTSCORATOR_DISTRO_ID}}"
DARTSCORATOR_DISTRO_LIKE=" ${ID_LIKE:-} "
DARTSCORATOR_ARCH="${DARTSCORATOR_UNAME_M:-$(uname -m)}"

case "$DARTSCORATOR_ARCH" in
  x86_64|amd64) DARTSCORATOR_ARCH_FAMILY=amd64 ;;
  aarch64|arm64) DARTSCORATOR_ARCH_FAMILY=arm64 ;;
  *)
    echo "Unsupported architecture '$DARTSCORATOR_ARCH'. A 64-bit x86_64 or aarch64 Linux installation is required." >&2
    return 1
    ;;
esac

case "$DARTSCORATOR_DISTRO_ID" in
  ubuntu|linuxmint) DARTSCORATOR_APT_FAMILY=ubuntu ;;
  debian|raspbian) DARTSCORATOR_APT_FAMILY=debian ;;
  *)
    case "$DARTSCORATOR_DISTRO_LIKE" in
      *" ubuntu "*) DARTSCORATOR_APT_FAMILY=ubuntu ;;
      *" debian "*) DARTSCORATOR_APT_FAMILY=debian ;;
      *)
        echo "Unsupported Linux distribution '$DARTSCORATOR_DISTRO_NAME'. Use Ubuntu, Linux Mint, Debian or Raspberry Pi OS." >&2
        return 1
        ;;
    esac
    ;;
esac

DARTSCORATOR_IS_PI=0
if { [ -r "$MODEL_FILE" ] && tr -d '\0' < "$MODEL_FILE" 2>/dev/null | grep -qi 'raspberry pi'; } ||
   { [ -r "$CPUINFO_FILE" ] && grep -qi '^Model[[:space:]]*:.*Raspberry Pi' "$CPUINFO_FILE"; }; then
  DARTSCORATOR_IS_PI=1
fi

export DARTSCORATOR_DISTRO_ID DARTSCORATOR_DISTRO_NAME DARTSCORATOR_APT_FAMILY
export DARTSCORATOR_ARCH DARTSCORATOR_ARCH_FAMILY DARTSCORATOR_IS_PI
