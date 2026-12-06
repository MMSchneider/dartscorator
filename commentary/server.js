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

/** Serve the commentary library and queue audio synthesis and cached WAV delivery. */
"use strict";

const http = require("node:http");
const fs = require("node:fs/promises");
const { createReadStream, readFileSync } = require("node:fs");
const { createHash, randomUUID } = require("node:crypto");
const { spawn } = require("node:child_process");
const path = require("node:path");
const os = require("node:os");
const rules = require("../js/commentaryRules.js");

const root = path.resolve(__dirname, "..");
const stateRoot = process.env.DARTS_COMMENTARY_DATA || path.join(root, "data");
const cache = path.join(stateRoot, "commentary");
const settingsFile = path.join(stateRoot, "commentary_settings.json");
const readJson = (file) => JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const original = readJson(path.join(root, "dartscorator_commentary_rules.json"));
const german = readJson(path.join(__dirname, "german.json"));
const anonymousEnglish = {
  comeback: ["What a comeback!", "That was a spectacular recovery."],
  match_winner: ["And that is the match. Congratulations to our winner!", "The match is over. What a finish!"],
};

function localize(library) {
  return {
    ...library,
    rules: library.rules.map((rule) => {
      if (!Array.isArray(rule.announcements)) return rule;
      const supplied = original.rules.find((item) => item.id === rule.id);
      const stockText = supplied && JSON.stringify(supplied.announcements) === JSON.stringify(rule.announcements);
      return {
        ...rule,
        announcements: {
          en: { named: rule.announcements.filter((line) => /\{(?:player|opponent)\}/.test(line)),
            anonymous: [...rule.announcements.filter((line) => !/\{(?:player|opponent)\}/.test(line)),
              ...(stockText ? anonymousEnglish[rule.id] ?? [] : [])] },
          ...(stockText && german[rule.id] ? { de: { anonymous: german[rule.id] } } : {}),
        },
      };
    }),
  };
}
const stock = rules.validate(localize(original));
const defaults = Object.freeze({
  enabled: false, humour: 1, frequency: "balanced", minimumSeconds: 25, perMinute: 3,
  volume: 75, names: false, negative: false, idle: false, comparisons: true, optOut: [],
  language: "en", voice: "en_US-ryan-high", fallbackVoice: "", strategy: "automatic", remote: "follow",
  categories: [], disabledRules: [], personalised: false, predictive: false, preparationLimit: 6, deferWhenBusy: false, workers: 1, pending: 6, ready: 3, cacheMiB: 128, dynamicLimit: 24, debug: false,
});
const intFields = {
  humour: [0, 4], minimumSeconds: [5, 300], perMinute: [1, 12], volume: [0, 100],
  preparationLimit: [1, 24], workers: [1, 2], pending: [1, 16], ready: [1, 6], cacheMiB: [16, 512], dynamicLimit: [1, 80],
};
const selections = {
  frequency: ["rare", "occasional", "balanced", "frequent", "very_frequent"],
  strategy: ["automatic", "realtime", "cached"],
  remote: ["follow", "local", "display", "both"],
};
const jobs = new Map();
const keyJobs = new Map();
let recentMatches = new Map();
let active = 0;
let stopping = false;
let preparationPaused = false;
let preparing = 0;
let loadRetry;
let catalog = [];
let catalogLoaded = 0;
let catalogRequest;
let configWrites = Promise.resolve();
let memo;
const samples = [];
const stats = { hits: 0, misses: 0, failed: 0, completed: 0 };

function cleanSettings(input = {}) {
  const settings = { ...defaults };
  for (const [key, fallback] of Object.entries(defaults)) {
    const value = input?.[key];
    if (typeof fallback === "boolean" && typeof value === "boolean") settings[key] = value;
    if (intFields[key] && Number.isInteger(value)) settings[key] = Math.max(intFields[key][0], Math.min(intFields[key][1], value));
    if (selections[key]?.includes(value)) settings[key] = value;
    if (Array.isArray(fallback) && Array.isArray(value)) settings[key] = [...new Set(value.filter((v) => typeof v === "string" && v.length < 80))].slice(0, 250);
  }
  if (typeof input?.language === "string" && /^[a-z]{2,3}(?:-[A-Z]{2})?$/.test(input.language)) settings.language = input.language;
  if (typeof input?.voice === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(input.voice)) settings.voice = input.voice;
  if (typeof input?.fallbackVoice === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(input.fallbackVoice)) settings.fallbackVoice = input.fallbackVoice;
  if (settings.fallbackVoice === settings.voice) settings.fallbackVoice = "";
  if (settings.language === "de" && settings.voice === defaults.voice && !input?.voice) settings.voice = "de_DE-thorsten-high";
  return settings;
}

