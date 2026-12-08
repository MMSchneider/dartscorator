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

import math
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.geometry import BoardProjection, score_board_point, score_camera_point


class GeometryTests(unittest.TestCase):
    def test_bulls_and_miss(self):
        self.assertEqual(score_board_point(0, 0).code, "Bull")
        self.assertEqual(score_board_point(10, 0).code, "Outer Bull")
        self.assertEqual(score_board_point(171, 0).code, "Miss")

    def test_twenty_rings(self):
        self.assertEqual(score_board_point(0, -50).code, "S20")
        self.assertEqual(score_board_point(0, -103).code, "T20")
        self.assertEqual(score_board_point(0, -166).code, "D20")

    def test_official_clockwise_sector_order(self):
        radius = 60
        angle = math.radians(18)
        self.assertEqual(score_board_point(radius * math.sin(angle), -radius * math.cos(angle)).code, "S1")

    def test_wire_tolerance_marks_uncertain(self):
        self.assertTrue(score_board_point(0, -99.2, tolerance_mm=0.5).uncertain)
        self.assertFalse(score_board_point(0, -80, tolerance_mm=0.5).uncertain)

    def test_scoring_accepts_more_than_four_calibration_points(self):
        source = [[-170, -170], [170, -170], [170, 170], [-170, 170], [0, 0]]
        image = [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9], [0.5, 0.5]]
        result = score_camera_point(500, 500, image, 1000, 1000, source_points_mm=source)
        self.assertEqual(result.code, "Bull")

    def test_calibration_preview_and_scoring_share_forward_inverse_transform(self):
        calibration = {"points": [[.12, .18], [.88, .12], [.81, .89], [.18, .83]],
                       "source_points_mm": [[-170, -170], [170, -170], [170, 170], [-170, 170]]}
        projection = BoardProjection.from_calibration(calibration, 1280, 720)
        payload = projection.payload(480)
        self.assertEqual(payload["space"], "lens-corrected-oriented")
        for board in ((0, 0), (0, -103), (0, -166), (65, 45), (-120, 75)):
            image = projection.board_to_image(*board)
            recovered = projection.image_to_board(*image)
            self.assertAlmostEqual(recovered[0], board[0], places=3)
            self.assertAlmostEqual(recovered[1], board[1], places=3)
            rectified = projection.board_to_rectified(*board, 480)
            self.assertEqual(projection.score_image(*image).code, projection.score_rectified(*rectified, 480).code)
            self.assertEqual(projection.score_image(*image).code, score_board_point(*board).code)


if __name__ == "__main__":
    unittest.main()
