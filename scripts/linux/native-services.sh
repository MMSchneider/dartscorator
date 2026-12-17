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

# Manage the optional per-user USB keypad, Vision and speech services for the native Linux installer.

# Read saved private ports and mode markers from the selected runtime, including during rollback.
read_service_ports() {
  vision_port=0
  vision2_port=0
  vision3_port=0
  keypad_port=0
  commentary_port=0
  vision_ai=0
  if [[ -f $runtime/vision/port ]]; then read -r vision_port < "$runtime/vision/port" || return 1; fi
  # Vision 2 is installed with Vision and only exists in runtimes built from a source that includes it.
  if [[ -f $runtime/vision2/port ]]; then read -r vision2_port < "$runtime/vision2/port" || return 1; fi
  if [[ -f $runtime/vision3/port ]]; then read -r vision3_port < "$runtime/vision3/port" || return 1; fi
  # The marker keeps the AI runtime across upgrades, because every install rebuilds the virtual environment.
  if [[ -f $runtime/vision/ai ]]; then vision_ai=1; fi
  if [[ -f $runtime/keyserver/port ]]; then read -r keypad_port < "$runtime/keyserver/port" || return 1; fi
  if [[ -f $runtime/speech/port ]]; then read -r commentary_port < "$runtime/speech/port" || return 1; fi
  validate_service_ports
}

# Assign two distinct private ports, skipping existing service settings.
choose_vision_ports() {
  vision2_port=0
  vision3_port=0
  [[ $vision_port != 0 ]] || return 0
  local candidate
  for candidate in 18087 18088 18089 18090 18091 18092; do
    if [[ $candidate != "$port" && $candidate != "$vision_port" && $candidate != "$keypad_port" && $candidate != "$commentary_port" ]]; then
      if [[ $vision2_port == 0 ]]; then
        vision2_port=$candidate
        continue
      fi
      vision3_port=$candidate
      return 0
    fi
  done
  return 1
}

# Ensure all enabled listeners use distinct, usable TCP ports.
validate_service_ports() {
  if [[ $vision_port != 0 ]]; then valid_port "$vision_port" && [[ $vision_port != "$port" ]] || return 1; fi
  if [[ $vision2_port != 0 ]]; then
    valid_port "$vision2_port" && [[ $vision2_port != "$port" && $vision2_port != "$vision_port" ]] || return 1
  fi
  if [[ $vision3_port != 0 ]]; then
    valid_port "$vision3_port" && [[ $vision_port != 0 && $vision3_port != "$port" && $vision3_port != "$vision_port" &&
      $vision3_port != "$vision2_port" && $vision3_port != "$keypad_port" && $vision3_port != "$commentary_port" ]] || return 1
  fi
  if [[ $keypad_port != 0 ]]; then
    valid_port "$keypad_port" && [[ $keypad_port != "$port" && $keypad_port != "$vision_port" && $keypad_port != "$vision2_port" ]] || return 1
  fi
  if [[ $commentary_port != 0 ]]; then
    valid_port "$commentary_port" &&
      [[ $commentary_port != "$port" && $commentary_port != "$vision_port" && $commentary_port != "$vision2_port" && $commentary_port != "$keypad_port" ]] || return 1
  fi
}

