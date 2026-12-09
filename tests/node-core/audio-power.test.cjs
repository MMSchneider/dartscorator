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

// Covers the host speaker adapter (player selection on Linux desktops) and the native desktop power route.
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { chmod, mkdtemp, rm, writeFile } = require("node:fs/promises");
const { request } = require("node:http");
const { tmpdir } = require("node:os");
const { delimiter, join } = require("node:path");
const test = require("node:test");
const express = require("express");
const { nativeSystemPower, powerRoutes } = require("../../dist/core/src/api/power.js");
const { findExecutable, speakerCommand, speakerEnvironment } = require("../../dist/core/src/api/speaker.js");

const unix = { skip: process.platform === "win32" && "Unix player commands" };

/** A search path with the named executables present. */
async function pathWith(...names) {
  const directory = await mkdtemp(join(tmpdir(), "dartscorator-path-"));
  for (const name of names) {
    await writeFile(join(directory, name), "#!/bin/sh\n");
    await chmod(join(directory, name), 0o755);
  }
  return directory;
}

test("speaker prefers SoX and keeps the squared gain curve", unix, async () => {
  const directory = await pathWith("play", "pw-play", "aplay");
  try {
    assert.deepEqual(speakerCommand("/a.wav", 100, directory), ["play", ["/a.wav"]]);
    assert.deepEqual(speakerCommand("/a.wav", 50, directory), ["play", ["/a.wav", "vol", "0.2500"]]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("speaker falls back to PipeWire, PulseAudio and ALSA players without SoX", unix, async () => {
  const pipewire = await pathWith("pw-play", "paplay", "aplay");
  const pulse = await pathWith("paplay", "aplay");
  const alsa = await pathWith("aplay");
  try {
    assert.deepEqual(speakerCommand("/a.wav", 100, pipewire), [join(pipewire, "pw-play"), ["/a.wav"]]);
    assert.deepEqual(speakerCommand("/a.wav", 50, pipewire), [join(pipewire, "pw-play"), ["--volume=0.2500", "/a.wav"]]);
    assert.deepEqual(speakerCommand("/a.wav", 50, pulse), [join(pulse, "paplay"), ["--volume=16384", "/a.wav"]]);
    assert.deepEqual(speakerCommand("/a.wav", 50, alsa), [join(alsa, "aplay"), ["-q", "/a.wav"]]);
    // With no player at all the original SoX command is kept, so the failure names the missing program.
    assert.equal(speakerCommand("/a.wav", 100, "")[0], "play");
    assert.equal(findExecutable("play", pipewire), undefined);
  } finally {
    await Promise.all([pipewire, pulse, alsa].map(directory => rm(directory, { recursive: true, force: true })));
  }
});

test("speaker passes the user's runtime directory to players of a scrubbed service", unix, () => {
  assert.equal(speakerEnvironment("/a.wav", { XDG_RUNTIME_DIR: "/run/user/7" }), undefined);
  const env = speakerEnvironment("/a.wav", { PATH: "/usr/bin" });
  if (env) assert.match(env.XDG_RUNTIME_DIR, /^\/run\/user\/\d+$/);
});

/** Post a JSON body to the power route with explicit Host/Origin headers. */
function post(port, headers, body) {
  return new Promise((resolve, reject) => {
    const req = request({ port, method: "POST", path: "/php/power.php", headers: { "content-type": "application/json", ...headers } },
      response => {
        let text = "";
        response.on("data", chunk => { text += chunk; });
        response.on("end", () => resolve({ status: response.statusCode, body: text }));
      });
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}

test("native desktop power route needs a local origin and the custom header", async () => {
  const calls = [];
  const native = {
    available: async () => true,
    poweroff: async () => { calls.push("poweroff"); },
  };
  const app = express();
  app.use(powerRoutes("/nonexistent", native));
  app.use((error, _request, response, _next) => response.status(error.status ?? 500).json({ error: error.message }));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  const local = { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}`, "x-dartscorator-power": "" };
  try {
    assert.deepEqual(JSON.parse((await post(port, local, { action: "status" })).body), { managed: false, poweroff: true });
    assert.equal((await post(port, { ...local, origin: "https://example.com" }, { action: "poweroff" })).status, 403);
    assert.equal((await post(port, { ...local, host: "192.168.1.5" }, { action: "poweroff" })).status, 403);
    const { "x-dartscorator-power": _omitted, ...withoutHeader } = local;
    assert.equal((await post(port, withoutHeader, { action: "poweroff" })).status, 403);
    assert.equal((await post(port, local, { action: "close" })).status, 400);
    assert.deepEqual(calls, []);
    assert.equal((await post(port, local, { action: "poweroff" })).status, 200);
    assert.deepEqual(calls, ["poweroff"]);
  } finally {
    server.close();
  }
});

test("systemctl power-off reports a missing command and allows a retry", unix, async () => {
  const missing = nativeSystemPower(join(tmpdir(), "dartscorator-no-systemctl"));
  assert.equal(await missing.available(), false);
  await assert.rejects(missing.poweroff(), { status: 503 });
  // A failed request must not block the next attempt.
  await assert.rejects(missing.poweroff(), { status: 503 });
});
