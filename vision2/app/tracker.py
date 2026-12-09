# Dart Scorator - Your darts night, on the big screen.
# Copyright (C) 2026 Mike Schneider
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation, either version 3 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program.  If not, see <https://www.gnu.org/licenses/>.

"""Turn per-frame dart detections into an ordered stream of throws.

DeepDarts only reports which darts are on the board in one image, with no notion of order.
The tracker follows each dart between frames in board-plane millimetres:

* a new dart must be seen in ``confirm_frames`` consecutive frames before it counts as a throw
  (filters flights, hands and one-frame false positives);
* a confirmed throw is never retracted or re-scored, and darts hidden for a moment stay
  confirmed, so occlusion cannot create duplicate throws;
* when none of the confirmed darts has been seen for ``clear_seconds`` the board is considered
  emptied (darts pulled) and a new round starts; a fourth confirmed dart also starts a new round.

The class is pure logic with an injected clock so it can be tested without a camera.
"""

from __future__ import annotations

import threading
from collections import deque
from dataclasses import dataclass, field
from typing import Optional

import numpy as np

from .scoring import DartScore, score_from_board_mm


@dataclass
class Observation:
    """A dart seen in one frame: board position in mm and its detection confidence."""

    x_mm: float
    y_mm: float
    confidence: float
    image_x: float = 0.0  # position in the full camera frame, as fractions 0..1
    image_y: float = 0.0


@dataclass
class _Track:
    """A dart followed across frames (candidate until confirmed)."""

    id: int
    points: list = field(default_factory=list)  # (x_mm, y_mm) of every matched frame
    confidences: list = field(default_factory=list)
    image: tuple = (0.0, 0.0)
    consecutive: int = 0
    misses: int = 0
    last_seen: float = 0.0
    throw: Optional[dict] = None  # set once confirmed

    @property
    def position(self) -> np.ndarray:
        """Median of all matched positions; robust against single-frame jitter."""
        return np.median(np.asarray(self.points, dtype=float), axis=0)