function digest(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function cacheKey(text, language, voice) {
  return digest([text, language, voice.provider, voice.model, voice.revision, voice.id, "pcm-wav-v1"]);
}

async function getConfig() {
  const stat = await fs.stat(settingsFile).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  const signature = stat ? [stat.ino, stat.mtimeMs, stat.size].join(":") : "";
  if (memo?.signature === signature) return memo.value;
  let saved = {};
  try {
    saved = JSON.parse(await fs.readFile(settingsFile, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw new Error("The saved commentary settings could not be read.");
  }
  const settings = cleanSettings(saved.settings);
  const library = saved.library ? rules.validate(saved.library) : stock;
  const value = { settings, library, customLibrary: Boolean(saved.library), revision: digest([settings, library, Boolean(saved.library)]) };
  memo = { signature, value };
  return value;
}

/** Invoke the bundled Node speech adapter at low priority, with byte and time limits. */
function runProvider(args, input, limit, timeout) {
  return new Promise((resolve, reject) => {
    const runner = process.execPath;
    const entry = process.env.DARTS_COMMENTARY_TTS_ENTRY ||
      path.join(root, "dist", "core", "src", "services", "commentary-tts.js");
    const command = [entry, ...args];
    const child = spawn(process.platform === "win32" ? runner : "nice",
      process.platform === "win32" ? command : ["-n", "10", runner, ...command],
      { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let length = 0;
    let errors = "";
    const chunks = [];
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("The local voice timed out."));
    }, timeout);
    child.stdout.on("data", (chunk) => {
      length += chunk.length;
      if (length > limit) child.kill();
      else chunks.push(chunk);
    });
    child.stderr.on("data", (chunk) => {
      if (errors.length < 500) errors += chunk.toString().slice(0, 500);
    });
    child.stdin.on("error", () => {});
    child.once("error", (error) => { clearTimeout(timer); reject(error); });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code !== 0 || length > limit) reject(new Error(errors.trim() || "The local voice could not generate valid audio."));
      else resolve(Buffer.concat(chunks));
    });
    child.stdin.end(input);
  });
}

async function voices() {
  if (Date.now() - catalogLoaded < 30000) return catalog;
  if (!catalogRequest) {
    catalogRequest = runProvider(["--voices"], "", 128000, 5000)
      .then((reply) => { catalog = JSON.parse(reply); catalogLoaded = Date.now(); return catalog; })
      .catch(() => catalog).finally(() => { catalogRequest = null; });
  }
  return catalogRequest;
}

function wavValid(buffer) {
  return buffer.length >= 44 && buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WAVE" && buffer.readUInt32LE(4) + 8 === buffer.length;
}

const audioPath = (key) => path.join(cache, key + ".wav");
const metadataPath = (key) => path.join(cache, key + ".json");

function generationProfile(voice) {
  const timings = samples.filter((item) => item.voice === voice && item.state === "completed").slice(-5);
  if (!timings.length) return null;
  const milliseconds = Math.round(timings.reduce((sum, item) => sum + item.duration, 0) / timings.length);
  return { milliseconds, samples: timings.length, speed: milliseconds < 2500 ? "fast" : milliseconds < 12000 ? "moderate" : "slow" };
}

async function removeAudio(name) {
  const key = name.slice(0, 64);
  await fs.unlink(audioPath(key)).catch(() => {});
  await fs.unlink(metadataPath(key)).catch(() => {});
}

async function cacheInfo() {
  const files = (await fs.readdir(cache)).filter((name) => /^[a-f0-9]{64}\.wav$/.test(name));
  const items = (await Promise.all(files.map(async (name) => {
    const stat = await fs.stat(path.join(cache, name)).catch(() => null);
    return stat && { name, bytes: stat.size, time: Math.max(stat.atimeMs, stat.mtimeMs) };
  }))).filter(Boolean);
  return { items, files: items.length, bytes: items.reduce((total, item) => total + item.bytes, 0) };
}