# Check the detached services' system PATH and install missing hardware utilities before replacing the runtime.
ensure_host_service_tools() {
  local PATH=/usr/bin:/bin utility instructions
  local packages=() missing_tools=()
  # Vision probes V4L2 capture nodes. SerialPort uses udevadm to enumerate USB serial devices.
  if [[ $vision_port != 0 ]] && ! v4l2-ctl --version >/dev/null 2>&1; then
    packages+=(v4l-utils)
    missing_tools+=(v4l2-ctl)
  fi
  if [[ $keypad_port != 0 ]] && ! udevadm --version >/dev/null 2>&1; then
    packages+=(udev)
    missing_tools+=(udevadm)
  fi
  if ((${#packages[@]} == 0)); then return 0; fi

  instructions="Install ${packages[*]} with your package manager (sudo apt install ${packages[*]} on Debian-based systems), then rerun setup as your normal user."
  command -v apt-get >/dev/null && command -v sudo >/dev/null || fail "Hardware utilities are required. $instructions"
  printf 'Installing hardware utilities with sudo (%s).\n' "${packages[*]}"
  if ! sudo apt-get update || ! sudo apt-get install -y --no-install-recommends "${packages[@]}"; then
    fail "Could not install hardware utilities. $instructions"
  fi
  for utility in "${missing_tools[@]}"; do
    "$utility" --version >/dev/null 2>&1 || fail "$utility could not run. $instructions"
  done
}

# Grant the installer account access to dialout devices and report when the login still has old groups.
ensure_keypad_access() {
  if [[ $keypad_port == 0 ]] || ! getent group dialout >/dev/null 2>&1; then return 0; fi
  local install_user
  install_user=$(id -un)
  if [[ " $(id -nG "$install_user") " != *" dialout "* ]]; then
    printf 'Adding %s to the dialout group with sudo for USB keypad access.\n' "$install_user"
    if ! sudo usermod -aG dialout "$install_user"; then
      printf 'USB keypad access requires dialout membership. Run sudo usermod -aG dialout %s as an administrator, then sign out and back in.\n' "$install_user" >&2
      return 0
    fi
  fi
  # A running bridge inherits the current session's groups even after usermod updates the account.
  if [[ " $(id -nG) " != *" dialout "* ]]; then
    printf 'To apply the dialout group, sign out and back in, then run bash install.sh --native stop followed by bash install.sh --native open. Include your --directory option if you used one.\n'
  fi
}

# Stage the standalone bridge with its locked dependencies and verify that the native serial binding loads.
build_keypad_service() (
  local source=$1 staged_node=$2 npm=$3 bridge=$stage/keyserver
  mkdir -- "$bridge"
  # Use the same platform-independent lockfile as the Windows native and Docker host installers.
  cp -- "$source/scripts/windows/keyserver/"{package.json,package-lock.json} "$source/RP5/server/keyserver.js" "$bridge/"
  cd -- "$bridge"
  "$staged_node" "$npm" ci --cache "$stage/npm-cache" --omit=dev --ignore-scripts --no-audit --no-fund ||
    fail 'Could not install the pinned keypad bridge dependencies.'
  "$staged_node" -e 'require("serialport")' || fail 'Could not load the USB serial binding on this Linux architecture.'
  printf '%s\n' "$keypad_port" > "$bridge/port"
)

# Stage the pinned CPython release for this machine. Reuse an already installed copy of the same archive.
stage_python() {
  local release=20261201 version=3.13.18 architecture checksum archive
  # Digests from the upstream Python Build Standalone release assets for 20261201.
  case $(uname -m) in
    x86_64)
      architecture=x86_64
      checksum=6b9a3ca15bd1a14613d89ad374d7bd2e020e7a5ac7df2ad0159fd10d8605a182 ;;
    aarch64|arm64)
      architecture=aarch64
      checksum=13df21530cd9a7b6eb08dc9ee3d8a20ddfc68bf4ab8b06c209d026d59a893291 ;;
    *) fail 'The private Python runtime requires Linux x86-64 or ARM64.' ;;
  esac
  archive="cpython-$version+$release-$architecture-unknown-linux-gnu-install_only_stripped.tar.gz"
  if [[ -f $runtime/python/.archive && $(< "$runtime/python/.archive") == "$archive" &&
        $("$runtime/python/bin/python3" --version 2>/dev/null) == "Python $version" ]]; then
    if cp -a -- "$runtime/python" "$stage/python"; then
      printf 'Reusing DartScorator Python %s.\n' "$version"
      return
    fi
    # A partial copy cannot serve as the base interpreter. Fetch a clean copy before swapping runtimes.
    rm -rf -- "$stage/python"
  fi

  printf 'Installing DartScorator Python %s for Vision and commentary.\n' "$version"
  curl --fail --silent --show-error --location --retry 2 --connect-timeout 15 --max-time 180 \
    "https://github.com/astral-sh/python-build-standalone/releases/download/$release/$archive" \
    -o "$stage/python.tar.gz" || fail 'Could not download the private Python runtime. Check your internet connection and rerun setup.'
  printf '%s  %s\n' "$checksum" "$stage/python.tar.gz" | sha256sum --check --status ||
    fail 'The private Python download failed SHA-256 verification.'
  mkdir -- "$stage/python"
  tar -xzf "$stage/python.tar.gz" --strip-components=1 -C "$stage/python"
  rm -- "$stage/python.tar.gz"
  [[ $("$stage/python/bin/python3" --version) == "Python $version" ]] ||
    fail 'The private Python runtime could not run. Use a compatible 64-bit glibc Linux distribution.'
  printf '%s\n' "$archive" > "$stage/python/.archive"
}