class ThrowTracker:
    """Stateful tracker producing ``throw`` and ``round_cleared`` events (see module docstring).

    Events are dictionaries with a monotonically increasing ``seq``, a ``type``, the ``time`` they
    were produced and type-specific fields.  The most recent ``history`` events are retained so
    API clients can poll with ``events_after(last_seen_seq)``.  All methods are thread-safe.
    """

    def __init__(self, confirm_frames: int = 3, match_mm: float = 20.0, clear_seconds: float = 2.0,
                 candidate_misses: int = 3, max_darts: int = 3, history: int = 500):
        self.confirm_frames = confirm_frames
        self.match_mm = match_mm
        self.clear_seconds = clear_seconds
        self.candidate_misses = candidate_misses
        self.max_darts = max_darts
        self.round = 1
        self._seq = 0
        self._track_ids = 0
        self._tracks: list[_Track] = []
        self._events: deque[dict] = deque(maxlen=history)
        self._lock = threading.Lock()

    # -- queries -----------------------------------------------------------------------------

    @property
    def last_seq(self) -> int:
        """Sequence number of the most recent event (0 before any)."""
        with self._lock:
            return self._seq

    def events_after(self, seq: int = 0) -> list[dict]:
        """All retained events with ``seq`` greater than the given value, oldest first."""
        with self._lock:
            return [event for event in self._events if event["seq"] > seq]

    def current_throws(self) -> list[dict]:
        """Throws of the round in progress, in throw order."""
        with self._lock:
            return [track.throw for track in self._tracks if track.throw]

    def candidates(self) -> list[tuple[float, float]]:
        """Board positions (mm) of darts that are being verified but are not yet throws."""
        with self._lock:
            return [tuple(track.position) for track in self._tracks if not track.throw and track.points]

    # -- updates -----------------------------------------------------------------------------

    def reset(self, now: float, reason: str = "manual") -> None:
        """Discard the round in progress; announces it as cleared if it contained throws."""
        with self._lock:
            self._clear(now, reason)

    def update(self, now: float, observations: list[Observation]) -> list[dict]:
        """Feed one frame's detections taken at time ``now`` (seconds); returns the new events."""
        with self._lock:
            start = self._seq
            self._match(now, observations)
            self._confirm(now)
            self._maybe_clear(now)
            return [event for event in self._events if event["seq"] > start]

    # -- internals ---------------------------------------------------------------------------

    def _emit(self, now: float, kind: str, **data) -> dict:
        """Append an event to the log and return it."""
        self._seq += 1
        event = {"seq": self._seq, "type": kind, "time": now, **data}
        self._events.append(event)
        return event

    def _match(self, now: float, observations: list[Observation]) -> None:
        """Greedy nearest-neighbour assignment of detections to tracks within ``match_mm``."""
        pairs = []
        for t, track in enumerate(self._tracks):
            position = track.position
            for o, obs in enumerate(observations):
                distance = float(np.hypot(*(position - (obs.x_mm, obs.y_mm))))
                if distance <= self.match_mm:
                    pairs.append((distance, t, o))
        used_tracks, used_obs = set(), set()
        for _, t, o in sorted(pairs):
            if t in used_tracks or o in used_obs:
                continue
            used_tracks.add(t)
            used_obs.add(o)
            track, obs = self._tracks[t], observations[o]
            track.consecutive += 1
            track.misses = 0
            track.last_seen = now
            if not track.throw:  # a confirmed throw keeps its original score
                track.points.append((obs.x_mm, obs.y_mm))
                track.confidences.append(obs.confidence)
                track.image = (obs.image_x, obs.image_y)
        for t, track in enumerate(self._tracks):
            if t not in used_tracks:
                track.consecutive = 0
                track.misses += 1
        self._tracks = [t for t in self._tracks if t.throw or t.misses <= self.candidate_misses]
        open_slots = max(0, self.max_darts - sum(1 for t in self._tracks if not t.throw))
        for o, obs in enumerate(observations):
            if o in used_obs or open_slots <= 0:
                continue
            self._track_ids += 1
            self._tracks.append(_Track(self._track_ids, [(obs.x_mm, obs.y_mm)], [obs.confidence],
                                       (obs.image_x, obs.image_y), 1, 0, now))
            open_slots -= 1

    def _confirm(self, now: float) -> None:
        """Promote candidates that were seen in enough consecutive frames to throws."""
        for track in [t for t in self._tracks if not t.throw and t.consecutive >= self.confirm_frames]:
            if track not in self._tracks:  # dropped by a round change caused by an earlier candidate
                continue
            if sum(1 for t in self._tracks if t.throw) >= self.max_darts:
                # A fourth dart means the darts were pulled and thrown again faster than the board was empty.
                self._clear(now, "next_throw", keep=track)
            x, y = track.position
            score: DartScore = score_from_board_mm(float(x), float(y))
            number = sum(1 for t in self._tracks if t.throw) + 1
            track.throw = self._emit(
                now, "throw", round=self.round, dart=number, confidence=float(np.mean(track.confidences)),
                image={"x": track.image[0], "y": track.image[1]}, **score.as_dict())

    def _maybe_clear(self, now: float) -> None:
        """Start a new round once no confirmed dart has been visible for ``clear_seconds``."""
        confirmed = [t for t in self._tracks if t.throw]
        if confirmed and all(now - t.last_seen >= self.clear_seconds for t in confirmed):
            self._clear(now, "board_empty")

    def _clear(self, now: float, reason: str, keep: Optional[_Track] = None) -> None:
        """Drop the round's tracks (except ``keep``) and announce it if any throw was recorded."""
        thrown = [t.throw for t in self._tracks if t.throw]
        self._tracks = [keep] if keep else []
        if thrown:
            self._emit(now, "round_cleared", round=self.round, reason=reason, throws=len(thrown))
            self.round += 1
