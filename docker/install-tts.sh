#!/bin/sh
set -eu

here=$(dirname "$0")
for engine in piper kokoro; do
    if ! sh "$here/install-$engine.sh"; then
        echo "$engine setup failed. Run docker compose run --rm tts-init to retry." >&2
    fi
done
