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

import json
import sys
import threading
import time
import unittest
import zipfile
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.ai import AIManager, decode_yolo, effective_threads
from app.ai_calibration import AI_RING_RADIUS, ai_seed, propose_ai_calibration
from app.ai_tip import combine_tip, new_dart_tip
from app.calibration import board_positions
from app.camera import CameraWorker
from app.geometry import BoardProjection
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from export_ai_dataset import export_dataset


class AIModelTests(unittest.TestCase):
    def test_missing_weights_leave_opencv_available(self):
        with TemporaryDirectory() as directory:
            root = Path(directory) / "models" / "test-tip"
            root.mkdir(parents=True)
            (root / "manifest.json").write_text(json.dumps({"task": "tip", "format": "openvino_yolo",
                                                             "classes": ["tip"], "keypoints": ["tip"]}))
            manager = AIManager(root.parent)
            self.assertFalse(manager.models()[0]["installed"])
            manager.update({"enabled": True, "mode": "hybrid", "tip_model": "test-tip"})
            self.assertEqual(AIManager(root.parent).settings()["tip_model"], "test-tip")
            with self.assertRaisesRegex(ValueError, "files are missing"):
                manager.predict("tip", np.zeros((64, 64, 3), np.uint8))
            manager.update({"mode": "opencv", "comparison": True})
            with self.assertRaisesRegex(ValueError, "files are missing"):
                manager.predict("tip", np.zeros((64, 64, 3), np.uint8))

    def test_yolo_pose_coordinates_and_schema(self):
        # One detection with one named contact keypoint, encoded at double size.
        output = np.array([[100], [90], [30], [20], [.9], [105], [94], [.8]], np.float32)
        result = decode_yolo(output, ["dart"], ["tip"], .5, 2, 10, 6, 200, 200)
        self.assertEqual(len(result), 1)
        self.assertEqual((result[0]["x"], result[0]["y"]), (45, 42))
        self.assertEqual((result[0]["keypoints"][0]["x"], result[0]["keypoints"][0]["y"]), (47.5, 44))
        with self.assertRaisesRegex(ValueError, "declared classes"):
            decode_yolo(output, ["tip", "other"], ["tip"], .5, 2, 10, 6, 200, 200)


