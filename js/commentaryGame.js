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

// Generate and queue commentary for live games on installations with the commentary worker.
(function () {
  "use strict";

  if (window.DartScoratorConfig?.commentaryDisabled) return;

  const { request, generate } = window.CommentaryApi;
  const rules = window.CommentaryRules;
  const metrics = window.CommentaryMetrics;
  const frequency = { rare: 0.35, occasional: 0.65, balanced: 1, frequent: 1.3, very_frequent: 1.6 };
  let config, settings, configKey, current, session;
  let refreshTask;
  let lastRefresh = 0;
  let batch = [];
  let scheduled = false;

  function debug(message, event, details) {
    if (!settings?.debug) return;
    try {
      const key = "dartscorator.commentary.debug";
      const previous = JSON.parse(localStorage.getItem(key));
      const decisions = Array.isArray(previous) ? previous : [];
      const diagnostic = {
        message, type: event?.type, metrics: event?.metrics, rating: event?.rating, details,
        ready: session?.queue.filter((candidate) => candidate.url).length ?? 0,
        pending: session?.queue.filter((candidate) => !candidate.url).length ?? 0, at: new Date().toISOString(),
      };
      localStorage.setItem(key, JSON.stringify([diagnostic, ...decisions].slice(0, 12)));
    } catch (_) {}
  }

  function invalidate() {
    if (!session) return;
    session.epoch++;
    for (const candidate of session.queue) candidate.controller.abort();
    session.queue.length = 0;
    window.stopGameCommentary?.();
  }

  /** Reapply local mute immediately, cancelling stale commentary without changing site settings. */
  window.refreshBoardCommentary = () => {
    if (config) configure(config);
  };

  /** Merge saved voice preferences with this board’s local commentary switch. */
  function configure(value) {
    const gameOptions = current?.commentaryOptions ?? {};
    const selected = { ...value.settings, ...gameOptions };
    if (window.boardMix) selected.enabled = window.boardMix.commentary;
    const voice = value.voices.find((entry) => entry.id === selected.voice && entry.language === selected.language);
    const key = [value.revision, voice?.revision, value.voicesRevision, selected.enabled, JSON.stringify(gameOptions)].join(":");
    if (key !== configKey) invalidate();
    configKey = key;
    config = value;
    settings = selected;
  }

  function refresh() {
    if (refreshTask) return refreshTask;
    lastRefresh = Date.now();
    refreshTask = Promise.resolve().then(async () => {
      const options = { signal: AbortSignal.timeout(4500) };
      const stamp = config && await request("revision", options);
      if (!stamp || stamp.revision !== config.revision || stamp.voicesRevision !== config.voicesRevision) {
        configure(await request("config", options));
      }
      return true;
    }).catch((error) => {
      debug(error.message);
      return false;
    }).finally(() => { refreshTask = undefined; });
    return refreshTask;
  }

  function synchronize(game, now) {
    if (!game?.gameId || !game.players?.length) return false;
    current = game;
    if (session?.matchId !== game.gameId) {
      if (config) configure(config);
      invalidate();
      session = {
        matchId: game.gameId, leg: metrics.legOf(game), epoch: 0, sequence: 0, activity: 0,
        history: [], latest: new Map(), queue: [], speaking: false, select: rules.selector(),
        spoken: [], turnAt: null, lastActivity: now, lastIdle: 0, started: Date.parse(game.gameStartDateTime) || now, prepared: new Set(),
      };
      queued(game, "leg_started", { checkpoint: game.currentSnapshotIndex });
      queued(game, "turn_started", { checkpoint: game.currentSnapshotIndex });
    }
    const leg = metrics.legOf(game);
    if (session.leg !== leg && !game.pendingWin) {
      invalidate();
      session.leg = leg;
      session.lastActivity = now;
      queued(game, "leg_started", { checkpoint: game.currentSnapshotIndex });
    }
    return true;
  }

  function markDart(game) {
    const now = Date.now();
    if (!synchronize(game, now)) return;
    session.turnAt ??= now;
    session.lastActivity = now;
    session.activity++;
    window.stopGameCommentary?.();
  }

  function record(game, type, data) {
    if (!synchronize(game, Date.now())) return;
    const activeSeconds = session.turnAt === null ? null : (Date.now() - session.turnAt) / 1000;
    queued(game, type, { ...data, activeSeconds });
    if (type === "turn_completed" || type === "leg_won") session.turnAt = null;
  }

  function queued(game, type, data) {
    const event = metrics.capture(game, type, data);
    if (event) batch.push({ event, session });
    if (!scheduled) {
      scheduled = true;
      queueMicrotask(guard(evaluate));
    }
  }

  function evaluate() {
    const events = batch;
    batch = [];
    scheduled = false;
    const now = Date.now();
    const possible = [];
    if (events.some((item) => item.session === session && ["turn_completed", "leg_won", "set_won", "match_won"].includes(item.event.type))) {
      session.sequence++;
    }
    for (const item of events) {
      if (item.session !== session) continue;
      const event = metrics.enrich({
        ...item.event, epoch: session.epoch, sequence: session.sequence, activity: session.activity,
      }, session.history, (now - session.lastActivity) / 1000, (now - session.started) / 60000);
      if (["turn_completed", "leg_won", "match_won"].includes(event.type)) {
        session.history.push(event);
        if (session.history.length > 400) session.history.shift();
        session.latest.set(event.player, event);
      }
      if (!settings?.enabled || !settings.voice || !settings.volume || session.ownershipLost) continue;
      const evaluations = rules.evaluate(config.library, event, settings);
      const adjusted = evaluations.map((item) => ({ ...item, rule: {
        ...item.rule, probability: Math.min(1, item.rule.probability * frequency[settings.frequency]),
      } }));
      const choice = session.select(adjusted, event, now);
      debug(choice ? "Selected " + choice.rule.id : "No announcement selected", event,
        evaluations.map(({ rule, reason }) => ({ id: rule.id, reason })).slice(0, 80));
      if (choice) possible.push({ event, choice, next: now, configKey, expiresAt: now + choice.rule.expiresAfterSeconds * 1000 });
    }
    const winner = possible.sort((a, b) => b.choice.rule.priority - a.choice.rule.priority)[0];
    if (winner) enqueue(winner);
    if (!settings?.enabled || session.ownershipLost || settings.strategy !== "automatic") return;
    for (const { event, session: owner } of events) {
      if (owner !== session) continue;
      if (event.type === "leg_started" && settings.personalised && settings.names) {
        const rulesForNames = config.library.rules.filter((rule) => !rules.unsupported(rule) && rule.enabled !== false &&
          rule.minimumHumourLevel <= settings.humour && (rule.gameModes.includes("all") || rule.gameModes.includes(event.mode)));
        for (const profile of current.players) {
          const phrase = rulesForNames.flatMap((rule) => rules.variants(rule, settings.language, true))
            .find((line) => /\{player\}/.test(line) && !/\{(?!player\})/.test(line));
          if (phrase) prepare(phrase, { player: profile.name });
        }
      }
      if (event.type === "turn_completed" && settings.predictive && event.mode === "x01") {
        const left = event.remaining[event.playerIndex];
        const ids = left > 0 && left <= 170 ? ["checkout_100_plus", "checkout_bull", "first_dart_checkout"] : ["score_100", "score_140", "score_180"];
        const predicted = config.library.rules.find((rule) => ids.includes(rule.id) && rule.enabled !== false &&
          rule.minimumHumourLevel <= settings.humour && rules.variants(rule, settings.language, false).some((line) => !/[{}]/.test(line) && !session.prepared.has(line)));
        const phrase = predicted && rules.variants(predicted, settings.language, false).find((line) => !/[{}]/.test(line) && !session.prepared.has(line));
        if (phrase) prepare(phrase, {});
      }
    }
  }

  function prepare(phrase, values) {
    const text = rules.textFor(phrase, values, settings.language, settings.names);
    if (!text || session.prepared.size >= settings.preparationLimit || session.prepared.has(text)) return;
    session.prepared.add(text);
    request("jobs", { method: "POST", data: {
      kind: "proactive", match: session.matchId, revision: config.revision, expiresAt: Date.now() + 120000,
      text, language: settings.language, voice: settings.voice, override: Object.keys(current.commentaryOptions ?? {}).length > 0,
    }, signal: AbortSignal.timeout(5000) }).catch(() => {});
  }

  function context() {
    return { matchId: session.matchId, leg: session.leg, sequence: session.sequence, epoch: session.epoch,
      configKey, activity: session.activity, latest: (player) => session.latest.get(player) };
  }

  function discard(candidate) {
    candidate.controller.abort();
    const index = session.queue.indexOf(candidate);
    if (index >= 0) session.queue.splice(index, 1);
  }

  function eligible(candidate, now) {
    if (!settings?.enabled || !current || session.ownershipLost) return false;
    const milestone = candidate.choice.relevance === "milestone";
    if (current.gameFinished && !["match_won", "set_won", "leg_won"].includes(candidate.event.type)) return false;
    if (current.pendingWin && !milestone) return false;
    return metrics.stillRelevant(candidate, context(), now);
  }

  function enqueue(candidate) {
    const owner = session;
    const now = Date.now();
    for (const entry of [...owner.queue]) if (!eligible(entry, now)) discard(entry);
    if (!eligible(candidate, now) || owner.queue.some((entry) => entry.choice.text === candidate.choice.text)) return;
    if (owner.queue.length >= settings.pending) {
      const lowest = owner.queue.at(-1);
      if (lowest.choice.rule.priority >= candidate.choice.rule.priority) return;
      discard(lowest);
    }
    candidate.controller = new AbortController();
    owner.queue.push(candidate);
    owner.queue.sort((a, b) => b.choice.rule.priority - a.choice.rule.priority);
    const requestData = {
      kind: "runtime", match: candidate.event.matchId, revision: config.revision, expiresAt: candidate.expiresAt,
      text: candidate.choice.text, priority: candidate.choice.rule.priority, rule: candidate.choice.rule.id,
      language: settings.language, voice: settings.voice, override: Object.keys(current.commentaryOptions ?? {}).length > 0,
    };
    const requestOptions = { signal: candidate.controller.signal };
    const fallback = config.voices.find((voice) => voice.id === settings.fallbackVoice && voice.language === settings.language &&
      voice.id !== settings.voice && voice.available);
    const fetchAudio = async (data) => {
      if (settings.strategy !== "realtime" && candidate.choice.alternatives.length > 1) {
        const texts = [data.text, ...candidate.choice.alternatives.filter((text) => text !== data.text)].slice(0, 15);
        const cached = await request("cached", { method: "POST", data: { ...data, texts }, ...requestOptions });
        if (cached.cached) return cached;
      }
      return generate(data, requestOptions);
    };
    fetchAudio(requestData).catch((error) => {
      if (!fallback || owner !== session || requestOptions.signal.aborted || !eligible(candidate, Date.now()) ||
          /queue|limit|expired|disabled|configuration changed/.test(error.message)) throw error;
      return fetchAudio({ ...requestData, voice: fallback.id });
    }).then((job) => {
      if (owner !== session || !eligible(candidate, Date.now()) || candidate.controller.signal.aborted) return;
      candidate.url = job.url;
      candidate.spokenText = job.text ?? candidate.choice.text;
      debug("Audio ready", candidate.event, { cached: job.cached, generationMs: job.duration });
      const overflow = owner.queue.filter((entry) => entry.url).slice(settings.ready);
      overflow.forEach(discard);
    }).catch((error) => {
      if (owner !== session || candidate.controller.signal.aborted) return;
      discard(candidate);
      debug(error.message, candidate.event);
      if (error.message.includes("configuration changed")) refresh();
    });
  }

  async function play(candidate) {
    const owner = session;
    owner.speaking = true;
    try {
      if (!await refresh()) {
        candidate.next = Date.now() + 1500;
        return;
      }
      if (owner !== session || !eligible(candidate, Date.now())) return;
      const result = await window.playGameCommentary(candidate.url, settings, candidate.expiresAt,
        () => owner === session && eligible(candidate, Date.now()));
      if (owner !== session) return;
      if (result === "busy") {
        if (!candidate.deferred) debug("Deferred while standard audio is speaking", candidate.event);
        candidate.deferred = true;
        candidate.next = Date.now() + 400;
        return;
      }
      discard(candidate);
      if (result === "ok") {
        candidate.choice.commit(Date.now(), candidate.spokenText);
        owner.spoken.push(Date.now());
        debug("Played " + candidate.choice.rule.id, candidate.event);
      } else debug("Playback " + result, candidate.event);
    } catch (error) {
      if (owner === session) {
        discard(candidate);
        debug(error.message, candidate.event);
      }
    } finally { owner.speaking = false; }
  }

  function tick() {
    const game = typeof gameData !== "undefined" ? gameData : null;
    const now = Date.now();
    if (window.DartScoratorGameEnded) {
      invalidate();
      return;
    }
    if (!synchronize(game, now)) return;
    if (now - lastRefresh >= 12000) refresh();
    if (settings?.enabled && settings.idle && !game.pendingWin && !game.gameFinished && !document.hidden &&
        now - session.lastActivity >= 15000 && now - session.lastIdle >= 15000) {
      session.lastIdle = now;
      const idleSeconds = (now - session.lastActivity) / 1000;
      queued(game, "safe_idle", { checkpoint: game.currentSnapshotIndex });
      queued(game, "turn_idle", { checkpoint: game.currentSnapshotIndex, activeSeconds: session.turnAt === null ? idleSeconds : (now - session.turnAt) / 1000 });
    }
    for (const entry of [...session.queue]) {
      if (eligible(entry, now)) continue;
      debug(now >= entry.expiresAt ? "Announcement expired" : "Announcement no longer matches the game", entry.event);
      discard(entry);
    }
    if (session.speaking || document.hidden || !settings?.enabled || !window.playGameCommentary) return;
    session.spoken = session.spoken.filter((time) => time > now - 60000);
    if (session.spoken.length >= settings.perMinute || now - (session.spoken.at(-1) ?? 0) < settings.minimumSeconds * 1000) return;
    const ready = session.queue.find((entry) => entry.url && entry.next <= now);
    if (!ready) return;
    if (window.gameCommentaryAudioBusy?.()) {
      if (!ready.deferred) debug("Deferred while standard audio is speaking", ready.event);
      ready.deferred = true;
      ready.next = now + 400;
      return;
    }
    play(ready);
  }

  function restore(game) {
    if (!synchronize(game, Date.now())) return;
    invalidate();
    batch = [];
    session.leg = metrics.legOf(game);
    session.history = session.history.filter((event) => event.checkpoint <= game.currentSnapshotIndex);
    session.latest = new Map(session.history.map((event) => [event.player, event]));
    session.turnAt = null;
    session.lastActivity = Date.now();
  }

  function guard(action) {
    return (...args) => {
      try { action(...args); }
      catch (error) { debug(error.message); }
    };
  }

  window.DartScoratorCommentary = { markDart: guard(markDart), record: guard(record), restore: guard(restore) };
  window.addEventListener("pagehide", invalidate);
  window.addEventListener("focus", refresh);
  window.addEventListener("activegame-conflict", () => {
    if (session) session.ownershipLost = true;
    invalidate();
  });
  window.addEventListener("storage", (event) => { if (event.key === "dartscorator.commentary.changed") refresh(); });
  setInterval(guard(tick), 350);
  refresh();
})();
