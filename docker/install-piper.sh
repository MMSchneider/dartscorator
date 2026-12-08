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

# Install the Piper runtime and its two default voices in Docker or a native staging directory.
root=${DARTS_TTS_ROOT:-/opt/dartscorator/tts}
version=1.4.2
mkdir -p "$root"
if [ ! -x "$root/piper-$version/bin/piper" ] || [ ! -f "$root/piper-$version/.ready" ]; then
    python3 -m venv "$root/piper-$version"
    "$root/piper-$version/bin/python" -m pip install --disable-pip-version-check --only-binary=:all: "piper-tts==$version"
    touch "$root/piper-$version/.ready"
fi

ln -sfn "piper-$version/bin/piper" "$root/piper"
# Link the environment directory so Python still finds pyvenv.cfg after staging moves.
ln -sfn "piper-$version" "$root/piper-runtime"
mkdir -p "$root/models"
scratch=$(mktemp -d "$root/.models-XXXXXX")
trap 'rm -rf "$scratch"' EXIT
for voice in en_US-ryan-high de_DE-thorsten-high; do
    if [ -s "$root/models/$voice.onnx" ] && [ -s "$root/models/$voice.onnx.json" ]; then
        continue
    fi
    "$root/piper-$version/bin/python" -m piper.download_voices --data-dir "$scratch" "$voice"
    chmod 0644 "$scratch/$voice.onnx" "$scratch/$voice.onnx.json"
    mv "$scratch/$voice.onnx.json" "$root/models/"
    mv "$scratch/$voice.onnx" "$root/models/"
done
