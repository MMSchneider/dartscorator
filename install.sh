#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd)"
case "$(uname -s)" in
  Linux) exec bash "$root/scripts/linux/install.sh" "$@" ;;
  Darwin) exec bash "$root/scripts/macos/install.sh" "$@" ;;
  *) printf '%s\n' 'Use install.sh on Linux or macOS, or Install-DartScorator.cmd on Windows.' >&2; exit 1 ;;
esac
