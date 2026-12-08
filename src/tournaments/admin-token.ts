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

/** Issue and verify tournament admin and keypad tokens using a SQLite-specific signing key. */

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { HttpError } from "../server/http-error.js";

/** Time to live for admin tokens, in seconds. Keypad pairings last for 14 days. */
export const adminTokenSeconds = 1800;
const keypadTokenSeconds = 14 * 24 * 60 * 60;

/** The signed fields shared by both types of tournament tokens. The expiry is Unix seconds. */
interface TokenFields {
  t: number;
  e: number;
  k?: "keypad";
  b?: number;
  c?: string;
}

/** Prepare signing and verification. Issue tokens inside a write transaction so the key is initialized atomically. */
export function tournamentTokens(db: DatabaseSync) {
  const read = db.prepare("SELECT signing_key FROM tournament_token_key WHERE singleton = 1");
  const insert = db.prepare("INSERT INTO tournament_token_key (singleton, signing_key) VALUES (1, ?)");

  /** Sign an already scoped payload in the format expected by the existing clients. */
  function sign(payload: TokenFields): string {
    // The preview and legacy app can contain unrelated tournaments with the same numeric ID.
    // This key is initialized independently of PHP's secret to keep their tokens isolated.
    let key = read.get()?.signing_key as Uint8Array | undefined;
    if (!key) {
      key = randomBytes(32);
      insert.run(key);
    }
    const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
    const signature = createHmac("sha256", key).update(body).digest("hex");
    return `${body}.${signature}`;
  }

  /** Return signed, unexpired fields for this tournament, without creating a key on a read. */
  function verify(token: string | undefined, id: number): TokenFields | undefined {
    const parts = token?.split(".");
    if (parts?.length !== 2) return;
    const [body, digest] = parts;
    if (!/^[\w-]+$/.test(body) || !/^[0-9a-f]{64}$/.test(digest)) return;
    const key = read.get()?.signing_key as Uint8Array | undefined;
    if (!key) return;
    const expected = createHmac("sha256", key).update(body).digest();
    if (!timingSafeEqual(expected, Buffer.from(digest, "hex"))) return;
    try {
      const fields = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as TokenFields | null;
      if (fields?.t === id && Number.isSafeInteger(fields.e) && fields.e >= Math.floor(Date.now() / 1000)) return fields;
    } catch {
      // Invalid payloads fail verification just like malformed signatures.
    }
  }

  /** Issue a 30-minute token scoped to one tournament. */
  const issueAdmin = (id: number) => sign({ t: id, e: Math.floor(Date.now() / 1000) + adminTokenSeconds });

  /** Test for admin authority. A keypad token never authorizes an admin action. */
  const isAdmin = (token: string | undefined, id: number) => {
    const fields = verify(token, id);
    return fields !== undefined && fields.k === undefined;
  };

  /** Reject missing, expired or out-of-scope admin credentials with the legacy HTTP error. */
  const requireAdmin = (token: string | undefined, id: number) => {
    if (!isAdmin(token, id)) throw new HttpError(401, "Enter the admin PIN first");
  };

  /** Issue a token scoped to one pairing, which the relay must also check against the current registration. */
  const issueKeypad = (id: number, board: number, client: string) =>
    sign({ t: id, b: board, c: client, k: "keypad", e: Math.floor(Date.now() / 1000) + keypadTokenSeconds });

  /** Return the client ID for a signed keypad token scoped to this board. */
  const keypadClient = (token: string | undefined, id: number, board: number) => {
    const fields = verify(token, id);
    return fields?.k === "keypad" && fields.b === board && typeof fields.c === "string" ? fields.c : undefined;
  };

  return { issueAdmin, isAdmin, requireAdmin, issueKeypad, keypadClient };
}
