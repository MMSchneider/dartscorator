#!/usr/bin/env bash
# Compatibility entry point for older bootstrap downloads and installation guides.
exec bash "$(dirname "$0")/../linux/install.sh" "$@"
