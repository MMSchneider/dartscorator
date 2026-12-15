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

"""Board geometry and scoring of the Vision 2 DeepDarts port."""
import unittest

import numpy as np

from app.config import Roi
from app.scoring import BoardCalibration, estimate_missing_calibration, score_from_board_mm

# A frontal board: centre (400, 400), double-ring radius 300 px (top, bottom, left, right keypoints).
FRONTAL = [(400, 100), (400, 700), (100, 400), (700, 400)]


class ScoringTests(unittest.TestCase):
    def test_rings_from_distance(self):
        self.assertEqual(score_from_board_mm(0, 0).label, "DB")
        self.assertEqual(score_from_board_mm(0, 10).label, "SB")
        self.assertEqual(score_from_board_mm(180, 0).score, 0)
        # Just beside the 20|5 wire at the top: 20 is clockwise (right) of the top keypoint.
        self.assertEqual(score_from_board_mm(5, 140).label, "S20")
        self.assertEqual(score_from_board_mm(-5, 140).label, "S5")
        self.assertEqual(score_from_board_mm(8, 104).label, "T20")
        self.assertEqual(score_from_board_mm(8, 165).label, "D20")

    def test_frontal_calibration_maps_pixels_to_mm(self):
        calibration = BoardCalibration(FRONTAL)
        # 300 px is the double radius (170 mm); the image y axis points down.
        x, y = calibration.to_board_mm(np.array([[400, 100]]))[0]
        self.assertAlmostEqual(x, 0, places=3)
        self.assertAlmostEqual(y, 170, places=3)
        self.assertEqual(calibration.score((410, 250)).label, "S20")
        self.assertEqual(calibration.score((400, 400)).label, "DB")

    def test_perspective_roundtrip(self):
        # Skewed view of the board: the keypoints no longer form a perfect cross.
        calibration = BoardCalibration([(380, 90), (420, 720), (95, 420), (690, 370)])
        points = np.array([[0.0, 0.0], [50.0, 80.0], [-120.0, 30.0]])
        back = calibration.to_board_mm(calibration.from_board_mm(points))
        np.testing.assert_allclose(back, points, atol=1e-3)
        self.assertEqual(len(calibration.overlay()["spokes"]), 20)

    def test_missing_calibration_point_is_mirrored(self):
        estimated = estimate_missing_calibration([(400, 100), None, (100, 400), (700, 400)])
        self.assertEqual([round(v) for v in estimated[1]], [400, 700])
        self.assertIsNone(estimate_missing_calibration([(400, 100), None, None, (700, 400)]))

    def test_degenerate_calibration_is_rejected(self):
        with self.assertRaises(ValueError):
            BoardCalibration([(1, 1)] * 4)


class RoiTests(unittest.TestCase):
    def test_square_crop_stays_inside_the_frame(self):
        self.assertEqual(Roi(0.5, 0.5, 1.0).pixels(1280, 720), (280, 0, 720))
        x0, y0, side = Roi(1.0, 0.0, 0.5).pixels(1280, 720)
        self.assertEqual((x0 + side, y0, side), (1280, 0, 360))
        self.assertEqual(Roi(0.5, 0.5, 5).clamped().size, 1.0)


if __name__ == "__main__":
    unittest.main()
