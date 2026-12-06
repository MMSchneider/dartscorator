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

/** Generate and validate player-name, score and commentary WAVs with Piper or Kokoro. */

import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdtemp, open, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { HttpError } from "../server/http-error.js";
import { nameVoiceProvider, type NameTtsConfig } from "./player-name-tts.js";

const maxWavBytes = 1024 * 1024;

/** Trim using the legacy whitespace rules and reject names outside the supported character and length limits. */
export function pronunciationName(value: unknown): string {
  const name = typeof value === "string" ? value.replace(/^[\0\t\n\v\r ]+|[\0\t\n\v\r ]+$/g, "") : "";
  if (!/^[^\p{C}]{1,255}$/u.test(name)) throw new HttpError(400, "Enter a player name of up to 255 characters.");
  return name;
}

/** Send UTF-8 input to a local command without a shell. The timeout is in milliseconds. */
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

/** Accept a complete RIFF/WAVE file containing nonempty mono 16-bit PCM at 8 to 48 kHz. */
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
    // RIFF aligns each chunk to an even byte offset and adds a pad byte when needed.
    pos = start + size + size % 2;
  }
  return false;
}

/** Read a bounded WAV after the provider exits. Missing, unreadable and invalid files all yield undefined. */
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

/** Resolve the provider executable and assets from the host configuration before starting synthesis. */
async function synthesisCommand(appRoot: string, engine: NameTtsConfig["engine"], voice: string, output: string) {
  let file: string;
  let assets: string[];
  let args: string[];
  let unavailable: string;
  if (engine === "kokoro") {
    const root = process.env.KOKORO_TTS_DIR || "/opt/dartscorator/tts/kokoro";
    file = process.platform === "win32"
      ? join(root, "runtime", "Scripts", "python.exe") : join(root, "runtime", "bin", "python");
    assets = [join(appRoot, "scripts", "synthesize-kokoro.py"), join(root, "kokoro-v1.0.int8.onnx"), join(root, "voices-v1.0.bin")];
    args = [...assets, voice, voice.startsWith("b") ? "en-gb" : "en-us", output];
    unavailable = "Kokoro is unavailable. Finish installing its model and try again.";
  } else {
    const python = process.env.PIPER_PYTHON;
    file = python || process.env.PIPER_BIN || "/opt/dartscorator/tts/piper";
    const model = join(process.env.PIPER_MODEL_DIR || "/opt/dartscorator/tts/models", voice + ".onnx");
    assets = [model, model + ".json"];
    // The Windows virtual environment moves during setup. Python's module entry avoids
    // the pip-generated launcher, which embeds the environment's original path.
    args = [...(python ? ["-X", "utf8", "-m", "piper"] : []), "-m", model, "-f", output];
    unavailable = "This Piper voice is unavailable. Finish installing the models and try again.";
  }
  try {
    await Promise.all([access(file, constants.X_OK), ...assets.map(path => access(path, constants.R_OK))]);
  } catch {
    throw new HttpError(503, unavailable);
  }
  return { file, args, assets };
}

/** Identify the installed executable and model files in the original commentary cache-key order. */
export async function speechRevision(appRoot: string, engine: NameTtsConfig["engine"], voice: string): Promise<string> {
  const { file, assets } = await synthesisCommand(appRoot, engine, voice, "");
  const parts = await Promise.all([file, ...assets].map(async path => {
    const info = await stat(path);
    // The PHP adapter used whole Unix seconds and file sizes in bytes.
    return `${basename(path)}:${Math.floor(info.mtimeMs / 1000)}:${info.size}`;
  }));
  return parts.join("|");
}

/** Generate a bounded mono PCM WAV, with a provider timeout in milliseconds, and remove temporary files. */
export async function synthesizeLocalSpeech(appRoot: string, voice: string, text: string, timeout = 45_000): Promise<Buffer> {
  const provider = nameVoiceProvider(voice);
  if (!provider) throw new HttpError(400, "Unknown name voice.");
  const directory = await mkdtemp(join(tmpdir(), "dartscorator-name-")).catch(() => {
    throw new HttpError(503, "Could not prepare name audio. Try again.");
  });
  try {
    const output = join(directory, "name.wav");
    const trimmed = join(directory, "trimmed.wav");
    const { file, args } = await synthesisCommand(appRoot, provider.engine, voice, output);
    const generated = await run(file, args, text + "\n", timeout);
    const wav = generated ? await readWav(output) : undefined;
    if (!wav) throw new HttpError(503, provider.label + " could not generate audio. Try again.");
    // Scan from each end to preserve pauses within the name. Keep the original WAV if trimming fails.
    const trimmedOk = await run("sox", ["-t", "wav", output, "-t", "wav", trimmed,
      "silence", "1", "0.015", "0.35%", "reverse", "silence", "1", "0.015", "0.35%", "reverse", "pad", "0.01", "0.01"], "", 5000);
    return (trimmedOk ? await readWav(trimmed) : undefined) ?? wav;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** Return the normalized player name alongside its locally synthesized WAV. */
export async function synthesizePlayerName(appRoot: string, voice: string, value: unknown) {
  const name = pronunciationName(value);
  return { name, wav: await synthesizeLocalSpeech(appRoot, voice, name) };
}
