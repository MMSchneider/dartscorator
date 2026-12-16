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

# Install and manage a per-user Linux Node.js and SQLite runtime from a source package.
set -euo pipefail
umask 077

# Print a diagnostic on stderr and exit without continuing a failed setup.
fail() { printf '%s\n' "$*" >&2; exit 1; }

# Document the public lifecycle commands and the defaults used on fresh installs.
usage() {
  cat <<'HELP'
Usage: bash install.sh --native [install|open|stop|status|remove] [options]

  --directory PATH   Per-user installation root (defaults to
                     ${XDG_DATA_HOME:-$HOME/.local/share}/dartscorator-native)
  --port PORT        Web listener port, 1024-65535 (install only, default 8089)
  --lan              Allow trusted local network devices (install only)
  --local-only       Bind to this machine (install only, the fresh default)
  --vision           Install the camera service (includes private Python)
                     Optional detector training: put DartScorator-Vision3-Training.zip
                     beside install.sh before installing. Leave the ZIP unopened.
  --vision-port PORT Set the private Vision port (default 18083)
  --vision-ai        Install the Vision AI runtime (OpenVINO) and the pinned
                     calibration and dart-tip models (includes --vision)
  --usb-keypad       Install the USB Dartkeypad bridge
  --keypad-port PORT Set the private keypad bridge port (default 18081)
  --commentary       Install local speech and commentary (includes private Python)
  --commentary-port PORT Set the private commentary port (default 18085)
  --all              Install every module: Vision with AI, USB keypad and
                     commentary, and allow LAN devices unless --local-only is given

Remove stops the app and deletes its runtime. Data and backups stay in data/.
HELP
}

action=install
case ${1:-} in
  install|open|stop|status|remove) action=$1; shift ;;
esac
requested_directory="${XDG_DATA_HOME:-$HOME/.local/share}/dartscorator-native"
requested_port=
requested_bind=
requested_vision=
requested_keypad=
requested_commentary=
requested_vision_ai=
requested_all=
while [[ $# -gt 0 ]]; do
  case $1 in
    --directory) requested_directory=${2:?--directory requires a path}; shift ;;
    --port) requested_port=${2:?--port requires a number}; shift ;;
    --vision) requested_vision=${requested_vision:-default} ;;
    --vision-port) requested_vision=${2:?--vision-port requires a number}; [[ $requested_vision != 0 ]] || fail 'Choose a Vision port from 1024 to 65535.'; shift ;;
    --vision-ai) requested_vision_ai=1; requested_vision=${requested_vision:-default} ;;
    --all) requested_all=1 ;;
    --usb-keypad) requested_keypad=${requested_keypad:-default} ;;
    --keypad-port) requested_keypad=${2:?--keypad-port requires a number}; [[ $requested_keypad != 0 ]] || fail 'Choose a keypad bridge port from 1024 to 65535.'; shift ;;
    --commentary) requested_commentary=${requested_commentary:-default} ;;
    --commentary-port) requested_commentary=${2:?--commentary-port requires a number}; [[ $requested_commentary != 0 ]] || fail 'Choose a commentary port from 1024 to 65535.'; shift ;;
    --lan|--local-only)
      [[ -z $requested_bind ]] || fail 'Choose either --lan or --local-only.'
      requested_bind=0.0.0.0
      if [[ $1 == --local-only ]]; then requested_bind=127.0.0.1; fi ;;
    -h|--help) usage; exit 0 ;;
    *) fail "Unknown option $1. See --help." ;;
  esac
  shift
done

# --all selects every module and LAN access, while explicit ports and --local-only still apply.
if [[ -n $requested_all ]]; then
  requested_vision=${requested_vision:-default}
  requested_vision_ai=1
  requested_keypad=${requested_keypad:-default}
  requested_commentary=${requested_commentary:-default}
  requested_bind=${requested_bind:-0.0.0.0}
fi

[[ $(uname -s) == Linux ]] || fail 'This native installer requires Linux.'
[[ $EUID -ne 0 ]] || fail 'Run the native installer as your normal user.'
if [[ $action != install && -n $requested_port$requested_bind$requested_vision$requested_vision_ai$requested_keypad$requested_commentary ]]; then
  fail 'Set network access, service options and ports during install.'
