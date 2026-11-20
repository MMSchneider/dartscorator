#!/usr/bin/env bash
# Recover a Vision container that failed to start or became unhealthy after boot.
set -euo pipefail

cd "$(cd "$(dirname "$(readlink -f "$0")")/../.." && pwd)"
exec 9>/run/dartscorator-vision-watchdog.lock
flock -n 9 || exit 0

# The updater may be replacing the image or container right now.
if systemctl is-active --quiet dartscorator-update.service; then exit 0; fi

container="$(docker compose ps -a -q vision 2>/dev/null || true)"
if [ -z "$container" ]; then
  echo "Vision container is missing; starting it"
  docker compose up -d --no-build vision
  exit 0
fi

state="$(docker inspect --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$container")"
case "$state" in
  'running healthy'|'running starting') exit 0 ;;
  running*)
    echo "Vision container is unhealthy ($state); restarting it"
    docker compose restart vision
    ;;
  *)
    echo "Vision container is stopped ($state); starting it"
    docker compose up -d --no-build vision
    ;;
esac
