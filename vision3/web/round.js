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

/** Track stable dart positions and score successive three-dart visits. */
const MATCH_DISTANCE = 0.045;
const EMPTY_DELAY_MS = 850;

function distance(first, second) {
  return Math.hypot(first.boardX - second.boardX, first.boardY - second.boardY);
}

export class RoundTracker {
  darts = [];
  pending = [];
  lastTotal = null;
  empty = false;
  emptyFrames = 0;
  emptySince = 0;

  reset() {
    this.darts = [];
    this.pending = [];
    this.empty = true;
    this.emptyFrames = 0;
  }

  update(result, now) {
    let newDarts = 0;
    let cleared = false;
    for (const dart of result.darts) delete dart.slot;

    if (!result.board || result.darts.length) this.emptyFrames = 0;
    if (!result.board) {
      this.pending = [];
      return {newDarts, cleared};
    }

    if (!result.darts.length) {
      this.pending = [];
      if (this.emptyFrames++ === 0) this.emptySince = now;
      if (!this.empty && this.emptyFrames >= 3 && now - this.emptySince >= EMPTY_DELAY_MS) {
        if (this.darts.length) this.lastTotal = this.darts.reduce((total, dart) => total + dart.score, 0);
        this.darts = [];
        this.empty = true;
        cleared = true;
      }
      return {newDarts, cleared};
    }

    const matches = [];
    for (const [slot, previous] of this.darts.entries()) {
      for (const dart of result.darts) {
        const gap = distance(previous, dart);
        if (gap < MATCH_DISTANCE) matches.push({dart, slot, gap});
      }
    }
    matches.sort((first, second) => first.gap - second.gap);
    const occupied = new Set();
    for (const {dart, slot} of matches) {
      if (dart.slot !== undefined || occupied.has(slot)) continue;
      occupied.add(slot);
      dart.slot = slot;
      const previous = this.darts[slot];
      previous.boardX = dart.boardX;
      previous.boardY = dart.boardY;
    }

    const candidates = result.darts.filter(dart => dart.slot === undefined);
    // When several darts first appear in the same frame, use their left-to-right order.
    candidates.sort((first, second) => first.x - second.x);
    const nextPending = [];
    for (const dart of candidates) {
      if (this.darts.length >= 3) break;
      const index = this.pending.findIndex(previous => distance(previous, dart) < MATCH_DISTANCE);
      if (index < 0) {
        nextPending.push(dart);
        continue;
      }
      this.pending.splice(index, 1);
      dart.slot = this.darts.length;
      this.darts.push({...dart});
      this.empty = false;
      newDarts++;
    }
    this.pending = nextPending;
    return {newDarts, cleared};
  }
}
