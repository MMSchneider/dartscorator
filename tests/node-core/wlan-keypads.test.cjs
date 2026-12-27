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

/** Exercise the real WLAN upgrade path, provisioning, tournament isolation and radio reconnects. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash, createHmac } = require("node:crypto");
const { once } = require("node:events");
const { createServer } = require("node:http");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const WebSocket = require("ws");
const { wlanKeypads } = require("../../dist/core/src/server/wlan-keypads.js");
const { attachPublicSockets } = require("../../dist/core/src/server/public-proxy.js");

test("pair two independent WLAN boards and restore only the authenticated device", { timeout: 10000 }, async t => {
  const directory = mkdtempSync(join(tmpdir(), "dartpad-"));
  const server = createServer();
  const wlan = wlanKeypads(directory);
  const close = attachPublicSockets(server, {}, wlan.hub);
  t.after(() => {
    wlan.close();
    close();
    server.close();
    rmSync(directory, { recursive: true, force: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const host = "127.0.0.1:" + server.address().port;

  /** Await matching frames without losing intervening inventory broadcasts. */
  async function connect(browser = true) {
    const peer = new WebSocket("ws://" + host + "/wlan-keypads", browser ? { origin: "http://" + host } : {});
    await once(peer, "open");
    const messages = [];
    peer.on("message", data => messages.push(data.toString()));
    return {
      peer, messages,
      send: data => peer.send(JSON.stringify(data)),
      async wait(type) {
        while (true) {
          const index = messages.findIndex(line => line === type || line.startsWith("{") && JSON.parse(line).type === type);
          if (index >= 0) {
            const [line] = messages.splice(index, 1);
            return line === type ? line : JSON.parse(line);
          }
          await once(peer, "message");
        }
      }
    };
  }
  const admin = await connect();
  admin.send({ type: "watch" });
  assert.equal((await admin.wait("setup")).admin, true);
  /** Simulate a displayless keypad signing in with its USB-delivered token. */
  async function pair(id, channel) {
    admin.send({ type: "pair", id, name: channel });
    const { token, updateKey } = await admin.wait("secret");
    const auth = { type: "auth", id, token, nonce: "a".repeat(32), target: "DartKeyboard-S3-LED", version: "1.0.0", capacity: 0x640000 };
    const pad = await connect(false);
    pad.send(auth);
    await pad.wait("ready");
    assert.equal((await admin.wait("paired")).id, id);
    const game = await connect();
    game.send({ type: "join", channel });
    await game.wait("pads");
    game.send({ type: "select", id });
    assert.equal((await game.wait("pads")).selected, id);
    return { pad, game, auth, id, updateKey };
  }
  const a = await pair("AABBCC000001", "t1-b1");
  const b = await pair("AABBCC000002", "t1-b2");
  assert.ok(!readFileSync(join(directory, "wlan-keypads.json"), "utf8").includes(a.auth.token));
  b.game.send({ type: "select", id: a.id });
  await b.game.wait("denied");
  a.pad.peer.send("J");
  b.pad.peer.send("Q");
  assert.equal((await a.game.wait("key")).key, "J");
  assert.equal((await b.game.wait("key")).key, "Q");
  const impostor = await connect(false);
  impostor.send({ ...a.auth, token: "wrong" });
  await once(impostor.peer, "close");
  const restored = await connect(false);
  restored.send(a.auth);
  await restored.wait("ready");
  restored.peer.send("A");
  assert.equal((await a.game.wait("key")).key, "A");
  a.game.send({ type: "feedback", id: a.id, data: { cmd: "home" } });
  await restored.wait('{"cmd":"home"}');
  assert.deepEqual(b.pad.messages, []);
  assert.ok(!b.game.messages.some(line => JSON.parse(line).type === "key"));

  // The host may authorize an update only after the scorer has released the device.
  const image = Buffer.alloc(4300, 65);
  const hash = createHash("sha256").update(image).digest("hex");
  const upload = { type: "upload", id: a.id, size: image.length, hash, target: a.auth.target };
  admin.send(upload);
  await admin.wait("failed");
  a.game.messages.length = 0;
  a.game.send({ type: "select", id: "" });
  while ((await a.game.wait("pads")).selected) { /* wait for release */ }
  admin.messages.length = 0;
  admin.send({ type: "configure", id: a.id, name: "Left keypad", debounce: 500 });
  const updated = (await admin.wait("pads")).pads.find(p => p.id === a.id);
  assert.equal(updated.version, "1.0.0");
  assert.equal(updated.target, a.auth.target);
  assert.equal(updated.name, "Left keypad");
  assert.equal(updated.debounce, 500);
  restored.peer.send("K");
  restored.peer.send("K");
  restored.peer.send("Q");
  assert.equal((await admin.wait("test-key")).key, "K");
  assert.equal((await admin.wait("test-key")).key, "Q");
  assert.equal(a.game.messages.some(line => JSON.parse(line).type === "key"), false);
  admin.send({ ...upload, target: "DartKeyboard-S3-TFT" });
  await admin.wait("failed");
  admin.send(upload);
  const mac = createHmac("sha256", a.updateKey).update(a.auth.nonce + ":4300:" + hash).digest("hex");
  await restored.wait("OTA:" + JSON.stringify({ size: 4300, hash, mac }));
  a.game.send({ type: "select", id: a.id });
  await a.game.wait("denied");
  for (const offset of [0, 4096]) {
    restored.peer.send("next");
    assert.equal((await admin.wait("next")).left, image.length - offset);
    const block = image.subarray(offset, offset + 4096);
    admin.peer.send(block);
    await restored.wait(block.toString());
  }
  admin.messages.length = 0;
  restored.peer.send("installed");
  assert.equal((await admin.wait("installed")).id, a.id);
  const restarting = (await admin.wait("pads")).pads.find(p => p.id === a.id);
  assert.equal(restarting.online, false);
  assert.equal(restarting.version, undefined);
  admin.send(upload);
  await admin.wait("failed"); // a second image requires a fresh challenge
  const reboot = await connect(false);
  const classic = "DartKeyboard-Classic-USB-WLAN";
  reboot.send({ ...a.auth, target: classic, capacity: 0x1f0000, version: "1.1.0", nonce: "b".repeat(32) });
  await reboot.wait("ready");
  const profile = (await admin.wait("pads")).pads.find(p => p.id === a.id);
  assert.equal(profile.version, "1.1.0");
  assert.equal(profile.capacity, 0x1f0000);
  reboot.peer.send("DS:panel:255:16777215:usb");
  assert.equal((await admin.wait("pads")).pads.find(p => p.id === a.id).panel, "DS:panel:255:16777215:usb");
  admin.send({ type: "panel", id: a.id, panel: "DS:panel:256:0:usb" });
  await admin.wait("denied");
  admin.send({ type: "panel", id: a.id, panel: "DS:panel:20:0:wlan" });
  await reboot.wait("DS:panel:20:0:wlan");
  admin.send({ ...upload, target: classic, size: 0x1f0001 });
  await admin.wait("failed");
  admin.send({ ...upload, target: classic });
  const signature = createHmac("sha256", a.updateKey).update("b".repeat(32) + ":4300:" + hash).digest("hex");
  await reboot.wait("OTA:" + JSON.stringify({ size: 4300, hash, mac: signature }));
});