fi
for utility in realpath flock; do
  command -v "$utility" >/dev/null || fail "Install $utility before running DartScorator setup."
done
[[ ! -L ${requested_directory%/} ]] || fail 'Choose an installation directory that is not a symbolic link.'
root=$(realpath -m -- "$requested_directory")
[[ $root != / ]] || fail 'Choose a subdirectory for DartScorator Native.'
runtime=$root/runtime
stage=$root/stage
previous=$root/previous
data=$root/data
marker=$root/.dartscorator-native
lock=$root/.launcher.lock
node=$runtime/node/bin/node
app=$runtime/app
entry=$app/dist/core/src/server/main.js
stop_file=$runtime/stop.request
log=$data/server.log
script_directory=$(cd -- "$(dirname -- "$0")" && pwd -P)
# shellcheck source=scripts/linux/native-services.sh
source "$script_directory/native-services.sh"

# Protect unrelated folders and acquire the per-installation lock before changing files or processes.
if [[ ! -e $root ]]; then
  if [[ $action == stop || $action == remove ]]; then exit 0; fi
  [[ $action == install ]] || fail 'Install DartScorator Native first.'
  mkdir -p -- "$(dirname -- "$root")"
  mkdir -- "$root"
  printf '%s\n' dartscorator-native-linux-v1 > "$marker"
fi
[[ -d $root && -O $root && -f $marker && ! -L $marker && $(< "$marker") == dartscorator-native-linux-v1 ]] ||
  fail "Choose a new directory. $root is not a DartScorator Native installation."
[[ ! -L $lock && ( ! -e $lock || -f $lock ) ]] || fail 'Unexpected launcher lock file.'
exec 9> "$lock"
flock -n 9 || fail 'Another DartScorator Native launcher is running for this directory.'
for path in "$runtime" "$stage" "$previous" "$data"; do
  [[ ! -L $path && ( ! -e $path || -d $path ) ]] || fail "Expected an ordinary app directory at $path."
done

# Remove only replaceable directories beneath the owned installation root.
clear_runtime() {
  local target=$1
  [[ $target == "$runtime" || $target == "$stage" || $target == "$previous" ]] || fail "Unexpected removal path $target."
  [[ ! -L $target ]] || fail "Cannot remove a linked runtime directory at $target."
  if [[ -d $target ]]; then rm -rf -- "$target"; fi
}

# Validate the local listener setting without evaluating text from disk as shell code.
valid_port() { [[ $1 =~ ^[1-9][0-9]{3,4}$ ]] && (( $1 >= 1024 && $1 <= 65535 )); }

# Load the last installed address and port, or the defaults for an empty installation.
read_listener() {
  bind=127.0.0.1
  port=8089
  if [[ -f $runtime/listener ]]; then
    read -r bind port < "$runtime/listener" || return 1
  fi
  [[ $bind == 127.0.0.1 || $bind == 0.0.0.0 ]] && valid_port "$port"
}

# Match the recorded process to this installation's interpreter and exact entry under /proc.
managed_process() {
  local pid=$1 expected_executable=$2 expected_entry=$3 resolved_executable executable script
  resolved_executable=$(realpath -e -- "$expected_executable" 2>/dev/null) || return 1
  [[ $pid =~ ^[1-9][0-9]*$ && $(readlink -- "/proc/$pid/exe" 2>/dev/null) == "$resolved_executable" ]] || return 1
  { IFS= read -r -d '' executable && IFS= read -r -d '' script && [[ $script == "$expected_entry" ]]; } \
    2>/dev/null < "/proc/$pid/cmdline"
}

# Return the process ID only while this installed application is still running.
running_pid() {
  local label=${1:-server} executable=${2:-$node} script=${3:-$entry} pid pid_file
  pid_file=$runtime/$label.pid
  [[ -f $pid_file ]] || return 1
  read -r pid < "$pid_file" && managed_process "$pid" "$executable" "$script" && printf '%s\n' "$pid"
}

# Signal only a verified child through its private stop file and allow in-flight jobs to drain.
stop_process() {
  local label=$1 executable=$2 script=$3 request=$4 attempts=$5 pid attempt
  pid=$(running_pid "$label" "$executable" "$script") || return 0
  printf '%s\n' "$pid" > "$request" || return 1
  for ((attempt=0; attempt<attempts; attempt++)); do
    managed_process "$pid" "$executable" "$script" || return 0
    sleep 0.1
  done
  printf 'DartScorator %s could not stop. See %s/%s.log.\n' "$label" "$data" "$label" >&2
  return 1
}

