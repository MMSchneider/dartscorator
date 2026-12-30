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

/** Synthetic contract, scorer fencing and managed release acceptance tests. */
const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const express = require("express");
const { once } = require("node:events");
const { Installer, remote, manifest } = require("../../dist/core/src/recognition/installer.js");
const { recognition } = require("../../dist/core/src/recognition/routes.js");
const { Visit, valid } = require("../../dist/core/src/recognition/protocol.js");
/** Only disposable roles and credentials are used. */
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "recognition-"));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const i = new Installer(dir);
  i.pair("simulator", "board");
  return i;
}
const base = { protocolVersion: 1, providerId: "simulator", boardId: "board" };
const event = (scope, type, extra = {}) => ({
  ...base,
  sessionId: scope.sessionId || "test",
  visitId: scope.visitId,
  type,
  eventId: crypto.randomUUID(),
  observedAt: new Date().toISOString(),
  ...extra,
});
const dart = (slot) => ({ slot, dartId: "d" + slot, revision: 1, segment: { number: 20, multiplier: 3 } });
test("physical identities, corrections, misses and takeout protection", () => {
  const v = new Visit(),
    send = (type, extra) => v.apply(event(v, type, extra));
  assert.equal(send("dart.detected", dart(1)), false);
  assert(send("board.ready"));
  for (const n of [1, 2, 3]) {
    const e = event(v, "dart.detected", dart(n));
    assert(valid(e));
    assert(v.apply(e));
    assert(v.apply(e));
  }
  const sum = () => v.slots.reduce((a, { segment: s }) => a + s.number * s.multiplier, 0);
  assert.equal(sum(), 180);
  assert(send("dart.corrected", { ...dart(3), revision: 2, segment: { number: 20, multiplier: 1 } }));
  assert.equal(sum(), 140);
  assert(!send("dart.corrected", dart(3)));
  assert(send("takeout.started"));
  assert(send("dart.withdrawn", { slot: 3, dartId: "d3", revision: 3 }));
  assert(send("takeout.finished"));
  assert.equal(sum(), 140);
  for (const [number, multiplier, ok] of [
    [25, 1, true],
    [25, 2, true],
    [25, 3, false],
    [0, 1, true],
    [0, 2, false],
    [21, 1, false],
    [1.5, 2, false],
  ]) {
    assert.equal(
      valid(
        event(v, "dart.detected", {
          ...dart(1),
          segment: { number, multiplier },
          position: { x: -2, y: 1, unit: "double-radius" },
        }),
      ),
      ok,
    );
  }
  assert(!valid(event(v, "dart.detected", { ...dart(1), points: 60 })));
});
test("pair scope, host role, stale tabs, restart and once-only delivery", async (t) => {
  const i = fixture(t),
    main = { page: "scorer" },
    app = express();
  let router = recognition(i.root, main, true, true);
  app.use((req, res, next) => router(req, res, next));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const post = async (token, body, status = 200) => {
    const r = await fetch("http://127.0.0.1:" + server.address().port, {
      method: "POST",
      headers: { "X-Recognition": "1", authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(r.status, status);
    return r.ok ? r.json() : null;
  };
  const admin = i.read("admin"),
    host = i.read("host"),
    token = JSON.parse(i.read("client.json")).token;
  const peer = { ...base, action: "provider", instance: "instance" },
    register = {
      ...peer,
      register: { name: "Simulator", version: "1", simulation: true, capabilities: ["segments", "takeout"] },
    };
  await post("bad", register, 403);
  await post(token, { ...register, boardId: "other" }, 403);
  router = recognition(i.root, main, true);
  await post(token, register, 403);
  router = recognition(i.root, main, true, true);
  await post(token, register);
  await post(host, { action: "enable" }, 403);
  await post(admin, { action: "enable" });
  const claim = { page: main.page, action: "claim", context: "turn", test: true };
  await post(host, { ...claim, test: false }, 409);
  await post(host, { ...claim, page: "other" }, 409);
  const start = await post(host, claim);
  const scope = await post(token, peer);
  const emit = (type, extra) => post(token, { ...peer, event: event(scope, type, extra) });
  await emit("board.ready");
  await emit("dart.detected", dart(1));
  await emit("takeout.started");
  await emit("takeout.finished");
  const take = { ...claim, action: "consume", sessionId: start.sessionId, visitId: scope.visitId };
  assert.equal((await post(host, take)).slots.length, 1);
  await post(host, take, 409);
  await post(token, { ...peer, event: event(scope, "board.ready") }, 400);
  await post(host, claim, 409);
  await post(host, { ...claim, review: true });
  main.page = "new";
  await post(host, take, 409);
  router = recognition(i.root, main, true, true);
  await post(token, peer, 409);
  assert.equal((await post(admin, { action: "status" })).error, "review");
  await post(admin, { action: "remove" });
  await post(token, register, 403);
});
test("fixed manifests, health, failed updates, rollback, absent identity and revoked access", (t) => {
  const i = fixture(t),
    slug = "owner/repo",
    a = "a".repeat(40),
    b = "b".repeat(40);
  const meta = {
    protocolVersion: 1,
    id: "simulator",
    version: "1",
    entry: "provider.mjs",
    capabilities: ["takeout", "segments"],
  };
  for (const change of [{ entry: "../bad" }, { protocolVersion: 2 }, { capabilities: ["shell"] }])
    assert.throws(() => manifest(JSON.stringify({ ...meta, ...change })));
  assert.throws(() => remote("other/../repo"));
  const install = (digest, script) =>
    i.install(digest, (n) => (n === "manifest.json" ? JSON.stringify(meta) : script));
  install(a, "process.exit(0)");
  const before = i.read("active");
  assert.throws(() => install(b, "process.exit(1)"));
  assert.throws(() => i.fetch(slug, b));
  i.put("identity", "synthetic");
  i.tool = () => {
    throw Error("host verification or access refused");
  };
  assert.throws(() => i.fetch(slug, b));
  i.tool = (_cmd, args) => (args.includes("rev-parse") ? a : "");
  assert.throws(() => i.fetch(slug, b));
  assert.equal(i.read("active"), before);
  delete i.tool;
  install(b, "process.exit(0)");
  const { previous } = JSON.parse(i.read("active"));
  i.activate(previous.folder, previous.digest);
  assert.equal(JSON.parse(i.read("active")).current.digest, a);
  i.uninstall();
  assert(!fs.existsSync(i.path("active")));
});
test("local bare transport extracts two verified blobs without checkout or hooks", (t) => {
  const i = fixture(t),
    repo = i.path("source");
  fs.mkdirSync(repo);
  const git = (...args) => i.tool("git", args, repo);
  git("init", "--template=", ".");
  fs.writeFileSync(
    path.join(repo, "manifest.json"),
    JSON.stringify({
      protocolVersion: 1,
      id: "simulator",
      version: "1",
      entry: "provider.mjs",
      capabilities: ["segments", "takeout"],
    }),
  );
  fs.writeFileSync(path.join(repo, "provider.mjs"), "if(process.argv[2]!=='--health')throw Error()");
  fs.writeFileSync(path.join(repo, "ignored.mjs"), "throw Error()");
  git("add", "manifest.json", "provider.mjs", "ignored.mjs");
  git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-m", "fixture");
  const hash = git("rev-parse", "HEAD").trim();
  i.put("identity", "synthetic");
  const run = i.tool.bind(i);
  // Substitute only the test transport. No network or SSH key generation.
  i.tool = (cmd, args, cwd) =>
    run(
      cmd,
      args.map((a) => (a === remote("owner/repo") ? repo : a)),
      cwd,
    );
  i.fetch("owner/repo", hash);
  const { current } = JSON.parse(i.read("active"));
  assert.equal(current.digest, hash);
  assert.deepEqual(fs.readdirSync(i.path(current.folder)).sort(), ["manifest.json", "provider.mjs"]);
  assert.throws(() => i.fetch("different/repo", hash));
});

test("pre-install help reveals only the configured board application on loopback", async (t) => {
  const app = express();
  const root = path.join(os.tmpdir(), crypto.randomUUID());
  app.use("/named", recognition(root, { page: "" }, false, false, "Example Board"));
  app.use("/generic", recognition(root, { page: "" }));
  app.use("/invalid", recognition(root, { page: "" }, false, false, "/private/path"));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const get = (prefix, headers = {}) => fetch("http://127.0.0.1:" + server.address().port + "/" + prefix + "/help", {
    headers: { "X-Recognition": "1", ...headers },
  });
  assert.deepEqual(await (await get("named")).json(), { boardApp: "Example Board" });
  for (const prefix of ["generic", "invalid"]) assert.deepEqual(await (await get(prefix)).json(), { boardApp: "" });
  assert.equal((await get("named", { Origin: "https://example.invalid" })).status, 403);
  assert.equal((await get("named", { "X-Forwarded-For": "192.0.2.1" })).status, 403);
  assert.equal(fs.existsSync(root), false);
});
