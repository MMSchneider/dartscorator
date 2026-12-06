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

/** Serve only the browser assets distributed with the app, even with a mounted source checkout. */

import { realpathSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { Router } from "express";
import { libraryRelative } from "../services/sound-library.js";
import { HttpError } from "./http-error.js";

const libraryPrefix = `audio/${libraryRelative}/`;
const rootFiles = new Set(["VERSION", "favicon.ico", "settings.js", "dartscorator_commentary_rules.json",
  "data/limited_dart_finishes_modified.json"]);
const trees = new Map([
  ["css", new Set([".css"])],
  ["js", new Set([".js"])],
  ["images", new Set([".png", ".jpg", ".jpeg", ".gif", ".svg", ".ico", ".webp", ".avif"])],
  ["docs/images", new Set([".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp"])],
  ["public", new Set([".css", ".png", ".jpg", ".jpeg", ".svg", ".ico", ".webp", ".woff", ".woff2"])],
  ["audio/packs", new Set([".wav", ".json"])],
  ["audio/library", new Set([".wav"])],
  ["audio/events/library", new Set([".wav"])],
]);
const revalidate = new Set([".html", ".js", ".css", ".json"]);
const retired = /^\/php\/(?:generatePlayerAverageChart|generateStaticChart|getAllGames|getGameCompletion|getPlayerAverageHistory|player_stats|load_selected_players)\.php$/;

/** Match asset paths by directory and extension. Root pages are the only published HTML files. */
function publishedAsset(path: string): boolean {
  if (rootFiles.has(path) || /^[a-z][a-z0-9_-]*\.html$/i.test(path)) return true;
  for (const [prefix, extensions] of trees) {
    if (path.startsWith(prefix + "/") && extensions.has(extname(path).toLowerCase())) return true;
  }
  return false;
}

/** Decode once and reject hidden files, encoded separators and ambiguous path segments. */
function assetPath(raw: string): string {
  if (raw === "/") return "index.html";
  const parts = raw.slice(1).split("/").map(part => {
    const decoded = decodeURIComponent(part);
    if (/^[.]|[\/\\:\x00-\x1f\x7f]|[. ]$/.test(decoded)) throw new HttpError(403, "Forbidden");
    return decoded;
  });
  return parts.join("/");
}

/** Add public assets before the API middleware so file reads remain available during database restore. */
export function publicAssetRoutes(appRoot: string, soundLibraryDirectory: string): Router {
  const root = realpathSync(appRoot);
  const router = Router();
  router.use(async (request, response, next) => {
    const raw = request.path;
    let path: string;
    try { path = assetPath(raw); }
    catch (error) {
      if (error instanceof URIError) throw new HttpError(400, "Invalid request path");
      throw error;
    }
    if (retired.test("/" + path)) throw new HttpError(410, "Gone");
    if (/^(?:api|php)(?:\/|$)/.test(path) && path === raw.slice(1)) {
      // Only registered Node handlers can answer API URLs. The PHP tree never goes to the file server.
      if (/^php\/(?:lib|audio\/lib)(?:\/|$)/.test(path)) throw new HttpError(403, "Forbidden");
      return next();
    }

    if (!publishedAsset(path)) throw new HttpError(403, "Forbidden");
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.set("Allow", "GET, HEAD");
      throw new HttpError(405, "Use GET or HEAD");
    }
    // The persistent library can live outside the application. The same allowlist and link checks apply there.
    const libraryRoot = path.startsWith(libraryPrefix) ? await realpath(soundLibraryDirectory).catch(() => undefined) : null;
    if (libraryRoot === undefined) throw new HttpError(404, "Not found");
    const assetRoot = libraryRoot ?? root;
    const relativeAsset = libraryRoot ? path.slice(libraryPrefix.length) : path;
    const file = join(assetRoot, relativeAsset);
    const canonical = await realpath(file).catch(() => undefined);
    if (!canonical) throw new HttpError(404, "Not found");
    // Applying the allowlist to the requested path alone would expose private symlink targets.
    if (canonical !== file) throw new HttpError(403, "Forbidden");
    const info = await stat(canonical).catch(() => undefined);
    if (!info?.isFile()) throw new HttpError(404, "Not found");
    const cache = revalidate.has(extname(path).toLowerCase()) ? "no-cache" : "public, max-age=3600";
    response.set("Cache-Control", cache);
    // The core disables JSON ETags. Set a weak validator only for the static representation.
    response.set("ETag", `W/"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`);
    response.set("X-Content-Type-Options", "nosniff");
    // Apply Express's dotfile check below the asset root. The installation itself may be under .local.
    response.sendFile(relativeAsset, { root: assetRoot, cacheControl: false, dotfiles: "deny" }, error => {
      if (!error) return;
      if (response.headersSent) { next(error); return; }
      const status = (error as Error & { status?: number }).status;
      next(new HttpError(status === 416 ? 416 : 404, status === 416 ? "Range not satisfiable" : "Not found"));
    });
  });
  return router;
}
