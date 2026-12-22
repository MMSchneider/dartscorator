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

/** Stream the optional local services through the installed app's public origin. */

import { request as upstreamRequest, type IncomingHttpHeaders, type IncomingMessage, type Server } from "node:http";
import type { Duplex } from "node:stream";
import { Router } from "express";
import { HttpError } from "./http-error.js";

/** Server-selected upstream addresses. Browser input supplies only the route suffix and query. */
export interface PublicUpstreams {
  vision: URL;
  /** The optional single-camera Vision 2 service, served under /vision2/. */
  vision2?: URL;
  /** Independent Vision 3 tester with its own API and web assets. */
  vision3?: URL;
  commentary: URL;
  keyserver?: URL;
}

const hopByHop = ["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection",
  "te", "trailer", "transfer-encoding", "upgrade"];
// Preserve the previous front server's general body limit for proxied requests.
const proxyBodyLimit = 1024 ** 3;

/** Parse an operator-provided HTTP authority, leaving paths and protocols under server control. */
function upstreamAddress(authority: string): URL {
  if (!/^(?:[a-z0-9._-]+|\[[0-9a-f:]+\])(?::[0-9]+)?$/i.test(authority)) throw new Error("Invalid local service address");
  return new URL("http://" + authority);
}

/** Read the same address settings used by the transitional Docker installation. */
export function publicUpstreams(env: NodeJS.ProcessEnv = process.env): PublicUpstreams {
  const keyserver = env.DARTS_KEYSERVER_ENDPOINT ||
    (env.DARTS_KEYSERVER_PORT ? "host.docker.internal:" + env.DARTS_KEYSERVER_PORT : "");
  return {
    vision: upstreamAddress(env.DARTS_VISION_ENDPOINT || "vision:8001"),
    vision2: env.DARTS_VISION2_ENDPOINT ? upstreamAddress(env.DARTS_VISION2_ENDPOINT) : undefined,
    vision3: env.DARTS_VISION3_ENDPOINT ? upstreamAddress(env.DARTS_VISION3_ENDPOINT) : undefined,
    commentary: upstreamAddress("127.0.0.1:" + (env.DARTS_COMMENTARY_PORT || "8096")),
    keyserver: keyserver ? upstreamAddress(keyserver) : undefined,
  };
}

/** Strip connection-specific headers and any fields nominated by the sender's Connection header. */
function endToEnd(headers: IncomingHttpHeaders): IncomingHttpHeaders {
  const result = { ...headers };
  for (const key of hopByHop.concat((headers.connection ?? "").toLowerCase().split(",").map(token => token.trim()))) {
    delete result[key];
  }
  return result;
}

/** Build the headers seen by local services with forwarded metadata from the actual connection. */
function requestHeaders(request: IncomingMessage, target: URL): IncomingHttpHeaders {
  const headers = endToEnd(request.headers);
  delete headers.forwarded;
  for (const key of Object.keys(headers)) {
    if (key.startsWith("x-forwarded-")) delete headers[key];
  }
  return { ...headers, host: target.host, "x-forwarded-host": request.headers.host,
    "x-forwarded-proto": "http", "x-forwarded-for": request.socket.remoteAddress };
}

/** Rewrite absolute backend redirects to their corresponding path on the public server. */
function rewriteLocation(headers: IncomingHttpHeaders, target: URL, backend: string, publicPath: string): void {
  const location = headers.location;
  if (!location) return;
  const redirected = URL.parse(location, target);
  if (redirected?.origin === target.origin && redirected.pathname.startsWith(backend)) {
    headers.location = publicPath + redirected.pathname.slice(backend.length) + redirected.search + redirected.hash;
  }
}

