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

/** Provide the commentary worker's voice catalog and synthesize a single WAV on stdout. */

import { join } from "node:path";
import { stdin, stdout, stderr } from "node:process";
import { localSpeechVoices, nameVoiceProvider } from "./player-name-tts.js";
import { speechRevision, synthesizeLocalSpeech } from "./player-name-synthesis.js";

/** List supported voices even when some provider files are missing. Revisions preserve existing cache keys. */
async function voiceCatalog(appRoot: string) {
  return Promise.all(localSpeechVoices().map(async ({ id, label, engine }) => {
    const revision = await speechRevision(appRoot, engine, id).catch(() => "");
    return { id, label, provider: engine, language: id.startsWith("de_") ? "de" : "en",
      model: engine === "kokoro" ? "kokoro-v1.0.int8" : id, revision, available: Boolean(revision) };
  }));
}

/** Decode one bounded JSON message. Commentary accepts up to 512 Unicode characters without controls. */
async function readSynthesisRequest(): Promise<{ text: string; voice: string }> {
  const invalid = "Invalid commentary synthesis request.";
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of stdin) {
    length += chunk.length;
    if (length > 4096) throw new Error(invalid);
    chunks.push(chunk);
  }
  const decoded: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  if (typeof decoded !== "object" || decoded === null) throw new Error(invalid);
  const { text, voice } = decoded as Record<string, unknown>;
  const trimmed = typeof text === "string" ? text.replace(/^[\0\t\n\v\r ]+|[\0\t\n\v\r ]+$/g, "") : "";
  if (!/^[^\p{C}]{1,512}$/u.test(trimmed) || typeof voice !== "string" || !nameVoiceProvider(voice)) throw new Error(invalid);
  return { text: trimmed, voice };
}

/** Print the catalog for discovery or return raw validated WAV bytes for a generation request. */
async function main(): Promise<void> {
  const appRoot = process.env.DARTSCORATOR_APP_ROOT || join(__dirname, "../../../..");
  if (process.argv[2] === "--voices") {
    stdout.write(JSON.stringify(await voiceCatalog(appRoot)));
    return;
  }
  const { text, voice } = await readSynthesisRequest();
  stdout.write(await synthesizeLocalSpeech(appRoot, voice, text, 160_000));
}

void main().catch((error: unknown) => {
  stderr.write((error instanceof Error ? error.message : "Could not generate local speech.") + "\n");
  process.exitCode = 1;
});
