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

/** Expose the managed updater's file protocol through the app's original and Node routes. */

import { constants } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { Router } from "express";
import type { CoreConfig } from "../configuration/core-config.js";
import { HttpError } from "../server/http-error.js";
import { accessibleFile, readHostText, writeHostText } from "../services/host-files.js";
import { validBranchName } from "../updates/github-source.js";
import { NativeUpdater } from "../updates/native-updater.js";
import { formFields, queryField, smallFormBody } from "./request-form.js";

const requestActions = new Set(["check", "install", "reboot", "install-release", "install-branch"]);
const busyStates = new Set(["checking", "updating", "rebooting"]);
const busyTimeout = 2 * 60 * 60 * 1000;

function parseStatus(text: string) {
  const strings = {
    state: "unknown", message: "", time: "", branch: "", current: "", remote: "", app_version: "", current_release: "",
    source: "",
  };
  const numbers = { behind: 0, ahead: 0, main_behind: 0, reboot_required: 0, available_updates: 0 };
  const commits: string[] = [];
  const releases: Array<{ tag: string; date: string; subject: string }> = [];
  const channels: Array<{ branch: string; label: string }> = [];
  for (const line of text.split(/\r?\n/)) {
    const entry = /^([a-z_]+)=(.*)$/.exec(line);
    if (!entry) continue;
    const [, key, value] = entry;
    if (key === "commit") commits.push(value);
    else if (key === "release") {
      const [tag, date = "", ...subject] = value.split("|");
      releases.push({ tag, date, subject: subject.join("|") });
    } else if (key === "channel") {
      const [branch, ...label] = value.split("|");
      channels.push({ branch, label: label.join("|") });
    } else if (Object.hasOwn(strings, key)) {
      strings[key as keyof typeof strings] = value;
    } else if (Object.hasOwn(numbers, key)) {
      numbers[key as keyof typeof numbers] = Number.parseInt(value, 10) || 0;
    }
  }
  return { ...strings, ...numbers, commits, releases, channels };
}

async function updateState(request: string, status: string, log: string) {
  const [available, text] = await Promise.all([accessibleFile(request, constants.W_OK), readHostText(status)]);
  const state = { ...parseStatus(text), available };
  if (busyStates.has(state.state)) {
    const statusTime = await stat(status).then(info => info.mtimeMs).catch(() => Date.now());
    if (Date.now() - statusTime > busyTimeout) {
      state.state = "error";
      state.message = "The host did not respond to the last request";
    }
  }
  if (state.state !== "error" || !await accessibleFile(log)) return state;
  const lines = (await readHostText(log)).split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  return { ...state, log_tail: lines.slice(-15).join("\n") };
}

/**
 * Read updater status and accept supported commands. Docker installations hand commands to the host updater
 * through the shared folder. Native installations update themselves through {@link NativeUpdater}.
 */
export function updateRoutes(config: CoreConfig, nativeUpdater = createNativeUpdater(config)): Router {
  const router = Router({ caseSensitive: true, strict: true });
  const dir = join(config.dataDirectory, "update");
  router.all(["/api/update", "/php/update.php"], smallFormBody, async (request, response) => {
    const form = await formFields(request);
    const action = form.get("action") ?? queryField(request, "action") ?? "status";
    const target = form.get("target") ?? queryField(request, "target") ?? "app";
    if (target !== "app" && target !== "os") throw new HttpError(400, "Unknown update target");
    const operatingSystem = target === "os";
    const native = operatingSystem ? undefined : nativeUpdater;
    const requestFile = join(dir, operatingSystem ? "os-request" : "request");
    const statusFile = join(dir, operatingSystem ? "os-status.txt" : "status.txt");
    const logFile = join(dir, operatingSystem ? "os-update.log" : "update.log");
    if (action !== "status" && (!requestActions.has(action) || request.method !== "POST")) {
      throw new HttpError(400, "Unknown action");
    }
    if (action === "reboot" && !operatingSystem) {
      throw new HttpError(400, "Reboot is only available for operating-system updates");
    }
    await native?.finalize();
    const state = await updateState(requestFile, statusFile, logFile);
    if (native) state.available = true;
    if (action === "status") {
      response.json(state);
      return;
    }
    if (action === "reboot") {
      if (!state.available) throw new HttpError(409, "Operating-system updates are not available on this installation");
      if (state.reboot_required < 1) throw new HttpError(409, "A reboot is not currently required");
    }
    if (!state.available) {
      throw new HttpError(409, "Updates can only be started on a configured Linux installation (shared folder not found)");
    }
    if (state.state === "checking" || state.state === "updating") {
      throw new HttpError(409, "Another check or update is still running");
    }
    const release = form.get("release")?.trim() ?? "";
    const branch = form.get("branch")?.trim() ?? "";
    if (!operatingSystem) {
      if (action === "install-release" && !/^v[0-9][0-9A-Za-z._-]*$/.test(release)) {
        throw new HttpError(400, "Invalid release");
      }
      if (action === "install-release" && native) {
        throw new HttpError(400, "Published versions cannot be selected here. Use the preview branches to install new changes");
      }
      if (action === "install-branch" && !validBranchName(branch)) {
        throw new HttpError(400, "Invalid update channel");
      }
      if (action === "install" && (state.state !== "idle" || state.behind < 1)) {
        throw new HttpError(409, "There is no update to install. Check for updates first");
      }
      if (action === "install-release" && state.state !== "idle") throw new HttpError(409, "Check for releases first");
      if (action === "install-branch" && state.state !== "idle") throw new HttpError(409, "Check for update channels first");
    } else if (action === "install" && (state.state !== "idle" || state.available_updates < 1)) {
      throw new HttpError(409, "There are no operating-system updates to install. Check for updates first");
    }
    const command = action === "install-release" ? `install-release:${release}`
      : action === "install-branch" ? `install-branch:${branch}` : action;
    if (native) {
      try {
        await native.begin(command);
      } catch (error) {
        throw new HttpError(409, error instanceof Error ? error.message : "The update could not be started");
      }
      response.json({ ok: true });
      return;
    }
    try {
      writeHostText(requestFile, command + "\n");
    } catch {
      throw new HttpError(500, "Cannot write the request (no permission for the shared folder)");
    }
    response.json({ ok: true });
  });
  return router;
}

/** Create the self-updater of a native installation, or none for Docker and development runs. */
function createNativeUpdater(config: CoreConfig): NativeUpdater | undefined {
  if (!config.nativeInstallRoot) return undefined;
  return new NativeUpdater({
    installRoot: config.nativeInstallRoot, appRoot: config.appRoot, updateDirectory: join(config.dataDirectory, "update"),
  });
}
