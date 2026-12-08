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

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.placement import assess_placement


class PlacementTests(unittest.TestCase):
    def test_clear_board_is_ready(self):
        image = np.full((480, 640, 3), 105, np.uint8)
        cv2.ellipse(image, (320, 240), (180, 150), 8, 0, 360, (245, 245, 245), 6)
        result = assess_placement(image)
        self.assertTrue(result["ready"])
        self.assertTrue(result["opencv_found"])

    def test_blank_view_needs_repositioning(self):
        result = assess_placement(np.full((480, 640, 3), 110, np.uint8))
        self.assertFalse(result["ready"])
        self.assertFalse(result["opencv_found"])
        self.assertIn("Board found", [check["label"] for check in result["checks"]])

    def test_clipped_board_warns_or_fails(self):
        image = np.full((480, 640, 3), 105, np.uint8)
        cv2.ellipse(image, (110, 240), (180, 150), 0, 0, 360, (245, 245, 245), 6)
        result = assess_placement(image)
        if result["opencv_found"]:
            self.assertNotEqual(next(check for check in result["checks"] if check["label"] == "Board in view")["level"], "pass")

    def test_cut_off_side_is_named_and_marked_on_the_outline(self):
        image = np.full((480, 640, 3), 105, np.uint8)
        cv2.ellipse(image, (188, 240), (180, 150), 0, 0, 360, (245, 245, 245), 6)
        result = assess_placement(image)
        self.assertTrue(result["opencv_found"])
        self.assertEqual(result["framing"]["sides"], ["left"])
        message = next(check for check in result["checks"] if check["label"] == "Board in view")["message"]
        self.assertIn("left of the image", message)
        flagged = [point for point in result["framing"]["outline"] if point[2]]
        self.assertTrue(flagged)
        self.assertTrue(all(point[0] < .03 for point in flagged))

    def test_centered_board_has_no_marked_sides(self):
        image = np.full((480, 640, 3), 105, np.uint8)
        cv2.ellipse(image, (320, 240), (180, 150), 8, 0, 360, (245, 245, 245), 6)
        framing = assess_placement(image)["framing"]
        self.assertEqual(framing["sides"], [])
        self.assertFalse(any(point[2] for point in framing["outline"]))


if __name__ == "__main__":
    unittest.main()
