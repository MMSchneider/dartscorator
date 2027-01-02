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

/** Verify the core HTTP service and its host configuration, settings and compatibility contracts. */

const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { once } = require("node:events");
const { mkdir, mkdtemp, readFile, rm, stat, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const test = require("node:test");
const vm = require("node:vm");
const { compare, hash } = require("bcryptjs");
const { loadConfig } = require("../../dist/core/src/configuration/core-config.js");
const { migrateDatabase } = require("../../dist/core/src/database/schema.js");
const { createApp } = require("../../dist/core/src/server/app.js");
const { publicUpstreams } = require("../../dist/core/src/server/public-proxy.js");
const { resultRecorder } = require("../../dist/core/src/games/record-result.js");
const { suggestCheckout } = require("../../dist/core/src/games/x01/checkout.js");
const { smtpSettings } = require("../../dist/core/src/services/mail-settings.js");
const { playerNamePreviews } = require("../../dist/core/src/services/player-name-previews.js");
const { decodeSettings, settingsForMatch } = require("../../dist/core/src/tournaments/settings.js");

/** Start an isolated HTTP server and return a fetch function for its bound port. */
async function serve(t, config = loadConfig({}), database, upstreams) {
  const server = createApp(config, database, undefined, upstreams).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  return (path, options) => fetch(`http://127.0.0.1:${server.address().port}${path}`, options);
}

test("installed assets under .local are served while hidden request paths stay private", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "dartscorator-native-assets-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const install = join(directory, ".local", "share", "dartscorator-native");
  const appRoot = join(install, "runtime", "app");
  const soundLibrary = join(install, "data", "sounds");
  await Promise.all([mkdir(appRoot, { recursive: true }), mkdir(soundLibrary, { recursive: true })]);
  const html = "<!doctype html><title>DartScorator test</title>";
  await Promise.all([
    writeFile(join(appRoot, "index.html"), html),
    writeFile(join(appRoot, ".private.js"), "private"),
    writeFile(join(soundLibrary, "Fixture 20%.wav"), "RIFF-data"),
  ]);
  const request = await serve(t, loadConfig({ DARTSCORATOR_APP_ROOT: appRoot, DARTS_SOUND_LIBRARY_DIR: soundLibrary }),
    undefined, publicUpstreams({}));
  for (const path of ["/", "/index.html"]) {
    const response = await request(path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-cache");
    assert.equal(await response.text(), html);
  }
  const clip = await request("/audio/events/library/Fixture%2020%25.wav", { headers: { Range: "bytes=0-3" } });
  assert.equal(clip.status, 206);
  assert.equal(await clip.text(), "RIFF");
  for (const path of ["/%2eprivate.js", "/data/sounds/Fixture%2020%25.wav"]) {
    assert.equal((await request(path)).status, 403);
  }
});

test("desktop login and fullscreen update separate installed flags", async t => {
  const data = await mkdtemp(join(tmpdir(), "dartscorator-desktop-flags-"));
  t.after(() => rm(data, { recursive: true, force: true }));
  const flags = join(data, "update");
  await mkdir(flags);
  const request = await serve(t, loadConfig({ DARTS_DATA_DIR: data }));
  const route = "/api/desktop-autostart";
  const save = values => request(route, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(values),
  });
  assert.deepEqual(await request(route).then(response => response.json()), { available: false, enabled: false });
  assert.equal((await save({ fullscreen: true })).status, 409);
  await writeFile(join(flags, "desktop-autostart"), "0");
  assert.deepEqual(await request("/php/desktop_autostart.php").then(response => response.json()), { available: true, enabled: false });
  assert.equal((await save({ fullscreen: true })).status, 409);
  await writeFile(join(flags, "desktop-fullscreen"), "0");
  assert.deepEqual(await (await save({ fullscreen: true })).json(),
    { available: true, enabled: false, fullscreenAvailable: true, fullscreen: true });
  assert.deepEqual(await (await save({ enabled: true })).json(),
    { available: true, enabled: true, fullscreenAvailable: true, fullscreen: true });
  assert.equal((await save({ enabled: false, fullscreen: false })).status, 400);
  assert.equal(await readFile(join(flags, "desktop-autostart"), "utf8"), "1");
  assert.equal(await readFile(join(flags, "desktop-fullscreen"), "utf8"), "1");
});

test("X01 dart calls are opt-in and survive unrelated sound changes", async t => {
  const data = await mkdtemp(join(tmpdir(), "dart-calls-"));
  const db = new DatabaseSync(":memory:");
  migrateDatabase(db);
  t.after(async () => { db.close(); await rm(data, { recursive:true, force:true }); });
  const request = await serve(t, loadConfig({ DARTS_DATA_DIR:data, DARTS_SOUND_LIBRARY_DIR:join(data,"library") }), db);
  const save = fields => request("/php/sounds.php", {
    method:"POST", body:new URLSearchParams({action:"x01_sound", ...fields}),
  });
  const initial = await (await save({player_names:"1"})).json();
  assert.equal(initial.x01_sound.announce_darts, false);
  for (const [id, file] of [["x01_dart_impact", "dart_impact.wav"], ["x01_board_clear", "board_clear.wav"]]) {
    assert.ok(initial.x01_sound.muted_events.includes(id));
    const event = initial.events.find(e => e.id === id);
    assert.ok(event.x01);
    assert.equal(event.playback.path, "audio/library/" + file);
  }
  const enabled = await (await save({"events[x01_dart_impact]":"1"})).json();
  assert.equal(enabled.x01_sound.muted_events.includes("x01_dart_impact"), false);
  assert.ok(enabled.x01_sound.muted_events.includes("x01_board_clear"));
  const both = await (await save({"events[x01_board_clear]":"1",announce_darts:"1"})).json();
  assert.deepEqual(both.x01_sound.muted_events, []);
  assert.equal(both.x01_sound.announce_darts, true);
  assert.equal((await save({announce_darts:"1"})).status, 200);
  assert.equal((await save({announce_darts:"bad"})).status, 400);
  assert.equal((await (await save({player_names:"0"})).json()).x01_sound.announce_darts, true);
  assert.equal((await (await save({announce_darts:"0"})).json()).x01_sound.announce_darts, false);
});

