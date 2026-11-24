#!/usr/bin/env bash
# Install the optional runtime and pinned models on a deployed Pi or Linux stack.
# Run as the installation user from the existing checkout. Only Vision is restarted.
set -euo pipefail

if [ "$#" -ne 0 ]; then
  echo "Usage: bash scripts/pi/install-vision-ai.sh" >&2
  exit 2
fi
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if [ ! -f .env ]; then
  echo "No deployment .env was found in this checkout. Run the app installer first." >&2
  exit 1
fi
if docker info >/dev/null 2>&1; then
  DOCKER=(docker)
else
  DOCKER=(sudo env VISION_AI_RUNTIME=true docker)
fi

# The environment takes precedence over .env for this build.
export VISION_AI_RUNTIME=true
echo "==> Building Vision with OpenVINO"
"${DOCKER[@]}" compose build vision

# Compose mounts the same persistent data as the configured Vision service.
# Complete the download before recreating the running service.
echo "==> Downloading and verifying the calibration and dart-tip models"
"${DOCKER[@]}" compose run --rm --no-deps -T vision python /app/tools/install_throwvision_models.py both

if grep -qE '^[[:space:]]*(export[[:space:]]+)?VISION_AI_RUNTIME[[:space:]]*=' .env; then
  sed -i -E 's/^[[:space:]]*(export[[:space:]]+)?VISION_AI_RUNTIME[[:space:]]*=.*/VISION_AI_RUNTIME=true/' .env
else
  printf '\nVISION_AI_RUNTIME=true\n' >> .env
fi
"${DOCKER[@]}" compose up -d --no-build --no-deps vision
echo "In Settings > Vision > AI Settings, select the models, enable local AI, and choose Hybrid."