# Keep Python's executable link within the app and point venv at its final base interpreter.
# This runs after all pip and model setup, just before stage moves to runtime.
relocate_service_venv() {
  local environment=$1 interpreter
  interpreter=$(realpath --relative-to="$environment/bin" "$stage/python/bin/python3")
  ln -sfn -- "$interpreter" "$environment/bin/python3"
  printf 'home = %s\ninclude-system-site-packages = false\n' "$runtime/python/bin" > "$environment/pyvenv.cfg"
}

# The private ZIP contains a pickle. Only unpack the exact verified distribution into
# the private worker directory. Keep the ZIP across upgrades, outside the web root.
stage_vision3_training() {
  local source=$1 target=$stage/vision3 name=DartScorator-Vision3-Training.zip
  local checksum=e4030ff614ca26441a9adf070552b68fab4fcdcb071076f2842e656fd03d9079
  local cache=$data/$name python=$target/venv/bin/python
  if [[ ! -f $source/$name && ! -f $cache ]]; then
    if [[ $(uname -m) == x86_64 ]] && ! grep -qw avx /proc/cpuinfo; then
      printf 'unsupported-cpu\n' > "$target/training.status"
      printf 'Local X01 learning is available. For detector training choose Add computer in Vision 3 > Detector training.\n'
      return 0
    fi
    printf 'Vision 3 includes X01 learning. For optional detector training place %s next to install.sh and rerun setup.\n' "$name"
    return 0
  fi
  if [[ -f $source/$name ]]; then
    install -m 600 -- "$source/$name" "$stage/$name"
  else
    install -m 600 -- "$cache" "$stage/$name"
  fi
  printf '%s  %s\n' "$checksum" "$stage/$name" | sha256sum --check --status ||
    fail "Vision 3 training pack verification failed. Replace $name with the original private ZIP."
  "$stage/python/bin/python3" -m zipfile -e "$stage/$name" "$target"
  mv -f -- "$stage/$name" "$cache"
  printf 'Vision 3 private training pack verified and installed.\n'
  if [[ $(uname -m) == x86_64 ]] && ! grep -qw avx /proc/cpuinfo; then
    printf 'no-avx\n' > "$target/training.status"
    printf 'Detector training requires AVX on x86-64. Keeping OpenCV and local X01 learning.\n'
    return 0
  fi
  # Probe a separate environment before selecting TensorFlow. The ordinary Vision
  # interpreter remains usable even on a machine without compatible training wheels.
  printf 'Installing and checking the Vision 3 detector training environment…\n'
  if "$stage/python/bin/python3" -m venv "$target/venv" &&
      "$python" -m pip install --disable-pip-version-check --no-cache-dir --only-binary=:all: \
        -r "$target/requirements-training-cpu.txt" psutil==7.1.3 &&
      "$python" -B "$target/training/smoke_training.py"; then
    relocate_service_venv "$target/venv"
    printf 'ready\n' > "$target/training.status"
    printf 'Vision 3 detector training is ready. Enable it from Detector training when needed.\n'
  else
    printf 'failed\n' > "$target/training.status"
    printf 'Detector training setup failed. Keeping OpenCV and local X01 learning. Check the setup output above.\n' >&2
  fi
}