test("training speech selects its own provider and leaves score calls unchanged", async t => {
  const data = await mkdtemp(join(tmpdir(), "dart-training-"));
  const db = new DatabaseSync(":memory:");
  migrateDatabase(db);
  t.after(async () => { db.close(); await rm(data, { recursive:true, force:true }); });
  const request = await serve(t, loadConfig({ DARTS_DATA_DIR:data, DARTS_SOUND_LIBRARY_DIR:join(data,"library") }), db);
  const synthesis = require("../../dist/core/src/services/player-name-synthesis.js");
  const clips = require("../../dist/core/src/services/score-clips.js");
  const spoken = [];
  t.mock.method(synthesis, "synthesizeLocalSpeech", async (_, voice) => { spoken.push(voice); return Buffer.alloc(0); });
  t.mock.method(clips, "storeScoreClip", async () => "sample.wav");
  const choose = voice => request("/php/sounds.php", {
    method:"POST", body:new URLSearchParams({action:"training_tts_voice",voice}),
  });
  const say = action => request("/php/audio/announceScoreAI.php", {
    method:"POST", body:new URLSearchParams({action, language:"Deutsch", text:"Test"}),
  });
  assert.equal((await say("training")).status, 200);
  assert.equal((await choose("invalid")).status, 400);
  const saved = await (await choose("bf_emma")).json();
  assert.equal(saved.training_tts_voice, "bf_emma");
  assert.equal(saved.name_tts_engine, "piper");
  assert.equal((await say("training")).status, 200);
  assert.equal((await choose("off")).status, 200);
  assert.equal((await say("training")).status, 400);
  assert.equal((await say("score")).status, 200);
  assert.deepEqual(spoken, ["de_DE-thorsten-high", "bf_emma", "de_DE-thorsten-high"]);
});

test("name preview tokens expire and only match their session, name and voice", (t) => {
  let now = 1000;
  t.mock.method(Date, "now", () => now);
  const previews = playerNamePreviews();
  const request = { headers: {} };
  const wav = Buffer.from("fixture");
  const voice = "en_US-ryan-high";
  const response = {
    cookie(name, value, options) {
      request.headers.cookie = name + "=" + value;
      assert.deepEqual(options, { httpOnly: true, sameSite: "strict", secure: undefined });
    },
  };
  const remember = () => previews.remember(request, response, "Fixture", voice, wav);
  const [first, second, , , latest] = Array.from({ length: 5 }, remember);
  assert.equal(previews.get(request, first, "Fixture", voice), undefined);
  assert.equal(previews.get(request, second, "Fixture", voice), wav);
  assert.equal(previews.get({ headers: {} }, latest, "Fixture", voice), undefined);
  assert.equal(previews.get(request, latest, "Renamed", voice), undefined);
  assert.equal(previews.get(request, latest, "Fixture", "af_heart"), undefined);
  assert.equal(previews.get(request, latest, "Fixture", voice), wav);
  now += 15 * 60 * 1000 + 1;
  assert.equal(previews.get(request, latest, "Fixture", voice), undefined);
});

test("SMTP settings preserve passwords on queued saves and store them in a private file", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "dartscorator-mail-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const settings = smtpSettings(directory, { SMTP_HOST: "default.example.test", SMTP_FROM_EMAIL: "default@example.test" });
  const fixture = {
    host: "mail.example.test", port: "587", secure: "tls", username: "fixture-user",
    password: "fixture-password", from_email: "sender@example.test",
  };
  const first = settings.save(new Map(Object.entries(fixture)));
  const second = settings.save(new Map(Object.entries({ ...fixture, password: "", from_name: "Updated sender" })));
  assert.equal((await first).settings.password_set, true);
  assert.equal((await second).settings.password_set, true);
  assert.equal((await settings.config()).smtp_password, fixture.password);
  assert.doesNotMatch(JSON.stringify(await settings.state()), /fixture-password/);
  const request = await serve(t, { ...loadConfig({}), dataDirectory: directory });
  const response = await request("/php/mail_settings.php");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), await settings.state());
  if (process.platform !== "win32") {
    assert.equal((await stat(join(directory, "mail_settings.json"))).mode & 0o777, 0o600);
  }
  await assert.rejects(() => settings.save(new Map()), { status: 400 });
  assert.equal((await settings.reset()).source, "default");
  assert.equal((await settings.config()).smtp_host, "default.example.test");
});

test("startup config validates the listener and preserves PHP defaults for browser settings", () => {
  const config = loadConfig({
    DARTSCORATOR_CORE_HOST: "localhost",
    DARTSCORATOR_CORE_PORT: "4300",
    KEYSERVER_PORT: " +8181 ",
    VISION_PORT: "08001",
    KEYSERVER_PROXY_PATH: "/keyserver-ws",
    VISION_PROXY_PATH: "0",
    DARTSCORATOR_DESKTOP_PLATFORM: "windows",
  });
  assert.equal(config.host, "localhost");
  assert.equal(config.port, 4300);
  assert.deepEqual(config.browser, {
    keyserverPort: 8181, visionPort: 8001, keyserverProxyPath: "/keyserver-ws",
    visionProxyPath: null, desktopPlatform: "windows",
  });
  for (const value of ["", "0", "99999", "3000.5", "8080abc"]) {
    assert.throws(() => loadConfig({ DARTSCORATOR_CORE_PORT: value }), /DARTSCORATOR_CORE_PORT/);
  }
});

test("Windows host discovery advertises valid LAN IPs in installer order only in LAN mode", async (t) => {
  const env = {
    DARTSCORATOR_DESKTOP_PLATFORM: "windows",
    DARTSCORATOR_WINDOWS_LAN_IPS: "192.0.2.31,198.51.100.22,192.0.2.31,127.0.0.1,169.254.2.9,invalid,::1",
  };
  const lan = await serve(t, loadConfig({ ...env, DARTSCORATOR_WINDOWS_BIND: "0.0.0.0" }));
  const local = await serve(t, loadConfig({ ...env, DARTSCORATOR_WINDOWS_BIND: "127.0.0.1" }));
  for (const route of ["/api/host-info", "/php/host_info.php"]) {
    const response = await lan(route);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { hostname: "", ips: ["192.0.2.31", "198.51.100.22"] });
    assert.deepEqual(await (await local(route)).json(), { hostname: "", ips: [] });
  }
});

