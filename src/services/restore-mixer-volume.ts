/*
 * Dart Scorator - Your darts night, on the big screen.
 * Copyright (C) 2026 Mike Schneider
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

/** Reapply the saved device-level volume when starting an installed SQLite container. */

import { join } from "node:path";
import { alsaMixerSet } from "./alsa-mixer.js";
import { readSoundSettings } from "./sound-library.js";

/** Skip missing settings and report unavailable devices without preventing startup. */
async function restoreMixerVolume(): Promise<void> {
  const { _mixer_volume: volume } = await readSoundSettings(process.env.DARTS_DATA_DIR ?? join(process.cwd(), "data"));
  if (typeof volume !== "number" || !Number.isInteger(volume) || volume < 0 || volume > 100) return;
  const state = await alsaMixerSet(volume);
  if (!state.available) {
    process.stderr.write("Could not restore device mixer volume: " + state.reason + "\n");
    process.exitCode = 1;
  }
}

void restoreMixerVolume();