class AICalibrationTests(unittest.TestCase):
    def test_oblique_ai_fit_keeps_the_bull_rings_and_number_orientation(self):
        width, height = 960, 640
        angle = np.deg2rad(33)
        rotation = np.array([[np.cos(angle), -np.sin(angle), 0], [np.sin(angle), np.cos(angle), 0], [0, 0, 1]])
        translation = np.array([[1, 0, 475], [0, 1, 300], [0, 0, 1]])
        truth = translation @ np.array([[1.45, .15, 0], [.12, .85, 0], [.0005, -.0026, 1]]) @ rotation
        worker = CameraWorker(1, dict, lambda: None, True)
        scale = int(height * .38) / AI_RING_RADIUS["cal"]
        front = np.array([[scale, 0, width / 2], [0, scale, height / 2], [0, 0, 1]])
        frame = cv2.warpPerspective(worker._simulation_frame(width, height),
                                    truth @ np.linalg.inv(front), (width, height))
        detections = []
        noise = np.random.default_rng(0)
        for ring in ("cal", "cal1", "cal2", "cal3"):
            points = board_positions(AI_RING_RADIUS[ring], np.arange(9, 360, 18))
            pixels = cv2.perspectiveTransform(points[None], truth)[0]
            pixels += noise.normal(0, .8, pixels.shape)
            detections.extend({"class": ring, "x": x, "y": y, "confidence": .9} for x, y in pixels)
        markers = cv2.perspectiveTransform(np.array([[[0., 0.], [0., -187.], [0., 190.]]]), truth)[0]
        detections.extend({"class": label, "x": x, "y": y, "confidence": .95}
                          for label, (x, y) in zip(("bull", "20", "3"), markers))
        detections.append({"class": "cal", "x": 120, "y": 420, "confidence": .85})
        self.assertTrue(propose_ai_calibration(frame, detections)["quality"]["ok"])

        # Give a badly shifted edge-based fit a perfect edge score.
        failing = {"ok": False, "checks": [{"label": "Wire", "value": 5., "limit": 3., "ok": False}]}
        passing = {"ok": True, "checks": [{"label": "Wire", "value": 1., "limit": 3., "ok": True}]}

        def displaced_fit(_frame, proposal):
            return {**proposal, "points": [[x + .1, y] for x, y in proposal["points"]], "quality": passing}

        with patch("app.ai_calibration.alignment_quality", return_value=failing), \
                patch("app.ai_calibration.complete_auto_proposal", side_effect=displaced_fit), \
                patch("app.ai_calibration.auto_calibration", return_value={}), \
                patch("app.ai_calibration.refine_proposal", return_value={"points": [[.1, .1]]}):
            proposal = propose_ai_calibration(frame, detections, comparison=True)
        projection = BoardProjection.from_calibration(proposal, width, height)
        board = np.array([[0., 0.], [0., -103.], [165., 0.], [0., 165.], [-165., 0.]])
        for (bx, by), expected in zip(board, cv2.perspectiveTransform(board[None], truth)[0]):
            np.testing.assert_allclose(projection.board_to_image(bx, by), expected, atol=2)
        self.assertTrue(proposal["ai_used"])
        self.assertEqual(proposal["opencv_points"], [[.1, .1]])
        self.assertEqual(projection.score_image(*projection.board_to_image(0, -103)).code, "T20")

    def test_synthetic_ring_proposal_and_inconsistent_bull(self):
        worker = CameraWorker(1, dict, lambda: None, True)
        frame = worker._simulation_frame(960, 540)
        center = np.array([480, 270])
        radius = int(540 * .38)
        detections = [{"class": "cal", "x": float(center[0] + radius * np.cos(a)),
                       "y": float(center[1] + radius * np.sin(a)), "confidence": .9}
                      for a in np.linspace(0, 2 * np.pi, 12, endpoint=False)]
        detections.append({"class": "bull", "x": 480.0, "y": 270.0, "confidence": .95})
        seed = ai_seed(frame, detections)
        self.assertLess(seed["ai_residual"], .01)
        proposal = propose_ai_calibration(frame, detections)
        self.assertIn("quality", proposal)
        self.assertTrue(proposal["requires_review"])
        detections[-1] = {**detections[-1], "x": 100.0}
        with self.assertRaisesRegex(ValueError, "disagree"):
            ai_seed(frame, detections)

    def test_low_confidence_ring_is_rejected(self):
        frame = np.zeros((540, 960, 3), np.uint8)
        detections = [{"class": "cal", "x": 100.0, "y": 100.0, "confidence": .2}] * 6
        detections.append({"class": "bull", "x": 100.0, "y": 100.0, "confidence": .9})
        with self.assertRaisesRegex(ValueError, "at least five"):
            ai_seed(frame, detections)


class AITipTests(unittest.TestCase):
    def test_only_new_tip_in_motion_region_is_used(self):
        mask = np.zeros((120, 180), np.uint8)
        mask[48:62, 76:90] = 255
        detections = [
            {"class": "tip", "confidence": .95, "box": [30, 30, 25, 25],
             "keypoints": [{"name": "tip", "x": 40, "y": 40, "confidence": .9}]},
            {"class": "tip", "confidence": .8, "box": [70, 45, 25, 25],
             "keypoints": [{"name": "tip", "x": 82, "y": 55, "confidence": .9}]},
        ]
        chosen = new_dart_tip(detections, mask)
        self.assertEqual(chosen["tip"], (82, 55))
        self.assertIsNone(new_dart_tip(detections, np.zeros_like(mask)))

    def test_hybrid_prefers_opencv_when_models_disagree(self):
        ai = {"tip": (85, 55), "ai_confidence": .8}
        opencv = {"tip": (10, 10), "endpoints": [(10, 10), (11, 11)]}
        result = combine_tip(ai, opencv, "hybrid")
        self.assertEqual(result["tip"], (10, 10))
        self.assertTrue(result["ai_disagreement"])

    def test_export_keeps_pixel_tip_unverified(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            event = root / "datasets" / "example"
            event.mkdir(parents=True)
            (event / "event.json").write_text(json.dumps({"id": "example", "decision": "accept",
                "board_x_mm": 12, "board_y_mm": -20, "code": "S20",
                "camera_results": [{"camera_id": 1, "tip": [60, 70], "method": "ai"}]}))
            output = root / "training.zip"
            self.assertEqual(export_dataset(root / "datasets", output)["throws"], 1)
            with zipfile.ZipFile(output) as archive:
                label = json.loads(archive.read("annotations/example-camera-1.json"))
            self.assertEqual(label["candidate_pixel_tip"], [60, 70])
            self.assertIsNone(label["tip_contact_pixel"])
            self.assertFalse(label["pixel_tip_verified"])


if __name__ == "__main__":
    unittest.main()
