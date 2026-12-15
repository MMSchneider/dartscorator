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

"""Camera position estimation and layout advice."""
import math
import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.layout import clock_position, estimate_camera_position, judge_layout

WIDTH, HEIGHT = 1280, 720


def homography_for(azimuth, elevation, distance=600.0, roll=0.0, mirror=False, focal_ratio=0.6):
    """Board-to-image homography of a camera at the given azimuth and elevation, looking at the board centre."""
    a, e = math.radians(azimuth), math.radians(elevation)
    centre = np.array([distance * math.cos(e) * math.sin(a), -distance * math.cos(e) * math.cos(a), -distance * math.sin(e)])
    forward = -centre / np.linalg.norm(centre)
    right = np.cross(forward, [0, 0, -1.0])
    if np.linalg.norm(right) < 1e-6:
        right = np.array([1.0, 0, 0])
    right /= np.linalg.norm(right)
    down = np.cross(forward, right)
    rotation = np.vstack((right, down, forward))
    spin = math.radians(roll)
    rotation = np.array([[math.cos(spin), -math.sin(spin), 0], [math.sin(spin), math.cos(spin), 0], [0, 0, 1]]) @ rotation
    translation = -rotation @ centre
    focal = focal_ratio * WIDTH
    intrinsics = np.array([[focal, 0, WIDTH / 2], [0, focal, HEIGHT / 2], [0, 0, 1]])
    matrix = intrinsics @ np.column_stack((rotation[:, 0], rotation[:, 1], translation))
    if mirror:
        # Mirror the image horizontally: x' = width - x.
        matrix = np.array([[-1.0, 0, WIDTH], [0, 1, 0], [0, 0, 1]]) @ matrix
    return matrix


class LayoutTests(unittest.TestCase):
    def test_position_is_recovered_whatever_the_image_roll_or_mirroring(self):
        for azimuth in (10, 120, 200, 275):
            for roll in (0, 35, 90):
                found = estimate_camera_position(homography_for(azimuth, 40, roll=roll), WIDTH, HEIGHT)
                difference = abs((found["azimuth_deg"] - azimuth + 180) % 360 - 180)
                self.assertLess(difference, 3, (azimuth, roll, found))
                self.assertAlmostEqual(found["elevation_deg"], 40, delta=5)
        mirrored = estimate_camera_position(homography_for(120, 40, mirror=True), WIDTH, HEIGHT)
        self.assertLess(abs((mirrored["azimuth_deg"] - 120 + 180) % 360 - 180), 3)

    def test_unusable_homographies_are_rejected(self):
        self.assertIsNone(estimate_camera_position(np.full((3, 3), np.nan), WIDTH, HEIGHT))
        self.assertIsNone(estimate_camera_position(np.eye(2), WIDTH, HEIGHT))

    def test_clock_positions(self):
        self.assertEqual(clock_position(0), "12 o'clock")
        self.assertEqual(clock_position(90), "3 o'clock")
        self.assertEqual(clock_position(265), "9 o'clock")

    def test_even_spacing_is_fine_and_bunched_cameras_are_called_out(self):
        even = judge_layout([{"camera_id": 1, "azimuth_deg": 20}, {"camera_id": 2, "azimuth_deg": 140}, {"camera_id": 3, "azimuth_deg": 260}])
        self.assertEqual((even["status"], even["ideal_spacing_deg"], even["advice"]), ("ok", 120, []))
        bunched = judge_layout([{"camera_id": 1, "azimuth_deg": 20}, {"camera_id": 2, "azimuth_deg": 60}, {"camera_id": 3, "azimuth_deg": 100}])
        self.assertEqual(bunched["status"], "uneven")
        self.assertIn("Spread the cameras evenly, about 120° apart", bunched["advice"][0])
        self.assertIn("8 o'clock", bunched["advice"][0])

    def test_one_camera_and_shallow_views_get_advice(self):
        single = judge_layout([{"camera_id": 2, "azimuth_deg": 90, "elevation_deg": 8}])
        self.assertEqual(single["status"], "too_few")
        self.assertEqual(len(single["advice"]), 2)
        self.assertTrue(any("very shallow" in sentence for sentence in single["advice"]))
        self.assertEqual(judge_layout([])["status"], "unknown")


if __name__ == "__main__":
    unittest.main()
