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

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock

from app.config import DEFAULT_CALIBRATION, ConfigStore
from app.detection import DetectionManager
from app.geometry import homography_from_normalized_points, score_board_point, transform_point
from app.tuning import propose_camera_tuning


class TuningTests(unittest.TestCase):
    def test_replays_a_bounded_correction_on_the_same_tips(self):
        calibration = DEFAULT_CALIBRATION
        width, height = 1280, 720
        board_to_image, _ = homography_from_normalized_points(calibration["points"], width, height,
                                                                calibration["source_points_mm"])
        positions = [(-75, -65), (66, -74), (80, 70), (-70, 75), (0, -115)]
        observations = []
        for index, target in enumerate(positions):
            tip = transform_point(board_to_image, target[0] - 6, target[1] + 4)
            observations.append({"event_id": str(index), "tip": tip, "image_size": [width, height], "target": target})
        result = propose_camera_tuning(2, observations, calibration)
        self.assertEqual(result["camera_id"], 2)
        self.assertLess(result["after_error_mm"], .1)
        self.assertTrue(all(item["after"] == item["expected"] for item in result["replay"]))
        self.assertEqual(len(result["proposal"]["points"]), 4)

    def test_requires_spread_across_board(self):
        observations = [{"event_id": str(index), "tip": [600 + index, 300], "image_size": [1280, 720],
                         "target": [10 + index, -80]} for index in range(4)]
        with self.assertRaisesRegex(ValueError, "different parts"):
            propose_camera_tuning(2, observations, DEFAULT_CALIBRATION)

    def test_reviewed_camera_checks_build_proposal_and_reject_stale_camera(self):
        with TemporaryDirectory() as directory:
            cameras = Mock()
            cameras.verification.token.return_value = ("connection", "verified")
            manager = DetectionManager(cameras, ConfigStore(Path(directory) / "config.json"))
            board_to_image, _ = homography_from_normalized_points(DEFAULT_CALIBRATION["points"], 1280, 720,
                                                                    DEFAULT_CALIBRATION["source_points_mm"])
            reviews = []
            for index, target in enumerate([(-75, -65), (66, -74), (80, 70), (-70, 75)]):
                event_id = str(index)
                target_score = score_board_point(*target)
                result = {"camera_id": 1, "tip": transform_point(board_to_image, *target),
                          "image_size": [1280, 720], **target_score.as_dict()}
                wrong_tip = transform_point(board_to_image, target[0] - 6, target[1] + 4)
                wrong = {"camera_id": 2, "tip": wrong_tip, "image_size": [1280, 720],
                         **score_board_point(target[0] - 6, target[1] + 4).as_dict()}
                manager._history.append({"id": event_id, "camera_results": [result, wrong]})
                manager._event_tokens[event_id] = {1: ("connection", "verified"), 2: ("connection", "verified")}
                reviews.append({"event_id": event_id, "correct_camera_ids": [1], "adjust_camera_ids": [2]})
            result = manager.tune_proposals(reviews)
            self.assertEqual(len(result["cameras"]), 1)
            self.assertEqual(result["cameras"][0]["camera_id"], 2)
            cameras.verification.token.return_value = ("new connection", "verified")
            with self.assertRaisesRegex(ValueError, "changed since the throw"):
                manager.tune_proposals(reviews)


if __name__ == "__main__":
    unittest.main()
