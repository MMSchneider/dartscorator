"""The UI's reference-field and manual scoring APIs share the scoring projection."""
import unittest
from unittest.mock import patch

import numpy as np

from vision.app import api
from vision.app.geometry import BoardProjection


class ReferenceFieldTests(unittest.TestCase):
    def test_clicked_number_rotates_the_same_projection_used_for_scoring(self):
        frame = np.zeros((600, 800, 3), np.uint8)
        calibration = api.CalibrationSettings(points=[[.1, .1], [.9, .1], [.9, .9], [.1, .9]])
        click_x = .5 + 100 * .4 / 170
        request = api.ReferenceFieldRequest(calibration=calibration, x=click_x, y=.5, sector=20)
        with patch.object(api, "alignment_frame", return_value=frame), patch.object(api, "alignment_quality", return_value={"ok": True}):
            result = api.orient_reference_field(1, request)
        projection = BoardProjection.from_calibration(result["proposal"], 800, 600)
        scored = projection.score_image(click_x * 800, .5 * 600)
        self.assertEqual(scored.code, "T20")
        self.assertTrue(result["orientation_confirmed"])

    def test_manual_board_click_uses_official_scoring(self):
        result = api.board_score(api.BoardScoreRequest(x_mm=0, y_mm=-103))
        self.assertEqual((result["code"], result["score"]), ("T20", 60))


if __name__ == "__main__":
    unittest.main()