/** Proxy HTTP requests and responses, including multipart uploads, audio ranges and Vision camera streams. */
export function publicHttpProxy(upstreams: PublicUpstreams): Router {
  const router = Router();
  // Public prefix -> service, the service's own path for the prefix and its idle timeout. Vision 2 serves its page,
  // API, server-sent events and camera stream under one prefix, so the page can use relative URLs.
  const routes = [
    { publicPath: "/vision-api/", target: upstreams.vision, backend: "/api/", timeout: 300_000 },
    { publicPath: "/vision2/", target: upstreams.vision2, backend: "/", timeout: 300_000 },
    { publicPath: "/vision3/", target: upstreams.vision3, backend: "/", timeout: 300_000 },
    { publicPath: "/commentary-api/", target: upstreams.commentary, backend: "/", timeout: 12_000 },
  ];
  router.use((request, response, next) => {
    const url = request.url;
    for (const version of ["vision2", "vision3"] as const) {
      const prefix = "/" + version;
      if (upstreams[version] && (url === prefix || url.startsWith(prefix + "?"))) {
        response.redirect(308, prefix + "/" + url.slice(prefix.length));
        return;
      }
    }
    const route = routes.find(candidate => url.startsWith(candidate.publicPath));
    if (!route?.target) return next();
    const { publicPath, target, backend, timeout } = route;
    if (Number(request.headers["content-length"]) > proxyBodyLimit) throw new HttpError(413, "Request body is too large");
    const upstream = upstreamRequest(target, {
      method: request.method, path: backend + url.slice(publicPath.length), headers: requestHeaders(request, target),
    });
    upstream.setTimeout(timeout, () => upstream.destroy(new HttpError(504, "The local service timed out")));
    upstream.once("error", error => {
      if (response.destroyed) return;
      if (response.headersSent) response.destroy();
      else next(error instanceof HttpError ? error : new HttpError(502, "The local service is unavailable"));
    });
    upstream.once("response", reply => {
      const headers = endToEnd(reply.headers);
      rewriteLocation(headers, target, backend, publicPath);
      response.writeHead(reply.statusCode ?? 502, headers);
      reply.once("error", () => response.destroy());
      reply.pipe(response);
    });
    response.once("close", () => upstream.destroy());
    let bytes = 0;
    request.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > proxyBodyLimit) upstream.destroy(new HttpError(413, "Request body is too large"));
    });
    request.pipe(upstream);
  });
  return router;
}

/** Confirm an upgrade came from an allowed route and relay the handshake and remaining bytes bidirectionally. */
export function attachPublicSockets(server: Server, upstreams: PublicUpstreams, wlan?: import("ws").WebSocketServer): () => void {
  const clients = new Set<Duplex>();
  server.on("upgrade", (request, socket, head) => {
    const [path] = (request.url ?? "").split("?", 1);
    if (wlan && path === "/wlan-keypads") {
      wlan.handleUpgrade(request, socket, head, peer => wlan.emit("connection", peer, request));
      return;
    }
    const vision = path === "/vision-api/detection/ws";
    const target = vision ? upstreams.vision : path === "/keyserver-ws" ? upstreams.keyserver : undefined;
    socket.on("error", () => socket.destroy());
    if (!target || request.headers.upgrade?.toLowerCase() !== "websocket") {
      socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      return;
    }

    clients.add(socket);
    const upstream = upstreamRequest(target, {
      path: (vision ? "/api/detection/ws" : "/") + (request.url ?? "").slice(path.length),
      headers: { ...requestHeaders(request, target), connection: "Upgrade", upgrade: "websocket" },
    });
    const deadline = setTimeout(() => upstream.destroy(), 5000);
    socket.once("close", () => { clients.delete(socket); clearTimeout(deadline); upstream.destroy(); });
    upstream.once("error", () => {
      clearTimeout(deadline);
      if (!socket.destroyed) socket.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    });
    upstream.once("response", reply => {
      clearTimeout(deadline);
      reply.resume();
      socket.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
    });
    upstream.once("upgrade", (reply, peer, pending) => {
      clearTimeout(deadline);
      if (socket.destroyed) { peer.destroy(); return; }
      let handshake = "HTTP/1.1 101 Switching Protocols\r\n";
      for (let index = 0; index < reply.rawHeaders.length; index += 2) {
        handshake += reply.rawHeaders[index] + ": " + reply.rawHeaders[index + 1] + "\r\n";
      }
      socket.write(handshake + "\r\n");
      if (pending.length) socket.write(pending);
      if (head.length) peer.write(head);
      socket.once("close", () => peer.destroy());
      peer.once("close", () => socket.destroy());
      peer.once("error", () => socket.destroy());
      peer.pipe(socket).pipe(peer);
    });
    upstream.end();
  });
  return () => { for (const client of clients) client.destroy(); };
}
