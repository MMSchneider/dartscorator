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

import { raw, type Request } from "express";
import { HttpError } from "../server/http-error.js";

export const smallFormBody = raw({
  type: ["application/x-www-form-urlencoded", "multipart/form-data"], limit: "64kb",
});

export async function formFields(request: Request): Promise<Map<string, string>> {
  return new Map(await formEntries(request));
}

export async function formEntries(request: Request): Promise<[string, string][]> {
  const fields: [string, string][] = [];
  const type = request.get("content-type");
  if (request.method !== "POST" || !type || !Buffer.isBuffer(request.body)) return fields;
  const form = await new globalThis.Request("http://localhost", {
    method: "POST",
    headers: { "Content-Type": type },
    body: Uint8Array.from(request.body),
  }).formData().catch(() => { throw new HttpError(400, "Invalid form data"); });
  for (const [field, value] of form) {
    if (typeof value === "string") fields.push([field, value]);
  }
  return fields;
}

export function queryField(request: Request, name: string): string | undefined {
  const value = request.query[name];
  const last = Array.isArray(value) ? value.at(-1) : value;
  return typeof last === "string" ? last : undefined;
}
