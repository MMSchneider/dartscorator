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

import { randomBytes } from "node:crypto";
import type { Request, Response } from "express";

const cookieName = "dartscorator_name_preview";
const previewLifetime = 15 * 60 * 1000;
const sessionLimit = 4;
const previewLimit = 128;
const byteLimit = 32 * 1024 * 1024;
const tokenFormat = /^[a-f0-9]{32}$/;

interface Preview {
  session: string;
  name: string;
  voice: string;
  wav: Buffer;
  expires: number;
}

function sessionCookie(request: Request) {
  const prefix = cookieName + "=";
  return request.headers.cookie?.split(";").map(value => value.trim()).find(value => value.startsWith(prefix))?.slice(prefix.length);
}

export function playerNamePreviews() {
  const previews = new Map<string, Preview>();
  let bytes = 0;
  const remove = (token: string, preview: Preview) => {
    previews.delete(token);
    bytes -= preview.wav.byteLength;
  };

  return {
    remember(request: Request, response: Response, name: string, voice: string, wav: Buffer) {
      const now = Date.now();
      const cookie = sessionCookie(request);
      const recent: [string, Preview][] = [];
      for (const [token, preview] of previews) {
        if (preview.expires < now) remove(token, preview);
        else if (preview.session === cookie) recent.push([token, preview]);
      }
      const session = recent.length && cookie ? cookie : randomBytes(32).toString("hex");
      if (session !== cookie) response.cookie(cookieName, session, { httpOnly: true, sameSite: "strict", secure: request.secure });
      if (recent.length >= sessionLimit) remove(...recent[0]);
      for (const [token, preview] of previews) {
        if (previews.size < previewLimit && bytes + wav.byteLength <= byteLimit) break;
        remove(token, preview);
      }
      const token = randomBytes(16).toString("hex");
      previews.set(token, { session, name, voice, wav, expires: now + previewLifetime });
      bytes += wav.byteLength;
      return token;
    },
    get(request: Request, token: unknown, name: string, voice: string) {
      if (typeof token !== "string" || !tokenFormat.test(token)) return undefined;
      const preview = previews.get(token);
      return preview && preview.expires >= Date.now() && preview.name === name && preview.voice === voice &&
        preview.session === sessionCookie(request) ? preview.wav : undefined;
    },
  };
}