test("version reads the release file on every request and handles malformed or absent versions", async (t) => {
  const path = await mkdtemp(join(tmpdir(), "dartscorator-version-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  const versionFile = join(path, "VERSION");
  const request = await serve(t, { ...loadConfig({}), versionFile });

  await writeFile(versionFile, "  2.1.0-beta.1\r\n");
  const actual = await request("/php/version.php");
  assert.equal(actual.headers.get("content-type"), "application/json");
  assert.equal(actual.headers.get("cache-control"), "no-store");
  assert.deepEqual(await actual.json(), { version: "2.1.0-beta.1" });
  const head = await request("/php/version.php", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");

  await writeFile(versionFile, "invalid version");
  assert.deepEqual(await (await request("/php/version.php")).json(), { version: "unknown" });
  await rm(versionFile);
  assert.deepEqual(await (await request("/php/version.php")).json(), { version: "unknown" });
});

test("browser config remains a frozen JavaScript assignment with only public fields", async (t) => {
  const config = loadConfig({
    KEYSERVER_PORT: "65535",
    VISION_PROXY_PATH: '/vision-"test"/',
    DARTSCORATOR_DESKTOP_PLATFORM: "windows",
    DB_PASSWORD: "fixture-private",
  });
  const request = await serve(t, config);
  const response = await request("/php/runtime_config.php");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/javascript; charset=utf-8");
  assert.equal(response.headers.get("cache-control"), "no-store");
  const script = await response.text();
  assert.doesNotMatch(script, /fixture-private/);
  const window = {};
  vm.runInNewContext(script, { window });
  assert.ok(Object.isFrozen(window.DartScoratorConfig));
  assert.deepEqual({ ...window.DartScoratorConfig }, config.browser);
});

test("checkout guidance is usable without HTTP or persistence", () => {
  assert.deepEqual(suggestCheckout({ score: 161, darts: 3, rule: "Double" }), {
    route: ["T20", "T17", "Bull"], oneDartFinish: false,
  });
  assert.deepEqual(suggestCheckout({ score: 50, darts: 1, rule: "Bulls" }), {
    route: ["Bull"], oneDartFinish: true,
  });
});

test("HTTP checkout validates query parameters and returns the shared X01 guidance", async (t) => {
  const request = await serve(t);
  const endpoint = "/api/x01/checkout";
  assert.deepEqual(await (await request(endpoint + "?score=161&rule=Double")).json(), {
    route: ["T20", "T17", "Bull"], oneDartFinish: false,
  });
  assert.deepEqual(await (await request(endpoint + "?score=4&darts=1&rule=Double")).json(), {
    route: ["D2"], oneDartFinish: true,
  });
  assert.deepEqual(await (await request(endpoint + "?score=701")).json(), {
    route: [], oneDartFinish: false,
  });
  for (const [query, field] of [
    ["", "score"], ["?score=1.5", "score"], ["?score=702", "score"], ["?score=4&score=5", "score"],
    ["?score=4&darts=0", "darts"], ["?score=4&darts=4", "darts"], ["?score=4&rule=other", "rule"],
  ]) {
    const response = await request(endpoint + query);
    assert.equal(response.status, 400, query);
    assert.ok((await response.json()).error.startsWith(field), query);
  }
});

test("the service is ready without optional modules and serves only registered APIs", async (t) => {
  const request = await serve(t);
  const response = await request("/api/health");
  assert.equal(response.headers.get("x-powered-by"), null);
  assert.deepEqual(await response.json(), { status: "ok", service: "dartscorator-core" });
  for (const path of ["/", "/.env", "/api/HEALTH", "/api/health/", "/php/finishGame.php", "/php/tournament.php"]) {
    const missing = await request(path);
    assert.equal(missing.status, 404, path);
    assert.deepEqual(await missing.json(), { error: "Not found" });
  }
});

test("the SQLite preview dispatches the legacy tournament list and requires admin authority for start", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrateDatabase(db);
  const request = await serve(t, undefined, db);
  const endpoint = "/php/tournament.php";
  for (const path of [endpoint, endpoint + "?action=list", endpoint + "?action=get&action=list"]) {
    const response = await request(path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { tournaments: [] });
  }
  const invalid = await request(endpoint + "?action=");
  assert.equal(invalid.status, 400);
  assert.deepEqual(await invalid.json(), { error: "Unknown action" });
  const method = await request(endpoint, { method: "PUT" });
  assert.equal(method.status, 405);
  assert.deepEqual(await method.json(), { error: "Use GET or POST" });
  const start = await request(endpoint, { method: "POST", body: '{"action":"start"}' });
  assert.equal(start.status, 401);
  assert.deepEqual(await start.json(), { error: "Enter the admin PIN first" });
});

test("tournament setup saves the previewed draw, hashes the PIN and signs a private scoped token", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrateDatabase(db);
  db.exec("INSERT INTO players (id, name, email, allTimeAverage) VALUES (10, 'Søren', '', 4512)");
  const request = await serve(t, undefined, db);
  const endpoint = "/php/tournament.php";
  /** Submit the wizard's JSON to the tournament endpoint and check its HTTP status. */
  const send = async (input, status = 200) => {
    const response = await request(endpoint, { method: "POST", body: JSON.stringify(input) });
    assert.equal(response.status, status);
    return response.json();
  };
  const setup = { name: "Fixture cup", format: "single_elim", players: [
    { id: 10 }, { guest: " Visitor ", email: " guest@example.test " }, { guest: "Third seed" },
  ] };
  const preview = await send({ action: "preview", ...setup });
  assert.deepEqual(preview.players, [
    { id: 10, name: "Søren", seed: 1, average: 45.12 },
    { id: -1, name: "Visitor", seed: 2, average: 0, guest: true },
    { id: -2, name: "Third seed", seed: 3, average: 0, guest: true },
  ]);
  assert.deepEqual(preview.matches.map(({ status, p1_id }) => [status, p1_id]), [["bye", 10], ["ready", -1], ["pending", 10]]);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM players").get().count, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM tournaments").get().count, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM tournament_token_key").get().count, 0);

  assert.deepEqual(await send({ action: "create", ...setup, pin: "123" }, 400), { error: "The PIN needs 4 to 8 digits" });
  const invalid = { ...setup, players: [{ guest: "Never persisted" }, { id: 111 }] };
  assert.deepEqual(await send({ action: "create", ...invalid, pin: "02468" }, 404), { error: "Unknown player" });
  // Fail after inserting entrants and an earlier match to verify the whole creation is rolled back.
  db.exec(`CREATE TRIGGER reject_final BEFORE INSERT ON tournament_matches WHEN NEW.round = 2 BEGIN
    SELECT RAISE(ABORT, 'fixture rejected final'); END`);
  assert.deepEqual(await send({ action: "create", ...setup, pin: "02468" }, 500), { error: "The tournament request failed" });
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM players").get().count, 1);
  for (const table of ["tournaments", "tournament_players", "tournament_matches", "tournament_token_key"]) {
    assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count, 0);
  }
  db.exec("DROP TRIGGER reject_final");

  const before = Math.floor(Date.now() / 1000);
  const { token, ...detail } = await send({ action: "create", ...setup, pin: "02468" });
  const id = detail.tournament.id;
  assert.equal(detail.tournament.status, "setup");
  assert.equal(detail.tournament.version, 1);
  assert.equal(detail.matches.at(-1).p2_from, detail.matches[1].id);
  assert.deepEqual(await (await request(endpoint + "?action=get&id=" + id)).json(), detail);
  const guest = db.prepare("SELECT email, is_guest FROM players WHERE name = 'Visitor'").get();
  assert.deepEqual({ ...guest }, { email: "guest@example.test", is_guest: 1 });
  const { admin_pin_hash } = db.prepare("SELECT admin_pin_hash FROM tournaments WHERE id = ?").get(id);
  assert.ok(await compare("02468", admin_pin_hash));
  assert.equal(await compare("2468", admin_pin_hash), false);
  assert.equal(Object.hasOwn(detail.tournament, "admin_pin_hash"), false);
  const [body, signature] = token.split(".");
  const { signing_key } = db.prepare("SELECT signing_key FROM tournament_token_key").get();
  const { t: scope, e: expiry } = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  assert.equal(scope, id);
  assert.ok(expiry >= before + 1800 && expiry <= Math.floor(Date.now() / 1000) + 1800);
  assert.equal(signature, createHmac("sha256", signing_key).update(body).digest("hex"));
});

