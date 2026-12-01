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

const assert = require("node:assert/strict");
const { once } = require("node:events");
const { mkdtemp, rm, stat, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { loadConfig } = require("../../dist/core/src/configuration/core-config.js");
const { createApp } = require("../../dist/core/src/server/app.js");
const { suggestCheckout } = require("../../dist/core/src/games/x01/checkout.js");
const { smtpSettings } = require("../../dist/core/src/services/mail-settings.js");
const { playerNamePreviews } = require("../../dist/core/src/services/player-name-previews.js");

async function serve(t, config = loadConfig({})) {
  const server = createApp(config).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  return (path, options) => fetch(`http://127.0.0.1:${server.address().port}${path}`, options);
}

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
  for (const path of ["/", "/.env", "/api/HEALTH", "/api/health/", "/php/finishGame.php"]) {
    const missing = await request(path);
    assert.equal(missing.status, 404, path);
    assert.deepEqual(await missing.json(), { error: "Not found" });
  }
});
