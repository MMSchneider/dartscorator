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

/** Host-local keypad credentials and exclusive, live scoring subscriptions. */
import { createHmac, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { WebSocket, WebSocketServer } from "ws";

/** Bound the intensity byte, packed RGB and preferred link before forwarding to hardware. */
function validPanel(line: unknown) {
  const match = typeof line === "string" && /^DS:panel:(\d{1,3}):(\d{1,8}):(usb|wlan)$/.exec(line);
  return Boolean(match && Number(match[1]) <= 255 && Number(match[2]) <= 0xffffff);
}

/** The separate firmware authorization key is shared over USB only. Older pairings lack it. */
interface Pairing { name: string; debounce?: number; digest: string; updateKey?: string }
/** A scorer can reserve one keypad through temporary device outages. */
interface Screen { channel: string; id: string; admin: boolean }

/** Hash the random per-device secret before saving or comparing it. */
function digest(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Serve the dedicated upgrade path on the existing public listener. */
export function wlanKeypads(directory: string) {
  const file = join(directory, "wlan-keypads.json");
  const paired = new Map<string, Pairing>(existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : []);
  const devices = new Map<string, WebSocket>();
  const screens = new Map<WebSocket, Screen>();
  const pending = new Map<string, Pairing & { expires: number }>();
  const hub = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  const alive = new Map<WebSocket, number>();

  // Bind the nonce and the transfer to a single live connection. Never resume a
  // partial image on another socket, even for the same paired hardware ID.
  // Display metadata is independent of permission to write an inactive app slot.
  const panels = new WeakMap<WebSocket, string>();
  const firmware = new WeakMap<WebSocket, { target: string; version?: string }>();
  const capabilities = new Map<WebSocket, { nonce: string; capacity: number; target: string }>();
  const uploads = new Map<string, {
    client: WebSocket; pad: WebSocket; left: number; waiting: boolean; last: number;
  }>();

  /** Release both sides on failure. A disconnect makes the ESP abort its inactive slot. */
  function finish(id: string, installed = false) {
    const job = uploads.get(id);
    if (!job) return;
    uploads.delete(id);
    job.client.send(JSON.stringify({ type: installed ? "installed" : "failed", id }));
    // An acknowledgement precedes the reboot. Only a fresh login can confirm the new version.
    if (installed && devices.get(id) === job.pad) devices.delete(id);
    if (!installed) job.pad.terminate();
    publish();
  }

  /** Sign only a local operator's selected image for the nonce of an unused keypad. */
  function startUpload(client: WebSocket, id: string, size: number, hash: string, target: string) {
    const pad = devices.get(id);
    const info = pad && capabilities.get(pad);
    const key = paired.get(id)?.updateKey;
    if (!pad || !info || !key || info.target !== target || owner(id) || uploads.has(id) ||
        [...uploads.values()].some(job => job.client === client) ||
        !Number.isSafeInteger(size) || size < 1024 || size > info.capacity ||
        typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) {
      client.send(JSON.stringify({ type: "failed", id }));
      return;
    }
    const mac = createHmac("sha256", key).update(info.nonce + ":" + size + ":" + hash).digest("hex");
    capabilities.delete(pad);
    uploads.set(id, { client, pad, left: size, waiting: true, last: Date.now() });
    pad.send("OTA:" + JSON.stringify({ size, hash, mac }));
    publish();
  }

  /** Replace the private registry atomically before accepting the new secret. */
  function save(id: string, value?: Pairing) {
    const next = new Map(paired);
    if (value) next.set(id, value);
    else next.delete(id);
    mkdirSync(directory, { recursive: true });
    writeFileSync(file + ".tmp", JSON.stringify([...next]), { mode: 0o600 });
    renameSync(file + ".tmp", file);
    if (value) paired.set(id, value);
    else paired.delete(id);
  }

  /** Return the only socket allowed to receive a device's keypresses. */
  function owner(id: string) {
    return [...screens].find(([, screen]) => screen.id === id);
  }

  /** Send public identity and routing state, never pairing secrets. */
  function publish() {
    const pads = [...paired].map(([id, { name, debounce = 0 }]) => ({
      id, name, debounce, online: devices.has(id), channel: owner(id)?.[1].channel, updating: uploads.has(id),
      panel: panels.get(devices.get(id)!),
      ...firmware.get(devices.get(id)!),
      capacity: capabilities.get(devices.get(id)!)?.capacity
    }));
    for (const [peer, screen] of screens)
      peer.send(JSON.stringify({ type: "pads", pads, selected: screen.id }));
  }

  const timer = setInterval(() => {
    for (const [id, job] of uploads) if (Date.now() - job.last > 25000) finish(id);
    for (const [id, entry] of pending) if (entry.expires < Date.now()) pending.delete(id);
    for (const [peer, last] of alive) {
      if (Date.now() - last >= 45000)
        peer.terminate();
      else peer.ping();
    }
  }, 15000);
  timer.unref();

  hub.on("connection", (peer, request) => {
    const origin = request.headers.origin;
    const browser = origin === "http://" + request.headers.host || origin === "https://" + request.headers.host;
    // ESP32 clients may include a default Origin. Only same-origin browsers can register screens.
    const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(request.socket.remoteAddress ?? "");
    const admin = browser && local && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin ?? "");
    let device = "";
    // Independent timestamps keep rapid sequences such as Triple, 20 intact.
    const presses = new Map<string, number>();
    // Give each new connection a full handshake window even just before the heartbeat tick.
    const handshake = setTimeout(() => peer.terminate(), 10000);
    handshake.unref();
    alive.set(peer, Date.now());
    peer.on("pong", () => alive.set(peer, Date.now()));
    peer.on("error", () => peer.terminate());
    peer.on("close", () => {
      clearTimeout(handshake);
      alive.delete(peer);
      capabilities.delete(peer);
      for (const [id, job] of uploads) if (peer === job.client || peer === job.pad) finish(id);
      if (devices.get(device) === peer) devices.delete(device);
      screens.delete(peer);
      publish();
    });
    peer.on("message", (raw, binary) => {
      if (binary) {
        const transfer = [...uploads].find(([, job]) => job.client === peer);
        if (!transfer || !Buffer.isBuffer(raw)) return peer.close(1008);
        const [id, job] = transfer;
        if (job.waiting || raw.length !== Math.min(job.left, 4096) || !raw.length) return finish(id);
        job.waiting = true;
        job.left -= raw.length;
        job.last = Date.now();
        job.pad.send(raw);
        return;
      }
      const line = raw.toString();
      if (device) {
        const job = uploads.get(device);
        if (job && job.pad === peer) {
          if (line === "installed" && !job.left) finish(device, true);
          else if (line === "next" && job.waiting && job.left) {
            job.waiting = false;
            job.client.send(JSON.stringify({ type: "next", id: device, left: job.left }));
          }
          return;
        }
        if (devices.get(device) === peer && validPanel(line) && panels.get(peer) !== line) {
          panels.set(peer, line);
          publish();
        }
        if (devices.get(device) === peer && /^[0-9A-SZ]$/.test(line)) {
          const now = Date.now();
          if (now - (presses.get(line) ?? 0) < (paired.get(device)?.debounce ?? 0)) return;
          presses.set(line, now);
          const target = owner(device);
          if (target) target[0].send(JSON.stringify({ type: "key", id: device, key: line }));
          else for (const [client, info] of screens) {
            if (!info.channel) client.send(JSON.stringify({ type: "test-key", id: device, key: line }));
          }
        }
        return;
      }
      try {
        const msg = JSON.parse(line);
        const id = typeof msg.id === "string" && /^[A-F0-9]{12}$/.test(msg.id) ? msg.id : "";
        const screen = screens.get(peer);
        if (!screen) {
          if (msg.type === "auth" && id && typeof msg.token === "string") {
            const hash = digest(msg.token);
            const setup = pending.get(id);
            if (setup && setup.expires > Date.now() && setup.digest === hash) {
              save(id, { name: setup.name, debounce: paired.get(id)?.debounce, digest: hash, updateKey: setup.updateKey });
              pending.delete(id);
              for (const [client, info] of screens)
                if (info.admin) client.send(JSON.stringify({ type: "paired", id }));
            }
            if (paired.get(id)?.digest !== hash) return peer.terminate();
            device = id;
            devices.get(id)?.terminate();
            devices.set(id, peer);
            if (["DartKeyboard-S3-LED", "DartKeyboard-S3-TFT", "DartKeyboard-Classic-TFT", "DartKeyboard-Classic-USB-WLAN"].includes(msg.target)) {
              const version = typeof msg.version === "string" && /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(msg.version) ? msg.version : undefined;
              firmware.set(peer, { target: msg.target, version });
            }
            if (paired.get(id)?.updateKey && typeof msg.nonce === "string" && /^[a-f0-9]{32}$/.test(msg.nonce) &&
                Number.isInteger(msg.capacity) && msg.capacity > 0 && firmware.has(peer) &&
                msg.capacity <= (msg.target.startsWith("DartKeyboard-Classic-") ? 0x1f0000 : 0x640000)) {
              capabilities.set(peer, { nonce: msg.nonce, capacity: msg.capacity, target: msg.target });
            }
            peer.send("ready");
          } else if (browser && msg.type === "watch") {
            screens.set(peer, { channel: "", id: "", admin });
            const hosts = admin ? Object.values(networkInterfaces()).flat().filter(a => a && !a.internal && a.family === "IPv4")
              .map(a => a!.address) : [];
            peer.send(JSON.stringify({ type: "setup", admin, hosts }));
          } else if (browser && msg.type === "join" && typeof msg.channel === "string" &&
                     /^[A-Za-z0-9_-]{1,40}$/.test(msg.channel)) {
            screens.set(peer, { channel: msg.channel, id: "", admin: false });
          } else return peer.terminate();
          clearTimeout(handshake);
        } else if (screen.admin && id && msg.type === "upload") {
          return startUpload(peer, id, msg.size, msg.hash, msg.target);
        } else if (id && uploads.has(id)) {
          peer.send(JSON.stringify({ type: "denied" }));
        } else if (!screen.channel && msg.type === "panel" && validPanel(msg.panel) && !owner(id)) {
          const pad = devices.get(id);
          if (!pad || !firmware.has(pad)) return peer.send(JSON.stringify({ type: "denied" }));
          if (panels.has(pad)) pad.send(msg.panel);
          else {
            // Legacy firmware supports volatile brightness and background commands only.
            const [, , value, rgb] = msg.panel.split(":").map(Number);
            pad.send(JSON.stringify({ cmd: "b", value }));
            pad.send(JSON.stringify({ cmd: "bg", r: rgb >> 16, g: (rgb >> 8) & 255, b: rgb & 255 }));
          }
          return;
        } else if (!screen.channel && paired.has(id) && msg.type === "configure" &&
                   typeof msg.name === "string" && msg.name.trim() && msg.name.length <= 40 &&
                   Number.isInteger(msg.debounce) && msg.debounce >= 0 && msg.debounce <= 500) {
          save(id, { ...paired.get(id)!, name: msg.name.trim(), debounce: msg.debounce });
        } else if (screen.admin && id && msg.type === "pair" && typeof msg.name === "string" &&
                   msg.name.trim() && msg.name.length <= 40 && !owner(id)) {
          const token = randomBytes(32).toString("hex");
          const updateKey = randomBytes(32).toString("hex");
          pending.set(id, { updateKey, name: msg.name.trim(), digest: digest(token), expires: Date.now() + 120000 });
          peer.send(JSON.stringify({ type: "secret", id, token, updateKey }));
        } else if (screen.admin && id && msg.type === "forget" && !owner(id)) {
          save(id);
          pending.delete(id);
          devices.get(id)?.terminate();
        } else if (screen.channel && msg.type === "select" && (msg.id === "" ||
                   (paired.has(id) && (!owner(id) || screen.id === id)))) {
          screen.id = id;
        } else if (screen.id && msg.type === "feedback" && msg.id === screen.id) {
          const data = JSON.stringify(msg.data);
          if (typeof msg.data?.cmd === "string" && Buffer.byteLength(data) <= 512)
            devices.get(screen.id)?.send(data);
          return;
        } else peer.send(JSON.stringify({ type: "denied" }));
        publish();
      } catch {
        peer.close(1008);
      }
    });
  });
  return {
    hub,
    /** Stop heartbeat and release upgraded connections during server shutdown. */
    close() {
      clearInterval(timer);
      for (const peer of hub.clients) peer.terminate();
      hub.close();
    }
  };
}
