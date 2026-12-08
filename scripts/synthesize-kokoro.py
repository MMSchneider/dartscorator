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

"""Produce a local mono PCM WAV from UTF-8 text on stdin."""

import sys
import wave

import numpy as np
from kokoro_onnx import Kokoro


def main():
    model, voices, voice, language, output = sys.argv[1:]
    text = sys.stdin.buffer.read().decode("utf-8").strip()
    samples, rate = Kokoro(model, voices).create(text, voice=voice, speed=1.0, lang=language)
    if not samples.size or not np.isfinite(samples).all():
        raise ValueError("Kokoro did not produce playable audio")
    pcm = np.clip(samples * 32768, -32768, 32767).astype("<i2")
    if not np.any(pcm):
        raise ValueError("Kokoro produced silent audio")
    with wave.open(output, "wb") as wav:
        wav.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        wav.writeframes(pcm.tobytes())


if __name__ == "__main__":
    main()
