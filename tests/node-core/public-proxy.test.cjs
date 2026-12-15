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

// Covers the same-origin proxy routes of the optional local services, including the two standalone Vision pages.
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { createServer, get } = require("node:http");
const test = require("node:test");
const express = require("express");
const { publicHttpProxy, publicUpstreams } = require("../../dist/core/src/server/public-proxy.js");

/** Fetch a path without following redirects. */
function request(port, path) {
  return new Promise((resolve, reject) => {
    get({ port, path }, response => {
      let body = "";
      response.on("data", chunk => { body += chunk; });
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body }));
    }).on("error", reject);
  });
}

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

test("Vision 2 and 3 use independent prefixes and are only reachable when configured", async t => {
  const seen = [];
  const service = createServer((req, res) => {
    seen.push(req.url);
    res.setHeader("content-type", "text/plain");
    res.end("worker:" + req.url);
  });
  const servicePort = await listen(service);
  const upstream = new URL(`http://127.0.0.1:${servicePort}`);
  const build = async (vision2, vision3) => {
    const app = express();
    app.use(publicHttpProxy({ vision: upstream, commentary: upstream, vision2, vision3 }));
    app.use((_request, response) => response.status(404).end("app"));
    const server = createServer(app);
    return [server, await listen(server)];
  };
  const [enabled, enabledPort] = await build(upstream);
  const [disabled, disabledPort] = await build(undefined);
  t.after(() => { service.close(); enabled.close(); disabled.close(); });

  const [third, thirdPort] = await build(undefined, upstream);
  t.after(() => third.close());
  assert.equal((await request(thirdPort, "/vision3?x=1")).headers.location, "/vision3/?x=1");
  assert.equal((await request(thirdPort, "/vision3/api/vision")).body, "worker:/api/vision");
  assert.equal((await request(thirdPort, "/vision2/")).body, "app");
  assert.equal((await request(enabledPort, "/vision3/")).body, "app");
  const page = await request(enabledPort, "/vision2/?back=http%3A%2F%2Fa");
  assert.equal(page.body, "worker:/?back=http%3A%2F%2Fa");
  assert.equal((await request(enabledPort, "/vision2/api/throws?after=3")).body, "worker:/api/throws?after=3");
  const redirect = await request(enabledPort, "/vision2?x=1");
  assert.equal(redirect.status, 308);
  assert.equal(redirect.headers.location, "/vision2/?x=1");
  // The old Vision API keeps its /api/ mapping, and nothing is forwarded when Vision 2 is not configured.
  assert.equal((await request(enabledPort, "/vision-api/health")).body, "worker:/api/health");
  assert.equal((await request(disabledPort, "/vision2/api/health")).body, "app");
  assert.equal((await request(disabledPort, "/vision2")).body, "app");
});

test("each Vision endpoint comes from the installer's environment", () => {
  assert.equal(publicUpstreams({}).vision3, undefined);
  assert.equal(publicUpstreams({ DARTS_VISION3_ENDPOINT: "127.0.0.1:18088" }).vision3.port, "18088");
  assert.throws(() => publicUpstreams({ DARTS_VISION3_ENDPOINT: "http://evil/path" }));
  assert.equal(publicUpstreams({}).vision2, undefined);
  assert.equal(publicUpstreams({ DARTS_VISION2_ENDPOINT: "127.0.0.1:18087" }).vision2.host, "127.0.0.1:18087");
  assert.throws(() => publicUpstreams({ DARTS_VISION2_ENDPOINT: "http://evil/path" }));
});
