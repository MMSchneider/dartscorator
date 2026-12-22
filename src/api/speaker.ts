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

/** Resolve the browser's supported WAV sources and play them through the host speaker adapter. */

import { spawn } from "node:child_process";
import { accessSync, constants, existsSync } from "node:fs";
import { mkdtemp, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Router } from "express";
import type { CoreConfig } from "../configuration/core-config.js";
import { hasNameAudio, type playerNameRecords } from "../games/player-name-record.js";
import { HttpError } from "../server/http-error.js";
import { scoreClipPath } from "../services/score-clips.js";
import { libraryRelative, readSoundSettings, soundVolume } from "../services/sound-library.js";
import { formFields, smallFormBody } from "./request-form.js";

/** Resolve only existing regular files and let the caller check the resolved root and extension. */
async function regularPath(path: string): Promise<string | undefined> {
  const resolved = await realpath(path).catch(() => undefined);
  return resolved && (await stat(resolved).catch(() => undefined))?.isFile() ? resolved : undefined;
}

/** Find an executable on a PATH-style search list without spawning a shell. */
export function findExecutable(name: string, searchPath = process.env.PATH ?? ""): string | undefined {
  for (const directory of searchPath.split(delimiter)) {
    if (!directory) continue;
    const candidate = join(directory, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Try the next directory.
    }
  }
  return undefined;
}

/**
 * Build the player command for a WAV file.
 *
 * Windows uses its WAV player. On Unix SoX `play` is preferred (the Docker/Pi images ship it) and the existing squared
 * gain curve is applied to the volume. Desktop Linux installs usually have no SoX, so PipeWire's `pw-play`, PulseAudio's
 * `paplay` or ALSA's `aplay` (which has no volume control) are used instead. `searchPath` is injectable for tests.
 */
