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
  // Booting before the board and restarting while idle must not prompt for score review.
  const check = () => post(host, { action: "status" });
  const idle = await post(token, peer);
  await post(token, { ...peer, event: event(idle, "disconnected") });
  assert.equal((await check()).review, false);
  await post(token, register);
  await post(host, claim);
  const empty = await post(token, peer);
  await post(token, { ...peer, event: event(empty, "board.ready") });
  router = recognition(i.root, main, true, true);
  await post(token, register);
  assert.equal((await check()).review, false);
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
  const resumed = await post(token, peer);
  await post(token, { ...peer, event: event(resumed, "board.ready") });
  await post(token, { ...peer, event: event(resumed, "dart.detected", dart(1)) });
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

/** A LAN URL must never offer a code field or start authenticated polling. */
test("Plugin help remains available before local administrator sign-in", async () => {
  const script = fs.readFileSync(path.resolve(__dirname, "../../js/plugins.js"), "utf8");
  for (const [hostname, recognition, notice] of [
    ["192.168.1.10", true, "http://localhost:8089/plugins.html"],
    ["localhost", false, "step 1"],
    ["127.0.0.1", true, ""],
    ["localhost", true, ""],
    ["[::1]", true, ""],
  ]) {
    const nodes = {};
    const requests = [];
    const document = {
      getElementById: id => nodes[id] ??= { hidden: true, value: "" },
      querySelectorAll: () => [],
    };
    require("node:vm").runInNewContext(script, {
      document, window: { DartScoratorConfig: { recognition } },
      location: { hostname, port: "8089", hash: "#pluginHelp" },
      fetch: async url => { requests.push(url); return { ok: false }; },
      setInterval() {},
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(nodes.pluginHelp.open, true);
    assert.deepEqual(requests, notice ? [] : ["/api/recognition/help"]);
    if (notice) {
      assert.ok(nodes.error.textContent.includes(notice));
      assert.equal(nodes.login?.onsubmit, undefined);
    } else {
      assert.equal(nodes.login.hidden, false);
      assert.equal(typeof nodes.login.onsubmit, "function");
      nodes.provider.value = "simulator";
      nodes.board.value = "practice";
      nodes.setup.oninput();
      assert.match(nodes.commands.textContent, /pair simulator practice 8089\n/);
    }
  }
});

/** Exercise the opt-in PIN on loopback with isolated credentials and a simulated server restart. */
test("Plugin PIN lockout survives restarts and preserves the full code", async t => {
  const i = fixture(t), app = express(), main = { page: "test" };
  let router = recognition(i.root, main);
  app.use((req, res, next) => router(req, res, next));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port;
  const headers = { "X-Recognition": "1", "Content-Type": "application/json" };
  /** Only send synthetic data to this temporary listener. */
  const post = (body, token = "", extra = {}) => fetch(url, {
    method: "POST", headers: { ...headers, authorization: "Bearer " + token, ...extra }, body: JSON.stringify(body),
  });
  const status = { action: "status" }, login = { action: "pin", pin: "012345" };
  assert.equal((await post(login)).status, 403);
  const admin = i.read("admin");
  i.adminPin(true);
  assert.match(i.read("admin-pin"), /^\d{6}$/);
  assert.equal((await (await fetch(url + "/help", { headers })).json()).pinEnabled, true);
  i.put("admin-pin", login.pin);
  assert.equal((await post(login, "", { Origin: "http://example.org" })).status, 403);
  assert.equal((await post(login, "", { "X-Forwarded-For": "127.0.0.1" })).status, 403);
  assert.equal((await post(status, login.pin)).status, 403);
  for (let n = 1; n <= 5; n++) {
    assert.equal((await post({ action: "pin", pin: "000000" })).status, n < 5 ? 403 : 429);
  }
  router = recognition(i.root, main);
  const locked = await post(login);
  assert.equal(locked.status, 429);
  assert.ok(Number(locked.headers.get("Retry-After")) > 0);
  assert.ok((await (await post(status, admin)).json()).history);
  i.put("pin-attempts", JSON.stringify({ count: 5, until: Date.now() - 1 }));
  const response = await post(login);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  const { token } = await response.json();
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.notEqual(token, admin);
  assert.ok((await (await post(status, token)).json()).history);
  assert.equal((await post({ action: "logout" }, token)).status, 204);
  assert.equal((await post(status, token)).status, 403);
  const session = await (await post(login)).json();
  i.put("admin-pin", "012346");
  assert.equal((await post(status, session.token)).status, 403);
  i.adminPin(false);
  assert.equal((await post({ action: "pin", pin: "012346" })).status, 403);
  assert.equal(i.read("admin"), admin);
});

/** Managed games may edit a visit without receiving an administrator or host secret. */
test("password-free scoring is fenced to the current page and exact visit", async t => {
  const i = fixture(t), main = { page: "primary" }, app = express();
  app.use(recognition(i.root, main));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  const headers = { "Content-Type": "application/json", "X-Recognition": "1" };
  const post = (body, path = "/scorer", auth = { origin }) => fetch(origin + path, {
    method: "POST", headers: { ...headers, ...auth }, body: JSON.stringify(body),
  });
  const status = { action: "status", page: "primary" };
  assert.equal((await post(status, "/")).status, 403);
  assert.equal((await post(status)).status, 403);
  const manifest = { protocolVersion: 1, id: "simulator", version: "1", entry: "provider.mjs",
    capabilities: ["segments", "takeout", "manualReset"] };
  i.install("a".repeat(40), name => name === "manifest.json" ? JSON.stringify(manifest) : "process.exit(0)");
  assert.ok((await (await post(status, "/")).json()).history);
  assert.equal((await post(status, "/", {})).status, 403);
  assert.equal((await post(status, "/scorer", { origin: "http://untrusted.invalid" })).status, 403);
  assert.equal((await post(status, "/scorer", { origin, forwarded: "for=localhost" })).status, 403);
  assert.equal((await post({ ...status, page: "stale" })).status, 403);
  for (const action of ["enable", "disable", "provider", "remove", "clear", "pin", "restart"])
    assert.equal((await post({ ...status, action })).status, 403);
  assert.equal((await (await post(status)).json()).history, undefined);
  const peer = { ...base, action: "provider", instance: "test" };
  const provider = extra => post({ ...peer, ...extra }, "/", {
    authorization: "Bearer " + JSON.parse(i.read("client.json")).token,
  });
  assert.ok((await provider({ register: { name: "fixture", version: "1", simulation: false,
    capabilities: manifest.capabilities } })).ok);
  assert.ok((await post({ action: "enable" }, "/")).ok);
  const board = async () => (await (await post(status)).json()).board;
  const idle = await (await provider({})).json();
  assert.equal(await board(), "starting");
  assert.ok((await provider({ event: event(idle, "board.ready") })).ok);
  assert.equal(await board(), "empty");
  assert.ok((await provider({ event: event(idle, "dart.detected", dart(1)) })).ok);
  assert.equal(await board(), "occupied");
  const claim = { action: "claim", page: main.page, context: "turn" };
  const { sessionId } = await (await post(claim)).json();
  const scope = await (await provider({})).json();
  const confirm = { ...claim, sessionId, visitId: scope.visitId, action: "confirm", revision: "[]" };
  assert.equal((await post(confirm)).status, 409);
  for (const e of [event(scope, "board.ready"), event(scope, "dart.detected", dart(1))])
    assert.ok((await provider({ event: e })).ok);
  assert.equal((await post(confirm)).status, 409);
  confirm.revision = JSON.stringify([["d1", 1]]);
  assert.ok((await post(confirm)).ok);
  assert.equal((await post(confirm)).status, 409);
  assert.ok((await post({ ...confirm, action: "ack" })).ok);
  const next = await (await post(claim)).json();
  assert.ok(next.sessionId && next.sessionId !== sessionId);
  const latest = await (await provider({})).json();
  const reset = { ...claim, sessionId: next.sessionId, action: "resetBoard", visitId: latest.visitId };
  assert.equal((await post({ ...reset, visitId: scope.visitId })).status, 409);
  assert.equal((await post({ ...reset, sessionId })).status, 409);
  assert.equal((await post({ ...reset, context: "stale" })).status, 409);
  assert.equal((await post({ ...reset, training: true, page: "train-other" })).status, 409);
  const waiting = post(reset);
  // A concurrent heartbeat may have been accepted just before the request.
  let command;
  for (let n = 0; n < 5 && !command?.resetBoard; n++) command = await (await provider({})).json();
  assert.equal(command.resetBoard, true);
  assert.notEqual(command.visitId, latest.visitId);
  assert.equal((await (await provider({})).json()).resetBoard, undefined);
  assert.equal((await post(claim)).status, 409);
  assert.equal((await provider({ resetResult: true, visitId: latest.visitId })).status, 409);
  assert.ok((await provider({ resetResult: false, visitId: command.visitId })).ok);
  assert.equal((await waiting).status, 409);
  assert.equal((await post(reset)).status, 409);
  assert.equal((await provider({ resetResult: true, visitId: command.visitId })).status, 409);
  main.page = "replaced";
  assert.equal((await post({ ...claim, sessionId: next.sessionId, action: "poll" })).status, 403);
});

/** Repeated camera snapshots may change untouched hits but cannot resurrect keypad corrections. */
test("both keypad edits and camera revisions preserve the three-dart limit", () => {
  const script = fs.readFileSync(path.resolve(__dirname, "../../js/recognition.js"), "utf8");
  const Draft = require("node:vm").runInNewContext(script + "\nRecognitionDraft", { window: {} });
  const d = new Draft();
  const merge = (...slots) => d.merge({ ready: true, sealed: false, slots });
  const values = () => Array.from(d.entries, e => e.segment.number * e.segment.multiplier);
  merge(dart(1));
  d.press("Q");
  d.press("N");
  d.press("J");
  merge(dart(1));
  d.press("M");
  merge(dart(1), dart(2));
  assert.deepEqual(values(), [40, 0, 60]);
  merge(dart(1), { ...dart(2), revision: 2, segment: { number: 5, multiplier: 1 } });
  d.press("1");
  assert.deepEqual(values(), [40, 0, 5]);
  d.press("Q");
  merge(dart(1), dart(2));
  d.press("K");
  assert.deepEqual(values(), [40, 0, 25]);
  d.press("Q");
  assert.deepEqual(values(), [40, 0]);
});

/** Drive the browser's watchdog with a manual clock and synthetic scoring route.
 * A stalled poll may reconnect. A lost closure must never be resubmitted. */
test("scoring reconnects only on a fresh empty board and cancellation stops retries", async () => {
  const script = fs.readFileSync(path.resolve(__dirname, "../../js/recognition.js"), "utf8");
  const timers = [], requests = [];
  let button, board = "empty", fault = "", leases = 0;
  const menu = { closest: () => ({ after() {} }), before(node) { button = node; } };
  const page = {
    window: { DartScoratorConfig: { recognition: true }, DartScoratorChannel: { isMain: true } },
    liveEventSource: "primary", crypto: globalThis.crypto, AbortSignal,
    document: {
      getElementById: id => ["gameMenu", "gameMenuToggle"].includes(id) ? menu : null,
      createElement: () => ({ append() {}, setAttribute() {}, querySelectorAll: () => [] }),
    },
    gameData: { currentPlayerIndex: 0, currentMultiplier: 1, players: [{ throws: 0 }] },
    isX01Game: () => true, addEventListener() {}, setInterval() {},
    setTimeout: (callback, delay) => timers.push({ callback, delay }),
    fetch: async (_, options) => {
      const body = JSON.parse(options.body);
      requests.push(body);
      if (body.action === fault) return { ok: false, status: 503 };
      if (body.action === "claim") leases++;
      const data = {
        available: { available: true }, status: { enabled: true, online: true, board, review: leases > 0 },
        poll: { ready: true, sealed: fault === "consume", slots: [], visitId: "visit" },
        claim: { sessionId: "lease-" + leases },
      };
      return { ok: true, json: async () => data[body.action] };
    },
  };
  const settle = () => new Promise(resolve => setImmediate(resolve));
  /** Advance the next scheduled poll or retry and allow its fetch promises to settle. */
  async function advance(delay) {
    const next = timers.shift();
    assert.equal(next.delay, delay);
    next.callback();
    await settle();
  }
  await require("node:vm").runInNewContext(script, page);
  button.onclick();
  await settle();
  assert.match(button.textContent, /Ready/);
  fault = "poll";
  await advance(120);
  assert.match(button.textContent, /Reconnecting/);
  fault = "status";
  await advance(500);
  fault = "";
  board = "occupied";
  await advance(1000);
  assert.match(button.textContent, /Clear board/);
  assert.equal(leases, 1);
  board = "empty";
  await advance(500);
  assert.equal(requests.at(-1).sessionId, "lease-2");
  assert.equal(requests.filter(r => r.action === "claim").at(-1).review, true);
  fault = "poll";
  await advance(120);
  button.onclick();
  await advance(500);
  assert.equal(leases, 2);
  assert.equal(timers.length, 0);
  fault = "consume";
  button.onclick();
  await settle();
  assert.match(button.textContent, /Review/);
  assert.equal(requests.filter(r => r.action === "consume").length, 1);
  assert.equal(timers.length, 0);
});
