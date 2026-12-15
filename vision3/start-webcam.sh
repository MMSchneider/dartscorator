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

# Start the standalone Linux webcam worker in a dedicated Python environment.
set -euo pipefail

cd -- "$(dirname -- "$0")"
project=$(pwd -P)
state="$project/.webcam-run"
python="$project/.venv-live/bin/python"
app="$project/webcam.py"
url=http://localhost:8000
mkdir -p "$state"
exec 9>"$state/lock"
flock 9

if [[ -f "$state/camera.env" ]]; then
    source "$state/camera.env"
fi

if [[ -f "$state/pid" ]]; then
    read -r pid < "$state/pid" || true
    if [[ "$pid" =~ ^[0-9]+$ ]] && [[ "$(ps -ww -p "$pid" -o args=)" == "$python $app" ]]; then
        printf 'DeepDarts is already running at %s\n' "$url"
        exit 0
    fi
fi

if [[ ! -x "$python" ]]; then
    python3 -m venv "$project/.venv-live"
fi
backend=tensorflow
if [[ -f models/deepdarts_d2.onnx || -f runs/deepdarts_d2/best_model.onnx ]]; then
    backend=opencv
fi
export DEEPDARTS_BACKEND=${DEEPDARTS_BACKEND:-$backend}
requirements=requirements-live.txt
if [[ "$DEEPDARTS_BACKEND" == opencv ]]; then
    requirements=requirements-live-opencv.txt
fi
if ! cmp -s "$requirements" "$state/installed-requirements.txt"; then
    "$python" -m pip install -r "$requirements"
    cp "$requirements" "$state/installed-requirements.txt"
fi

# Fail before launching if a different service already owns the port.
"$python" - <<'PY'
import socket
with socket.socket() as sock:
    if sock.connect_ex(("127.0.0.1", 8000)) == 0:
        raise SystemExit("Port 8000 is already in use.")
PY

nohup "$python" "$app" > "$state/server.log" 2>&1 < /dev/null 9>&- &
pid=$!
printf '%s\n' "$pid" > "$state/pid"
printf 'Starting DeepDarts. See %s for the log.\n' "$state/server.log"
for (( attempt = 0; attempt < 120; attempt++ )); do
    if ! kill -0 "$pid" 2>/dev/null; then
        cat "$state/server.log" >&2
        rm -f -- "$state/pid"
        exit 1
    fi
    if curl -fsS --max-time 1 "$url/api/model" > /dev/null 2>&1; then
        printf 'Open %s in a browser on this machine.\n' "$url"
        exit 0
    fi
    sleep 1
done

printf 'The server is still starting. Check %s\n' "$state/server.log" >&2
exit 1
