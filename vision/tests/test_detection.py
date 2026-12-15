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
from app.detection import DetectionManager, debug_frame, decode_jpeg, detect_tip, difference_mask, drop_known_darts, has_motion, motion_crop, restore_prediction_coordinates, sensitivity_threshold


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

    def run_loop(self, directory, analysis, script, ticks, ai_settings=None, predictions=None, camera_results=None, on_emit=None):
        """Drive the real detection loop synchronously with one scripted camera and a fake clock.

        `script(index)` returns the frame for cycle `index`; every cycle advances the clock by 0.12 s.
        `ai_settings` replaces the engine settings and `predictions` is what the tip model returns.
        `camera_results` are put on the scored event and `on_emit` runs when it is published.
        Returns the manager and the mock that received the emitted events.
        """
        worker = Mock()
        ticker = type("Ticker", (), {"count": 0, "clock": 1000.0})()
        worker.corrected_image.side_effect = lambda: ("capture", None, script(ticker.count - 1))
        cameras = Mock()
        cameras.workers = {1: worker}
        cameras.verification.token.return_value = ("connection", "calibration")
        cameras.verification.validate_frame.return_value = True
        manager = DetectionManager(cameras, ConfigStore(Path(directory) / "config.json"))
        self.manager = manager
        manager._running = True
        manager.ai = Mock()
        manager.ai.settings.return_value = ai_settings or {"analysis": analysis, "enabled": False, "mode": "opencv", "comparison": False}
        manager.ai.predict.return_value = predictions or []
        manager._score_candidates = Mock(return_value={"id": "event", "camera_ids": [1], "camera_results": camera_results or []})

        def emit(*_args):
            if on_emit:
                on_emit()
            return True
        manager._emit_event = Mock(side_effect=emit)

        def wait(_timeout):
            ticker.count += 1
            ticker.clock += 0.12
            return ticker.count > ticks
        manager._stop = Mock(wait=wait)
        projection = Mock()
        projection.board_to_image.return_value = (160.0, 120.0)
        with patch("app.detection.time.monotonic", side_effect=lambda: ticker.clock), \
                patch("app.detection.BoardProjection.from_calibration", return_value=projection):
            manager._run_loop()
        return manager, manager._emit_event

    def test_video_analysis_keeps_a_change_that_could_not_be_read_as_a_dart(self):
        empty = np.zeros((240, 320, 3), dtype=np.uint8)
        dart = empty.copy()
        cv2.line(dart, (80, 120), (220, 120), (255, 255, 255), 8)
        shadow = dart.copy()
        cv2.circle(shadow, (150, 120), 90, (255, 255, 255), -1)
        # A round shadow hides the dart while it settles, then goes away without a pause long enough to matter.
        script = lambda index: empty if index < 2 else shadow if index < 9 else dart
        with TemporaryDirectory() as directory:
            _, single = self.run_loop(directory, "single", script, 20)
            _, video = self.run_loop(directory, "video", script, 20)
        self.assertEqual(single.call_count, 0)
        self.assertEqual(video.call_count, 1)

    def test_video_analysis_runs_the_tip_model_on_two_settled_pictures(self):
        empty = np.zeros((240, 320, 3), dtype=np.uint8)
        dart = empty.copy()
        cv2.line(dart, (80, 120), (220, 120), (255, 255, 255), 8)
        prediction = {"class": "tip", "confidence": .9, "box": [70, 100, 230, 140],
                      "keypoints": [{"name": "tip", "x": 80.0, "y": 120.0, "confidence": .9}]}
        with TemporaryDirectory() as directory:
            manager, emitted = self.run_loop(directory, "video", lambda index: empty if index < 2 else dart, 14,
                                             {"enabled": True, "mode": "ai", "comparison": False, "tip_model": "tip", "analysis": "video"},
                                             predictions=[prediction])
        self.assertEqual(manager.ai.predict.call_count, 2)
        candidate = manager._score_candidates.call_args.args[0][1]
        self.assertEqual((candidate["method"], candidate["ai_votes"]), ("ai", 2))

    def test_ai_is_asked_once_per_camera_when_it_agrees_with_opencv(self):
        empty = np.zeros((240, 320, 3), dtype=np.uint8)
        dart = empty.copy()
        cv2.line(dart, (80, 120), (220, 120), (255, 255, 255), 8)
        prediction = {"class": "tip", "confidence": .9, "box": [70, 100, 230, 140],
                      "keypoints": [{"name": "tip", "x": 220.0, "y": 120.0, "confidence": .9}]}
        with TemporaryDirectory() as directory:
            manager, _ = self.run_loop(directory, "video", lambda index: empty if index < 2 else dart, 14,
                                       {"enabled": True, "mode": "ai", "comparison": False, "tip_model": "tip", "analysis": "video"},
                                       predictions=[prediction])
        self.assertEqual(manager.ai.predict.call_count, 1)

    def test_comparison_only_ai_does_not_delay_the_score(self):
        empty = np.zeros((240, 320, 3), dtype=np.uint8)
        dart = empty.copy()
        cv2.line(dart, (80, 120), (220, 120), (255, 255, 255), 8)
        prediction = {"class": "tip", "confidence": .9, "box": [70, 100, 230, 140],
                      "keypoints": [{"name": "tip", "x": 220.0, "y": 120.0, "confidence": .9}]}
        calls_at_emit = []
        with TemporaryDirectory() as directory:
            manager, emitted = self.run_loop(directory, "video", lambda index: empty if index < 2 else dart, 14,
                                             {"enabled": True, "mode": "opencv", "comparison": True, "tip_model": "tip", "analysis": "video"},
                                             predictions=[prediction], camera_results=[{"camera_id": 1, "code": "S20", "tip": [220.0, 120.0]}],
                                             on_emit=lambda: calls_at_emit.append(self.manager.ai.predict.call_count))
            manager._compare_thread.join(5)
        self.assertEqual(calls_at_emit, [0])
        result = emitted.call_args.args[0]["camera_results"][0]
        self.assertEqual(manager.ai.predict.call_count, 1)
        self.assertEqual(result["ai_tip"], (220.0, 120.0))
        self.assertFalse(result["ai_disagreement"])

    def test_video_analysis_accepts_an_unexplained_change_after_a_while(self):
        empty = np.zeros((240, 320, 3), dtype=np.uint8)
        shadow = empty.copy()
        cv2.circle(shadow, (150, 120), 90, (255, 255, 255), -1)
        script = lambda index: empty if index < 2 else shadow
        with TemporaryDirectory() as directory:
            manager, emitted = self.run_loop(directory, "video", script, 60)
        self.assertEqual(emitted.call_count, 0)
        self.assertEqual(manager._pending, {})
        self.assertTrue(np.array_equal(manager._references[1], shadow))

    def test_hand_added_and_corrected_darts_follow_the_field_names(self):
        with TemporaryDirectory() as directory:
            manager = DetectionManager(Mock(), ConfigStore(Path(directory) / "config.json"))
            manager._running = True
            manager._persist_dataset = Mock()
            turn = manager.status()["turn_id"]
            manager._emit_event({"id": "seen", "score": 20, "code": "S20", "mode": "preview", "decision": "pending",
                                 "camera_ids": [], "camera_results": [], "confidence": "uncertain", "quality": .5}, {}, {}, {}, turn, {})
            status = manager.add_test_dart(turn, ["seen"], "T19")
            added = status["test_darts"][1]
            self.assertEqual((added["code"], added["score"], added["manual"]), ("T19", 57, True))
            with self.assertRaisesRegex(ValueError, "Choose a field"):
                manager.add_test_dart(turn, ["seen", added["id"]], "T21")
            manager.edit_test_dart(turn, added["id"], "correct", "D4")
            self.assertEqual(manager.status()["test_darts"][1]["score"], 8)
            manager.edit_test_dart(turn, "seen", "correct", "Outer Bull")
            self.assertEqual([dart["score"] for dart in manager.status()["test_darts"]], [25, 8])
            self.assertEqual(manager.events()[0]["correction"]["source"], "keypad")
            manager.edit_test_dart(turn, "seen", "correct", "Bull")
            self.assertEqual(manager.status()["test_darts"][0]["score"], 50)
            manager.edit_test_dart(turn, added["id"], "remove")
            manager.edit_test_dart(turn, "seen", "remove")
            self.assertEqual(manager.status()["test_darts"], [])
            with self.assertRaisesRegex(ValueError, "turn changed"):
                manager.edit_test_dart("old", "seen", "remove")

    def test_recheck_finds_a_dart_that_the_running_reference_swallowed(self):
        empty = np.zeros((240, 320, 3), dtype=np.uint8)
        dart = empty.copy()
        cv2.line(dart, (80, 120), (220, 120), (255, 255, 255), 8)
        second = dart.copy()
        cv2.line(second, (60, 40), (110, 70), (255, 255, 255), 8)
        token = ("connection", "calibration")
        projection = Mock()
        projection.board_to_image.return_value = (160.0, 120.0)
        with TemporaryDirectory() as directory:
            cameras = Mock()
            cameras.verification.token.return_value = token
            cameras.verification.validate_frame.return_value = True
            manager = DetectionManager(cameras, ConfigStore(Path(directory) / "config.json"))
            manager._running = True
            manager._clear_frames = {1: empty}
            manager._score_candidates = Mock(return_value={"id": "found", "camera_ids": [1], "code": "S3"})
            manager._emit_event = Mock(return_value=True)
            turn = manager.status()["turn_id"]
            settings = manager.settings()

            def recheck(frame):
                request = {"turn_id": turn, "requested_at": 1.0}
                with patch("app.detection.BoardProjection.from_calibration", return_value=projection):
                    return manager._force_recheck(request, {1: frame}, {1: token}, {1: "capture"}, {1: frame},
                                                  sensitivity_threshold(30), settings, None, turn, time.monotonic())
            # The reference already holds the dart, but the empty board does not.
            self.assertTrue(recheck(dart))
            self.assertEqual(manager.status()["recheck"]["code"], "S3")
            manager._emit_event.reset_mock()
            # With that dart already scored, nothing is left to find.
            manager._history.append({"id": "known", "turn_id": turn, "decision": "pending",
                                     "camera_results": [{"camera_id": 1, "tip": [220.0, 120.0]}]})
            self.assertFalse(recheck(dart))
            self.assertFalse(manager.status()["recheck"]["found"])
            manager._emit_event.assert_not_called()
            # A second dart beside the known one is found.
            self.assertTrue(recheck(second))

    def test_drop_known_darts_removes_only_the_regions_with_a_known_tip(self):
        mask = np.zeros((240, 320), dtype=np.uint8)
        cv2.line(mask, (80, 120), (220, 120), 255, 8)
        cv2.line(mask, (60, 40), (110, 70), 255, 8)
        cleaned = drop_known_darts(mask, [(220.0, 120.0)])
        self.assertEqual(int(cleaned[120, 150]), 0)
        self.assertGreater(int(cleaned[55, 85]), 0)
        self.assertTrue(np.array_equal(drop_known_darts(mask, []), mask))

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