async function trimCache(maxBytes, keep = new Set()) {
  const info = await cacheInfo();
  let bytes = info.bytes;
  for (const item of info.items.sort((a, b) => a.time - b.time)) {
    if (bytes <= maxBytes) break;
    if (keep.has(item.name) || keyJobs.has(item.name.slice(0, 64))) continue;
    await removeAudio(item.name);
    bytes -= item.bytes;
  }
}

function pruneJobs(now = Date.now()) {
  for (const [id, job] of jobs) {
    if (job.state === "waiting" && job.expiresAt <= now) {
      job.state = "expired";
      keyJobs.delete(job.key);
    }
    if (job.state !== "generating" && now - job.created > 12 * 60 * 1000) {
      if (keyJobs.get(job.key) === id) keyJobs.delete(job.key);
      jobs.delete(id);
    }
  }
  for (const [id, match] of recentMatches) if (now - match.time > 60 * 60 * 1000) recentMatches.delete(id);
}

/** Run ready jobs up to the configured worker limit while the service accepts work. */
function pump(settings) {
  if (stopping) return;
  pruneJobs();
  const underLoad = settings.deferWhenBusy && os.loadavg()[0] >= os.availableParallelism();
  while (active < settings.workers) {
    const job = [...jobs.values()].filter((item) => item.state === "waiting" && (item.priority > 0 || (!underLoad && !preparationPaused && preparing === 0)))
      .sort((a, b) => b.priority - a.priority || a.created - b.created)[0];
    if (!job) {
      if (underLoad && !preparationPaused && !loadRetry && [...jobs.values()].some((item) => item.state === "waiting")) {
        loadRetry = setTimeout(async () => {
          loadRetry = undefined;
          pump((await getConfig().catch(() => ({ settings }))).settings);
        }, 5000);
        loadRetry.unref();
      }
      return;
    }
    active++;
    if (job.priority === 0) preparing++;
    const isPreparation = job.priority === 0;
    job.state = "generating";
    const started = Date.now();
    const temp = path.join(cache, "." + job.id + ".tmp");
    runProvider([], JSON.stringify({ text: job.text, voice: job.voice }), 1048576, 170000)
      .then(async (buffer) => {
        if (!wavValid(buffer)) throw new Error("The voice did not return a valid WAV file.");
        await fs.writeFile(temp, buffer, { mode: 0o600 });
        await fs.rename(temp, audioPath(job.key));
        job.duration = Date.now() - started;
        await fs.writeFile(metadataPath(job.key), JSON.stringify({
          voice: job.voice, model: job.model, provider: job.provider, language: job.language, duration: job.duration,
        }), { mode: 0o600 }).catch(() => {});
        job.state = "completed";
        stats.completed++;
        await trimCache(settings.cacheMiB * 1048576, new Set([job.key + ".wav"])).catch(() => {});
      })
      .catch((error) => {
        job.error = error.message;
        job.state = "failed";
        stats.failed++;
      })
      .finally(async () => {
        await fs.unlink(temp).catch(() => {});
        job.duration ??= Date.now() - started;
        samples.push({ voice: job.voice, duration: job.duration, state: job.state });
        if (samples.length > 100) samples.shift();
        keyJobs.delete(job.key);
        active--;
        if (isPreparation) preparing--;
        getConfig().then((config) => pump(config.settings)).catch(() => pump(settings));
      });
  }
}

function publicJob(job) {
  const expired = job.expiresAt <= Date.now();
  return {
    id: job.id, state: expired && job.state === "completed" ? "expired" : job.state,
    url: job.state === "completed" && !expired ? "commentary-api/audio/" + job.key + ".wav" : undefined,
    duration: job.duration, error: job.error, cached: job.cached ?? false,
    rule: job.rule, match: job.match, voice: job.voice, provider: job.provider, model: job.model,
  };
}