# Drain the public listener first, then release the optional services before deleting their runtimes.
stop_server() {
  local failure=0
  stop_process server "$node" "$entry" "$stop_file" 550 || failure=1
  stop_process keyserver "$node" "$runtime/keyserver/keyserver.js" "$runtime/keyserver.stop" 50 || failure=1
  stop_process vision "$runtime/vision/venv/bin/python" "$runtime/vision/main.py" "$runtime/vision.stop" 150 || failure=1
  stop_process vision2 "$runtime/vision/venv/bin/python" "$runtime/vision2/main.py" "$runtime/vision2.stop" 150 || failure=1
  stop_process vision3 "$runtime/vision/venv/bin/python" "$runtime/vision3/webcam.py" "$runtime/vision3.stop" 150 || failure=1
  stop_process commentary "$node" "$app/commentary/server.js" "$runtime/commentary.stop" 1800 || failure=1
  return "$failure"
}

# Launch a detached service with an explicit environment and per-installation logs.
start_process() {
  local label=$1 executable=$2 script=$3 working_directory=$4
  shift 4
  [[ -x $executable && -f $script ]] || return 1
  if service_pid=$(running_pid "$label" "$executable" "$script"); then return 0; fi
  rm -f -- "$runtime/$label.stop" || return 1
  # Sound players find the user's PipeWire/PulseAudio server only through XDG_RUNTIME_DIR.
  local session_env=()
  [[ -n ${XDG_RUNTIME_DIR:-} ]] && session_env=("XDG_RUNTIME_DIR=$XDG_RUNTIME_DIR")
  (
    # Keep the install lock owned by this command, so detached services can survive it.
    exec 9>&-
    cd -- "$working_directory" || exit 1
    printf '%s\n' "$BASHPID" > "$runtime/$label.pid" || exit 1
    exec nohup env -i HOME="$HOME" PATH="$runtime/node/bin:/usr/bin:/bin" "${session_env[@]}" \
      TZ="${TZ:-Europe/Berlin}" NODE_ENV=production "$@" "$executable" "$script"
  ) </dev/null > "$data/$label.log" 2>&1 &
  service_pid=$!
}

# Verify the API and browser entry page on the managed listener before reporting startup.
start_server() {
  local pid deadline health homepage
  [[ -x $node && -f $entry && -f $runtime/listener ]] || return 1
  read_listener && read_service_ports || return 1
  speech_environment
  local vision_env=() keypad_env=()
  if [[ $vision_port != 0 ]]; then
    vision_env=(VISION_PROXY_PATH=/vision-api/ "DARTS_VISION_ENDPOINT=127.0.0.1:$vision_port" "DARTS_VISION_DATA_DIR=$data/vision")
    if [[ $vision2_port != 0 ]]; then vision_env+=("DARTS_VISION2_ENDPOINT=127.0.0.1:$vision2_port"); fi
    if [[ $vision3_port != 0 ]]; then vision_env+=("DARTS_VISION3_ENDPOINT=127.0.0.1:$vision3_port"); fi
  fi
  if [[ $keypad_port != 0 ]]; then
    keypad_env=(KEYSERVER_PROXY_PATH=/keyserver-ws "DARTS_KEYSERVER_ENDPOINT=127.0.0.1:$keypad_port")
  fi
  start_services || return 1
  # The speaker volume lives in the sound card and returns to the system default after a reboot.
  # Reapply the saved level before the app starts. A missing mixer must not block startup.
  if ! running_pid >/dev/null && [[ -f $app/dist/core/src/services/restore-mixer-volume.js ]]; then
    DARTS_DATA_DIR=$data "$node" "$app/dist/core/src/services/restore-mixer-volume.js" 2>> "$data/mixer.log" || true
  fi
  if ! running_pid >/dev/null; then rm -f -- "$stop_file" || return 1; fi
  start_process server "$node" "$entry" "$app" \
    DARTSCORATOR_PUBLIC_WEB=1 DARTSCORATOR_SQLITE_MODE=fresh DARTSCORATOR_AUTO_BACKUP=1 \
    "DARTSCORATOR_CORE_HOST=$bind" "DARTSCORATOR_CORE_PORT=$port" "DARTSCORATOR_APP_ROOT=$app" \
    "DARTSCORATOR_DB_PATH=$data/dartscorator.db" "DARTS_DATA_DIR=$data" "DARTS_SOUND_LIBRARY_DIR=$data/sounds" \
    "DARTSCORATOR_STOP_REQUEST=$stop_file" "DARTSCORATOR_NATIVE_ROOT=$root" "${speech_env[@]}" "${vision_env[@]}" "${keypad_env[@]}" || return 1
  pid=$service_pid
  deadline=$((SECONDS + 30))
  while ((SECONDS < deadline)); do
    kill -0 "$pid" 2>/dev/null || break
    # This log belongs to this launch and is written only after Node successfully binds.
    if managed_process "$pid" "$node" "$entry" && grep -Fq '"event":"listening"' "$log" &&
        health=$(curl --noproxy '*' -fsS --max-time 1 "http://127.0.0.1:$port/api/health" 2>/dev/null) &&
        [[ $health == '{"service":"dartscorator-core","status":"ok"}' ]] &&
        homepage=$(curl --noproxy '*' -fsS --max-time 2 "http://127.0.0.1:$port/" 2>/dev/null) &&
        [[ $homepage == *'id="start-game-button"'* ]] && services_ready "http://127.0.0.1:$port"; then
      return 0
    fi
    sleep 0.2
  done
  printf 'DartScorator Native or one of its selected services did not start. See logs in %s.\n' "$data" >&2
  return 1
}

