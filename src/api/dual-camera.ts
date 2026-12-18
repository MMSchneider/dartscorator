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

/** Same-origin camera preview and hardware controls for opted-in Linux installations. */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Router } from "express";
import { HttpError } from "../server/http-error.js";
import { accepts, cameraCommand, discoverCameras, parseControls, startPreview } from "../services/dual-camera.js";
import { readJsonFile, writeJsonFile } from "../services/json-file.js";
import { jsonObject, readJsonObject, smallJsonBody } from "./request-json.js";

/** Camera profiles contain only explicit overrides, never volatile automatic readings. */
interface Profile { mode: string; settings: Record<string, number> }
type Device = Awaited<ReturnType<typeof discoverCameras>>[number];

/** Use a known supported mode even when the saved device capabilities have changed. */
async function profile(file: string, device: Device): Promise<Profile> {
  const saved = jsonObject(await readJsonFile(file));
  const mode = [String(saved.mode), "1280x720@20", "1280x720@15", "640x480@15"]
    .find(value => device.modes.includes(value)) ?? device.modes[0];
  return { mode, settings: jsonObject(saved.settings) as Record<string, number> };
}

/** Recheck availability after auto switches before applying dependent manual controls. */
async function restoreControls(device: Device, settings: Profile["settings"]) {
  const automatic = new Set(["auto_exposure", "white_balance_automatic", "focus_automatic_continuous"]);
  for (const first of [true, false]) {
    const controls = parseControls(await cameraCommand(device.path, "-L"));
    const pairs = controls.filter(c => automatic.has(c.name) === first && accepts(c, settings[c.name]))
      .map(c => c.name + "=" + settings[c.name]);
    if (pairs.length) await cameraCommand(device.path, "--set-ctrl=" + pairs.join(","));
  }
}

/** Validate the shared presentation independently of USB availability during startup. */
function layout(input: Record<string, unknown>) {
  const sources = jsonObject(input.sources);
  const frames = jsonObject(input.frames);
  const panes = ["board", "player"];
  const ids = panes.map(id => sources[id]);
  if (ids.some(id => typeof id !== "string" || (id && !/^[a-f0-9]{20}$/.test(id))) ||
      (ids[0] && ids[0] === ids[1]) || typeof input.split !== "boolean") {
    throw new HttpError(400, "Invalid camera layout.");
  }
  const framing = panes.map(id => {
    const { zoom, x, y } = jsonObject(frames[id]);
    if (![zoom, x, y].every(Number.isInteger) || Number(zoom) < 100 || Number(zoom) > 300 ||
        Math.abs(Number(x)) > 100 || Math.abs(Number(y)) > 100) {
      throw new HttpError(400, "Invalid camera framing.");
    }
    return [id, { zoom, x, y }];
  });
  const base = { sources: { board: ids[0], player: ids[1] }, frames: Object.fromEntries(framing), split: input.split };
  if (input.overlays === undefined) return base;
  // Positions are thousandths of the remaining travel, independent of resolution and row count.
  const overlays = jsonObject(input.overlays);
  const panels = ["scores", "left-scores"].map(id => {
    const { scale, x, y } = jsonObject(overlays[id]);
    if (typeof scale !== "number" || !Number.isInteger(scale) || scale < 50 || scale > 200 ||
        ![x, y].every(n => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 1000)) {
      throw new HttpError(400, "Invalid score overlay.");
    }
    return [id, { scale, x, y }];
  });
  return { ...base, overlays: Object.fromEntries(panels) };
}

