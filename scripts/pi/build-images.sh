#!/usr/bin/env bash
# Build one Compose service at a time and retry temporary DNS failures.
set -euo pipefail

docker_command=("$@")
if [ "${#docker_command[@]}" -eq 0 ]; then docker_command=(docker); fi

build_log="$(mktemp)"
trap 'rm -f "$build_log"' EXIT
for attempt in 1 2 3; do
  if "${docker_command[@]}" compose --parallel 1 --progress plain build 2>&1 | tee "$build_log"; then
    exit 0
  fi
  if [ "$attempt" -eq 3 ] ||
      ! grep -Eiq 'could not resolve|temporary failure (in name resolution|resolving)|lookup .* (i/o timeout|server misbehaving)' "$build_log"; then
    exit 1
  fi
  delay=$((attempt * 5))
  echo "DNS lookup failed during the Docker build. Retrying in ${delay}s."
  sleep "$delay"
done
