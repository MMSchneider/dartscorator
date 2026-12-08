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

// Covers the native self-updater: GitHub comparison, install hand-off, exit-code finalization and its HTTP routes.
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { mkdir, mkdtemp, readFile, rm, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const test = require("node:test");
const express = require("express");
const { loadConfig } = require("../../dist/core/src/configuration/core-config.js");
const { updateRoutes } = require("../../dist/core/src/api/updates.js");
const { GitHubSource, validBranchName } = require("../../dist/core/src/updates/github-source.js");
const { NativeUpdater, readBuildInfo } = require("../../dist/core/src/updates/native-updater.js");

const sha = character => character.repeat(40);
const installed = sha("1");
const mainHead = sha("3");
const previewHead = sha("4");

const commitBody = (id, subject, date) => ({ sha: id, commit: { message: `${subject}\n\nDetails`, committer: { date } } });

// Minimal GitHub: main is two commits ahead of the installed commit, a preview branch exists.
function fakeGitHub(overrides = {}) {
  const requests = [];
  const fetcher = async url => {
    requests.push(url);
    const { pathname, search } = new URL(url);
    const json = body => new Response(JSON.stringify(body), { status: 200 });
    if (overrides.status) return new Response("{}", { status: overrides.status, headers: overrides.headers });
    if (pathname.endsWith("/branches")) {
      return json([{ name: "feature/preview", commit: { sha: previewHead } }, { name: "main", commit: { sha: overrides.mainHead ?? mainHead } }]);
    }
    if (pathname.includes("/compare/")) {
      return json({
        ahead_by: 2, behind_by: 0,
        commits: [commitBody(sha("2"), "First change", "2026-12-02T08:00:00Z"), commitBody(mainHead, "Second change", "2026-12-03T08:00:00Z")],
      });
    }
    if (pathname.includes("/commits/")) return json(commitBody(installed, "Installed change", "2026-12-01T08:00:00Z"));
    if (pathname.includes("/tar.gz/")) return new Response("archive", { status: 200 });
    return new Response("{}", { status: 404 });
  };
  return { fetcher, requests };
}

async function prepare(t, { build, github = fakeGitHub(), launchError } = {}) {
  const root = await mkdtemp(join(tmpdir(), "dartscorator-updater-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const appRoot = join(root, "app");
  const updateDirectory = join(root, "data", "update");
  await mkdir(appRoot, { recursive: true });
  await writeFile(join(appRoot, "VERSION"), "2.0.2\n");
  if (build !== undefined) await writeFile(join(appRoot, "BUILD_INFO.json"), JSON.stringify(build));
  const launches = [];
  const updater = new NativeUpdater({
    installRoot: join(root, "install"), appRoot, updateDirectory, platform: "linux",
    source: new GitHubSource("owner/repo", github.fetcher),
    retryDelayMs: 0,
    extract: async (_archive, destination) => {
      await mkdir(join(destination, "scripts", "linux"), { recursive: true });
      await writeFile(join(destination, "scripts", "linux", "native.sh"), "");
      await writeFile(join(destination, "scripts", "linux", "native-update-run.sh"), "");
    },
    launch: async job => {
      if (launchError) throw new Error(launchError);
      launches.push(job);
    },
  });
  const status = async () => Object.fromEntries((await readFile(join(updateDirectory, "status.txt"), "utf8")).split("\n")
    .filter(line => line.includes("=")).map(line => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
  return { root, updateDirectory, updater, launches, status, github };
}

test("branch names reject anything unsafe for URLs, Git and shells", () => {
  for (const name of ["main", "feature/nodejs-sqlite-migration", "release-2.0"]) assert.equal(validBranchName(name), true, name);
  for (const name of ["", "-x", "a..b", "a//b", "a/", "x.lock", "a b", "a;b", "$(x)", "a".repeat(101)]) assert.equal(validBranchName(name), false, name);
});

test("build information ignores malformed files", async t => {
  const { root } = await prepare(t, { build: { commit: "not-a-commit", branch: "a b" } });
  assert.deepEqual(await readBuildInfo(join(root, "app")), { commit: null, branch: null });
  assert.deepEqual(await readBuildInfo(join(root, "missing")), { commit: null, branch: null });
});

test("check reports new commits on the installed branch and lists other branches", async t => {
  const { updater, status } = await prepare(t, { build: { commit: installed, branch: "main" } });
  await updater.begin("check");
  await updater.idle();
  const result = await status();
  assert.equal(result.state, "idle");
  assert.equal(result.source, "github");
  assert.equal(result.branch, "main");
  assert.equal(result.behind, "2");
  assert.equal(result.remote, `${mainHead.slice(0, 7)} 2026-12-03 Second change`);
  assert.match(result.current, /^1111111 2026-12-01 Installed change$/);
  assert.match(await readFile(join(updater.options.updateDirectory, "status.txt"), "utf8"),
    /commit=3333333 2026-12-03 Second change\ncommit=2222222 2026-12-02 First change/);
  assert.match(await readFile(join(updater.options.updateDirectory, "status.txt"), "utf8"), /channel=main\|.*\nchannel=feature\/preview\|/);
});

test("check without a recorded commit still offers branches", async t => {
  const { updater, status } = await prepare(t);
  await updater.begin("check");
  await updater.idle();
  const result = await status();
  assert.equal(result.state, "idle");
  assert.equal(result.branch, "detached");
  assert.equal(result.current, "unknown");
  assert.match(result.message, /unknown/);
});

test("check reports a GitHub rate limit in plain words", async t => {
  const { updater, status } = await prepare(t, {
    build: { commit: installed, branch: "main" },
    github: fakeGitHub({ status: 403, headers: { "x-ratelimit-remaining": "0" } }),
  });
  await updater.begin("check");
  await updater.idle();
  const result = await status();
  assert.equal(result.state, "error");
  assert.match(result.message, /temporarily limits requests/);
});

test("install downloads the branch head and hands it to the installer with its commit and branch", async t => {
  const { updater, status, launches } = await prepare(t, { build: { commit: installed, branch: "main" } });
  await updater.begin("install-branch:feature/preview");
  await updater.idle();
  assert.equal(launches.length, 1);
  assert.equal(launches[0].commit, previewHead);
  assert.equal(launches[0].branch, "feature/preview");
  assert.equal(launches[0].installRoot, updater.options.installRoot);
  assert.equal((await status()).state, "updating");
  assert.match((await status()).message, /feature\/preview \(4444444\)/);
});

test("a finished installer turns into a fresh check or an error", async t => {
  const { updater, status, updateDirectory } = await prepare(t, { build: { commit: installed, branch: "main" } });
  await updater.begin("install");
  await updater.idle();
  await writeFile(join(updateDirectory, "update.exit"), "0\n");
  await updater.finalize();
  await updater.idle();
  const success = await status();
  assert.equal(success.state, "idle");
  assert.match(success.message, /Update installed/);

  await updater.begin("install");
  await updater.idle();
  await writeFile(join(updateDirectory, "update.exit"), "1\n");
  await updater.finalize();
  assert.equal((await status()).state, "error");
});

test("an installed update is reported as done even if GitHub is unreachable afterwards", async t => {
  let attempts = 0;
  const offline = { requests: [], fetcher: async () => {
    attempts++;
    throw new TypeError("fetch failed", { cause: { code: "ENETUNREACH" } });
  } };
  const { updater, status, updateDirectory } = await prepare(t, { build: { commit: installed, branch: "main" }, github: offline });
  await mkdir(updateDirectory, { recursive: true });
  await writeFile(join(updateDirectory, "update.exit"), "0\n");
  await updater.finalize();
  await updater.idle();
  const result = await status();
  assert.equal(attempts, 4);
  assert.equal(result.state, "idle");
  assert.equal(result.branch, "main");
  assert.equal(result.current, "1111111");
  assert.match(result.message, /Update installed.*fetch failed \(ENETUNREACH\)/);
});

test("install refuses an up-to-date branch and a source without a native installer", async t => {
  const current = await prepare(t, { build: { commit: mainHead, branch: "main" } });
  await current.updater.begin("install");
  await current.updater.idle();
  assert.match((await current.status()).message, /already up to date/);

  const outdated = await prepare(t, { build: { commit: installed, branch: "main" } });
  const bare = new NativeUpdater({ ...outdated.updater.options, extract: async () => {}, launch: async () => assert.fail("launched") });
  await bare.begin("install");
  await bare.idle();
  assert.match((await outdated.status()).message, /no native installer/);
});

test("the update routes validate branch names and drive the native updater", async t => {
  const { updater, status, root } = await prepare(t, { build: { commit: installed, branch: "main" } });
  const config = { ...loadConfig({}), dataDirectory: join(root, "data") };
  const app = express();
  app.use(updateRoutes(config, updater));
  app.use((error, _request, response, _next) => response.status(error.status ?? 500).json({ error: error.message }));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}/api/update`;
  const post = (fields) => fetch(base, { method: "POST", body: new URLSearchParams(fields) });

  assert.equal((await post({ action: "install-branch", branch: "x;rm -rf /" })).status, 400);
  assert.equal((await post({ action: "install-release", release: "v1.0.0" })).status, 400);
  assert.equal((await post({ action: "install" })).status, 409);

  assert.equal((await post({ action: "check" })).status, 200);
  await updater.idle();
  const state = await (await fetch(`${base}?action=status`)).json();
  assert.equal(state.available, true);
  assert.equal(state.behind, 2);
  assert.equal((await status()).state, "idle");

  assert.equal((await post({ action: "install" })).status, 200);
  await updater.idle();
  assert.equal((await (await fetch(`${base}?action=status`)).json()).state, "updating");
  assert.equal((await post({ action: "check" })).status, 409);
});