# Record which commit and branch this runtime was built from, so the app can look for newer changes on GitHub.
# The updater passes both explicitly; otherwise a Git checkout or the COMMIT file of a GitHub archive is used.
# Unknown values are left out and the app then offers to install the newest changes of a chosen branch.
write_build_info() {
  local source=$1 target=$2 commit=${DARTSCORATOR_SOURCE_COMMIT:-} branch=${DARTSCORATOR_SOURCE_BRANCH:-}
  if [[ -z $commit && -e $source/.git ]] && command -v git >/dev/null; then
    commit=$(git -C "$source" rev-parse HEAD 2>/dev/null || true)
    branch=${branch:-$(git -C "$source" symbolic-ref --short -q HEAD 2>/dev/null || true)}
  fi
  if [[ -z $commit && -f $source/COMMIT ]]; then commit=$(tr -d '\r\n' < "$source/COMMIT"); fi
  [[ $commit =~ ^[0-9a-f]{40}$ ]] || return 0
  if [[ $branch =~ ^[0-9A-Za-z][0-9A-Za-z._/-]{0,99}$ ]]; then
    printf '{"commit":"%s","branch":"%s"}\n' "$commit" "$branch" > "$target/BUILD_INFO.json"
  else
    printf '{"commit":"%s","branch":null}\n' "$commit" > "$target/BUILD_INFO.json"
  fi
}

