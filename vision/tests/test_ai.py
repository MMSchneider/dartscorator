import json
import sys
import unittest
import zipfile
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.ai import AIManager, decode_yolo
from app.ai_calibration import ai_seed, propose_ai_calibration
from app.ai_tip import combine_tip, new_dart_tip
from app.camera import CameraWorker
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