# Build selected services before stopping the current app. Keep the system's Python environment out of setup.
build_services() (
  local source=$1 staged_app=$stage/app
  if [[ $vision_port == 0 && $commentary_port == 0 ]]; then return 0; fi
  unset PYTHONHOME PYTHONPATH VIRTUAL_ENV
  stage_python
  export PATH="$stage/python/bin:$PATH"
  if [[ $vision_port != 0 ]]; then
    mkdir -- "$stage/vision"
    python3 -m venv "$stage/vision/venv"
    "$stage/vision/venv/bin/python" -m pip install --disable-pip-version-check --no-cache-dir --only-binary=:all: \
      -r "$source/vision/requirements.txt" PyYAML==6.0.3 psutil==7.1.3
    "$stage/vision/venv/bin/python" -c 'import cv2, fastapi, uvicorn'
    if [[ $vision_ai == 1 ]]; then
      # OpenVINO publishes aarch64 wheels only for glibc 2.35 and newer (Ubuntu 22.04, Debian 12 or later).
      "$stage/vision/venv/bin/python" -m pip install --disable-pip-version-check --no-cache-dir --only-binary=:all: \
        -r "$source/vision/requirements-ai.txt" ||
        fail 'Could not install the Vision AI runtime. It requires x86-64 Linux or ARM64 Linux with glibc 2.35 or newer.'
      "$stage/vision/venv/bin/python" -c 'import openvino' || fail 'Could not load the Vision AI runtime on this Linux system.'
      # Models stay in the persistent data directory, so upgrades and removal keep them. The download is verified by hash.
      "$stage/vision/venv/bin/python" "$source/vision/tools/install_throwvision_models.py" both --root "$data/vision/models" ||
        fail 'Could not download the Vision AI models. Check your internet connection and rerun setup.'
      : > "$stage/vision/ai"
    fi
    cp -R -- "$source/vision/app" "$source/vision/main.py" "$stage/vision/"
    printf '%s\n' "$vision_port" > "$stage/vision/port"
    relocate_service_venv "$stage/vision/venv"
    # Vision 2 runs on the Vision virtual environment (same OpenCV, FastAPI and Uvicorn) with its own ONNX models.
    if [[ $vision2_port != 0 && -f $source/vision2/main.py ]]; then
      mkdir -p -- "$stage/vision2/models"
      cp -R -- "$source/vision2/app" "$source/vision2/web" "$source/vision2/main.py" "$stage/vision2/"
      cp -- "$source/vision2/models/"*.onnx "$stage/vision2/models/" 2>/dev/null || true
      printf '%s\n' "$vision2_port" > "$stage/vision2/port"
    fi
    # Ship training code only. Load the optional private data from a verified pack.
    if [[ $vision3_port != 0 ]]; then
      mkdir -p -- "$stage/vision3/models"
      cp -R -- "$source/vision3/"{configs,src,web,predict.py,webcam.py} "$stage/vision3/"
      cp -- "$source/vision3/models/deepdarts_d2.onnx" "$stage/vision3/models/"
      mkdir -p -- "$stage/vision3/training"
      cp -- "$source/vision3/training/"*.py "$stage/vision3/training/"
      # Include the public trainer kit only. The private pack stays outside the download.
      cp -- "$source/vision3/"{requirements-training-cpu.txt,Dockerfile,.dockerignore,compose.yaml} "$stage/vision3/"
      cp -R -- "$source/vision3/setup" "$stage/vision3/"
      stage_vision3_training "$source"
      printf '%s\n' "$vision3_port" > "$stage/vision3/port"
    fi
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
    relocate_service_venv "$stage/speech/piper-runtime"
    relocate_service_venv "$stage/speech/kokoro/runtime"
  fi
)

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
  if [[ $keypad_port != 0 ]]; then
    start_process keyserver "$node" "$runtime/keyserver/keyserver.js" "$runtime/keyserver" \
      KEYSERVER_HOST=127.0.0.1 "KEYSERVER_PORT=$keypad_port" "KEYSERVER_STOP_REQUEST=$runtime/keyserver.stop" \
      "KEYPAD_SETTINGS_FILE=$data/keypad.json" || return 1
  fi
  if [[ $vision_port != 0 ]]; then
    start_process vision "$runtime/vision/venv/bin/python" "$runtime/vision/main.py" "$runtime/vision" \
      "VISION_STOP_REQUEST=$runtime/vision.stop" VISION_HOST=127.0.0.1 "VISION_PORT=$vision_port" \
      PYTHONUNBUFFERED=1 "VISION_CONFIG=$data/vision/config.json" "VISION_SNAPSHOT_DIR=$data/vision/snapshots" \
      "VISION_DATASET_DIR=$data/vision/datasets" "VISION_MODEL_DIR=$data/vision/models" || return 1
  fi
  if [[ $vision2_port != 0 ]]; then
    start_process vision2 "$runtime/vision/venv/bin/python" "$runtime/vision2/main.py" "$runtime/vision2" \
      "VISION2_STOP_REQUEST=$runtime/vision2.stop" VISION2_HOST=127.0.0.1 "VISION2_PORT=$vision2_port" \
      PYTHONUNBUFFERED=1 "VISION2_DATA_DIR=$data/vision2" "VISION2_MODEL_DIR=$runtime/vision2/models" || return 1
  fi
  if [[ $vision3_port != 0 ]]; then
    local vision3_python=$runtime/vision/venv/bin/python
    local -a training_env=()
    if [[ -f $runtime/vision3/training.status && $(< "$runtime/vision3/training.status") == ready ]]; then
      vision3_python=$runtime/vision3/venv/bin/python
      training_env=("DEEPDARTS_TRAINING_PYTHON=$vision3_python" DEEPDARTS_BACKEND=tensorflow
        "DEEPDARTS_WEIGHTS=$runtime/vision3/runs/deepdarts_d2/best.weights.h5")
    fi
    start_process vision3 "$vision3_python" "$runtime/vision3/webcam.py" "$runtime/vision3" \
      "${training_env[@]}" \
      "VISION3_STOP_REQUEST=$runtime/vision3.stop" "VISION3_PORT=$vision3_port" \
      PYTHONUNBUFFERED=1 "VISION3_DATA_DIR=$data/vision3" || return 1
  fi
  if [[ $commentary_port != 0 ]]; then
    start_process commentary "$node" "$app/commentary/server.js" "$app" \
      "${speech_env[@]}" "DARTS_COMMENTARY_STOP_REQUEST=$runtime/commentary.stop" || return 1
  fi
}

# Require healthy same-origin adapters on startup. An unplugged keypad or camera is allowed.
services_ready() {
  local base=$1
  if [[ $keypad_port != 0 ]]; then
    "$node" -e '
      const socket = new WebSocket(process.argv[1]);
      setTimeout(() => process.exit(1), 2000);
      socket.onerror = () => process.exit(1);
      socket.onmessage = ({ data }) => {
        try {
          if (JSON.parse(data).type === "keypad-status") process.exit(0);
        } catch { process.exit(1); }
      };
    ' "${base/http:/ws:}/keyserver-ws" || return 1
  fi
  if [[ $vision_port != 0 ]]; then
    curl --noproxy '*' -fsS --max-time 2 "$base/vision-api/health" 2>/dev/null | grep -q 'dartscorator-vision' || return 1
  fi
  if [[ $vision3_port != 0 ]]; then
    curl --noproxy '*' -fsS --max-time 2 "$base/vision3/api/vision" 2>/dev/null | grep -q '"enabled"' || return 1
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
