#!/usr/bin/env bash
# Compatibility entry point for checkouts that still use the old name.
bootstrap="$(dirname "$0")/../../bootstrap.sh"
if [ ! -f "$bootstrap" ]; then
  printf '%s\n' 'Copy bootstrap.sh from the repository root and run that file.' >&2
  exit 1
fi
exec bash "$bootstrap" "$@"
