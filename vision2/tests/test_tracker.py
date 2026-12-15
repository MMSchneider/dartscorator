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

"""Throw tracking: confirmation, occlusion, round changes."""
import unittest

from app.tracker import Observation, ThrowTracker


def feed(tracker, start, frames, darts, step=0.2):
    """Feed ``frames`` identical frames; returns (events, time after the last frame)."""
    events, now = [], start
    for _ in range(frames):
        events += tracker.update(now, [Observation(x, y, 0.9) for x, y in darts])
        now += step
    return events, now


class TrackerTests(unittest.TestCase):
    def test_dart_needs_consecutive_frames_to_count(self):
        tracker = ThrowTracker(confirm_frames=3)
        events, now = feed(tracker, 0, 2, [(5, 140)])
        self.assertEqual(events, [])
        events, now = feed(tracker, now, 1, [(5, 140)])
        self.assertEqual([e["type"] for e in events], ["throw"])
        self.assertEqual((events[0]["label"], events[0]["dart"], events[0]["score"]), ("S20", 1, 20))

    def test_flicker_is_not_a_throw(self):
        tracker = ThrowTracker(confirm_frames=3)
        now = 0.0
        for present in (True, False, True, False, True, False, True):
            events = tracker.update(now, [Observation(5, 140, 0.9)] if present else [])
            self.assertEqual(events, [])
            now += 0.2

    def test_throws_are_ordered_and_occlusion_does_not_duplicate(self):
        tracker = ThrowTracker()
        _, now = feed(tracker, 0, 3, [(5, 140)])
        _, now = feed(tracker, now, 3, [(5, 140), (-5, 140)])
        # A hand hides the first dart for a while and the second one jitters by a few millimetres.
        events, now = feed(tracker, now, 8, [(-8, 138)])
        self.assertEqual(events, [])
        events, now = feed(tracker, now, 3, [(5, 140), (-5, 140), (130, 0)])
        self.assertEqual([(e["dart"], e["label"]) for e in events], [(3, "S13")])
        self.assertEqual([t["dart"] for t in tracker.current_throws()], [1, 2, 3])

    def test_board_empty_starts_a_new_round(self):
        tracker = ThrowTracker(clear_seconds=2.0)
        _, now = feed(tracker, 0, 3, [(5, 140)])
        events, now = feed(tracker, now, 5, [])
        self.assertEqual(events, [])  # 1 s gone, still the same round
        events, now = feed(tracker, now, 6, [])
        self.assertEqual([(e["type"], e["reason"]) for e in events], [("round_cleared", "board_empty")])
        self.assertEqual(tracker.round, 2)
        events, _ = feed(tracker, now, 3, [(-5, 140)])
        self.assertEqual((events[0]["round"], events[0]["dart"]), (2, 1))

    def test_fourth_dart_starts_a_new_round(self):
        tracker = ThrowTracker()
        _, now = feed(tracker, 0, 3, [(5, 140), (-5, 140), (100, 0)])
        self.assertEqual(len(tracker.current_throws()), 3)
        events, _ = feed(tracker, now, 3, [(0, -120)])
        self.assertEqual([e["type"] for e in events], ["round_cleared", "throw"])
        self.assertEqual((events[1]["round"], events[1]["dart"]), (2, 1))

    def test_events_can_be_polled_by_sequence_number(self):
        tracker = ThrowTracker()
        _, now = feed(tracker, 0, 3, [(5, 140)])
        first = tracker.last_seq
        feed(tracker, now, 3, [(5, 140), (-5, 140)])
        self.assertEqual([e["dart"] for e in tracker.events_after(first)], [2])
        tracker.reset(99.0)
        self.assertEqual(tracker.events_after(first)[-1]["type"], "round_cleared")


if __name__ == "__main__":
    unittest.main()
