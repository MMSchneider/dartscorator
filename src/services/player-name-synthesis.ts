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

import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HttpError } from "../server/http-error.js";
import { nameVoiceProvider, type NameTtsConfig } from "./player-name-tts.js";

const maxWavBytes = 1024 * 1024;

export function pronunciationName(value: unknown): string {
  const name = typeof value === "string" ? value.replace(/^[\0\t\n\v\r ]+|[\0\t\n\v\r ]+$/g, "") : "";
  if (!/^[^\p{C}]{1,255}$/u.test(name)) throw new HttpError(400, "Enter a player name of up to 255 characters.");
  return name;
}

function run(file: string, args: string[], input: string, timeout: number): Promise<boolean> {
  return new Promise(resolve => {
    const child = spawn(file, args, { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeout);
    child.stdin.on("error", () => {});
    child.once("error", () => { clearTimeout(timer); resolve(false); });
    child.once("close", code => { clearTimeout(timer); resolve(code === 0); });
    child.stdin.end(input);
  });
}

function validWav(wav: Buffer): boolean {
  if (wav.length < 44 || wav.length > maxWavBytes || wav.toString("latin1", 0, 4) !== "RIFF" ||
      wav.toString("latin1", 8, 12) !== "WAVE" || wav.readUInt32LE(4) + 8 !== wav.length) return false;
  let pcm = false;
  for (let pos = 12; pos + 8 <= wav.length;) {
    const size = wav.readUInt32LE(pos + 4);
    const start = pos + 8;
    if (size > wav.length - start) return false;
    const chunk = wav.toString("latin1", pos, pos + 4);
    if (chunk === "fmt " && size >= 16) {
      const rate = wav.readUInt32LE(start + 4);
      pcm = wav.readUInt16LE(start) === 1 && wav.readUInt16LE(start + 2) === 1 &&
        rate >= 8000 && rate <= 48000 && wav.readUInt16LE(start + 12) === 2 && wav.readUInt16LE(start + 14) === 16;
    }
    if (chunk === "data") return pcm && size >= 2 && size % 2 === 0;
    pos = start + size + size % 2;
  }
  return false;
}

async function readWav(file: string): Promise<Buffer | undefined> {
  try {
    await using handle = await open(file, "r");
    if ((await handle.stat()).size > maxWavBytes) return undefined;
    const wav = await handle.readFile();
    return validWav(wav) ? wav : undefined;
  } catch {
    return undefined;
  }
}

async function synthesisCommand(appRoot: string, engine: NameTtsConfig["engine"], voice: string, output: string) {
  let file: string;
  let assets: string[];
  let args: string[];
  let unavailable: string;
  if (engine === "kokoro") {
    const root = process.env.KOKORO_TTS_DIR || "/opt/dartscorator/tts/kokoro";
    file = join(root, "runtime", "bin", "python");
    assets = [join(root, "kokoro-v1.0.int8.onnx"), join(root, "voices-v1.0.bin")];
    args = [join(appRoot, "scripts", "synthesize-kokoro.py"), ...assets, voice, voice.startsWith("b") ? "en-gb" : "en-us", output];
    unavailable = "Kokoro is unavailable. Finish installing its model and try again.";
  } else {
    file = process.env.PIPER_BIN || "/opt/dartscorator/tts/piper";
    const model = join(process.env.PIPER_MODEL_DIR || "/opt/dartscorator/tts/models", voice + ".onnx");
    assets = [model, model + ".json"];
    args = ["-m", model, "-f", output];
    unavailable = "This Piper voice is unavailable. Finish installing the models and try again.";
  }
  try {
    await Promise.all([access(file, constants.X_OK), ...assets.map(path => access(path, constants.R_OK))]);
  } catch {
    throw new HttpError(503, unavailable);
  }
  return { file, args };
}

export async function synthesizePlayerName(appRoot: string, voice: string, value: unknown) {
  const name = pronunciationName(value);
  const provider = nameVoiceProvider(voice);
  if (!provider) throw new HttpError(400, "Unknown name voice.");
  const directory = await mkdtemp(join(tmpdir(), "dartscorator-name-")).catch(() => {
    throw new HttpError(503, "Could not prepare name audio. Try again.");
  });
  try {
    const output = join(directory, "name.wav");
    const trimmed = join(directory, "trimmed.wav");
    const { file, args } = await synthesisCommand(appRoot, provider.engine, voice, output);
    const generated = await run(file, args, name + "\n", 45_000);
    const wav = generated ? await readWav(output) : undefined;
    if (!wav) throw new HttpError(503, provider.label + " could not generate audio. Try again.");
    const trimmedOk = await run("sox", ["-t", "wav", output, "-t", "wav", trimmed,
      "silence", "1", "0.015", "0.35%", "reverse", "silence", "1", "0.015", "0.35%", "reverse", "pad", "0.01", "0.01"], "", 5000);
    return { name, wav: (trimmedOk ? await readWav(trimmed) : undefined) ?? wav };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