function requestError(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

async function submit(input, config) {
  pruneJobs();
  const { settings, revision } = config;
  const preview = input.kind === "preview";
  const prepare = input.kind === "prepare" || input.kind === "proactive";
  const proactive = input.kind === "proactive";
  if ((!preview && !prepare || proactive) && (!settings.enabled && input.override !== true)) requestError("Commentary is disabled.", 409);
  if (input.revision && input.revision !== revision) requestError("Commentary configuration changed.", 409);
  const wantsFallback = settings.fallbackVoice && input.voice === settings.fallbackVoice && input.language === settings.language;
  const voiceId = preview || wantsFallback || input.override === true ? input.voice ?? settings.voice : settings.voice;
  const language = preview || input.override === true ? input.language ?? settings.language : settings.language;
  const voice = (await voices()).find((item) => item.id === voiceId && item.language === language);
  if (!voice) requestError("Choose a voice that matches the commentary language.");
  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (!text || text.length > 512 || /[{}\p{C}]/u.test(text)) requestError("Enter 1–512 characters of resolved speech text.");
  const key = cacheKey(text, language, voice);
  const existing = await fs.stat(audioPath(key)).catch(() => null);
  const expiresAt = preview || (prepare && !proactive) ? Infinity : Math.min(Number(input.expiresAt) || 0, Date.now() + 20 * 60 * 1000);
  if (expiresAt <= Date.now()) requestError("Commentary has already expired.", 409);
  if (existing?.isFile() && !(prepare && !proactive && input.regenerate === true)) {
    stats.hits++;
    fs.utimes(audioPath(key), new Date(), existing.mtime).catch(() => {});
    return { state: "completed", cached: true, url: "commentary-api/audio/" + key + ".wav" };
  }
  stats.misses++;
  // Recheck after the asynchronous file/voice probes so concurrent requests share a single worker job.
  if (keyJobs.has(key)) {
    const existingJob = jobs.get(keyJobs.get(key));
    existingJob.expiresAt = Math.max(existingJob.expiresAt, expiresAt);
    if (!preview && !prepare) existingJob.priority = Math.max(existingJob.priority, Math.max(1, Math.min(100, Number(input.priority) || 1)));
    pump(settings);
    return publicJob(existingJob);
  }
  if (prepare && preparationPaused) requestError("Background preparation is paused.", 409);
  if (!voice.available) requestError("The selected local model is unavailable.", 503);
  if ((!preview && !prepare || proactive) && settings.strategy === "cached") requestError("This voice has no cached audio for the line.", 409);
  if (!prepare && !preview && active >= settings.workers && settings.strategy === "automatic") {
    const observed = generationProfile(voice.id);
    if (observed?.samples >= 3 && Date.now() + observed.milliseconds > expiresAt) {
      requestError("Expected generation time exceeds this announcement's window.", 409);
    }
  }
  if (jobs.size >= 512) requestError("The commentary queue is full.", 429);
  const priority = prepare ? 0 : preview ? 101 : Math.max(1, Math.min(100, Number(input.priority) || 1));
  const waiting = [...jobs.values()].filter((job) => job.state === "waiting");
  if (waiting.length >= settings.pending) {
    const lowest = waiting.sort((a, b) => a.priority - b.priority || a.created - b.created)[0];
    if (lowest.priority >= priority) requestError("The commentary queue is full.", 429);
    lowest.state = "cancelled";
    keyJobs.delete(lowest.key);
  }
  const match = typeof input.match === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(input.match) ? input.match : "";
  if (!preview && (!prepare || proactive)) {
    if (!match) requestError("A match ID is required.");
    const history = recentMatches.get(match) ?? { time: Date.now(), count: 0, prepared: 0 };
    if (proactive && history.prepared >= settings.preparationLimit) requestError("This match reached its preparation limit.", 429);
    if (!proactive && history.count >= settings.dynamicLimit) requestError("This match reached its audio generation limit.", 429);
    if (!recentMatches.has(match) && recentMatches.size >= 128) recentMatches.delete(recentMatches.keys().next().value);
    recentMatches.set(match, { ...history, time: Date.now(), count: history.count + Number(!proactive), prepared: history.prepared + Number(proactive) });
  }
  const id = randomUUID();
  const job = { id, key, text, voice: voice.id, language, provider: voice.provider, model: voice.model, priority, created: Date.now(), expiresAt, revision,
    state: "waiting", match, rule: String(input.rule || "").slice(0, 64) };
  jobs.set(id, job);
  keyJobs.set(key, id);
  pump(settings);
  return publicJob(job);
}

function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

async function body(req) {
  if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) requestError("Use JSON.", 415);
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 1024 * 1024) requestError("The commentary request exceeds 1 MB.", 413);
    chunks.push(chunk);
  }
  let input;
  try { input = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch (_) { requestError("The commentary request is not valid JSON."); }
  if (!input || typeof input !== "object" || Array.isArray(input)) requestError("The commentary request needs a JSON object.");
  return input;
}

