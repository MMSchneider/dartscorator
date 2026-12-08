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

"""Generates the synthesized event sounds of the app (no external samples, no copyright issues):

  audio/packs/classic/events/score_180/180.wav   big fanfare with drum roll and cymbal crash
  audio/packs/classic/events/score_140/140.wav   short rising fanfare
  audio/packs/classic/events/leg_win/winning.wav happy arpeggio for a won leg

Run:  python scripts/generate-sounds.py
Only the Python standard library is used.
"""
import math
import random
import struct
import wave
from pathlib import Path

SR = 44100
ROOT = Path(__file__).resolve().parent.parent / "audio" / "packs" / "classic" / "events"
random.seed(180)


def note(name):
    names = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
    octave = int(name[-1])
    semitone = names[name[0]] + (1 if "#" in name else 0)
    return 440.0 * 2 ** ((semitone + (octave - 4) * 12 - 9) / 12)


def adsr(t, dur, a, d, s, r):
    if t < a:
        return t / a
    if t < a + d:
        return 1 - (1 - s) * (t - a) / d
    if t < dur - r:
        return s
    return max(0.0, s * (dur - t) / r)


def brass(freq, dur, volume=0.3, attack=0.03, release=0.25):
    """Saw-like tone from harmonics, two slightly detuned voices, soft brass swell"""
    n = int(dur * SR)
    out = [0.0] * n
    for detune in (0.997, 1.003):
        f = freq * detune
        for h in range(1, 9):
            amp = volume / h / 2
            w = 2 * math.pi * f * h / SR
            for i in range(n):
                t = i / SR
                swell = 0.75 + 0.25 * min(1.0, t / 0.35)
                out[i] += amp * math.sin(w * i) * adsr(t, dur, attack, 0.08, 0.8, release) * swell
    return out


def bell(freq, dur, volume=0.18):
    n = int(dur * SR)
    out = [0.0] * n
    for ratio, amp in ((1, 1.0), (2.76, 0.5), (5.4, 0.25)):
        w = 2 * math.pi * freq * ratio / SR
        for i in range(n):
            t = i / SR
            out[i] += volume * amp * math.sin(w * i) * math.exp(-t * (3 + ratio))
    return out


def noise_burst(dur, volume=0.3, decay=6.0, bright=True):
    n = int(dur * SR)
    out = []
    prev = 0.0
    for i in range(n):
        x = random.uniform(-1, 1)
        y = x - prev if bright else x  # difference = simple high-pass: cymbal / snare
        prev = x
        out.append(volume * y * math.exp(-decay * i / SR))
    return out


def mix(track, samples, at):
    start = int(at * SR)
    if len(track) < start + len(samples):
        track.extend([0.0] * (start + len(samples) - len(track)))
    for i, v in enumerate(samples):
        track[start + i] += v


def reverb(track, tail=0.5):
    out = track + [0.0] * int(tail * SR)
    for delay, gain in ((0.045, 0.35), (0.083, 0.28), (0.131, 0.2), (0.197, 0.14), (0.271, 0.09)):
        d = int(delay * SR)
        for i in range(len(track)):
            out[i + d] += track[i] * gain
    return out


def save(path, track, peak=0.9):
    top = max(abs(v) for v in track) or 1.0
    scale = peak / top
    fade = int(0.05 * SR)
    for i in range(1, fade):
        track[-i] *= i / fade
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(SR)
        wav.writeframes(b"".join(struct.pack("<h", int(max(-1, min(1, v * scale)) * 32767)) for v in track))
    print(f"{path.relative_to(ROOT.parent.parent)}  {len(track) / SR:.1f}s")


def chord(track, names, at, dur, volume=0.3):
    for name in names:
        mix(track, brass(note(name), dur, volume / len(names) * 2), at)


def make_180():
    track = []
    # snare drum roll that gets louder and faster
    t = 0.0
    step = 0.09
    while t < 0.85:
        mix(track, noise_burst(0.07, 0.15 + 0.5 * t / 0.85, 40, bright=False), t)
        t += step
        step = max(0.03, step * 0.93)
    # fanfare run up to the big chord
    for i, name in enumerate(("G4", "C5", "E5", "G5")):
        mix(track, brass(note(name), 0.16, 0.3, release=0.06), 0.9 + i * 0.13)
    at = 1.45
    chord(track, ("C3", "C4", "E4", "G4", "C5", "E5"), at, 1.9, 0.7)
    mix(track, noise_burst(1.8, 0.45, 2.2), at)  # cymbal crash
    for i, name in enumerate(("C6", "E6", "G6", "C7")):  # sparkle
        mix(track, bell(note(name), 1.2), at + 0.1 + i * 0.09)
    return reverb(track, 0.7)


def make_140():
    track = []
    for i, name in enumerate(("G4", "C5", "E5")):
        mix(track, brass(note(name), 0.15, 0.3, release=0.05), i * 0.12)
    at = 0.4
    chord(track, ("C4", "G4", "C5", "E5", "G5"), at, 1.0, 0.6)
    mix(track, noise_burst(0.9, 0.22, 4.0), at)
    mix(track, bell(note("C6"), 0.9), at + 0.05)
    mix(track, bell(note("G6"), 0.9), at + 0.15)
    return reverb(track, 0.5)


def make_leg_win():
    track = []
    for i, name in enumerate(("C5", "E5", "G5", "C6")):
        mix(track, bell(note(name) , 0.7, 0.3), i * 0.11)
        mix(track, brass(note(name), 0.14, 0.12, release=0.05), i * 0.11)
    chord(track, ("C4", "E4", "G4", "C5"), 0.5, 0.9, 0.45)
    mix(track, bell(note("E6"), 1.0, 0.22), 0.55)
    return reverb(track, 0.5)


if __name__ == "__main__":
    save(ROOT / "score_180" / "180.wav", make_180())
    save(ROOT / "score_140" / "140.wav", make_140())
    save(ROOT / "leg_win" / "winning.wav", make_leg_win())
