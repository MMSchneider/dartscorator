#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd)"
case "$(uname -s)" in
  Linux) exec bash "$root/scripts/linux/uninstall.sh" "$@" ;;
  Darwin) exec bash "$root/scripts/macos/install.sh" --uninstall "$@" ;;
  *) echo 'Use uninstall.sh on Linux or macOS, or Uninstall-DartScorator.cmd on Windows.' >&2; exit 1 ;;
esac