test("imported tournament PINs, overlapping attempts and admin token scope survive unlock and draft edits", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrateDatabase(db);
  let now = Date.parse("2026-03-01T10:00:00Z");
  t.mock.method(Date, "now", () => now);
  const importedHash = (await hash("02468", 4)).replace("$2b$", "$2y$");
  db.prepare("INSERT INTO tournaments (id, name, format, admin_pin_hash, settings) VALUES (10, 'Imported', 'single_elim', ?, '{}')")
    .run(importedHash);
  db.exec("INSERT INTO players (id, name, email) VALUES (11, 'One', ''), (12, 'Two', '')");
  const request = await serve(t, undefined, db);
  /** Send a tournament action and check its status before returning its JSON body. */
  const send = async (action, status, fields = {}, token) => {
    const response = await request("/php/tournament.php", {
      method: "POST", headers: token ? { "X-Admin-Token": token } : {},
      body: JSON.stringify({ action, id: 10, ...fields }),
    });
    assert.equal(response.status, status);
    return response.json();
  };
  const wrong = await Promise.all(Array.from({ length: 5 }, () => send("unlock", 403, { pin: "0000" })));
  assert.ok(wrong.every(body => body.error === "Wrong PIN"));
  assert.deepEqual(await send("unlock", 429, { pin: "02468" }), { error: "Too many wrong PINs, try again in 15 seconds" });
  now += 15000;
  assert.deepEqual(await send("unlock", 403, { pin: "0000" }), { error: "Wrong PIN" });
  assert.deepEqual(await send("unlock", 429, { pin: "02468" }), { error: "Too many wrong PINs, try again in 30 seconds" });
  now += 30000;
  const { token, expires_in } = await send("unlock", 200, { pin: "02468" });
  assert.equal(expires_in, 1800);
  assert.equal(db.prepare("SELECT pin_failures FROM tournaments WHERE id = 10").get().pin_failures, 0);
  assert.equal((await send("start", 401, { id: 20 }, token)).error, "Enter the admin PIN first");
  assert.equal((await send("start", 401, {}, token + "0")).error, "Enter the admin PIN first");
  const draft = { name: "Rebuilt cup", boards: 1, format: "single_elim", players: [{ id: 11 }, { id: 12 }] };
  const changed = await send("update", 200, draft, token);
  assert.equal(changed.tournament.version, 2);
  assert.equal(db.prepare("SELECT admin_pin_hash FROM tournaments WHERE id = 10").get().admin_pin_hash, importedHash);
  const { matches } = await send("start", 200, {}, changed.token);
  await send("update", 409, draft, changed.token);
  now += 1801000;
  assert.equal((await send("abort", 401, {}, changed.token)).error, "Enter the admin PIN first");
  const session = await send("unlock", 200, { pin: "02468" });
  const result = await send("set_result", 200, { match_id: matches[0].id, winner_id: 11 }, session.token);
  assert.deepEqual(result.players.map(player => player.final_rank), [1, 2]);
  assert.equal(result.tournament.status, "finished");
});

test("main display and checkpoint reject stale heartbeats and page-exit writes after takeover", async t => {
  const db = new DatabaseSync(":memory:");
  const directory = await mkdtemp(join(tmpdir(), "scorer-"));
  t.after(() => db.close());
  t.after(() => rm(directory, { recursive: true, force: true }));
  migrateDatabase(db);
  const request = await serve(t, { ...loadConfig({}), dataDirectory: directory }, db);
  const endpoint = "/php/active_game.php";
  const live = "/api/live-state";
  const post = (url, body) => request(url, { method: "POST", body: JSON.stringify(body) });
  const state = { gameId: "test", currentPlayerIndex: 1, players: [{ score: 462 }, { score: 501 }] };
  const save = { action: "save", client_id: "same-browser", state: { state } };
  const snapshot = { active: true, game_id: "test", event_source: "first-tab",
    players: [{ score: 462, active: false }, { score: 501, active: true }] };
  assert.equal((await post(endpoint, save)).status, 200);
  assert.equal((await post(live, snapshot)).status, 200);
  // Two pre-upgrade tabs may still alternate until they reload.
  assert.equal((await post(live, { ...snapshot, event_source: "stale-tab",
    players: [{ score: 501, active: true }, { score: 450, active: false }] })).status, 409);
  const claim = page => post(endpoint, { action: "claim", client_id: save.client_id, page });
  const publish = (page, sequence) => post(live + "?scorer=" + page + "&sequence=" + sequence,
    { ...snapshot, event_source: page });
  assert.equal((await claim("first-tab")).status, 200);
  assert.equal((await publish("first-tab", 1)).status, 200);
  assert.equal((await claim("second-tab")).status, 200);
  assert.equal((await publish("second-tab", 2)).status, 200);
  assert.equal((await publish("second-tab", 1)).status, 409);
  assert.equal((await publish("first-tab", 3)).status, 409);
  assert.equal((await post(live, snapshot)).status, 409);
  assert.equal((await request(endpoint + "?page=first-tab")).status, 409);
  assert.equal((await post(endpoint, { ...save, page: "first-tab", base_version: 1 })).status, 409);
  assert.equal((await post(endpoint, { ...save, action: "delete", page: "first-tab" })).status, 409);
  assert.equal((await post(endpoint, { ...save, page: "second-tab", base_version: 1 })).status, 200);
  const final = await (await request(live)).json();
  assert.equal(final.event_source, "second-tab");
  assert.equal(final.version, 3);
  assert.equal(final._publication, undefined);
});

