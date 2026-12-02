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

/** Discover and control the ALSA playback mixer used by the installed speaker. */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

/** Availability includes the card number, simple control name, and integer volume percentage. */
type MixerState = { available: true; card: number; control: string; volume: number }
  | { available: false; reason: string };

const execute = promisify(execFile);
const unavailable: MixerState = { available: false, reason: "The sound card has no playback volume control" };
const preferred = ["Master", "PCM", "Speaker", "Headphone", "Digital"];

/** Run one bounded ALSA query without interpreting card or control text as shell syntax. */
async function mixerCommand(card: number, ...args: string[]): Promise<string | undefined> {
  try {
    return (await execute("amixer", ["-M", "-c", String(card), ...args], {
      timeout: 1000, killSignal: "SIGKILL", maxBuffer: 64 * 1024,
    })).stdout;
  } catch {
    return undefined;
  }
}

/** ALSA lists capture and playback values together. The browser only controls playback. */
function percentage(output: string): number | undefined {
  const value = /Playback[^\n]*\[([0-9]{1,3})%\]/.exec(output)?.[1];
  return value === undefined ? undefined : Math.min(100, Number(value));
}

/** Prefer a common volume control on the first usable card, even when ALSA's default alias is missing. */
export async function alsaMixerState(): Promise<MixerState> {
  if (process.platform !== "linux") return unavailable;
  const cards = await Promise.all(Array.from({ length: 8 }, (_, card) => mixerCommand(card, "scontrols")));
  const rank = (name: string) => preferred.includes(name) ? preferred.indexOf(name) : preferred.length;
  for (const [card, list] of cards.entries()) {
    if (!list) continue;
    const controls = [...new Set(Array.from(list.matchAll(/Simple mixer control '([^']+)',[0-9]+/g), match => match[1]))];
    for (const control of controls.sort((a, b) => rank(a) - rank(b))) {
      const current = await mixerCommand(card, "get", control);
      const volume = current === undefined ? undefined : percentage(current);
      if (volume !== undefined) return { available: true, card, control, volume };
    }
  }
  return unavailable;
}

/** Set the playback level and return the percentage actually selected by the device. */
export async function alsaMixerSet(volume: number): Promise<MixerState> {
  const state = await alsaMixerState();
  if (!state.available) return state;
  const output = await mixerCommand(state.card, "set", state.control, volume + "%", "unmute");
  if (output === undefined) return { available: false, reason: "The web server cannot change the ALSA mixer" };
  return { ...state, volume: percentage(output) ?? volume };
}
