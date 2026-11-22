import unittest
from unittest.mock import patch

from fastapi import HTTPException

from app import api
from app.config import DEFAULT_CALIBRATION
from app.geometry import homography_from_normalized_points, transform_point


class PlacedDartRefinementTests(unittest.TestCase):
    def setUp(self):
        self.positions = [(0, -70), (70, 0), (0, 70), (-70, 0), (0, -30)]
        board_to_image, _ = homography_from_normalized_points(
            DEFAULT_CALIBRATION["points"], 1280, 720, DEFAULT_CALIBRATION["source_points_mm"])
        self.samples = []
        self.metadata = {}
        for index, (x, y) in enumerate(self.positions):
            frame_id = f"{index + 1:032x}"
            px, py = transform_point(board_to_image, x - 6, y + 4)
            self.samples.append({"camera_id": 1, "frame_id": frame_id, "tip_x_px": px, "tip_y_px": py,
                                 "board_x_mm": x, "board_y_mm": y})
            self.metadata[frame_id] = {"camera_id": 1, "connection": "same-camera", "corrected_size": [1280, 720]}

    def refine(self, samples=None):
        with patch.object(api.calibration_captures, "persisted", side_effect=lambda key: (self.metadata[key], None)), \
             patch.object(api.manager.workers[1], "status", return_value={"connected": True, "connection": "same-camera"}), \
             patch.object(api.config, "calibration", return_value=DEFAULT_CALIBRATION.copy()):
            return api.refine_from_placed_darts(api.PlacedDartRefinement(samples=samples or self.samples))

    def test_proposes_bounded_draft_without_saving(self):
        with patch.object(api.config, "update_calibration") as save:
            result = self.refine()
        self.assertEqual(result["errors"], [])
        self.assertEqual(result["cameras"][0]["camera_id"], 1)
        self.assertLess(result["cameras"][0]["after_error_mm"], .1)
        save.assert_not_called()

    def test_rejects_stale_camera_and_wire_mark(self):
        self.metadata[self.samples[0]["frame_id"]]["connection"] = "old-camera"
        with self.assertRaisesRegex(HTTPException, "camera changed"):
            self.refine()
        self.metadata[self.samples[0]["frame_id"]]["connection"] = "same-camera"
        self.samples[0]["board_x_mm"], self.samples[0]["board_y_mm"] = 0, -99
        with self.assertRaisesRegex(HTTPException, "away from the wires"):
            self.refine()


if __name__ == "__main__":
    unittest.main()