export function speakerCommand(path: string, volume: number, searchPath = process.env.PATH ?? ""): [string, string[]] {
  if (process.platform === "win32") {
    // Load the path from the child environment so PowerShell never interprets filename characters.
    const script = "[System.Media.SoundPlayer]::new($env:DARTSCORATOR_PLAY_WAV).PlaySync()";
    return ["powershell", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")]];
  }
  const gain = (volume / 100) ** 2;
  const sox = findExecutable("play", searchPath);
  if (sox || !findExecutable("pw-play", searchPath) && !findExecutable("paplay", searchPath) && !findExecutable("aplay", searchPath)) {
    return ["play", [path, ...(volume < 100 ? ["vol", gain.toFixed(4)] : [])]];
  }
  const pipewire = findExecutable("pw-play", searchPath);
  if (pipewire) return [pipewire, volume < 100 ? [`--volume=${gain.toFixed(4)}`, path] : [path]];
  const pulse = findExecutable("paplay", searchPath);
  if (pulse) return [pulse, volume < 100 ? [`--volume=${Math.round(gain * 65536)}`, path] : [path]];
  return [findExecutable("aplay", searchPath) as string, ["-q", path]];
}

/**
 * Environment for the player. Launchers start the service with a scrubbed environment, but PipeWire, PulseAudio and
 * ALSA's pipewire plugin find the user's sound server only through `XDG_RUNTIME_DIR`.
 */
export function speakerEnvironment(path: string, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv | undefined {
  if (process.platform === "win32") return { ...env, DARTSCORATOR_PLAY_WAV: path };
  const uid = process.getuid?.();
  if (env.XDG_RUNTIME_DIR || uid === undefined || !existsSync(`/run/user/${uid}`)) return undefined;
  return { ...env, XDG_RUNTIME_DIR: `/run/user/${uid}` };
}

/** Wait for the player unless stopped or past the 30-second deadline. Reap the player before deleting its WAV. */
function playWav(path: string, volume: number, signal: AbortSignal): Promise<"ok" | "cancelled" | "error"> {
  if (signal.aborted) return Promise.resolve("cancelled");
  return new Promise(resolve => {
    const [file, args] = speakerCommand(path, volume);
    const env = speakerEnvironment(path);
    const child = spawn(file, args, { stdio: ["ignore", "ignore", "inherit"], env, windowsHide: true });
    let timedOut = false;
    let forced: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      if (forced !== undefined) return;
      child.kill();
      forced = setTimeout(() => child.kill("SIGKILL"), 50);
    };
    const timeout = setTimeout(() => { timedOut = true; stop(); }, 30_000);
    signal.addEventListener("abort", stop, { once: true });
    child.once("error", () => {});
    child.once("close", code => {
      clearTimeout(timeout);
      clearTimeout(forced);
      signal.removeEventListener("abort", stop);
      resolve(signal.aborted ? "cancelled" : code === 0 && !timedOut ? "ok" : "error");
    });
  });
}

/** Register play and stop, sharing cancellation across requests in the installed Node service. */
export function speakerRoutes(config: CoreConfig, records: ReturnType<typeof playerNameRecords>): Router {
  const router = Router({ caseSensitive: true, strict: true });
  const stopped = new Map<string, number>();
  const playing = new Map<string, Set<AbortController>>();
  router.all("/php/audio/announceScoreWAV.php", smallFormBody, async (request, response) => {
    const form = await formFields(request);
    const id = form.get("playback_id");
    if (id !== undefined && !/^[a-f0-9]{32}$/.test(id)) throw new HttpError(400, "Invalid playback ID");
    if (form.get("action") === "stop") {
      if (!id) throw new HttpError(400, "Could not stop audio");
      const now = Date.now();
      for (const [token, until] of stopped) {
        if (until <= now) stopped.delete(token);
      }
      // Remember an early stop so it also cancels a play request that arrives just after it.
      stopped.set(id, now + 120_000);
      for (const controller of playing.get(id) ?? []) controller.abort();
      response.json({ cancelled: true });
      return;
    }
    const source = form.get("file");
    if (source === undefined) {
      response.json({ error: "No file provided" });
      return;
    }
    const controller = new AbortController();
    const group = id ? playing.get(id) ?? new Set<AbortController>() : undefined;
    if (id && group) {
      if ((stopped.get(id) ?? 0) > Date.now()) controller.abort();
      group.add(controller);
      playing.set(id, group);
    }
    let workingDirectory: string | undefined;
    try {
      const name = /^php\/player_name_audio\.php\?id=([1-9][0-9]{0,9})&wav=1$/.exec(source);
      const generated = /^php\/audio\/announceScoreAI\.php\?clip=([a-f0-9]{32})$/.exec(source);
      const commentary = /^commentary-api\/audio\/([a-f0-9]{64})\.wav$/.exec(source);
      let path: string | undefined;
      let override: number | undefined;
      if (name) {
        const record = records.get(BigInt(name[1]), true);
        if (!record?.wav || !hasNameAudio(record)) throw new HttpError(404, "Name audio is not available.");
        workingDirectory = await mkdtemp(join(tmpdir(), "dartscorator-speaker-"));
        path = join(workingDirectory, "name.wav");
        await writeFile(path, record.wav, { mode: 0o600 });
      } else if (generated) {
        path = await scoreClipPath(generated[1]);
        if (!path) throw new HttpError(404, "Generated audio is no longer available.");
      } else if (commentary) {
        const root = await realpath(join(config.dataDirectory, "commentary")).catch(() => undefined);
        path = root && await regularPath(join(root, commentary[1] + ".wav"));
        if (!path || dirname(path) !== root) throw new HttpError(404, "Generated commentary is no longer available.");
        override = soundVolume(form.get("volume"));
      } else {
        const library = `audio/${libraryRelative}/`;
        const inLibrary = source.startsWith(library);
        const directory = inLibrary ? config.soundLibraryDirectory : join(config.appRoot, "audio");
        const root = await realpath(directory).catch(() => undefined);
        const file = inLibrary ? join(directory, source.slice(library.length)) : resolve(config.appRoot, source);
        path = await regularPath(file);
        const underRoot = root && path && relative(root, path);
        if (!underRoot || underRoot === ".." || underRoot.startsWith(".." + sep) ||
            isAbsolute(underRoot) || !path?.toLowerCase().endsWith(".wav")) {
          response.json({ error: "File not found" });
          return;
        }
      }
      const settings = await readSoundSettings(config.dataDirectory);
      // Each tournament board can attenuate its clips without changing the shared speaker setting.
      const level = soundVolume(form.get("board_level")) ?? 100;
      const volume = (override ?? soundVolume(settings._volume) ?? 100) * level / 100;
      const result = level === 0 ? "ok" : await playWav(path, volume, controller.signal);
      if (result === "cancelled") response.json({ cancelled: true });
      else if (result === "ok") response.json({ success: "Audio played successfully" });
      else response.json({ error: "Error playing audio" });
    } finally {
      if (id && group) {
        group.delete(controller);
        if (!group.size) playing.delete(id);
      }
      if (workingDirectory) await rm(workingDirectory, { recursive: true, force: true });
    }
  });
  return router;
}