test("checkpoint retries acknowledge the current save and respect later writes and deletes", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrateDatabase(db);
  const request = await serve(t, loadConfig({}), db);
  const endpoint = "/php/active_game.php";
  const owner = "fixture-owner";
  const other = "fixture-other";
  const original = { action: "save", client_id: owner, state: { state: { gameId: "fixture", score: 501 } } };
  /** Submit a JSON write through the scorer's compatibility URL. */
  const write = async (payload, status = 200) => {
    const response = await request(endpoint, { method: "POST", body: JSON.stringify(payload) });
    assert.equal(response.status, status);
    return response.json();
  };

  assert.deepEqual(await write(original), { version: 1 });
  const forced = { ...original, force: true, state: { state: { gameId: "replacement", score: 481 } } };
  assert.deepEqual(await write(forced), { version: 2 });
  const committed = await (await request(endpoint)).json();
  assert.deepEqual(await write({ ...forced, retry: true }), { version: 2 });
  assert.deepEqual(await (await request(endpoint)).json(), committed);
  assert.equal((await write({ ...forced, client_id: other, retry: true }, 409)).status, "conflict");
  const latest = { ...original, base_version: 2, state: { state: { gameId: "replacement", score: 461 } } };
  assert.deepEqual(await write(latest), { version: 3 });
  assert.deepEqual(await write({ ...latest, retry: true }), { version: 3 });
  assert.equal((await write({ ...forced, retry: true }, 409)).version, 3);
  assert.deepEqual(await write({ action: "delete", client_id: owner }), { deleted: true });
  assert.equal((await write({ ...latest, retry: true }, 409)).status, "gone");
});

