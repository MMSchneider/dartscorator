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
