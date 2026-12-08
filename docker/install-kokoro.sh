#!/bin/sh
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

set -eu

# Install Kokoro and its verified voice models in Docker or a native staging directory.
root=${DARTS_TTS_ROOT:-/opt/dartscorator/tts}/kokoro
version=0.6.1
runtime="$root/venv-$version"
assets=https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1
mkdir -p "$root"

if [ ! -x "$runtime/bin/python" ] || [ ! -f "$runtime/.ready" ]; then
    python3 -m venv "$runtime"
    "$runtime/bin/python" -m pip install --disable-pip-version-check --only-binary=:all: "kokoro-onnx==$version"
    touch "$runtime/.ready"
fi
ln -sfn "venv-$version" "$root/runtime"

# Reuse a model only when its checksum matches and publish a new copy after verification.
download() (
    file="$1"
    digest="$2"
    if [ -s "$root/$file" ] && printf '%s  %s\n' "$digest" "$root/$file" | sha256sum -c --status; then
        exit 0
    fi
    tmp=$(mktemp "$root/.asset-XXXXXX")
    trap 'rm -f "$tmp"' EXIT
    curl --fail --silent --show-error --location --retry 3 --connect-timeout 15 --max-time 300 "$assets/$file" -o "$tmp"
    printf '%s  %s\n' "$digest" "$tmp" | sha256sum -c --status
    chmod 0644 "$tmp"
    mv "$tmp" "$root/$file"
)

download kokoro-v1.0.int8.onnx ae315a79b623f244700e4afb9246c46a26066782e049ba174bf3ba433970ee9c
download voices-v1.0.bin bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d
