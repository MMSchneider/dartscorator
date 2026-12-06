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

# Manage the optional per-user Vision and speech services for the native Linux installer.

# Read saved private ports and mode markers from the selected runtime, including during rollback.
read_service_ports() {
  vision_port=0
  commentary_port=0
  if [[ -f $runtime/vision/port ]]; then read -r vision_port < "$runtime/vision/port" || return 1; fi
  if [[ -f $runtime/speech/port ]]; then read -r commentary_port < "$runtime/speech/port" || return 1; fi
  validate_service_ports
}

# Ensure all enabled listeners use distinct, usable TCP ports.
validate_service_ports() {
  if [[ $vision_port != 0 ]]; then valid_port "$vision_port" && [[ $vision_port != "$port" ]] || return 1; fi
  if [[ $commentary_port != 0 ]]; then
    valid_port "$commentary_port" && [[ $commentary_port != "$port" && $commentary_port != "$vision_port" ]] || return 1
  fi
}

# Build the selected services before stopping an existing installation. Model files can be reused on update.
build_services() {
  local source=$1 staged_app=$stage/app
  if [[ $vision_port != 0 ]]; then
    mkdir -- "$stage/vision"
    python3 -m venv "$stage/vision/venv"
    "$stage/vision/venv/bin/python" -m pip install --disable-pip-version-check --no-cache-dir --only-binary=:all: \
      -r "$source/vision/requirements.txt"
    "$stage/vision/venv/bin/python" -c 'import cv2, fastapi, uvicorn'
    cp -R -- "$source/vision/app" "$source/vision/main.py" "$stage/vision/"
    printf '%s\n' "$vision_port" > "$stage/vision/port"
  fi
  if [[ $commentary_port != 0 ]]; then
    mkdir -p -- "$stage/speech/kokoro" "$staged_app/scripts"
    if [[ -d $runtime/speech/models ]]; then cp -R -- "$runtime/speech/models" "$stage/speech/"; fi
    local model
    for model in kokoro-v1.0.int8.onnx voices-v1.0.bin; do
      if [[ -f $runtime/speech/kokoro/$model ]]; then cp -- "$runtime/speech/kokoro/$model" "$stage/speech/kokoro/"; fi
    done
    DARTS_TTS_ROOT="$stage/speech" PIP_NO_CACHE_DIR=1 sh "$source/docker/install-piper.sh"
    DARTS_TTS_ROOT="$stage/speech" PIP_NO_CACHE_DIR=1 sh "$source/docker/install-kokoro.sh"
    cp -R -- "$source/commentary" "$staged_app/"
    cp -- "$source/scripts/synthesize-kokoro.py" "$staged_app/scripts/"
    printf '%s\n' "$commentary_port" > "$stage/speech/port"
  fi
}

# Verify Python and its bundled venv tooling before staging either optional service.
check_service_requirements() {
  if [[ $vision_port == 0 && $commentary_port == 0 ]]; then return 0; fi
  if ! command -v python3 >/dev/null || ! python3 -c \
    'import ensurepip, sys, venv; sys.exit(not ((3, 10) <= sys.version_info[:2] < (3, 14)))' >/dev/null 2>&1; then
    fail 'Vision and commentary require Python 3.10–3.13 with venv. Install python3 and python3-venv, then rerun setup.'
  fi
}

# Explicit environment settings shared by the web and speech processes.
speech_environment() {
  speech_env=(DARTS_COMMENTARY_DISABLED=1)
  if [[ $commentary_port != 0 ]]; then
    speech_env=("DARTS_COMMENTARY_PORT=$commentary_port" "DARTS_COMMENTARY_DATA=$data"
      "PIPER_PYTHON=$runtime/speech/piper-runtime/bin/python" "PIPER_MODEL_DIR=$runtime/speech/models"
      "KOKORO_TTS_DIR=$runtime/speech/kokoro")
  fi
}

# Start the selected loopback services before exposing their proxies through the web app.
start_services() {
  if [[ $vision_port != 0 ]]; then
    start_process vision "$runtime/vision/venv/bin/python" "$runtime/vision/main.py" "$runtime/vision" \
      "VISION_STOP_REQUEST=$runtime/vision.stop" VISION_HOST=127.0.0.1 "VISION_PORT=$vision_port" \
      PYTHONUNBUFFERED=1 "VISION_CONFIG=$data/vision/config.json" "VISION_SNAPSHOT_DIR=$data/vision/snapshots" \
      "VISION_DATASET_DIR=$data/vision/datasets" "VISION_MODEL_DIR=$data/vision/models" || return 1
  fi
  if [[ $commentary_port != 0 ]]; then
    start_process commentary "$node" "$app/commentary/server.js" "$app" \
      "${speech_env[@]}" "DARTS_COMMENTARY_STOP_REQUEST=$runtime/commentary.stop" || return 1
  fi
}

# Require healthy same-origin adapters on startup. A missing physical camera is allowed.
services_ready() {
  local base=$1
  if [[ $vision_port != 0 ]]; then
    curl --noproxy '*' -fsS --max-time 2 "$base/vision-api/health" 2>/dev/null | grep -q 'dartscorator-vision' || return 1
  fi
  if [[ $commentary_port != 0 ]]; then
    curl --noproxy '*' -fsS --max-time 7 "$base/commentary-api/config" 2>/dev/null | "$node" -e '
      const { readFileSync } = require("node:fs");
      try {
        const voices = JSON.parse(readFileSync(0, "utf8")).voices;
        process.exitCode = ["piper", "kokoro"].every(provider => voices.some(v => v.provider === provider && v.available)) ? 0 : 1;
      } catch { process.exitCode = 1; }
    ' || return 1
  fi
}
