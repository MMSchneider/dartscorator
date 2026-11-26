#!/bin/sh
set -eu

root=/opt/dartscorator/tts/kokoro
version=0.6.1
runtime="$root/venv-$version"
assets=https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1
mkdir -p "$root"

if [ ! -x "$runtime/bin/python" ] || [ ! -f "$runtime/.ready" ]; then
    python3 -m venv "$runtime"
    "$runtime/bin/pip" install --disable-pip-version-check --only-binary=:all: "kokoro-onnx==$version"
    touch "$runtime/.ready"
fi
ln -sfn "venv-$version" "$root/runtime"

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
