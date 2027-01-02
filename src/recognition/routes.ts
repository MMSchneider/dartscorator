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

/** Local provider and administration endpoints. Losing a lease never replays a draft. */
import express from "express";
import { networkInterfaces, hostname } from "node:os";
import { rmSync, existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { timingSafeEqual, createHash, randomBytes } from "node:crypto";
import { Visit, valid, id, exact, capabilities } from "./protocol.js";

/** Only generated 256-bit bearer credentials are accepted. */
function matches(input: string, expected: string) {
  return (
    /^[a-f0-9]{64}$/.test(input) &&
    /^[a-f0-9]{64}$/.test(expected) &&
    timingSafeEqual(Buffer.from(input), Buffer.from(expected))
  );
}
/** Mount only when a host operator explicitly configures protected runtime storage. */
export function recognition(dir: string, main: { page: string }, test = false, development = false, boardApp = "", savePractice?: (body: unknown) => void) {
  const router = express.Router();
  const file = (name: string) => join(dir, name);
  const read = (name: string) => readFileSync(file(name), "utf8").trim();
  // PIN sign-in is optional. Only a short-lived random bearer leaves the server.
  // Keep one active PIN session per installation and invalidate it on rotation.
  let pinSession: { token: string; until: number; credentials: string } | undefined;
  /** Bind a session to both owner-managed credentials without retaining their values. */
  function credentials(admin: string, pin: string) {
    return createHash("sha256").update(admin + ":" + pin).digest("hex");
  }
  /** All browsers share the same attempt limit. Synchronous atomic writes prevent
   * concurrent guesses or a service restart from resetting a pending lockout. */
  function attemptPin(input: string, pin: string, now: number) {
    const path = file("pin-attempts");
    const prior = existsSync(path) ? JSON.parse(read("pin-attempts")) : { count: 0, until: 0 };
    if (prior.until > now) return prior.until - now;
    if (timingSafeEqual(Buffer.from(input), Buffer.from(pin))) {
      rmSync(path, { force: true });
      return 0;
    }
    const count = prior.until ? 1 : prior.count + 1;
    const delay = count >= 5 ? 15 * 60_000 : 0;
    writeFileSync(path + ".tmp", JSON.stringify({ count, until: delay ? now + delay : 0 }), { mode: 0o600 });
    renameSync(path + ".tmp", path);
    return delay || -1;
  }
  /** Load only a CLI-activated release. No path or executable comes from an HTTP request. */
  const installed = () => {
    if (!existsSync(file("active"))) return null;
    const { current } = JSON.parse(read("active"));
    if (!/^release-[a-zA-Z0-9]{6}$/.test(current.folder)) return null;
    return JSON.parse(read(current.folder + "/manifest.json"));
  };
  const pairing = () => JSON.parse(read("pair.json"));
  let enabled = existsSync(file("enabled")),
    sessionId = crypto.randomUUID(),
    visit = new Visit(),
    owner = "",
    context = "",
    lease = 0,
    last = 0,
    instance = "",
    version = "",
    name = "",
    simulation = false,
    state = "offline",
    error = existsSync(file("pending")) ? "review" : "",
    caps: string[] = [];
  let history: { type: string; at: number; ms: number }[] = [];
  let windowStart = 0,
    count = 0;
  /** Persist a fence before a game can see a detected dart or a visit closure. Never restore an uncertain delivery. */
  function fence(value: string) {
    writeFileSync(file("pending.tmp"), value, { mode: 0o600 });
    renameSync(file("pending.tmp"), file("pending"));
  }
  /** A service starting before its board can disconnect repeatedly. Only a
   * potentially delivered dart or unacknowledged closure needs score review. */
  function interruption() {
    return existsSync(file("pending")) ? "review" : error;
  }
  // Manual reset is a one-shot command, never stored or replayed after reconnect.
  let pendingReset: { sent: boolean; finish: (ok: boolean) => void } | undefined;
  let resetAfter = 0;
  const canReset = () => enabled && online() && !simulation && caps.includes("manualReset") && !pendingReset;
  /** Invalidate old event scopes even after crash or reconnect. */
  function reset(reason = "") {
    pendingReset?.finish(false);
    owner = context = "";
    sessionId = crypto.randomUUID();
    visit = new Visit();
    error = reason;
    lease = 0;
  }
  let training = false,
    pairedHash = "",
    delivery = "",
    recipient = "";
  const online = () => Date.now() - last < 5000;
  /** Scoring access follows the active main game. Never forward provider or
   * administrative commands from a network client to the loopback API. */
  const managed = () => existsSync(file("pair.json")) && !!installed();
  const loopback = (address: string) => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address);
  const privateAddress = (address: string) =>
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address.replace(/^::ffff:/, ""));
  router.use(
    (req, res, next) => {
      const remote = req.socket.remoteAddress || "";
      const local = loopback(remote) && /^(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$/.test(req.headers.host || "");
      const origin = req.headers.origin === "http://" + req.headers.host;
      const scorer = (req.path === "/scorer" || req.path === "/practice") && req.method === "POST";
      if (req.headers.forwarded || req.headers["x-forwarded-for"] ||
          (req.method !== "GET" && !req.is("application/json")) || req.headers["x-recognition"] !== "1" ||
          (req.headers.origin && !origin)) return res.sendStatus(403);
      if (scorer) {
        if (!origin || req.headers.authorization) return res.sendStatus(403);
        if (!local) {
          const host = req.hostname.toLowerCase(), name = hostname().toLowerCase();
          if (!privateAddress(remote) && !loopback(remote)) return res.sendStatus(403);
          if (host !== name && host !== name + ".local" && !Object.values(networkInterfaces()).flat()
              .some(a => a && a.address === host && privateAddress(host))) return res.sendStatus(403);
        }
      } else if (!local) return res.sendStatus(403);
      res.locals.scorer = scorer;
      res.locals.local = local && origin;
      res.set("Cache-Control", "no-store");
      next();
    },
  );
  // Reuse scorer origin and LAN checks. A confirmed 180-minute plan can contain 810 darts.
  if (savePractice) router.post("/practice", express.json({ limit: "64kb", inflate: false }), (req, res) => {
    if (!res.locals.scorer || (!managed() && !(test && development))) return res.sendStatus(403);
    savePractice(req.body);
    return res.json({ saved: true });
  });
  router.use(express.json({ limit: "8kb", inflate: false }));
  // Local setup may identify the prerequisite app before pairing. Never expose provider metadata here.
  router.get("/help", (_req, res) => res.json({
    ...(managed() && { localAccess: true }),
    ...(existsSync(file("admin-pin")) && { pinEnabled: true }),
    boardApp: /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,47}$/.test(boardApp) ? boardApp : "",
  }));
  router.get("/", (_req, res) => res.json({ available: enabled }));
  router.post(["/", "/scorer"], (req, res) => {
    const b = req.body,
      token = /^Bearer ([a-f0-9]{64})$/.exec(req.get("authorization") || "")?.[1] || "",
      deny = (code = 409) => res.sendStatus(code);
    const now = Date.now();
    if (!b || typeof b.action !== "string") return deny(400);
    const scoring = res.locals.scorer === true;
    if (scoring) {
      if (!["available", "status", "claim", "poll", "pause", "consume", "confirm", "ack", "resetBoard"].includes(b.action))
        return deny(403);
      const configured = managed() || (test && development);
      if (b.action === "available") return res.json({ available: configured && enabled });
      if (!configured || !id(b.page) || (b.training === true
        ? !b.page.startsWith("train-")
        : b.page !== main.page)) return deny(403);
    }
    if (instance && (!existsSync(file("pair.json")) || pairing().hash !== pairedHash)) {
      instance = name = version = "";
      last = 0;
      caps = [];
      simulation = false;
      enabled = false;
      history = [];
      reset("review");
    }
    if (enabled && (!existsSync(file("enabled")) || !existsSync(file("pair.json")))) {
      enabled = false;
      reset("review");
    }
    if (owner && (!online() || now > lease || (!training && owner !== main.page))) reset(interruption());
    if (b.action === "provider") {
      if (req.headers.origin || !existsSync(file("pair.json"))) return deny(403);
      const p = pairing();
      if (
        !matches(createHash("sha256").update(token).digest("hex"), p.hash) ||
        p.boardId !== b.boardId ||
        p.providerId !== b.providerId ||
        b.protocolVersion !== 1 ||
        !id(b.instance)
      )
        return deny(403);
      if (now - windowStart >= 1000) {
        windowStart = now;
        count = 0;
      }
      if (++count > 40) return deny(429);
      if (b.register) {
        const r = b.register;
        if (
          !exact(b, "action protocolVersion boardId providerId instance register") ||
          !exact(r, "name version simulation capabilities") ||
          !id(r.name) ||
          !id(r.version) ||
          typeof r.simulation !== "boolean" ||
          !Array.isArray(r.capabilities) ||
          !r.capabilities.every((c: string) => capabilities.includes(c)) ||
          !["segments", "takeout"].every((c) => r.capabilities.includes(c))
        )
          return deny(400);
        const approved = installed();
        if (
          !development &&
          (!approved ||
            approved.id !== p.providerId ||
            approved.version !== r.version ||
            approved.protocolVersion !== 1 ||
            !r.capabilities.every((c: string) => approved.capabilities.includes(c)))
        )
          return deny(403);
        if (instance && online() && instance !== b.instance) return deny();
        reset(interruption());
        pairedHash = p.hash;
        instance = b.instance;
        name = r.name;
        version = r.version;
        simulation = r.simulation;
        caps = r.capabilities;
        state = "unknown";
      } else {
        if (!instance || instance !== b.instance || !online()) return deny();
        const keys = "action protocolVersion boardId providerId instance";
        if (b.resetResult !== undefined) {
          if (!pendingReset?.sent || !exact(b, keys + " resetResult visitId") ||
              b.visitId !== visit.visitId || typeof b.resetResult !== "boolean") return deny();
          pendingReset.finish(b.resetResult);
        } else if (!exact(b, keys + (b.event === undefined ? "" : " event"))) return deny(400);
        // Ignore the old frame already in flight. Only an authenticated heartbeat
        // can pick up the command, and only once even if the response is lost.
        if (pendingReset && b.event === undefined && !pendingReset.sent) {
          pendingReset.sent = true;
          last = now;
          return res.json({ enabled, sessionId, visitId: visit.visitId, resetBoard: true });
        }
        if (!pendingReset && b.event !== undefined) {
          const e = b.event,
            start = performance.now();
          if (
            !enabled ||
            !valid(e) ||
            e.sessionId !== sessionId ||
            e.visitId !== visit.visitId ||
            e.providerId !== p.providerId ||
            e.boardId !== p.boardId ||
            ("position" in e && e.position && !caps.includes("position")) ||
            (["dart.withdrawn", "dart.corrected"].includes(e.type) && !caps.includes("corrections"))
          )
            return deny(400);
          // A claim on its own has no scoring effects. Fence the first hit
          // before exposing it, retaining the fence even after a withdrawal.
          if (owner && e.type === "dart.detected" && !visit.slots.length) fence(visit.visitId);
          if (!visit.apply(e)) {
            reset("review");
            return deny();
          }
          if (e.type === "board.status") state = e.state;
          if (e.type === "disconnected" || visit.review) {
            state = "offline";
            reset(interruption());
          }
          history.unshift({ type: e.type, at: now, ms: +(performance.now() - start).toFixed(3) });
          history.length = Math.min(40, history.length);
          if (visit.sealed && !owner) visit = new Visit();
        }
      }
      last = now;
      return res.json({
        sessionId,
        visitId: visit.visitId,
        enabled,
        capabilities: caps,
        game: !!owner,
        sealed: visit.sealed,
      });
    }
    if (!existsSync(file("admin")) || !existsSync(file("host"))) return deny(403);
    const adminCode = read("admin");
    if (b.action === "pin") {
      res.set("Cache-Control", "no-store");
      if (typeof b.pin !== "string" || !/^\d{6}$/.test(b.pin) || !existsSync(file("admin-pin"))) return deny(403);
      const pin = read("admin-pin");
      if (!/^\d{6}$/.test(pin) || !/^[a-f0-9]{64}$/.test(adminCode)) return deny(403);
      const wait = attemptPin(b.pin, pin, now);
      if (wait < 0) return deny(403);
      if (wait > 0) {
        res.set("Retry-After", String(Math.ceil(wait / 1000)));
        return deny(429);
      }
      pinSession = { token: randomBytes(32).toString("hex"), until: now + 30 * 60_000,
        credentials: credentials(adminCode, pin) };
      return res.json({ token: pinSession.token });
    }
    const viaPin = !!pinSession && now < pinSession.until && matches(token, pinSession.token)
      && existsSync(file("admin-pin")) && matches(pinSession.credentials, credentials(adminCode, read("admin-pin")));
    if (b.action === "logout" && viaPin) {
      pinSession = undefined;
      return res.sendStatus(204);
    }
    // Only the installed, paired local console may skip setup credentials.
    const consoleAccess = !scoring && res.locals.local && !req.headers.authorization && managed();
    const admin = consoleAccess || matches(token, adminCode) || viaPin,
      host = scoring || admin || matches(token, read("host"));
    if (!host) return deny(403);
    if (b.action === "status") {
      if (!admin) return res.json({
        enabled, online: online(), simulation, test, review: !!error,
        ...(canReset() && !owner && { resetVisit: visit.visitId }),
        // Report availability without exposing diagnostics. Claim still starts
        // a new visit that must receive its own fresh empty snapshot.
        board: owner ? "busy" : !online() ? "starting"
          : visit.removing || visit.slots.length || state === "waiting" ? "occupied"
          : visit.ready ? "empty" : "starting",
      });
      const key = existsSync(file("public.json")) ? JSON.parse(read("public.json")) : null;
      return res.json({
        test,
        review: !!error,
        name,
        version,
        enabled,
        online: online(),
        simulation,
        state: online() ? state : "offline",
        error,
        history,
        slots: visit.slots,
        removing: visit.removing,
        game: !!owner,
        key,
        installedVersion: installed()?.version,
        paired: existsSync(file("pair.json")),
        capabilities: caps,
      });
    }
    if (["enable", "disable", "remove", "restart", "clear"].includes(b.action)) {
      if (!admin) return deny(403);
      if (b.action === "clear" && owner) return deny();
      if (b.action === "enable" && (!name || !online() || owner)) return deny();
      if (b.action === "enable") {
        enabled = true;
        writeFileSync(file("enabled"), "1", { mode: 0o600 });
      }
      if (["disable", "remove"].includes(b.action)) {
        enabled = false;
        rmSync(file("enabled"), { force: true });
      }
      if (b.action === "restart" && installed()) writeFileSync(file("restart"), "1", { mode: 0o600 });
      if (["restart", "remove"].includes(b.action)) {
        last = 0;
        instance = "";
      }
      if (b.action === "remove") {
        rmSync(file("pair.json"), { force: true });
        name = version = "";
        caps = [];
        simulation = false;
      }
      history = [];
      reset(interruption());
      return res.json({ ok: true });
    }
    if (
      !id(b.page) ||
      !((b.training === true && b.page.startsWith("train-")) || b.page === main.page) ||
      !id(b.context)
    )
      return deny();
    if (b.action === "ack" && delivery && delivery === b.visitId && b.page === recipient && !owner) {
      rmSync(file("pending"), { force: true });
      delivery = recipient = error = "";
      return res.json({ ok: true });
    }
    if (scoring && b.action === "resetBoard") {
      // A stale scorer may neither interrupt another tab nor clear a newer visit.
      // Permit idle recovery while waiting for the very first empty snapshot.
      if (!canReset() || now < resetAfter || b.visitId !== visit.visitId ||
          (owner ? owner !== b.page || sessionId !== b.sessionId || context !== b.context ||
            training !== (b.training === true) : !!b.sessionId)) return deny();
      resetAfter = now + 3000;
      reset(interruption());
      state = "waiting";
      const timer = setTimeout(() => pendingReset?.finish(false), 6500);
      const command = pendingReset = {
        sent: false,
        finish(ok: boolean) {
          clearTimeout(timer);
          pendingReset = undefined;
          if (!res.destroyed) res.status(ok ? 200 : 409).json({ reset: ok });
        },
      };
      // Never execute an undelivered command after the operator has gone away.
      res.once("close", () => {
        if (pendingReset === command && !command.sent && !res.writableEnded) pendingReset.finish(false);
      });
      return;
    }
    if (b.action === "claim") {
      if (pendingReset) return deny();
      if (error && b.review !== true) return deny();
      if (!enabled || !online() || owner || (simulation && (!test || b.test !== true))) return deny();
      delivery = recipient = "";
      if (error) rmSync(file("pending"), { force: true });
      reset();
      training = b.training === true;
      owner = b.page;
      context = b.context;
      lease = now + 5000;
      return res.json({ sessionId, simulation });
    }
    if (!owner || owner !== b.page || sessionId !== b.sessionId) return deny();
    if (b.action === "pause" || context !== b.context) {
      reset(interruption());
      return res.json({ paused: true });
    }
    lease = now + (visit.sealed ? 60000 : 5000);
    if (b.action === "poll")
      return res.json({
        visitId: visit.visitId,
        ready: visit.ready,
        ...(canReset() && { resetVisit: visit.visitId }),
        sealed: visit.sealed,
        slots: visit.slots,
        state,
      });
    // A terminal decision or keypad-only turn can close before takeout.
    // Compare the last processed revisions to avoid racing a new detection.
    if (b.visitId !== visit.visitId) return deny();
    if (scoring && b.action === "confirm") {
      if (!visit.ready || b.revision !== JSON.stringify(visit.slots.map(s => [s.dartId, s.revision]))) return deny();
    } else if (b.action !== "consume" || !visit.sealed) return deny();
    // Fence visit closure before replying. A lost response means manual review, never a retry.
    const slots = visit.slots;
    fence(visit.visitId);
    delivery = visit.visitId;
    recipient = owner;
    reset("review");
    return res.json({ slots });
  });
  return router;
}
