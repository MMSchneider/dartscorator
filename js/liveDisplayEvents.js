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

/** Read new cues from live snapshots, keeping device identity and elapsed time separate. */
(function () {
  "use strict";

  const recentSourceLimit = 8;
  const legacyEventLimit = 80; // Four times the scorer's retained buffer.

  /**
   * Create one reader per board. Its first snapshot establishes the baseline without replaying cues.
   * The reader returns unseen cues with millisecond timings adjusted for the server's snapshot age.
   */
  function create() {
    const positions = new Map();
    const legacySeen = new Set();
    let previousSource = null;
    return (state, serverTime = state.server_time) => {
      const source = typeof state.event_source === "string" ? state.event_source : "";
      const initial = previousSource === null;
      const sourceChanged = !initial && previousSource !== source;
      previousSource = source;
      const snapshotAge = Math.max(0, (serverTime - state.updated_at) * 1000) || 0;
      const events = [];
      for (const event of Array.isArray(state.events) ? state.events : []) {
        if (!Number.isSafeInteger(event?.id)) continue;
        if (source) {
          if (event.id <= (positions.get(source) ?? 0)) continue;
          positions.delete(source);
          positions.set(source, event.id);
          if (positions.size > recentSourceLimit) positions.delete(positions.keys().next().value);
        } else {
          // A legacy stream supplies neither a sender ID nor a stable cursor across handoffs.
          if (legacySeen.has(event.id)) continue;
          legacySeen.add(event.id);
          if (legacySeen.size > legacyEventLimit) legacySeen.delete(legacySeen.values().next().value);
        }
        if (initial) continue;

        // The server timestamps share a clock, and the sender's cue durations use its monotonic clock.
        const cue = { ...event };
        if (Number.isFinite(cue.age_ms)) cue.age_ms += snapshotAge;
        if (Number.isFinite(cue.expires_in_ms)) cue.expires_in_ms -= snapshotAge;
        events.push(cue);
      }
      return { events, sourceChanged };
    };
  }

  window.DartScoratorLiveEvents = Object.freeze({ create });
})();
