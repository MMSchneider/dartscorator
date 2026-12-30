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
import { rmSync, existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { timingSafeEqual, createHash } from "node:crypto";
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
export function recognition(dir: string, main: { page: string }, test = false, development = false, boardApp = "") {
  const router = express.Router();
  const file = (name: string) => join(dir, name);
  const read = (name: string) => readFileSync(file(name), "utf8").trim();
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
  /** Persist a fence before accepting a game lease. Never restore an uncertain delivery. */
  function fence(value: string) {
    writeFileSync(file("pending.tmp"), value, { mode: 0o600 });
    renameSync(file("pending.tmp"), file("pending"));
  }
  /** Invalidate old event scopes even after crash or reconnect. */
  function reset(reason = "") {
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
  router.use(
    (req, res, next) => {
      if (
        !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress || "") ||
        !/^(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$/.test(req.headers.host || "") ||
        req.headers.forwarded ||
        req.headers["x-forwarded-for"] ||
        (req.method !== "GET" && !req.is("application/json")) ||
        req.headers["x-recognition"] !== "1" ||
        (req.headers.origin && req.headers.origin !== "http://" + req.headers.host)
      )
        return res.sendStatus(403);
      next();
    },
    express.json({ limit: "8kb", inflate: false }),
  );
  // Local setup may identify the prerequisite app before pairing. Never expose provider metadata here.
  router.get("/help", (_req, res) => res.json({
    boardApp: /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,47}$/.test(boardApp) ? boardApp : "",
  }));
  router.get("/", (_req, res) => res.json({ available: enabled }));
  router.post("/", (req, res) => {
    const b = req.body,
      token = /^Bearer ([a-f0-9]{64})$/.exec(req.get("authorization") || "")?.[1] || "",
      deny = (code = 409) => res.sendStatus(code);
    const now = Date.now();
    if (!b || typeof b.action !== "string") return deny(400);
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
    if (owner && (!online() || now > lease || (!training && owner !== main.page))) reset("review");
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
        reset(owner ? "review" : error);
        pairedHash = p.hash;
        instance = b.instance;
        name = r.name;
        version = r.version;
        simulation = r.simulation;
        caps = r.capabilities;
        state = "unknown";
      } else {
        if (!instance || instance !== b.instance || !online()) return deny();
        if (
          !exact(b, "action protocolVersion boardId providerId instance" + (b.event === undefined ? "" : " event"))
        )
          return deny(400);
        if (b.event !== undefined) {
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
          if (!visit.apply(e)) {
            reset("review");
            return deny();
          }
          if (e.type === "board.status") state = e.state;
          if (e.type === "disconnected" || visit.review) {
            state = "offline";
            reset("review");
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
    const admin = matches(token, read("admin")),
      host = admin || matches(token, read("host"));
    if (!host) return deny(403);
    if (b.action === "status") {
      if (!admin) return res.json({ enabled, online: online(), simulation, test, review: !!error });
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
      reset(owner ? "review" : error);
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
    if (b.action === "claim") {
      if (error && b.review !== true) return deny();
      delivery = recipient = "";
      if (!enabled || !online() || owner || (simulation && (!test || b.test !== true))) return deny();
      reset();
      training = b.training === true;
      owner = b.page;
      context = b.context;
      lease = now + 5000;
      fence("claimed");
      return res.json({ sessionId, simulation });
    }
    if (!owner || owner !== b.page || sessionId !== b.sessionId) return deny();
    if (b.action === "pause" || context !== b.context) {
      reset("review");
      return res.json({ paused: true });
    }
    lease = now + (visit.sealed ? 60000 : 5000);
    if (b.action === "poll")
      return res.json({
        visitId: visit.visitId,
        ready: visit.ready,
        sealed: visit.sealed,
        slots: visit.slots,
        state,
      });
    if (b.action !== "consume" || !visit.sealed || b.visitId !== visit.visitId) return deny();
    // Commit before delivery. A lost response means manual review, never a retry.
    const slots = visit.slots;
    fence(visit.visitId);
    delivery = visit.visitId;
    recipient = owner;
    reset("review");
    return res.json({ slots });
  });
  return router;
}
