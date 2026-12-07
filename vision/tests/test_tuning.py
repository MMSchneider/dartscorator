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

    def test_accepted_throws_grade_a_camera_only_against_other_cameras(self):
        with TemporaryDirectory() as directory:
            cameras = Mock()
            cameras.verification.token.return_value = ("connection", "verified")
            cameras.workers = {number: Mock(**{"corrected_image.return_value": ({}, 0, None)}) for number in (1, 2, 3)}
            manager = DetectionManager(cameras, ConfigStore(Path(directory) / "config.json"))
            manager.dataset_dir = Path(directory) / "datasets"
            board_to_image, _ = homography_from_normalized_points(DEFAULT_CALIBRATION["points"], 1280, 720,
                                                                    DEFAULT_CALIBRATION["source_points_mm"])
            tokens = {number: ("connection", "verified") for number in (1, 2, 3)}
            for index, target in enumerate([(-70, -55), (70, -62), (75, 60), (-60, 70), (0, -115)]):
                event_id = str(index)
                good = score_board_point(*target)
                shifted = score_board_point(target[0] - 6, target[1] + 4).as_dict()
                shifted["code"] = "T1"  # Camera 2 disagrees with the accepted score.
                tip = transform_point(board_to_image, *target)
                results = [
                    {"camera_id": 1, "tip": tip, "image_size": [1280, 720], **good.as_dict()},
                    {"camera_id": 2, "tip": transform_point(board_to_image, target[0] - 6, target[1] + 4),
                     "image_size": [1280, 720], **shifted},
                    {"camera_id": 3, "tip": tip, "image_size": [1280, 720], **good.as_dict()}]
                manager._history.append({"id": event_id, "decision": "pending", "camera_results": results, **good.as_dict()})
                manager._event_tokens[event_id] = dict(tokens)
                manager.event_action(event_id, "accept")
            summary = manager.review_summary()
            by_camera = {item["camera_id"]: item for item in summary["cameras"]}
            # Two cameras agree, so neither has an independent reference and neither is graded on position.
            self.assertEqual((by_camera[1]["samples"], by_camera[1]["correct"], by_camera[1]["measured"]), (5, 5, 0))
            self.assertIsNone(by_camera[1]["mean_error_mm"])
            self.assertEqual((by_camera[2]["correct"], by_camera[2]["measured"]), (0, 5))
            self.assertAlmostEqual(by_camera[2]["bias_mm"][0], -6, places=1)
            self.assertEqual(len(summary["throws"]), 5)
            proposals = manager.tune_from_reviews()
            self.assertEqual([item["camera_id"] for item in proposals["cameras"]], [2])
            self.assertEqual(proposals["errors"], [])
            self.assertEqual(proposals["accurate"], [])
            cameras.verification.token.return_value = ("recalibrated", "verified")
            self.assertEqual(manager.review_summary()["cameras"], [])
            self.assertEqual(manager.review_summary()["stale_samples"], 15)
            self.assertEqual(manager.clear_reviews()["throws"], [])

    def test_a_lone_camera_is_never_graded_against_its_own_reading(self):
        with TemporaryDirectory() as directory:
            cameras = Mock()
            cameras.verification.token.return_value = ("connection", "verified")
            cameras.workers = {1: Mock(**{"corrected_image.return_value": ({}, 0, None)})}
            manager = DetectionManager(cameras, ConfigStore(Path(directory) / "config.json"))
            manager.dataset_dir = Path(directory) / "datasets"
            shown = score_board_point(70, -62)
            manager._history.append({"id": "solo", "decision": "pending", "camera_results": [
                {"camera_id": 1, "tip": [600, 300], "image_size": [1280, 720], **shown.as_dict()}], **shown.as_dict()})
            manager._event_tokens["solo"] = {1: ("connection", "verified")}
            manager.event_action("solo", "accept")
            item = manager.review_summary()["cameras"][0]
            self.assertEqual((item["samples"], item["correct"], item["measured"]), (1, 1, 0))
            self.assertIsNone(item["bias_mm"])
            self.assertEqual(manager.tune_from_reviews()["cameras"], [])

    def test_corrected_throw_uses_the_users_position_and_few_reviews_are_explained(self):
        with TemporaryDirectory() as directory:
            cameras = Mock()
            cameras.verification.token.return_value = ("connection", "verified")
            manager = DetectionManager(cameras, ConfigStore(Path(directory) / "config.json"))
            manager.dataset_dir = Path(directory) / "datasets"
            shown = score_board_point(10, -100)
            event = {"id": "a", "decision": "pending", "camera_results": [
                {"camera_id": 1, "tip": [600, 300], "image_size": [1280, 720], **shown.as_dict()}], **shown.as_dict()}
            manager._history.append(event)
            manager._event_tokens["a"] = {1: ("connection", "verified")}
            manager.event_action("a", "correct", {"board_x_mm": 12.0, "board_y_mm": -60.0})
            sample = manager._reviews[0]
            self.assertEqual(sample["truth"], [12.0, -60.0])
            self.assertNotEqual(sample["camera_code"], sample["actual_code"])
            self.assertIn("1 of 5", manager.tune_from_reviews()["errors"][0]["message"])


if __name__ == "__main__":
    unittest.main()