/** Mount outside the Vision proxy. A private host marker opts in to trusted LAN access. */
export function dualCameraRoutes(data: string) {
  const router = Router();
  const enabled = process.platform === "linux" && existsSync(join(data, "dual-camera.enabled"));
  const devices = new Map<string, Device>();
  const previews = new Map<string, ReturnType<typeof startPreview>>();
  const jobs = new Map<string, Promise<unknown>>();

  /** Serialize changes and startup per camera so viewers share one process and writes never collide. */
  async function exclusive<T>(id: string, task: () => Promise<T>): Promise<T> {
    const work = (jobs.get(id) ?? Promise.resolve()).then(task, task);
    jobs.set(id, work);
    try { return await work; }
    finally { if (jobs.get(id) === work) jobs.delete(id); }
  }

  router.use((request, response, next) => {
    response.set("Cross-Origin-Resource-Policy", "same-origin");
    const origin = request.get("origin");
    if (request.get("X-DartScorator-Camera") !== "1" ||
        (origin && origin !== request.protocol + "://" + request.get("host"))) {
      throw new HttpError(403, "Use camera setup from this installation.");
    }
    next();
  });
  /** Use the scoring channel as the layout namespace, never a caller-provided path. */
  function layoutPath(channel: string) {
    if (!/^[a-zA-Z0-9_-]{1,40}$/.test(channel)) throw new HttpError(400, "Invalid board channel.");
    return join(data, "dual-layout-" + channel + ".json");
  }

  router.get("/layout/:channel", async (request, response) => {
    response.set("Cache-Control", "no-store").json(await readJsonFile(layoutPath(request.params.channel)));
  });
  router.post("/layout/:channel", smallJsonBody, async (request, response) => {
    const file = layoutPath(String(request.params.channel));
    const input = readJsonObject(request.body);
    const value = layout(input);
    await exclusive(file, async () => {
      // A legacy browser may seed an empty layout but cannot replace another screen's setup.
      const existing = await readJsonFile(file);
      if (input.initialize === true && existing) throw new HttpError(409, "Layout already exists.");
      // An older setup tab can still adjust framing without clearing newer overlay settings.
      const saved = jsonObject(existing);
      if (!("overlays" in value) && saved.overlays) Object.assign(value, { overlays: saved.overlays });
      await writeJsonFile(file, value, 2);
    });
    response.json(value);
  });

  router.get("/", async (_request, response) => {
    const list = enabled ? await discoverCameras() : [];
    devices.clear();
    for (const device of list) devices.set(device.id, device);
    for (const [id, preview] of previews) if (!devices.has(id)) {
      preview.stop();
      previews.delete(id);
    }
    response.json({ enabled, cameras: list.map(({ id, label, modes }) => ({ id, label, modes })) });
  });

  /** Only stable IDs returned from a scan can address the driver. */
  function deviceFor(id: string) {
    const device = devices.get(id);
    if (!device) throw new HttpError(404, "Camera disconnected. Refresh the camera list.");
    return device;
  }

  router.get("/:id/frame", async (request, response) => {
    const { id } = request.params;
    const device = deviceFor(id);
    const preview = await exclusive(id, async () => {
      const current = previews.get(id);
      if (current && !current.stopped) return current;
      if (current && !current.idle) {
        previews.delete(id);
        throw new HttpError(409, "Camera stopped. Check the USB connection or try a lower resolution.");
      }
      const saved = await profile(join(data, "camera-" + id + ".json"), device);
      if (Object.keys(saved.settings).length) await restoreControls(device, saved.settings);
      const next = startPreview(device.path, saved.mode);
      previews.set(id, next);
      return next;
    });
    const frame = preview.frame();
    if (!frame) response.status(204).end();
    else if (String(frame.stamp) === request.query.after) response.status(204).set("X-Camera-Frame", "unchanged").end();
    else response.set("X-Camera-Frame", String(frame.stamp)).type("image/jpeg").send(frame.image);
  });

  router.post("/:id/controls", smallJsonBody, async (request, response) => {
    const { id } = request.params;
    const device = deviceFor(id);
    const input = readJsonObject(request.body);
    const file = join(data, "camera-" + id + ".json");
    const state = await exclusive(id, async () => {
      const saved = await profile(file, device);
      const controls = parseControls(await cameraCommand(device.path, "-L"));
      if (input.action === "read") return { mode: saved.mode, controls };
      if (input.action === "mode" && typeof input.mode === "string" && device.modes.includes(input.mode)) {
        saved.mode = input.mode;
        previews.get(id)?.stop();
        previews.delete(id);
      } else if (input.action === "reset") {
        await restoreControls(device, Object.fromEntries(controls.map(c => [c.name, c.initial])));
        saved.settings = {};
      } else if (input.action === "set" && typeof input.value === "number") {
        const c = controls.find(entry => entry.name === input.name);
        if (!c || !accepts(c, input.value)) throw new HttpError(400, "Invalid or locked camera setting.");
        await cameraCommand(device.path, "--set-ctrl=" + c.name + "=" + input.value);
        saved.settings[c.name] = input.value;
      } else throw new HttpError(400, "Unsupported camera setting.");
      await writeJsonFile(file, saved);
      return { mode: saved.mode, controls: parseControls(await cameraCommand(device.path, "-L")) };
    });
    response.json(state);
  });
  return router;
}
