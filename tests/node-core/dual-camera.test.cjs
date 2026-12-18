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

/** Test MJPEG framing, hardware limits and camera access without attached devices. */
const assert = require("node:assert/strict");
const test = require("node:test");
const { once } = require("node:events");
const express = require("express");
const { parseModes, parseControls, accepts, jpegReader } = require("../../dist/core/src/services/dual-camera.js");
const { dualCameraRoutes } = require("../../dist/core/src/api/dual-camera.js");

test("only supported MJPEG combinations are offered", () => {
  assert.deepEqual(parseModes(`[0]: 'YUYV'
  Size: Discrete 640x480
  Interval: Discrete 0.033s (30.000 fps)
  [1]: 'MJPG'
  Size: Discrete 1280x720
  Interval: Discrete 0.050s (20.000 fps)
  Interval: Discrete 0.067s (15.000 fps)
  Size: Discrete 320x240
  Interval: Discrete 0.033s (30.000 fps)`), ["1280x720@20", "1280x720@15"]);
});

test("driver values honor steps, locks, menu gaps and the control allowlist", () => {
  const controls = parseControls(`
  focus_absolute 0x009a090a (int) : min=0 max=250 step=5 default=0 value=0 flags=inactive
  pan_absolute 0x009a0908 (int) : min=-36000 max=36000 step=3600 default=0 value=0
  auto_exposure 0x009a0901 (menu) : min=0 max=3 default=3 value=3
      1: Manual Mode
      3: Aperture Priority Mode
  driver_reset 0x0001 (bool) : default=0 value=0`);
  assert.equal(controls.length, 3);
  assert.equal(accepts(controls[0], 5), false);
  assert.equal(accepts(controls[1], -3600), true);
  assert.equal(accepts(controls[1], 10), false);
  assert.equal(accepts(controls[1], 39600), false);
  assert.equal(accepts(controls[2], 1), true);
  assert.equal(accepts(controls[2], 2), false);
});

test("preview splits pipe chunks across JPEG boundaries", () => {
  const frames = [];
  const push = jpegReader(b => frames.push(b.toString("hex")));
  for (const chunk of ["12ff", "d801ff", "d9ffd802ffd9ff"]) push(Buffer.from(chunk, "hex"));
  assert.deepEqual(frames, ["ffd801ffd9", "ffd802ffd9"]);
});

test("host cameras are opt-in and reject foreign origins and unknown devices", async t => {
  const { mkdtemp, rm } = require("node:fs/promises");
  const directory = await mkdtemp(require("node:path").join(require("node:os").tmpdir(), "dual-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const app = express();
  app.use("/api/dual-camera", dualCameraRoutes(directory));
  app.use((err, req, res, next) => res.sendStatus(err.status));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port + "/api/dual-camera";
  const headers = { "X-DartScorator-Camera": "1" };
  assert.equal((await fetch(url)).status, 403);
  assert.equal((await fetch(url, { headers: { ...headers, Origin: "http://other.test" } })).status, 403);
  assert.deepEqual(await (await fetch(url, { headers })).json(), { enabled: false, cameras: [] });
  const endpoint = url + "/layout/main";
  const pane = { zoom: 150, x: -40, y: 30 };
  const layout = { sources: { board: "a".repeat(20), player: "" }, frames: { board: pane, player: pane }, split: true };
  const post = data => fetch(endpoint, { headers, method: "POST", body: JSON.stringify(data) });
  assert.equal((await post({ ...layout, sources: { board: "../bad", player: "" } })).status, 400);
  assert.equal((await post(layout)).status, 200);
  assert.equal((await post({ ...layout, initialize: true })).status, 409);
  assert.deepEqual(await (await fetch(endpoint, { headers })).json(), layout);
  const overlays = { scores: { scale: 200, x: 0, y: 1000 }, "left-scores": { scale: 50, x: 998, y: 0 } };
  assert.equal((await post({ ...layout, overlays })).status, 200);
  assert.equal((await post({ ...layout, overlays: { ...overlays, scores: { scale: 201, x: 0, y: 0 } } })).status, 400);
  assert.equal((await post(layout)).status, 200);
  assert.deepEqual(await (await fetch(endpoint, { headers })).json(), { ...layout, overlays });
  assert.equal(await (await fetch(url + "/layout/other", { headers })).json(), null);
  assert.equal((await fetch(url + "/unknown/frame", { headers })).status, 404);
});
