import unittest
import sys
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.calibration import alignment_comparison, auto_calibration, rectified_frame


class AutoCalibrationTests(unittest.TestCase):
    def test_alignment_cannot_trade_failures_between_wires(self):
        def checks(inner, outer):
            return {"checks": [
                {"label": "Inner", "ok": inner <= 3, "value": inner, "limit": 3},
                {"label": "Outer", "ok": outer <= 3, "value": outer, "limit": 3},
            ]}

        before = checks(5, 2)
        self.assertEqual(alignment_comparison(before, checks(2, 3.1)), {"improved": False, "regressions": ["Outer"]})
        self.assertEqual(alignment_comparison(before, checks(4, 2.5)), {"improved": True, "regressions": []})
        self.assertFalse(alignment_comparison(before, before)["improved"])

    def test_finds_synthetic_board_ellipse(self):
        frame = np.zeros((480, 640, 3), dtype=np.uint8)
        cv2.ellipse(frame, (320, 240), (180, 150), 8, 0, 360, (255, 255, 255), 6)
        proposal = auto_calibration(frame)
        self.assertEqual(len(proposal["points"]), 4)
        self.assertGreater(proposal["confidence"], 0.3)
        centre_x = sum(point[0] for point in proposal["points"]) / 4
        centre_y = sum(point[1] for point in proposal["points"]) / 4
        self.assertAlmostEqual(centre_x, 0.5, delta=0.08)
        self.assertAlmostEqual(centre_y, 0.5, delta=0.08)

    def test_rejects_empty_frame(self):
        with self.assertRaisesRegex(ValueError, "Could not find"):
            auto_calibration(np.zeros((240, 320, 3), dtype=np.uint8))

    def test_rectified_preview_is_square_and_draws_grid(self):
        frame = np.zeros((480, 640, 3), dtype=np.uint8)
        calibration = {
            "points": [[0.2, 0.1], [0.8, 0.1], [0.85, 0.9], [0.15, 0.9]],
            "source_points_mm": [[-170, -170], [170, -170], [170, 170], [-170, 170]],
        }
        result = rectified_frame(frame, calibration, size=400, draw_grid=True)
        self.assertEqual(result.shape, (400, 400, 3))
        self.assertGreater(int(np.count_nonzero(result)), 0)


if __name__ == "__main__":
    unittest.main()
