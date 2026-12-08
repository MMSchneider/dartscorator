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

"""The UI's reference-field and manual scoring APIs share the scoring projection."""
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

import cv2
import numpy as np
from fastapi import HTTPException

from app import api
from app.geometry import BoardProjection


class ReferenceFieldTests(unittest.TestCase):
    def test_ai_diagnostic_does_not_fabricate_missing_inference(self):
        with patch.object(api.calibration_captures, "get", return_value=type("Capture", (), {"image": np.zeros((240, 320, 3), np.uint8)})()), \
                patch.object(api.ai, "settings", return_value={"enabled": False, "calibration_model": ""}):
            with self.assertRaises(HTTPException) as error:
                api.frozen_ai_landmarks(1, "a" * 32)
        self.assertEqual(error.exception.status_code, 409)

    def test_ai_diagnostic_draws_detections_beyond_24_and_low_confidence_keypoints(self):
        frame = np.zeros((240, 320, 3), np.uint8)
        predictions = [{"x": 10 + i * 10, "y": 100,
                        "keypoints": [{"x": 10 + i * 10, "y": 120, "confidence": .2}]}
                       for i in range(30)]
        with patch.object(api.calibration_captures, "get", return_value=Mock(image=frame)), \
                patch.object(api.ai, "settings", return_value={"enabled": True, "calibration_model": "test"}), \
                patch.object(api.ai, "predict", return_value=predictions):
            result = api.frozen_ai_landmarks(1, "a" * 32)
        image = cv2.imdecode(np.frombuffer(result.body, np.uint8), cv2.IMREAD_COLOR)
        for prediction in predictions:
            x = prediction["x"]
            self.assertGreater(int(image[93, x, 2]), 100)
            self.assertGreater(int(image[120, x, 0]), 60)

    def test_two_calibration_profiles_use_one_comparison_photo(self):
        with TemporaryDirectory() as directory:
            photo = Path(directory) / "after.png"
            cv2.imwrite(str(photo), np.zeros((600, 800, 3), np.uint8))
            profile = {"points": [[.1, .1], [.9, .1], [.9, .9], [.1, .9]]}
            before = {"camera_id": 1, "settings": {"calibration": profile}}
            after = {"camera_id": 1, "settings": {"calibration": profile}}
            with patch.object(api.calibration_captures, "persisted", side_effect=[(before, None), (after, photo)]), \
                    patch.object(api, "alignment_quality", side_effect=[{"ok": False}, {"ok": True}]) as check:
                result = api.compare_saved_calibrations(api.SessionComparison(before_id="a", after_id="b"))
            self.assertEqual(check.call_count, 2)
            self.assertEqual(result["profiles"]["after"]["quality"]["ok"], True)

    def test_photo_comparison_reports_measured_change_without_accuracy_claim(self):
        original = {"camera_id": 1, "quality": {"selected": {"sharpness": 40, "median_brightness": 80}},
                    "settings": {"fps": 30}}
        later = {"camera_id": 1, "quality": {"selected": {"sharpness": 60, "median_brightness": 70}},
                 "settings": {"fps": 20}}
        with patch.object(api.calibration_captures, "persisted", side_effect=[(original, None), (later, None)]):
            result = api.compare_calibration_sessions(api.SessionComparison(before_id="a", after_id="b"))
        self.assertEqual(result["measurements"]["sharpness"]["change"], 20)
        self.assertEqual(result["changed_settings"]["fps"], {"before": 30, "after": 20})
        self.assertIn("unknown", result["interpretation"])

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

    def test_layout_reports_each_calibrated_cameras_direction_and_advice(self):
        from tests.test_layout import HEIGHT, WIDTH, homography_for
        corners = np.array([[-170., -170.], [170., -170.], [170., 170.], [-170., 170.]])

        def camera(azimuth):
            pixels = cv2.perspectiveTransform(corners[None], homography_for(azimuth, 40))[0]
            points = (pixels / [WIDTH, HEIGHT]).tolist()
            return {"width": WIDTH, "height": HEIGHT, "calibration": {"reference": "r.jpg", "points": points}}

        cameras = {1: camera(30), 2: camera(70), 3: {"width": WIDTH, "height": HEIGHT, "calibration": {"reference": None, "points": []}}}
        with patch.object(api.config, "camera", side_effect=lambda camera_id: cameras[camera_id]):
            result = api.camera_layout()
        self.assertEqual([item["camera_id"] for item in result["cameras"]], [1, 2])
        self.assertLess(abs(result["cameras"][0]["azimuth_deg"] - 30), 4)
        self.assertEqual(result["cameras"][0]["clock"], "1 o'clock")
        self.assertEqual(result["status"], "uneven")
        self.assertTrue(result["estimated"])


if __name__ == "__main__":
    unittest.main()