test("tournament board claims serialize, discard checkpoints on reset and revoke keypad access", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrateDatabase(db);
  const appRoot = await mkdtemp(join(tmpdir(), "dartscorator-board-display-"));
  t.after(() => rm(appRoot, { recursive: true, force: true }));
  const request = await serve(t, loadConfig({ DARTSCORATOR_APP_ROOT: appRoot }), db);
  /** Submit either a tournament JSON command or a legacy keypad form. */
  const action = async (action, fields, status = 200, token) => {
    const response = await request("/php/tournament.php", {
      method: "POST", headers: token ? { "X-Admin-Token": token } : {}, body: JSON.stringify({ action, ...fields }),
    });
    assert.equal(response.status, status);
    return response.json();
  };
  const created = await action("create", {
    name: "Two board cup", format: "single_elim", boards: 2, pin: "1234", players: [
      { guest: "One" }, { guest: "Two" }, { guest: "Three" }, { guest: "Four" },
    ],
  });
  const id = created.tournament.id;
  const token = created.token;
  const started = await action("start", { id }, 200, token);
  const [first, second] = started.matches;
  await action("assign_board", { id, match_id: first.id, board: 2 }, 200, token);
  const owner = { id, match_id: first.id, client_id: "scorer-one", label: "One" };
  const other = { ...owner, client_id: "scorer-two" };
  const checkpoint = `t${id}-m${first.id}`;
  const saved = { state: { gameId: `T${id}M${first.id}`, remaining: 301 } };
  const boardUrl = `/api/live-state?channel=t${id}-b2`;
  /** Publish a live snapshot using the scorer query carried by browser fetches and beacons. */
  const snapshot = (client, claim, sequence, state) => request(
    boardUrl + "&scorer=" + client.client_id + "&display_claim=" + claim.display_claim + "&sequence=" + sequence, {
    method: "POST", body: JSON.stringify({ game_id: saved.state.gameId, ...state }),
  });
  /** Write through the same HTTP route used for browser checkpoint saves and deletes. */
  const checkpointAction = async (client, fields, status = 200) => {
    const response = await request("/php/active_game.php", {
      method: "POST", body: JSON.stringify({
        key: checkpoint, client_id: client.client_id, display_claim: client.display_claim, ...fields,
      }),
    });
    assert.equal(response.status, status);
    return response.json();
  };
  await checkpointAction(owner, { action: "save", state: saved }, 409);
  const firstClaim = await action("claim", owner);
  assert.equal(firstClaim.board, 2);
  assert.deepEqual(await (await snapshot(owner, firstClaim, 2, { score: 281 })).json(), { version: 1 });
  for (const sequence of [1, 2]) {
    assert.equal((await snapshot(owner, firstClaim, sequence, { score: 301 })).status, 409);
  }
  assert.equal((await snapshot(owner, firstClaim, 0, { score: 301 })).status, 400);
  const previous = await (await request(boardUrl)).json();
  assert.equal(previous.score, 281);
  assert.equal(previous._publication, undefined);
  const aggregate = await (await request(`/api/live-state?tournament=${id}`)).json();
  assert.equal(aggregate.boards[2]._publication, undefined);
  assert.equal(aggregate.boards[2].version, 1);
  const reloaded = await action("claim", owner);
  assert.notEqual(reloaded.display_claim, firstClaim.display_claim);
  const retired = { ...owner, display_claim: firstClaim.display_claim };
  const current = { ...owner, display_claim: reloaded.display_claim };
  const staleClaim = { error: "This scoring claim has been replaced" };
  assert.equal((await snapshot(owner, firstClaim, 3, { score: 301 })).status, 409);
  assert.deepEqual(await (await snapshot(owner, reloaded, 1, { score: 281 })).json(), { version: 2 });
  assert.deepEqual(await checkpointAction(current, { action: "save", state: saved }), { version: 1 });
  for (const page of [owner, retired]) {
    assert.deepEqual(await checkpointAction(page, { action: "save", retry: true, base_version: 1, state: saved }, 409), staleClaim);
    assert.deepEqual(await checkpointAction(page, { action: "delete" }, 409), staleClaim);
    assert.deepEqual(await action("heartbeat", page, 409), staleClaim);
    assert.deepEqual(await action("release", page, 409), staleClaim);
  }
  assert.deepEqual(await action("heartbeat", current), { lease: 45 });
  assert.deepEqual(await action("claim", other, 409), {
    error: "This match is being scored on One", claimed_by: owner.client_id, claim_label: "One",
  });
  assert.equal((await action("claim", { ...other, match_id: second.id, board: 2 }, 409)).error, "Board 2 is in use by another match");
  const takeover = await action("claim", { ...other, force: true }, 200, token);
  const replacement = { ...other, display_claim: takeover.display_claim };
  assert.ok(takeover.taken_over);
  assert.equal((await snapshot(owner, reloaded, 2, { score: 301 })).status, 409);
  assert.deepEqual(await (await snapshot(other, takeover, 1, { score: 281 })).json(), { version: 3 });
  assert.equal((await (await request(boardUrl)).json()).score, 281);
  await checkpointAction(owner, { action: "save", force: true, base_version: 1, state: saved }, 409);
  await checkpointAction(owner, { action: "delete" }, 409);
  assert.deepEqual(await checkpointAction(replacement, { action: "save", base_version: 1, state: saved }), { version: 2 });
  assert.deepEqual(await checkpointAction(replacement, { action: "delete" }), { deleted: true });
  assert.deepEqual(await checkpointAction(replacement, { action: "save", state: saved }), { version: 1 });
  assert.deepEqual(await action("heartbeat", replacement), { lease: 45 });
  await action("heartbeat", owner, 409);
  await action("release", replacement);
  assert.equal((await action("claim", owner)).board, 2);
  const reset = await action("reset_match", { id, match_id: first.id }, 200, token);
  assert.equal(reset.matches[0].status, "ready");
  assert.equal(db.prepare("SELECT 1 FROM active_games WHERE game_key = ?").get(checkpoint), undefined);
  const finalClaim = await action("claim", { ...owner, board: 2 });
  const completed = {
    ...owner, display_claim: finalClaim.display_claim, gameInfo: { winnerId: first.p1_id, gameType: "701" },
    players: [first.p1_id, first.p2_id].map(player => ({ id: player, playerStats: {} })),
  };
  assert.deepEqual(await action("finish_match", { ...completed, display_claim: reloaded.display_claim }, 409), staleClaim);
  await action("finish_match", { ...completed, client_id: other.client_id }, 409);
  await action("release", completed);
  assert.deepEqual(await action("finish_match", { ...completed, display_claim: reloaded.display_claim }, 409), staleClaim);
  db.exec(`CREATE TRIGGER reject_score BEFORE UPDATE OF status ON tournament_matches
    WHEN NEW.status = 'finished' BEGIN SELECT RAISE(ABORT, 'fixture rejected score'); END`);
  await action("finish_match", completed, 500);
  assert.equal(db.prepare("SELECT 1 FROM game_history WHERE tournament_id = ?").get(id), undefined);
  assert.equal(db.prepare("SELECT status FROM tournament_matches WHERE id = ?").get(first.id).status, "running");
  db.exec("DROP TRIGGER reject_score");
  assert.equal((await action("finish_match", completed)).status, "recorded");
  assert.equal(db.prepare("SELECT game_type FROM game_history WHERE tournament_id = ?").get(id).game_type, "501");
  assert.equal((await action("finish_match", completed)).status, "duplicate");
  await checkpointAction(owner, { action: "save", force: true, state: saved }, 409);
  assert.equal((await snapshot(other, takeover, 2, { finished: true, active: false })).status, 409);
  assert.deepEqual(await (await snapshot(owner, finalClaim, 1, { finished: true, active: false })).json(), { version: 4 });
  assert.equal((await (await request(boardUrl)).json()).active, false);
  const nextClaim = await action("claim", { ...other, match_id: second.id, board: 2 });
  assert.equal((await snapshot(owner, finalClaim, 2, { finished: true, active: false })).status, 409);
  assert.deepEqual(await (await snapshot(other, nextClaim, 1, { game_id: `T${id}M${second.id}`, active: true })).json(), { version: 5 });
  const legacy = await serve(t, loadConfig({ DARTSCORATOR_APP_ROOT: appRoot, DARTSCORATOR_SQLITE_MODE: "legacy" }), db);
  const legacyBoard = await legacy(boardUrl, { method: "POST", body: JSON.stringify({ active: true }) });
  assert.deepEqual(await legacyBoard.json(), { version: 6 });

  const device = { id, client_id: "phone-keypad", role: "keypad", board: 1, via: "chooser" };
  const joined = await action("board_join", device);
  await action("board_ping", device);
  await action("abort", { id }, 401, joined.token);
  await action("board_join", { ...device, board: 2 }, 403);
  /** Press a key using the registered token through the same URL used by the phone. */
  const press = (board, keypadToken, fields) => request(`/php/remote_keys.php?channel=t${id}-b${board}`, {
    method: "POST", headers: { "X-Keypad-Token": keypadToken },
    body: new URLSearchParams({ action: "press", key: "J", ...fields }),
  });
  assert.equal((await press(2, joined.token)).status, 403);
  assert.deepEqual(await (await press(1, joined.token)).json(), { ok: true, id: 1 });
  const poll = await (await request(`/php/remote_keys.php?channel=t${id}-b1&after=0`)).json();
  assert.deepEqual(poll.keys.map(({ id, key }) => ({ id, key })), [{ id: 1, key: "J" }]);
  const receipt = { press_id: "1".repeat(32) };
  assert.equal((await press(1, joined.token, { press_id: "" })).status, 400);
  const attempts = await Promise.all([press(1, joined.token, receipt), press(1, joined.token, receipt)]);
  assert.deepEqual(await Promise.all(attempts.map(response => response.json())), [{ ok: true, id: 2 }, { ok: true, id: 2 }]);
  assert.equal((await press(1, joined.token, { ...receipt, key: "K" })).status, 409);
  // A retry must remain idempotent even after the delivery queue has dropped the event.
  db.exec("UPDATE remote_key_queues SET keys = '[]'");
  assert.deepEqual(await (await press(1, joined.token, receipt)).json(), { ok: true, id: 2 });
  assert.deepEqual(await (await press(1, joined.token, { press_id: "2".repeat(32) })).json(), { ok: true, id: 3 });
  const after = await (await request(`/php/remote_keys.php?channel=t${id}-b1&after=2`)).json();
  assert.deepEqual(after.keys.map(({ id, key }) => ({ id, key })), [{ id: 3, key: "J" }]);
  await action("board_remove", { id, client_id: device.client_id, role: "keypad" }, 200, token);
  assert.equal((await press(1, joined.token, receipt)).status, 403);
  await action("board_ping", device, 403);
  // a keypad stays paired for the whole tournament; its ping tells it when the tournament is over
  await action("board_join", device);
  await action("board_ping", device);
  db.prepare("UPDATE tournaments SET status = 'finished' WHERE id = ?").run(id);
  await action("board_ping", device, 409);
});

