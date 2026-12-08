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
from app.camera_optimize import analyze_image, candidate_control, quality_stage


class CameraOptimizationTests(unittest.TestCase):
    def test_quality_maps_keep_the_frozen_image_dimensions(self):
        image = np.full((240, 320, 3), 110, np.uint8)
        cv2.line(image, (20, 80), (300, 170), (255, 255, 255), 3)
        for stage in ("exposure", "edges", "sharpness", "noise"):
            self.assertEqual(quality_stage(image, stage).shape, image.shape)

    def test_measures_image_and_recommends_supported_exposure_only(self):
        image = np.full((480, 640, 3), 205, np.uint8)
        cv2.circle(image, (320, 240), 145, (255, 255, 255), 4)
        report = analyze_image(image)
        controls = {"exposure_absolute": {"type": "int", "inactive": False,
                                           "min": 1, "max": 100, "step": 1, "value": 60},
                    "brightness": {"type": "int", "inactive": False,
                                   "min": 0, "max": 255, "step": 1, "value": 100}}
        candidate = candidate_control(report, controls)
        self.assertEqual(candidate["name"], "exposure_absolute")
        self.assertLess(candidate["after"], candidate["before"])

    def test_inactive_control_is_never_proposed(self):
        image = np.full((480, 640, 3), 205, np.uint8)
        cv2.circle(image, (320, 240), 145, (255, 255, 255), 4)
        report = analyze_image(image)
        controls = {"exposure_absolute": {"type": "int", "inactive": True,
                                           "min": 1, "max": 100, "step": 1, "value": 60}}
        self.assertIsNone(candidate_control(report, controls))


if __name__ == "__main__":
    unittest.main()
