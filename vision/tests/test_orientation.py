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

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.orientation import composed_settings, oriented_point, propose_orientation


class OrientationTests(unittest.TestCase):
    def test_proposes_rotation_only_from_numbered_marks(self):
        marks = [{"class": "20", "x": 320, "y": 390, "confidence": .9},
                 {"class": "3", "x": 320, "y": 90, "confidence": .9},
                 {"class": "bull", "x": 320, "y": 240, "confidence": .9}]
        result = propose_orientation(marks, 640, 480, {"rotation": 0})
        self.assertEqual(result["status"], "proposal")
        self.assertEqual(result["relative_rotation"], 180)
        self.assertEqual(result["settings"]["rotation"], 180)

    def test_ring_and_bull_without_numbers_require_manual_confirmation(self):
        self.assertEqual(propose_orientation([{"class": "bull", "x": 320, "y": 240,
                                               "confidence": .99}], 640, 480, {})["status"], "manual")

    def test_composition_preserves_flip_mapping(self):
        current = {"rotation": 90, "flip_horizontal": True, "flip_vertical": False}
        proposed = composed_settings(current, 270)
        for point in ((.1, .2), (.7, .8)):
            expected = oriented_point(oriented_point(point, 90, True, False), 270)
            actual = oriented_point(point, **proposed)
            self.assertEqual(expected, actual)


if __name__ == "__main__":
    unittest.main()