test("tournament detail honors version polls and returns only public fields", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrateDatabase(db);
  db.exec(`
    INSERT INTO tournaments (id, name, format, admin_pin_hash, pin_failures, settings, version)
      VALUES (3, 'Fixture draw', 'single_elim', 'private-fixture-hash', 2, '{"match_settings":{}}', 7);
    INSERT INTO tournament_matches (id, tournament_id, stage, round, slot, settings, claim_expires)
      VALUES (4, 3, 'W', 1, 1, '{}', '2000-01-01 00:00:00');
  `);
  const request = await serve(t, undefined, db);
  const endpoint = "/php/tournament.php?action=get";
  for (const suffix of ["", "&id=999&since=7"]) {
    const missing = await request(endpoint + suffix);
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { error: "Tournament not found" });
  }
  const poll = await request(endpoint + "&id=03&since=7");
  assert.equal(poll.status, 200);
  assert.equal(poll.headers.get("cache-control"), "no-store");
  assert.deepEqual(await poll.json(), { unchanged: true, version: 7 });

  db.exec("UPDATE tournaments SET version = 8 WHERE id = 3");
  const detail = await request(endpoint + "&id=3&since=7");
  assert.equal(detail.status, 200);
  const body = await detail.json();
  assert.equal(body.tournament.version, 8);
  assert.equal(Object.hasOwn(body.tournament, "admin_pin_hash"), false);
  assert.equal(Object.hasOwn(body.tournament, "pin_failures"), false);
  assert.deepEqual(body.tournament.settings, { match_settings: [] });
  assert.deepEqual(body.tournament.progress, { done: 0, total: 1 });
  assert.deepEqual(body.averages, []);
  assert.deepEqual(body.rounds, [{ round: 1, name: "Final", stage: "W" }]);
  assert.equal(Object.hasOwn(body.matches[0], "claim_expires"), false);
  assert.equal(body.matches[0].claim_active, false);
  assert.deepEqual(body.matches[0].settings, []);
});

test("tournament match reads use saved round rules and retain one-based player slots", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrateDatabase(db);
  db.exec(`
    INSERT INTO players (id, name, email, allTimeAverage, allTimeCheckoutQuote, is_guest)
      VALUES (7, 'Fixture guest', '', 3825, NULL, 1);
    INSERT INTO tournaments (id, name, format, admin_pin_hash, settings)
      VALUES (1, 'Old rules', 'single_elim', 'private',
              '{"match_settings":{"default":{"gameType":"501"},"rounds":{"2":{"gameType":"301"}}}}');
    INSERT INTO tournament_matches (id, tournament_id, stage, round, slot, p2_id, settings)
      VALUES (8, 1, 'W', 1, 1, NULL, '{}'), (9, 1, 'W', 2, 1, 7, '{"gameType":"701"}');
  `);
  const request = await serve(t, undefined, db);
  const path = "/php/tournament.php?action=match";
  for (const [ids, error] of [["&id=99&match_id=9", "Tournament not found"], ["&id=1&match_id=99", "Match not found"]]) {
    const response = await request(path + ids);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error });
  }
  const response = await request(path + "&id=1&match_id=9");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const result = await response.json();
  assert.deepEqual(result.tournament, {
    id: 1, name: "Old rules", status: "setup", format: "single_elim", boards: 1, keypad_pairing: "both",
  });
  assert.equal(result.round_name, "Final");
  assert.equal(result.match.status, "pending");
  assert.deepEqual(result.settings, { gameType: "301" });
  assert.deepEqual(result.match.settings, { gameType: "701" });
  assert.deepEqual(result.players.map(({ position, id, allTimeAverage, allTimeCheckoutQuote, is_guest }) =>
    [position, id, allTimeAverage, allTimeCheckoutQuote, is_guest]), [[2, 7, "38.25", null, 1]]);
  assert.equal(result.game_id, "T1M9");
  assert.equal(result.lease, 45);
  assert.deepEqual((await (await request(path + "&id=1&match_id=8")).json()).settings, { gameType: "501" });
});

test("tournament match rules share the right overrides across grouped and double-elimination stages", () => {
  for (const [format, stage, round, key] of [
    ["double_elim", "L", 3, "L3"], ["double_elim", "F", 2, "F1"],
    ["groups_ko", "G2", 3, "G"], ["groups_ko", "3", 2, "W2"], ["swiss", "S", 4, "S4"],
  ]) {
    const stored = decodeSettings(JSON.stringify({
      format, match_settings: { default: { gameType: "501" }, rounds: { [key]: { gameType: "701" } } },
    }));
    assert.deepEqual(settingsForMatch(stored, { stage, round }), { gameType: "701" });
  }
});

test("board presence keeps offline keypads, expires leases, and applies inclusive time limits", async (t) => {
  t.mock.method(Date, "now", () => Date.parse("2025-01-15T20:30:00Z"));
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrateDatabase(db);
  db.exec(`
    INSERT INTO tournaments (id, name, format, status, boards, admin_pin_hash, settings)
      VALUES (1, 'Fixture boards', 'single_elim', 'running', 3, '', '{}');
    INSERT INTO tournament_matches (id, tournament_id, stage, round, slot, board, status, settings, claim_label, claim_expires)
      VALUES (10, 1, 'W', 1, 1, 1, 'running', '{}', 'Active claim', '2025-01-15 20:30:01'),
             (11, 1, 'W', 1, 2, 2, 'running', '{}', 'Expired claim', '2025-01-15 20:30:00');
    INSERT INTO tournament_board_clients (tournament_id, board_no, role, client_id, label, last_seen)
      VALUES (1, 1, 'scorer', 'scorer-01', 'Equal limit', '2025-01-15 20:29:35'),
             (1, 1, 'scorer', 'scorer-02', 'Álpha', '2025-01-15 20:29:34'),
             (1, 1, 'scorer', 'scorer-03', NULL, '2025-01-15 20:20:00'),
             (1, 1, 'scorer', 'scorer-04', 'Forgotten', '2025-01-15 20:19:59'),
             (1, 2, 'keypad', 'keypad-01', 'Offline keypad', '2025-01-15 20:19:59'),
             (1, 4, 'keypad', 'keypad-02', 'Invalid board', '2025-01-15 20:30:00');
  `);
  const request = await serve(t, undefined, db);
  const path = "/php/tournament.php?action=boards&id=";
  const missing = await request(path + "99");
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: "Tournament not found" });
  const response = await request(path + "1");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { boards: [
    { board: 1, match_id: 10, scorer: "Active claim", keypads: [], scorers: [
      { client_id: "scorer-03", label: null, online: false, seen_ago: 600 },
      { client_id: "scorer-02", label: "Álpha", online: false, seen_ago: 26 },
      { client_id: "scorer-01", label: "Equal limit", online: true, seen_ago: 25 },
    ] },
    { board: 2, match_id: 11, scorer: null, scorers: [], keypads: [
      { client_id: "keypad-01", label: "Offline keypad", online: false, seen_ago: 601 },
    ] },
    { board: 3, match_id: null, scorer: null, scorers: [], keypads: [] },
  ] });
});

