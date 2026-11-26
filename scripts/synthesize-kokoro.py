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
