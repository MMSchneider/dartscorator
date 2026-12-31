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

# Compile the production keypad frame composer with a fake matrix and LED sink.
# Run on a development host with Bash and a C++17 compiler. No board is accessed.
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
firmware="$root/Arduino ESP32/dartKeyboard..cpp"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# Keep the firmware distributable as a single Arduino file. Extract only the real
# matrix, physical pixel map and renderer so this test never links radio drivers.
{
cat <<'CPP'
#include <cassert>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <initializer_list>
#define DMA_ATTR

using byte = uint8_t;
/** Three bytes in logical RGB order, before FastLED applies brightness and GRB order. */
struct CRGB {
    uint8_t r = 0, g = 0, b = 0;
    CRGB() = default;
    CRGB(byte r, byte g, byte b) : r(r), g(g), b(b) {}
    bool operator==(const CRGB &other) const { return r == other.r && g == other.g && b == other.b; }
};
/** Stand-in for FastLED's solid frame fill. */
void fill_solid(CRGB *pixels, int count, CRGB color) {
    while (count--) *pixels++ = color;
}
/** Switch states indexed by the Adafruit keypad character code. */
struct {
    bool held[256] = {};
    bool isPressed(byte key) const { return held[key]; }
} customKeypad;
/** Observe every transfer, including redundant ones that would look identical. */
struct {
    int shows = 0, level = 0;
    void setBrightness(int n) { level = n; }
    void show() { ++shows; }
} FastLED;
CPP
sed -n '/^const byte ROWS /,/^#if CONFIG_IDF_TARGET_ESP32S3/{ /^#if/!p; }' "$firmware"
sed -n '/^#define NUM_LEDS /,/^#define TRIPLE_LED /p' "$firmware"
sed -n '/^static constexpr int stripClockHz/,/^}/p' "$firmware"
sed -n '/^static void refreshStrip(/,/^}/p' "$firmware"
cat <<'CPP'
/** Decode the classic DMA payload independently. Check raw reset periods, wire
 * order and all bit boundaries, especially the first and last physical LEDs.
 */
static void checkWire(const CRGB *pixels) {
    encodeStrip(pixels);
    static_assert(stripClockHz == 3200000 && resetBytes >= 120);
    for (int i = 0; i < resetBytes; ++i) {
        assert(stripBytes[i] == 0);
        assert(stripBytes[sizeof(stripBytes) - 1 - i] == 0);
    }
    int tick = resetBytes * 8;
    for (int i = 0; i < NUM_LEDS; ++i) {
        const auto &p = pixels[i];
        const uint32_t grb = (uint32_t(p.g) << 16) | (uint32_t(p.r) << 8) | p.b;
        for (int bit = 23; bit >= 0; --bit) {
            const int high = (grb >> bit) & 1 ? 3 : 1;
            for (int j = 0; j < 4; ++j, ++tick)
                assert(((stripBytes[tick / 8] >> (7 - tick % 8)) & 1) == (j < high));
        }
    }
    assert(tick == (sizeof(stripBytes) - resetBytes) * 8);
}

/** Check every pixel throughout press, scorer reset and release on all 28 switches. */
int main() {
    const int expected[28] = {6,5,4,3,2,1,0, 7,8,9,10,11,12,13, 20,19,18,17,16,15,14, 21,21,22,23,24,24,25};
    const CRGB idle(100,160,160), white(255,255,255), blue(0,0,255);
    for (int i = 0; i < NUM_LEDS; ++i) leds[i] = CRGB(i, 2 * i, 255 - i);
    checkWire(leds);
    fill_solid(leds, NUM_LEDS, idle);
    for (int i = 0; i < 200; ++i) refreshStrip();
    assert(FastLED.shows == 1);
    for (int i = 0; i < 28; ++i) {
        const byte key = keys[i / 7][i % 7];
        const bool highlight = key != 'N' && key != 'O';
        const int before = FastLED.shows;
        customKeypad.held[key] = true;
        refreshStrip();
        for (int p = 0; p < NUM_LEDS; ++p)
            assert(displayed[p] == (highlight && p == expected[i] ? white : idle));
        checkWire(displayed);
        // A scoring page sends blinkingOff while the switch may still be closed.
        fill_solid(leds, NUM_LEDS, idle);
        refreshStrip();
        assert(FastLED.shows == before + highlight);
        customKeypad.held[key] = false;
        refreshStrip();
        for (int p = 0; p < NUM_LEDS; ++p) assert(displayed[p] == idle);
        assert(FastLED.shows == before + 2 * highlight);
    }
    // Both switches share one lamp. A game change beneath it must survive release.
    customKeypad.held['L'] = customKeypad.held['M'] = true;
    refreshStrip();
    customKeypad.held['L'] = false;
    leds[21] = blue;
    refreshStrip();
    assert(displayed[21] == white);
    customKeypad.held['M'] = false;
    refreshStrip();
    assert(displayed[21] == blue);
    refreshStrip(&white);
    for (int i = 0; i < NUM_LEDS; ++i) assert(displayed[i] == white);
    refreshStrip();
    assert(displayed[21] == blue);
    const int before = FastLED.shows;
    brightness = 120;
    refreshStrip();
    refreshStrip();
    assert(FastLED.shows == before + 1 && FastLED.level == 120);
    puts("Keypad LED tests passed for 28 switches and 26 pixels.");
}
CPP
} > "$work/frame.cpp"
"${CXX:-c++}" -std=c++17 -Wall -Wextra -Werror "$work/frame.cpp" -o "$work/frame"
"$work/frame"
