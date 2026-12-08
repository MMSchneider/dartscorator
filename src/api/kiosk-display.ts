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

/** Read and save kiosk display settings in the installation's data directory. */

import { constants } from "node:fs";
import { join } from "node:path";
import { Router } from "express";
import type { CoreConfig } from "../configuration/core-config.js";
import { HttpError } from "../server/http-error.js";
import { accessibleFile, readHostText, writeHostText } from "../services/host-files.js";
import { formFields, queryField, smallFormBody } from "./request-form.js";

const rotations = {
  normal: "Landscape",
  right: "Portrait, picture rotated right (90° clockwise)",
  inverted: "Landscape upside down (180°)",
  left: "Portrait, picture rotated left (90° counter-clockwise)",
};
const pointers = {
  show: "Always show the mouse pointer",
  idle: "Hide the pointer after a few seconds without movement",
};

interface Output {
  name: string;
  connected: boolean;
  rotation: string;
  modes: string[];
  current_mode: string;
  preferred_mode: string;
}

function parseOutputs(text: string): Output[] {
  const outputs: Output[] = [];
  let current: Output | undefined;
  for (const line of text.split(/\r?\n/)) {
    const output = /^([A-Za-z0-9-]+) (connected|disconnected)\b(.*)$/.exec(line);
    if (output) {
      const connected = output[2] === "connected";
      const angle = connected ? /\d+x\d+\+\d+\+\d+\s+(left|right|inverted)\b/.exec(output[3])?.[1] : undefined;
      current = { name: output[1], connected, rotation: angle ?? "normal", modes: [], current_mode: "", preferred_mode: "" };
      if (connected) outputs.push(current);
      continue;
    }
    const entry = /^\s+(\d{3,5}x\d{3,5})i?\s+(.*)$/.exec(line);
    if (current && entry) {
      const [, mode, refresh] = entry;
      if (!current.modes.includes(mode)) current.modes.push(mode);
      if (refresh.includes("*")) current.current_mode = mode;
      if (refresh.includes("+") && !current.preferred_mode) current.preferred_mode = mode;
    }
  }
  return outputs;
}

async function loadDisplay(conf: string, info: string) {
  const settings = { output: "auto", mode: "auto", rotation: "normal", pointer: "show" };
  const [available, text, file] = await Promise.all([
    accessibleFile(conf, constants.W_OK), readHostText(info), readHostText(conf),
  ]);
  for (const line of file.split(/\r?\n/)) {
    const entry = /^(output|mode|rotation|pointer)=(\S+)$/.exec(line);
    if (entry) settings[entry[1] as keyof typeof settings] = entry[2];
  }
  const outputs = parseOutputs(text);
  return { available, detected: outputs.length > 0, outputs, rotations, pointers, settings };
}

/** Use the existing display control files and HTTP contract on installations that provide them. */
export function kioskDisplayRoutes(config: CoreConfig): Router {
  const router = Router({ caseSensitive: true, strict: true });
  const directory = join(config.dataDirectory, "display");
  const conf = join(directory, "display.conf");
  const info = join(directory, "xrandr.txt");
  router.all(["/api/display", "/php/display.php"], smallFormBody, async (request, response) => {
    const form = await formFields(request);
    const action = form.get("action") ?? queryField(request, "action") ?? "get";
    if (action !== "get" && (action !== "save" || request.method !== "POST")) {
      throw new HttpError(400, "Unknown action");
    }
    const state = await loadDisplay(conf, info);
    if (action === "get") {
      response.json(state);
      return;
    }
    if (!state.available) {
      throw new HttpError(409, "Display control is available on installations with a managed kiosk (shared folder not found)");
    }
    const output = form.get("output") ?? "auto";
    const mode = form.get("mode") ?? "auto";
    const rotation = form.get("rotation") ?? "normal";
    const pointer = form.get("pointer") ?? "show";
    if (!Object.hasOwn(rotations, rotation)) throw new HttpError(400, "Unknown rotation");
    if (!Object.hasOwn(pointers, pointer)) throw new HttpError(400, "Unknown pointer option");
    const target = output === "auto" ? state.outputs[0] : state.outputs.find(row => row.name === output);
    if (output !== "auto" && !target) throw new HttpError(400, "Unknown output");
    if (mode !== "auto" && !target?.modes.includes(mode)) {
      throw new HttpError(400, "The monitor does not support this resolution");
    }
    const next = { output, mode, rotation, pointer };
    const changed = Object.entries(next).some(([key, value]) => state.settings[key as keyof typeof next] !== value);
    if (changed) {
      try {
        writeHostText(conf, Object.entries(next).map(([key, value]) => `${key}=${value}\n`).join(""));
      } catch {
        throw new HttpError(500, "Cannot save the display settings (no write permission)");
      }
    }
    response.json({ ok: true, changed });
  });
  return router;
}
