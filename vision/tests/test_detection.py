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
import threading
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

import cv2
import numpy as np

from app.config import ConfigStore
from app.detection import DetectionManager, debug_frame, decode_jpeg, detect_tip, difference_mask, has_motion, motion_crop, restore_prediction_coordinates, sensitivity_threshold


class DetectionTests(unittest.TestCase):
    def test_preview_turn_counts_manual_misses_and_resets_without_losing_history(self):
        with TemporaryDirectory() as directory:
            manager = DetectionManager(Mock(), ConfigStore(Path(directory) / "config.json"))
            manager._running = True
            manager._persist_dataset = Mock()
            turn = manager.status()["turn_id"]

            def detect(event_id, score=20, mode="preview"):
                event = {"id": event_id, "score": score, "code": "S20", "mode": mode,
                         "decision": "pending", "camera_ids": [], "camera_results": [],
                         "confidence": "uncertain", "quality": .5}
                manager._emit_event(event, {}, {}, {}, turn, {})

            detect("first")
            with self.assertRaisesRegex(ValueError, "turn changed"):
                manager.record_test_miss(turn, [])
            status = manager.record_test_miss(turn, ["first"])
            miss = status["test_darts"][1]
            self.assertEqual((miss["code"], miss["score"], miss["manual"]), ("Miss", 0, True))
            self.assertEqual(len(manager.events()), 1)
            detect("third")
            detect("extra")
            self.assertEqual([event["id"] for event in manager.events()], ["first", "third"])
            self.assertEqual([dart["score"] for dart in manager.status()["test_darts"]], [20, 0, 20])
            with self.assertRaisesRegex(ValueError, "Reset the test turn"):
                manager.record_test_miss(turn, ["first", miss["id"], "third"])

            manager.event_action("third", "correct", {"board_x_mm": 0, "board_y_mm": -103})
            self.assertEqual(manager.status()["test_darts"][-1]["score"], 60)
            manager.event_action("first", "reject")
            detect("replacement")
            detect("game", mode="game")
            self.assertEqual([dart["score"] for dart in manager.status()["test_darts"]], [0, 60, 20])
            self.assertEqual(len(manager.events()), 4)

            reset = manager.reset()
            self.assertNotEqual(reset["turn_id"], turn)
            self.assertEqual(reset["test_darts"], [])
            self.assertEqual(len(manager.events()), 4)

    def test_full_test_turn_restarts_when_the_board_is_cleared(self):
        with TemporaryDirectory() as directory:
            manager = DetectionManager(Mock(), ConfigStore(Path(directory) / "config.json"))
            manager._running = True
            settings = dict(manager.settings())
            threshold = sensitivity_threshold(int(settings["sensitivity"]))
            token = ("connection", "calibration")
            empty = np.zeros((240, 320, 3), dtype=np.uint8)
            with_darts = empty.copy()
            cv2.line(with_darts, (80, 120), (220, 120), (255, 255, 255), 8)
            quiet = np.zeros(empty.shape[:2], dtype=np.uint8)
            turn = manager.status()["turn_id"]

            def observe(frame, moving=0.0):
                manager._update_clear_state({1: frame}, {1: token}, {1: quiet}, settings, threshold, moving, manager._turn_id)

            observe(empty)
            self.assertIn(1, manager._clear_frames)
            manager._test_darts.extend({"id": str(index), "code": "S20", "score": 20} for index in range(3))
            clock = [100.0]
            with patch("app.detection.time.monotonic", side_effect=lambda: clock[0]):
                for _ in range(3):
                    clock[0] += 2
                    observe(with_darts)
                self.assertEqual(len(manager.status()["test_darts"]), 3)
                clock[0] += 2
                observe(empty, moving=0.02)
                self.assertEqual(len(manager.status()["test_darts"]), 3)
                clock[0] += 2
                observe(empty)
                self.assertEqual(len(manager.status()["test_darts"]), 3)
                clock[0] += 2
                observe(empty)
            status = manager.status()
            self.assertEqual(status["test_darts"], [])
            self.assertNotEqual(status["turn_id"], turn)
            self.assertGreater(status["rearmed_at"], 0)

    def test_event_image_encoding_does_not_block_status(self):
        with TemporaryDirectory() as directory:
            cameras = Mock()
            cameras.statuses.return_value = []
            manager = DetectionManager(cameras, ConfigStore(Path(directory) / "config.json"))
            manager._running = True
            started, release = threading.Event(), threading.Event()

            def slow_encoding(*_):
                started.set()
                release.wait(2)
                return {}

            manager._encode_evidence = slow_encoding
            event = {"id": "slow", "code": "S20", "decision": "pending", "confidence": "uncertain",
                     "quality": .5, "camera_ids": [], "camera_results": []}
            worker = threading.Thread(target=manager._emit_event, args=(event, {}, {}, {}, manager._turn_id, {}))
            worker.start()
            try:
                self.assertTrue(started.wait(1))
                before = time.monotonic()
                self.assertTrue(manager.status()["running"])
                self.assertLess(time.monotonic() - before, .2)
            finally:
                release.set()
                worker.join(2)

    def test_motion_crop_restores_ai_tip_to_full_camera_coordinates(self):
        frame = np.zeros((720, 1280, 3), dtype=np.uint8)
        mask = np.zeros(frame.shape[:2], dtype=np.uint8)
        cv2.line(mask, (955, 430), (1035, 500), 255, 8)
        crop, (left, top) = motion_crop(frame, mask)
        self.assertLess(crop.shape[1], frame.shape[1])
        restored = restore_prediction_coordinates([{"box": [20, 30, 80, 90],
            "keypoints": [{"name": "tip", "x": 50, "y": 60}]}], (left, top))
        self.assertEqual(restored[0]["keypoints"][0]["x"], left + 50)
        self.assertEqual(restored[0]["box"][1], top + 30)

    def test_difference_mask_finds_new_shape(self):
        before = np.zeros((240, 320, 3), dtype=np.uint8)
        after = before.copy()
        cv2.line(after, (80, 120), (220, 120), (255, 255, 255), 8)
        mask = difference_mask(before, after, 10)
        self.assertGreater(int(np.count_nonzero(mask)), 500)
        self.assertTrue(has_motion(mask))
        self.assertFalse(has_motion(difference_mask(before, before, 10)))

    def test_tip_detector_returns_elongated_candidate(self):
        mask = np.zeros((240, 320), dtype=np.uint8)
        cv2.line(mask, (80, 120), (220, 120), 255, 8)
        candidate = detect_tip(mask, 50)
        self.assertIsNotNone(candidate)
        self.assertGreater(candidate["elongation"], 2.2)

    def test_decode_jpeg_handles_empty_and_valid_payload(self):
        self.assertIsNone(decode_jpeg(None))
        image = np.zeros((20, 30, 3), dtype=np.uint8)
        ok, encoded = cv2.imencode(".jpg", image)
        self.assertTrue(ok)
        self.assertEqual(decode_jpeg(encoded.tobytes()).shape[:2], (20, 30))

    def test_high_sensitivity_uses_lower_pixel_threshold(self):
        self.assertLess(sensitivity_threshold(100), sensitivity_threshold(30))

    def test_debug_frame_marks_candidate_without_changing_dimensions(self):
        frame = np.zeros((240, 320, 3), dtype=np.uint8)
        mask = np.zeros((240, 320), dtype=np.uint8)
        cv2.line(mask, (80, 120), (220, 120), 255, 8)
        candidate = detect_tip(mask, 50)
        candidate["tip"] = (80.0, 120.0)
        rendered = debug_frame(frame, mask, candidate, 1, 0.02, 0.01, 20)
        self.assertEqual(rendered.shape, frame.shape)
        self.assertGreater(int(np.count_nonzero(rendered)), 0)

    def test_event_review_is_idempotent_and_rejects_changed_camera(self):
        with TemporaryDirectory() as directory:
            folder = Path(directory)
            cameras = Mock()
            cameras.workers = {1: Mock()}
            cameras.workers[1].corrected_image.return_value = ({}, 0, None)
            cameras.verification.token.return_value = ("connection", "calibration")
            cameras.verification.validate_frame.return_value = True
            manager = DetectionManager(cameras, ConfigStore(folder / "config.json"))
            manager.dataset_dir = folder / "datasets"
            manager._running = True
            frame = np.zeros((100, 200, 3), dtype=np.uint8)
            mask = np.zeros(frame.shape[:2], dtype=np.uint8)
            event = {
                "id": "test", "code": "T20", "score": 60, "decision": "pending", "confidence": "uncertain",
                "quality": .7, "camera_ids": [1], "camera_results": [{"camera_id": 1, "tip": [50, 40], "endpoints": [[50, 40], [90, 60]]}],
            }
            tokens = {1: cameras.verification.token.return_value}
            manager._emit_event(event, {1: frame}, {1: frame}, {1: mask}, manager._turn_id, tokens)
            manager._emit_event(dict(event), {1: frame}, {1: frame}, {1: mask}, manager._turn_id, tokens)
            self.assertEqual(len(manager.events()), 1)
            self.assertIsNotNone(manager.event_image("test", "camera-1-after.jpg"))
            manager.save_event("test")
            self.assertTrue((manager.dataset_dir / "test" / "event.json").is_file())
            cameras.verification.token.return_value = ("new connection", "calibration")
            with self.assertRaisesRegex(ValueError, "contributing camera changed"):
                manager.event_action("test", "accept")
            reviewed = manager.event_action("test", "correct", {"board_x_mm": 0, "board_y_mm": -166})
            self.assertEqual(reviewed["correction"]["code"], "D20")
            self.assertEqual(manager.event_action("test", "correct"), reviewed)

    def test_event_keeps_images_for_camera_without_detection(self):
        with TemporaryDirectory() as directory:
            cameras = Mock()
            cameras.workers = {1: Mock(), 2: Mock()}
            cameras.verification.token.return_value = ("connection", "calibration")
            manager = DetectionManager(cameras, ConfigStore(Path(directory) / "config.json"))
            manager._running = True
            frame = np.zeros((100, 200, 3), dtype=np.uint8)
            mask = np.zeros(frame.shape[:2], dtype=np.uint8)
            event = {"id": "two-camera-image", "code": "S20", "camera_ids": [1], "confidence": "uncertain",
                     "quality": .6, "decision": "pending",
                     "camera_results": [{"camera_id": 1, "tip": [50, 40], "endpoints": [[50, 40], [90, 60]]}]}
            manager._emit_event(event, {1: frame, 2: frame}, {1: frame, 2: frame}, {1: mask},
                                manager._turn_id, {1: ("connection", "calibration"), 2: ("connection", "calibration")})
            self.assertIn("camera-2-annotated.jpg", manager._event_evidence[event["id"]])
            self.assertIn("camera-1-opencv.jpg", manager._event_evidence[event["id"]])
            self.assertIn("camera-1-final.jpg", manager._event_evidence[event["id"]])


if __name__ == "__main__":
    unittest.main()
