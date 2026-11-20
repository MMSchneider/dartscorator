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


if __name__ == "__main__":
    unittest.main()