const server = http.createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, "http://localhost");
    const audio = /^\/audio\/([a-f0-9]{64})\.wav$/.exec(pathname);
    if (audio && ["GET", "HEAD"].includes(req.method)) {
      const file = audioPath(audio[1]);
      const stat = await fs.stat(file).catch(() => null);
      if (!stat?.isFile()) return json(res, 404, { error: "Commentary audio is unavailable." });
      res.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": stat.size, "Cache-Control": "private, max-age=600" });
      if (req.method === "HEAD") return res.end();
      createReadStream(file).on("error", () => res.destroy()).pipe(res);
      return;
    }
    if (!["GET", "HEAD"].includes(req.method) && req.headers.origin) {
      const host = req.headers["x-forwarded-host"] ?? req.headers.host;
      if (req.headers.origin !== "http://" + host && req.headers.origin !== "https://" + host) requestError("Use the DartScorator origin.", 403);
    }
    if (req.method === "GET" && pathname === "/revision") {
      return json(res, 200, { revision: (await getConfig()).revision, voicesRevision: digest(await voices()) });
    }
    if (req.method === "GET" && pathname === "/config") {
      const items = await voices();
      return json(res, 200, { ...await getConfig(), voices: items, voicesRevision: digest(items) });
    }
    if (req.method === "PUT" && pathname === "/config") {
      const input = await body(req);
      const write = configWrites.then(async () => {
        const current = await getConfig();
        if (input.revision !== current.revision) requestError("Settings changed. Reload and try again.", 409);
        const library = input.restore ? undefined : input.library ? rules.validate(localize(rules.validate(input.library)))
          : current.customLibrary ? current.library : undefined;
        const settings = cleanSettings(input.settings ?? current.settings);
        const temp = settingsFile + ".tmp";
        await fs.writeFile(temp, JSON.stringify({ settings, library }, null, 2) + "\n", { mode: 0o600 });
        await fs.rename(temp, settingsFile);
        memo = undefined;
        return getConfig();
      });
      configWrites = write.catch(() => {});
      const items = await voices();
      return json(res, 200, { ...await write, voices: items, voicesRevision: digest(items) });
    }
    if (req.method === "POST" && pathname === "/cached") {
      const input = await body(req);
      const config = await getConfig();
      if (input.revision !== config.revision) requestError("Commentary configuration changed.", 409);
      if (!Array.isArray(input.texts) || input.texts.length > 15) requestError("Provide up to 15 phrases.");
      const voice = (await voices()).find((item) => item.id === input.voice && item.language === input.language);
      if (!voice) return json(res, 200, { cached: false });
      for (const text of input.texts) {
        if (typeof text !== "string" || !text || text.length > 512) continue;
        const key = cacheKey(text, input.language, voice);
        const file = await fs.stat(audioPath(key)).catch(() => null);
        if (!file?.isFile()) continue;
        stats.hits++;
        fs.utimes(audioPath(key), new Date(), file.mtime).catch(() => {});
        return json(res, 200, { text, state: "completed", cached: true, url: "commentary-api/audio/" + key + ".wav" });
      }
      return json(res, 200, { cached: false });
    }
    if (req.method === "POST" && pathname === "/jobs") return json(res, 202, await submit(await body(req), await getConfig()));
    const jobId = /^\/jobs\/([a-f0-9-]{36})$/.exec(pathname);
    if (req.method === "GET" && jobId) {
      const job = jobs.get(jobId[1]);
      return job ? json(res, 200, publicJob(job)) : json(res, 404, { error: "This audio job is no longer available." });
    }
    if (req.method === "GET" && pathname === "/status") {
      pruneJobs();
      const info = await cacheInfo();
      const files = new Set(info.items.map((item) => item.name));
      const recentJobs = [...jobs.values()].slice(-25).reverse().map((job) => {
        const result = publicJob(job);
        if (!files.has(job.key + ".wav")) delete result.url;
        return result;
      });
      const profiles = Object.fromEntries([...new Set(samples.map((item) => item.voice))].map((id) => [id, generationProfile(id)]));
      return json(res, 200, { files: info.files, bytes: info.bytes, ...stats, active, profiles, preparationPaused, jobs: recentJobs });
    }
    if (req.method === "POST" && pathname === "/queue") {
      const input = await body(req);
      if (input.operation === "pause") preparationPaused = true;
      else if (input.operation === "resume") preparationPaused = false;
      else if (input.operation === "cancel") {
        for (const job of jobs.values()) {
          if (job.state !== "waiting" || job.priority !== 0) continue;
          job.state = "cancelled";
          keyJobs.delete(job.key);
        }
      } else if (input.operation === "retry") {
        const job = jobs.get(input.job);
        if (job?.state !== "failed") requestError("Choose a failed audio job.");
        return json(res, 202, await submit({ kind: "preview", text: job.text, voice: job.voice, language: job.language, rule: job.rule }, await getConfig()));
      } else requestError("Unknown queue operation.");
      pump((await getConfig()).settings);
      return json(res, 200, { preparationPaused });
    }
    if (req.method === "POST" && pathname === "/coverage") {
      const input = await body(req);
      const voice = (await voices()).find((item) => item.id === input.voice && item.language === input.language);
      if (!voice) return json(res, 200, { total: 0, cached: 0, rules: {} });
      const { library } = await getConfig();
      const files = new Set(await fs.readdir(cache));
      const coverage = Object.fromEntries(library.rules.filter((rule) => !rules.unsupported(rule) && rule.enabled !== false).map((rule) => {
        const entries = [...new Set(rules.variants(rule, input.language, false).filter((line) => !/[{}]/.test(line)))];
        return [rule.id, { total: entries.length, cached: entries.filter((line) => files.has(cacheKey(line.trim(), input.language, voice) + ".wav")).length }];
      }));
      const counts = Object.values(coverage);
      return json(res, 200, { total: counts.reduce((sum, item) => sum + item.total, 0),
        cached: counts.reduce((sum, item) => sum + item.cached, 0), rules: coverage });
    }
    if (req.method === "POST" && pathname === "/clear") {
      const input = await body(req);
      if (active || [...jobs.values()].some((job) => job.state === "waiting")) requestError("Wait for generation to finish before clearing audio.", 409);
      if (input.scope === "unused" || input.scope === "voice") {
        const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
        for (const file of (await cacheInfo()).items) {
          if (input.scope === "unused") {
            if (file.time < cutoff) await removeAudio(file.name);
          } else {
            const metadata = await fs.readFile(metadataPath(file.name.slice(0, 64)), "utf8").then(JSON.parse).catch(() => null);
            if (metadata?.voice === input.voice) await removeAudio(file.name);
          }
        }
      } else await trimCache(0);
      return json(res, 200, { cleared: true });
    }
    return json(res, 404, { error: "Unknown commentary request." });
  } catch (error) {
    if (!res.headersSent) json(res, error.status ?? 400, { error: error.message });
    else res.destroy();
  }
});
server.requestTimeout = 15000;
server.headersTimeout = 10000;

if (require.main === module) {
  /** Prepare the private cache and start the standalone service on loopback. */
  async function start() {
    await fs.mkdir(cache, { recursive: true, mode: 0o700 });
    const leftover = (await fs.readdir(cache)).filter((name) => /^\.[a-f0-9-]{36}\.tmp$/.test(name));
    await Promise.all(leftover.map((name) => fs.unlink(path.join(cache, name)).catch(() => {})));
    server.listen(Number(process.env.DARTS_COMMENTARY_PORT || 8096), "127.0.0.1");
    const request = process.env.DARTS_COMMENTARY_STOP_REQUEST;
    if (request) {
      // The Windows launcher drains the public listener first. Let active jobs finish their
      // bounded synthesis and cache writes before the launcher replaces the runtime.
      const watcher = setInterval(async () => {
        const pid = await fs.readFile(request, "utf8").catch(() => "");
        if (stopping || pid.trim() !== String(process.pid)) return;
        stopping = true;
        clearInterval(watcher);
        clearTimeout(loadRetry);
        server.close();
        const deadline = setTimeout(() => server.closeAllConnections(), 5000);
        deadline.unref();
      }, 250);
      watcher.unref();
    }
  }
  start().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { cacheKey, cleanSettings, wavValid, server };
