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

/** Relay phone keypad presses and reply to legacy polling clients at the same public URL. */

import { setTimeout } from "node:timers/promises";
import { Router } from "express";
import type { DatabaseSync } from "node:sqlite";
import { writeTransaction } from "../database/transaction.js";
import { HttpError } from "../server/http-error.js";
import { legacyIntCast } from "../services/legacy-scalars.js";
import type { boardDevices } from "../tournaments/board-devices.js";
import { formFields, queryField, smallFormBody } from "./request-form.js";

/** One queued keypad event. The timestamp is Unix seconds and the ID is monotonic within a channel. */
interface Key {
  id: number;
  key: string;
  t: number;
}

/** Keep receipts longer than the delivery queue and the keypad client's retry window, in seconds. */
const receiptLifetime = 120;
const pressIdPattern = /^[a-f0-9]{32}$/;

/** Prepare the relay and serialize pairing checks, receipt lookup and queue writes. */
export function remoteKeyRoutes(db: DatabaseSync, { keypadAllowed }: ReturnType<typeof boardDevices>): Router {
  const router = Router({ caseSensitive: true, strict: true });
  const read = db.prepare("SELECT last, keys FROM remote_key_queues WHERE channel = ?");
  const save = db.prepare(`
    INSERT INTO remote_key_queues (channel, last, keys) VALUES (?, ?, ?)
    ON CONFLICT(channel) DO UPDATE SET last = excluded.last, keys = excluded.keys
  `);
  const expireReceipts = db.prepare("DELETE FROM remote_key_receipts WHERE expires_at <= ?");
  const findReceipt = db.prepare("SELECT key, event_id FROM remote_key_receipts WHERE channel = ? AND press_id = ?");
  const saveReceipt = db.prepare(`
    INSERT INTO remote_key_receipts (channel, press_id, key, event_id, expires_at) VALUES (?, ?, ?, ?, ?)
  `);

  /** Read the committed position and keys, starting a new channel at zero. */
  function queueFor(channel: string): { last: number; keys: Key[] } {
    const row = read.get(channel);
    return row ? { last: Number(row.last), keys: JSON.parse(String(row.keys)) as Key[] } : { last: 0, keys: [] };
  }

  router.all("/php/remote_keys.php", smallFormBody, async (request, response) => {
    const channel = queryField(request, "channel") ?? "main";
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(channel)) throw new HttpError(400, "Invalid channel");
    // The browser probes after a network error, so a transitional PHP deployment never gets an automatic replay.
    if (request.method === "HEAD") {
      response.set("X-Dart-Scorator-Keypad-Idempotency", "1").sendStatus(200);
      return;
    }
    const fields = await formFields(request);
    const action = fields.get("action") ?? queryField(request, "action") ?? "poll";
    if (request.method === "POST" && action === "press") {
      const key = fields.get("key") ?? "";
      // Only a same-origin main keypad may request a reset. The scorer still
      // checks its active automatic visit before forwarding the command.
      if (key === "S") {
        if (channel !== "main" || request.get("X-Recognition") !== "1" ||
            request.get("origin") !== request.protocol + "://" + request.get("host"))
          throw new HttpError(403, "Invalid reset source");
      } else if (!/^[0-9A-KMNOQRZ]$/.test(key)) throw new HttpError(400, "Unknown key");
      const pressId = fields.get("press_id");
      if (pressId !== undefined && !pressIdPattern.test(pressId)) throw new HttpError(400, "Invalid press ID");
      const boardScope = /^t(\d+)-b(\d)$/.exec(channel);
      const id = writeTransaction(db, () => {
        if (boardScope && !keypadAllowed(request.get("X-Keypad-Token"), Number(boardScope[1]), Number(boardScope[2]))) {
          throw new HttpError(403, "This keypad is not paired with this board");
        }
        const now = Math.floor(Date.now() / 1000);
        expireReceipts.run(now);
        if (pressId !== undefined) {
          const previous = findReceipt.get(channel, pressId);
          if (previous) {
            if (previous.key !== key) throw new HttpError(409, "Press ID already belongs to a different key");
            return Number(previous.event_id);
          }
        }
        const { last, keys } = queueFor(channel);
        const next = last + 1;
        keys.push({ id: next, key, t: now });
        save.run(channel, next, JSON.stringify(keys.filter(event => now - event.t <= 30).slice(-200)));
        if (pressId !== undefined) saveReceipt.run(channel, pressId, key, next, now + receiptLifetime);
        return next;
      });
      response.json({ ok: true, id });
      return;
    }
    if (action !== "poll") throw new HttpError(400, "Unknown action");
    const position = queryField(request, "after");
    const after = position === undefined || position === "" ? null : legacyIntCast(position);
    const wait = Math.min(25, Math.max(0, legacyIntCast(queryField(request, "wait"))));
    const deadline = Date.now() + 1000 * wait;
    // A disconnected poll must give back its timer even when no key ever arrives.
    const controller = new AbortController();
    response.once("close", () => controller.abort());
    while (!controller.signal.aborted) {
      const { last, keys } = queueFor(channel);
      const recent = after === null || after > last ? [] : keys.filter(event => event.id > after &&
        (event.key !== "S" || Date.now() - event.t * 1000 <= 2000));
      if (after === null || after > last || recent.length || Date.now() >= deadline) {
        response.json({ keys: recent, last });
        return;
      }
      await setTimeout(80, undefined, { signal: controller.signal }).catch(error => {
        if (!controller.signal.aborted) throw error;
      });
    }
  });
  return router;
}
