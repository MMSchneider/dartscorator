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
from unittest.mock import patch

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.calibration import auto_calibration
from app.camera import CameraWorker
from app.placement import assess_placement, ellipse_ring, fitted_ring


class PlacementTests(unittest.TestCase):
    def test_framed_board_is_judged_by_the_fitted_ring(self):
        worker = object.__new__(CameraWorker)
        worker.camera_id = 1
        frame = worker._simulation_frame(960, 540)
        ring = fitted_ring(frame, auto_calibration(frame))
        self.assertIsNotNone(ring)
        self.assertTrue(ring[:, 0].min() > 20 and ring[:, 0].max() < 940 and ring[:, 1].min() > 10 and ring[:, 1].max() < 530)
        framing = assess_placement(frame)["framing"]
        self.assertEqual(framing["sides"], [])

    def test_oversized_rough_ellipse_does_not_make_a_framed_board_look_cut_off(self):
        # The rough ellipse can latch onto the board surround and cover more than the picture.
        frame = np.full((540, 960, 3), 105, np.uint8)
        cv2.ellipse(frame, (480, 270), (200, 190), 0, 0, 360, (245, 245, 245), 6)
        oversized = {"points": [[0, 0], [1, 0], [1, 1], [0, 1]], "ellipse": {"center": [480.0, 270.0], "axes": [1100.0, 900.0], "angle": 0.0}}
        framed = ellipse_ring({"center": [480.0, 270.0], "axes": [400.0, 380.0], "angle": 0.0})
        with patch("app.placement.auto_calibration", return_value=oversized), patch("app.placement.fitted_ring", return_value=framed):
            result = assess_placement(frame)
        check = next(item for item in result["checks"] if item["label"] == "Board in view")
        self.assertEqual(check["level"], "pass")
        self.assertEqual(result["framing"]["sides"], [])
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
