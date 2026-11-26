#!/bin/sh
set -eu

root=/opt/dartscorator/tts
version=1.4.2
mkdir -p "$root"
if [ ! -x "$root/piper-$version/bin/piper" ] || [ ! -f "$root/piper-$version/.ready" ]; then
    python3 -m venv "$root/piper-$version"
    "$root/piper-$version/bin/pip" install --disable-pip-version-check --only-binary=:all: "piper-tts==$version"
    touch "$root/piper-$version/.ready"
fi

ln -sfn "piper-$version/bin/piper" "$root/piper"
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
