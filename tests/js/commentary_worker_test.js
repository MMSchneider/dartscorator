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

/** Verify commentary queue behavior using an isolated speech adapter and cache. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");

/** Exercise job priority, voice separation, retries, expiry and restart persistence. */
async function run() {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "dartscorator-worker-"));
  const provider = path.join(workspace, "fixture-tts.cjs");
  const fixtureVoices = [
    { id: "en_US-ryan-high", language: "en", provider: "piper", model: "piper-en", revision: "fixture", available: true },
    { id: "de_DE-thorsten-high", language: "de", provider: "piper", model: "piper-de", revision: "fixture", available: true },
    { id: "af_heart", language: "en", provider: "kokoro", model: "kokoro-en", revision: "fixture", available: true },
  ];
  const wav = path.resolve(__dirname, "../../audio/packs/classic/scores/60.wav");
  await fs.writeFile(provider, [
    'const fs = require("node:fs");',
    "if (process.argv.includes('--voices')) return console.log(" + JSON.stringify(JSON.stringify(fixtureVoices)) + ");",
    "const { text } = JSON.parse(fs.readFileSync(0));",
    "if (text === 'Fail generation') { console.error('Fixture failure'); process.exit(1); }",
    "setTimeout(() => process.stdout.write(fs.readFileSync(" + JSON.stringify(wav) + ")), /^(Slow|Queue|Expire)/.test(text) ? 550 : 0);",
  ].join("\n"));
  await fs.mkdir(path.join(workspace, "commentary"));
  process.env.DARTS_COMMENTARY_DATA = workspace;
  process.env.DARTS_COMMENTARY_TTS_ENTRY = provider;
  const modulePath = require.resolve("../../commentary/server.js");
  let service = require(modulePath).server;
  try {
    async function start() {
      service.listen(0, "127.0.0.1");
      await once(service, "listening");
    }
    function get(pathname, data, method = "POST") {
      const options = data === undefined ? {} : { method, body: JSON.stringify(data),
        headers: { "Content-Type": "application/json" } };
      return fetch("http://127.0.0.1:" + service.address().port + "/" + pathname, options);
    }
    async function json(pathname, data, method) {
      const result = await get(pathname, data, method);
      return [result.status, await result.json()];
    }
    async function complete(job) {
      for (let i = 0; i < 70 && ["waiting", "generating"].includes(job.state); i++) {
        await delay(60);
        [, job] = await json("jobs/" + job.id);
      }
      return job;
    }
    const preview = (text, voice, language) => json("jobs", { kind: "preview", text, voice, language });

    await start();
    const [, defaults] = await json("config");
    assert.equal(defaults.library.rules.length, 83);
    const [saved, config] = await json("config", {
      revision: defaults.revision, settings: { ...defaults.settings, enabled: true, pending: 2 },
    }, "PUT");
    assert.equal(saved, 200);
    assert.equal(config.customLibrary, false);
    const submit = (text, priority, lifetime = 15000) => json("jobs", {
      kind: "runtime", match: "fixture", text, priority, expiresAt: Date.now() + lifetime, revision: config.revision,
    });
    const [[started, blocker], [shared, duplicate]] = await Promise.all([preview("Slow duplicate"), preview("Slow duplicate")]);
    assert.equal(started, 202);
    assert.equal(shared, 202);
    assert.equal(duplicate.id, blocker.id);
    const [, low] = await submit("Queue low", 10);
    const [, normal] = await submit("Queue normal", 50);
    const [rejected] = await submit("Queue too low", 5);
    assert.equal(rejected, 429);
    const [accepted, high] = await submit("Queue high", 90);
    assert.equal(accepted, 202);
    assert.equal((await complete(low)).state, "cancelled");
    const completed = await complete(blocker);
    assert.equal(completed.state, "completed");
    assert.equal((await json("jobs/" + high.id))[1].state, "generating");
    assert.equal((await json("jobs/" + normal.id))[1].state, "waiting");
    const [, activeStatus] = await json("status");
    assert.equal(activeStatus.jobs.find((job) => job.id === blocker.id).url, completed.url);
    assert.equal(activeStatus.jobs.find((job) => job.id === high.id).url, undefined);
    assert.equal((await complete(normal)).state, "completed");

    const [, stale] = await submit("Expire result while generating", 100, 200);
    assert.equal((await complete(stale)).state, "expired");
    const [, cached] = await preview("Expire result while generating");
    assert.equal(cached.cached, true);
    const response = await get(cached.url.replace("commentary-api/", ""));
    assert.equal(response.status, 200);
    assert.equal(Buffer.from(await response.arrayBuffer()).toString("ascii", 0, 4), "RIFF");

    const [, direct] = await json("cached", { texts: ["Absent variant", "Expire result while generating"],
      voice: "en_US-ryan-high", language: "en", revision: config.revision });
    assert.equal(direct.url, cached.url);
    const [, otherLanguage] = await preview("Expire result while generating", "de_DE-thorsten-high", "de");
    const [, otherProvider] = await preview("Expire result while generating", "af_heart", "en");
    assert.notEqual((await complete(otherLanguage)).url, cached.url);
    const otherAudio = await complete(otherProvider);
    assert.notEqual(otherAudio.url, cached.url);

    const [, failed] = await preview("Fail generation");
    assert.equal((await complete(failed)).state, "failed");
    const [, retried] = await json("queue", { operation: "retry", job: failed.id });
    assert.notEqual(retried.id, failed.id);
    assert.equal((await complete(retried)).state, "failed");
    assert.equal((await json("clear", { scope: "voice", voice: "af_heart" }))[0], 200);
    const [, clearedStatus] = await json("status");
    assert.equal(clearedStatus.jobs.find((job) => job.id === otherProvider.id).url, undefined);
    assert.equal(clearedStatus.jobs.find((job) => job.id === blocker.id).url, completed.url);
    await new Promise((resolve) => service.close(resolve));
    delete require.cache[modulePath];
    service = require(modulePath).server;
    await start();
    assert.equal((await preview("Expire result while generating"))[1].url, cached.url);
    assert.equal((await json("config"))[1].settings.enabled, true);
  } finally {
    await new Promise((resolve) => service.close(resolve));
    await fs.rm(workspace, { recursive: true, force: true });
  }
}

if (process.platform === "win32") {
  console.log("Run the commentary worker fixture in the Linux Docker image.");
} else {
  run().then(() => console.log("Commentary worker queue, failures, voice isolation and persistence passed")).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