test("tournament statistics separate match outcomes from scored games and exclude short games from records", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrateDatabase(db);
  db.exec(`
    INSERT INTO players (id, name, email, is_guest)
      VALUES (1, 'Alpha', '', 0), (2, 'Guest', '', 1), (3, 'Outside the draw', '', 0);
    INSERT INTO tournaments (id, name, format, status, admin_pin_hash, settings)
      VALUES (1, 'Stats fixture', 'round_robin', 'running', 'private', '{}'),
             (2, 'Empty fixture', 'single_elim', 'setup', 'private', '{}');
    INSERT INTO tournament_players (tournament_id, player_id, seed) VALUES (1, 1, 1), (1, 2, 3);
    INSERT INTO tournament_matches (id, tournament_id, stage, round, slot, p1_id, p2_id, status, settings, winner_id, p1_legs, p2_legs)
      VALUES (11, 1, 'RR', 1, 1, 1, 2, 'finished', '{}', 2, 1, 2),
             (12, 1, 'RR', 2, 1, 1, 2, 'finished', '{}', 2, NULL, NULL),
             (13, 1, 'RR', 3, 1, 1, NULL, 'bye', '{}', 1, NULL, NULL),
             (14, 1, 'RR', 4, 1, 2, NULL, 'pending', '{}', NULL, NULL, NULL);
  `);
  const record = resultRecorder(db);
  const game = {
    gameType: "501", gameFormat: "First to", checkinRule: "Straight", checkoutRule: "Double", numSets: 1, numLegs: 2,
    gameEndDateTime: "2025-01-15T20:31:00Z",
  };
  record({ ...game, gameId: "short", winnerId: 1 }, [{ id: 1, playerStats: {
    currentGameThrows: 8, currentTotalGamePoints: 220, currentGameAverage: 82.5, currentHighestTotal: 180,
    currentNumberOf180s: 1, currentCheckoutOpportunities: 2, currentSuccessfulCheckouts: 1,
  } }], { id: 1, matchId: null });
  record({ ...game, gameId: "complete", winnerId: 2 }, [{ id: 2, playerStats: {
    currentGameThrows: 9, currentTotalGamePoints: 180, currentGameAverage: 60.05, currentHighestTotal: 120,
    currentCheckoutOpportunities: 3, currentSuccessfulCheckouts: 2,
  } }], { id: 1, matchId: 11 });
  record({ ...game, gameId: "unseeded", winnerId: 3 }, [{ id: 3, playerStats: {} }], { id: 1, matchId: 11 });

  const request = await serve(t, undefined, db);
  const endpoint = "/php/tournament.php?action=stats&id=";
  const missing = await request(endpoint + "99");
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: "Tournament not found" });
  const response = await request(endpoint + "1");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const stats = await response.json();
  assert.equal(Object.hasOwn(stats.tournament, "admin_pin_hash"), false);
  assert.equal(stats.games_recorded, 3);
  assert.deepEqual(stats.players.map(p =>
    [p.id, p.matches, p.wins, p.games, p.average, p.best_avg, p.fastest_win, p.co_rate]),
  [[2, 2, 2, 1, 60, 60.05, 9, 66.7], [1, 2, 0, 1, 82.5, null, null, 50]]);
  assert.deepEqual(stats.path[2].map(step => [step.match_id, step.result, step.score, step.opponent]),
    [[11, "W", "2-1", "Alpha"], [12, "W", "", "Alpha"], [14, "-", "", null]]);
  assert.deepEqual(stats.path[1].map(step => step.match_id), [11, 12]);
  assert.deepEqual(stats.match_stats, {
    0: [{ player_id: 1, average: 82.5, darts: 8, highest: 180, n180: 1 }],
    11: [{ player_id: 2, average: 60.05, darts: 9, highest: 120, n180: 0 }],
  });
  assert.deepEqual(stats.highlights.map(row => [row.title, row.player_id]), [
    ["Best average", 2], ["Highest round", 2], ["Most 180s", 1], ["Fastest win", 2], ["Biggest upset", 2], ["Best checkout rate", 2],
  ]);
  assert.equal(stats.highlights[0].text, "Guest averaged 60.1 in a game (Round 1)");
  const empty = await (await request(endpoint + "2")).json();
  assert.deepEqual({ ...empty, tournament: empty.tournament.name }, {
    tournament: "Empty fixture", players: [], highlights: [], match_stats: {}, path: {}, games_recorded: 0,
  });
});

test("hall of fame orders completed cups and counts only ranked regular players in the all-time table", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  migrateDatabase(db);
  const request = await serve(t, undefined, db);
  const endpoint = "/php/tournament.php?action=hall";
  assert.deepEqual(await (await request(endpoint)).json(), { tournaments: [], players: [] });
  db.exec(`
    INSERT INTO players (id, name, email, is_guest)
      VALUES (1, 'Alpha', '', 0), (2, 'Guest', '', 1), (3, 'Bravo', '', 0), (4, 'Unranked', '', 0);
    INSERT INTO tournaments (id, name, format, status, admin_pin_hash, settings, finished_at)
      VALUES (1, 'First cup', 'single_elim', 'finished', '', '{}', '2025-01-15 20:30:00'),
             (2, 'Second cup', 'round_robin', 'finished', '', '{}', '2025-01-15 20:30:00'),
             (3, 'Stopped cup', 'single_elim', 'aborted', '', '{}', '2025-02-15 20:30:00');
    INSERT INTO tournament_players (tournament_id, player_id, seed, final_rank)
      VALUES (1, 1, 1, 2), (1, 2, 2, 1), (1, 3, 3, 3), (1, 4, 4, NULL),
             (2, 1, 1, 1), (2, 2, 3, 3), (2, 3, 2, 3), (3, 3, 1, 1);
  `);
  const response = await request(endpoint);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const hall = await response.json();
  assert.deepEqual(hall.tournaments.map(cup => [cup.id, cup.players, cup.podium.map(place => [place.id, place.rank])]),
    [[2, 3, [[1, 1], [3, 3], [2, 3]]], [1, 4, [[2, 1], [1, 2], [3, 3]]]]);
  assert.deepEqual(hall.players, [
    { id: 1, name: "Alpha", played: 2, titles: 1, finals: 2, podiums: 2, best_rank: 1 },
    { id: 3, name: "Bravo", played: 2, titles: 0, finals: 0, podiums: 2, best_rank: 3 },
  ]);
});
