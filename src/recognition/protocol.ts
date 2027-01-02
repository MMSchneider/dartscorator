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

/** Version 1 accepts physical segments, never provider-calculated points. */
export const id = (v: unknown): v is string =>
  typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(v);
export const capabilities = ["segments", "corrections", "takeout", "position", "manualReset"];
export const states = ["reachable", "running", "compatible", "waiting", "unknown", "offline"];
/** Identifiers are scoped to a server-issued session and visit. */
type Envelope = {
  protocolVersion: 1;
  providerId: string;
  boardId: string;
  sessionId: string;
  visitId: string;
  eventId: string;
  observedAt: string;
};
/** Slots are physical order, including explicit misses (0 x 1). */
export type Hit = {
  slot: number;
  dartId: string;
  revision: number;
  segment: { number: number; multiplier: number };
  position?: { x: number; y: number; unit: "double-radius" };
};
export type BoardEvent = Envelope &
  (
    | { type: "board.ready" | "takeout.started" | "takeout.finished" | "disconnected" | "resynchronized" }
    | { type: "board.status"; state: string }
    | ({ type: "dart.detected" | "dart.corrected" } & Hit)
    | ({ type: "dart.withdrawn" } & Pick<Hit, "slot" | "dartId" | "revision">)
  );
/** Refuse extra fields so diagnostics cannot inadvertently echo opaque payloads. */
export function exact(o: any, keys: string): boolean {
  return (
    !!o &&
    typeof o === "object" &&
    !Array.isArray(o) &&
    Object.keys(o).sort().join(" ") === keys.split(" ").sort().join(" ")
  );
}
/** Validate wire data before retaining any part of a frame. */
export function valid(e: any): e is BoardEvent {
  if (
    !e ||
    e.protocolVersion !== 1 ||
    ![e.providerId, e.boardId, e.sessionId, e.visitId, e.eventId].every(id) ||
    typeof e.observedAt !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(e.observedAt) ||
    !Number.isFinite(Date.parse(e.observedAt))
  )
    return false;
  let keys = "protocolVersion providerId boardId sessionId visitId eventId observedAt type";
  if (["board.ready", "takeout.started", "takeout.finished", "disconnected", "resynchronized"].includes(e.type))
    return exact(e, keys);
  if (e.type === "board.status") return states.includes(e.state) && exact(e, keys + " state");
  if (!id(e.dartId) || ![1, 2, 3].includes(e.slot) || !Number.isSafeInteger(e.revision) || e.revision < 1)
    return false;
  keys += " dartId revision slot";
  if (e.type === "dart.withdrawn") return exact(e, keys);
  if (!["dart.detected", "dart.corrected"].includes(e.type) || !exact(e.segment, "number multiplier"))
    return false;
  const { number: n, multiplier: m } = e.segment,
    p = e.position;
  if (
    !Number.isInteger(n) ||
    ![1, 2, 3].includes(m) ||
    !((n === 0 && m === 1) || (n >= 1 && n <= 20) || (n === 25 && m <= 2))
  )
    return false;
  if (
    p !== undefined &&
    (!exact(p, "x y unit") || p.unit !== "double-radius" || ![p.x, p.y].every(Number.isFinite))
  )
    return false;
  return exact(e, keys + " segment" + (p === undefined ? "" : " position"));
}

/** One mutable draft per visit. A sealed draft is immutable until consumed or discarded. */
export class Visit {
  readonly visitId = crypto.randomUUID();
  slots: Hit[] = [];
  seen = new Set<string>();
  used = new Set<string>();
  ready = false;
  removing = false;
  sealed = false;
  review = false;
  /** Return false on conflicting history. Repeated event IDs have no effect. */
  apply(e: BoardEvent) {
    if (e.visitId !== this.visitId) return false;
    if (this.seen.has(e.eventId)) return true;
    if (this.seen.size >= 4096 || this.review) return false;
    this.seen.add(e.eventId);
    if (e.type === "disconnected" || e.type === "resynchronized") {
      this.ready = false;
      this.review = !!this.slots.length;
      return true;
    }
    if (e.type === "board.status") return true;
    if (this.sealed) return false;
    if (e.type === "board.ready") return (this.ready = !this.slots.length && !this.removing);
    if (!this.ready) return false;
    if (e.type === "takeout.started") return (this.removing = true);
    if (e.type === "takeout.finished") return (this.sealed = this.removing);
    if (!("dartId" in e)) return false;
    if (this.removing) return e.type === "dart.withdrawn";
    const { slot, dartId, revision } = e,
      old = this.slots[slot - 1];
    if (e.type === "dart.detected") {
      if (this.used.has(dartId) || slot !== this.slots.length + 1 || revision !== 1) return false;
      this.used.add(dartId);
    } else if (!old || old.dartId !== dartId || revision !== old.revision + 1) return false;
    if (e.type === "dart.withdrawn") {
      if (slot !== this.slots.length) return false;
      this.slots.pop();
    } else this.slots[slot - 1] = { slot, dartId, revision, segment: e.segment, position: e.position };
    return true;
  }
}