# Stage the pinned, checksum-verified Node distribution and compile from locked app dependencies.
build_runtime() {
  local source=$1 version architecture release url checksum
  version=$(tr -d '\r\n' < "$source/.nvmrc")
  [[ $version =~ ^24\.[0-9]+\.[0-9]+$ ]] || fail 'The source package must pin its Node 24 runtime.'
  case $(uname -m) in
    x86_64) architecture=x64 ;;
    aarch64|arm64) architecture=arm64 ;;
    *) fail 'The native Linux installer requires x86-64 or ARM64.' ;;
  esac
  release=node-v$version-linux-$architecture
  url=https://nodejs.org/dist/v$version
  curl --fail --silent --show-error --location --retry 2 --max-time 60 "$url/SHASUMS256.txt" -o "$stage/checksums"
  checksum=$(awk -v file="$release.tar.gz" '$2 == file { print $1 }' "$stage/checksums")
  [[ $checksum =~ ^[0-9a-f]{64}$ ]] || fail 'Node.js did not publish a checksum for this Linux build.'
  curl --fail --silent --show-error --location --retry 2 --max-time 180 "$url/$release.tar.gz" -o "$stage/node.tar.gz"
  printf '%s  %s\n' "$checksum" "$stage/node.tar.gz" | sha256sum --check --status || fail 'The Node.js archive failed SHA-256 verification.'
  mkdir -- "$stage/node"
  tar -xzf "$stage/node.tar.gz" --strip-components=1 -C "$stage/node"
  rm -- "$stage/node.tar.gz" "$stage/checksums"
  [[ $("$stage/node/bin/node" --version) == "v$version" ]] || fail 'The bundled Node.js could not run. Use a compatible 64-bit glibc Linux distribution.'

  local staged_app=$stage/app staged_node=$stage/node/bin/node npm=$stage/node/lib/node_modules/npm/bin/npm-cli.js
  mkdir -p -- "$staged_app/audio" "$staged_app/data" "$staged_app/docs"
  cp -R -- "$source"/{src,js,css,images,public,package.json,package-lock.json,tsconfig.json,VERSION,LICENSE,favicon.ico,settings.js} "$staged_app/"
  cp -- "$source"/*.html "$staged_app/"
  cp -R -- "$source"/audio/{packs,library} "$staged_app/audio/"
  cp -R -- "$source/docs/images" "$staged_app/docs/"
  cp -- "$source/data/limited_dart_finishes_modified.json" "$staged_app/data/"
  cp -- "$source/dartscorator_commentary_rules.json" "$staged_app/"
  cp -- "$script_directory/native.sh" "$script_directory/native-services.sh" "$script_directory/desktop.cjs" "$stage/"
  write_build_info "$source" "$staged_app"
  (
    cd -- "$staged_app"
    export npm_config_update_notifier=false
    "$staged_node" "$npm" ci --cache "$stage/npm-cache" --include=dev --ignore-scripts --no-audit --no-fund
    "$staged_node" node_modules/typescript/bin/tsc -p tsconfig.json
    "$staged_node" "$npm" prune --cache "$stage/npm-cache" --omit=dev --ignore-scripts --no-audit --no-fund
  )
  if [[ $keypad_port != 0 ]]; then build_keypad_service "$source" "$staged_node" "$npm"; fi
  rm -rf -- "$stage/npm-cache"
  build_services "$source"
}

# Check that the selected port can bind before the new server opens the persistent database.
check_listener_port() {
  "$stage/node/bin/node" -e '
    const net = require("node:net");
    const [host, port] = process.argv.slice(1);
    const probe = net.createServer();
    probe.once("error", error => { console.error(error.message); process.exitCode = 1; });
    probe.listen(Number(port), host, () => probe.close());
  ' "$1" "$2"
}

# Check private service ports as well as the public port before swapping the runtime.
check_listener_ports() {
  check_listener_port "$bind" "$port" || return 1
  if [[ $keypad_port != 0 ]]; then check_listener_port 127.0.0.1 "$keypad_port" || return 1; fi
  if [[ $vision_port != 0 ]]; then check_listener_port 127.0.0.1 "$vision_port" || return 1; fi
  if [[ $vision2_port != 0 ]]; then check_listener_port 127.0.0.1 "$vision2_port" || return 1; fi
  if [[ $vision3_port != 0 ]]; then check_listener_port 127.0.0.1 "$vision3_port" || return 1; fi
  if [[ $commentary_port != 0 ]]; then check_listener_port 127.0.0.1 "$commentary_port" || return 1; fi
}

# Snapshot the stopped database using the shared SQLite maintenance CLI before any schema upgrade.
backup_before_update() {
  local database=$data/dartscorator.db target
  [[ -f $database ]] || return 0
  mkdir -p -- "$data/upgrade-backups" || return 1
  target="$data/upgrade-backups/before-update-$(date -u +%Y%m%dT%H%M%SZ)-$$.db"
  env -i HOME="$HOME" DARTSCORATOR_DB_PATH="$database" "$stage/node/bin/node" \
    "$stage/app/dist/core/src/database/cli.js" backup "$target" >/dev/null || return 1
  printf 'Pre-update SQLite backup saved at %s.\n' "$target"
}

# Print both the local URL and usable host addresses when the operator requests LAN access.
show_address() {
  printf 'DartScorator Native is ready at http://127.0.0.1:%s/\n' "$port"
  if [[ $bind == 0.0.0.0 ]]; then
    local address addresses
    addresses=$(hostname -I 2>/dev/null) || addresses=
    for address in $addresses; do
      if [[ $address =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then printf 'LAN: http://%s:%s/\n' "$address" "$port"; fi
    done
  fi
}

# An interrupted swap keeps the prior runtime until the replacement proves it can start.
if [[ -d $previous && ! -d $runtime ]]; then mv -- "$previous" "$runtime"; fi
case $action in
  stop) stop_server ;;
  status)
    if pid=$(running_pid); then printf 'DartScorator Native is running (PID %s).\n' "$pid"
    else printf 'DartScorator Native is stopped.\n'; exit 1; fi ;;
  remove)
    stop_server
    if [[ -f $runtime/desktop.cjs ]]; then "$node" "$runtime/desktop.cjs" remove "$root"; fi
    for path in "$runtime" "$stage" "$previous"; do clear_runtime "$path"; done
    printf 'DartScorator Native removed. Data and backups are in %s.\n' "$data" ;;
  open)
    command -v curl >/dev/null || fail 'Install curl before opening DartScorator Native.'
    if ! start_server; then
      stop_server
      [[ -d $previous ]] || fail 'Run the native installer to repair the runtime.'
      clear_runtime "$runtime"
      mv -- "$previous" "$runtime"
      start_server || fail 'The previous runtime could not start.'
    fi
    clear_runtime "$previous"
    show_address ;;
  install)
    for utility in curl tar gzip sha256sum; do
      command -v "$utility" >/dev/null || fail "Install $utility before running DartScorator setup."
    done
    source=$(cd -- "$script_directory/../.." && pwd -P)
    [[ -f $source/package-lock.json && -f $source/.nvmrc ]] || fail 'Run install from the extracted source package.'
    read_listener && read_service_ports || fail 'The saved native listener configuration is invalid.'
    [[ -z $requested_port ]] || port=$requested_port
    [[ -z $requested_bind ]] || bind=$requested_bind
    case $requested_vision in '') ;; default) if [[ $vision_port == 0 ]]; then vision_port=18083; fi ;; *) vision_port=$requested_vision ;; esac
    if [[ -n $requested_vision_ai ]]; then vision_ai=1; fi
    case $requested_keypad in '') ;; default) if [[ $keypad_port == 0 ]]; then keypad_port=18081; fi ;; *) keypad_port=$requested_keypad ;; esac
    case $requested_commentary in '') ;; default) if [[ $commentary_port == 0 ]]; then commentary_port=18085; fi ;; *) commentary_port=$requested_commentary ;; esac
    valid_port "$port" || fail 'Choose a port from 1024 to 65535.'
    choose_vision_ports || fail 'Choose service ports that leave at least two ports free from 18087 to 18092.'
    validate_service_ports || fail 'Choose distinct service ports between 1024 and 65535.'
    ensure_host_service_tools
    printf 'Installing DartScorator Native to: %s\n  App files: %s\n  Your data, settings and backups: %s\n' "$root" "$runtime" "$data"
    mkdir -p -- "$data"
    clear_runtime "$stage"
    mkdir -- "$stage"
    trap 'clear_runtime "$stage"' EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM HUP
    build_runtime "$source"
    printf '%s %s\n' "$bind" "$port" > "$stage/listener"
    was_running=$(running_pid) || was_running=
    stop_server
    if ! check_listener_ports || ! backup_before_update; then
      if [[ -n $was_running ]]; then start_server || fail 'The previous runtime could not restart.'; fi
      fail 'Could not prepare the listener or database backup. The runtime has not been replaced.'
    fi
    clear_runtime "$previous"
    if [[ -d $runtime ]]; then mv -- "$runtime" "$previous"; fi
    mv -- "$stage" "$runtime"
    if ! start_server; then
      stop_server
      clear_runtime "$runtime"
      if [[ -d $previous ]]; then
        mv -- "$previous" "$runtime"
        if [[ -n $was_running ]]; then start_server || fail 'The previous runtime could not restart.'; fi
      fi
      fail 'The new installation did not start.'
    fi
    clear_runtime "$previous"
    ensure_keypad_access
    "$node" "$runtime/desktop.cjs" install "$root"
    show_address
    if [[ $vision_ai == 1 ]]; then printf 'Enable the installed models in Settings > Vision > AI Settings.\n'; fi ;;
esac
