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

"""Exercise the Vision 3 camera lifecycle, detection and training workflow without hardware."""
from unittest.mock import Mock, patch
import hashlib
import json
import tempfile
import unittest
from pathlib import Path

import cv2
import numpy as np

from src.board import canonical_cal_points_norm, warp_points
from src.vision import Vision, jpeg
from src.training_jobs import TrainingJobs
from training.replay_validation import replay_real_visits


class VisionTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / "vision.sqlite"
        self.vision = Vision(self.path, 0, None, "test-model")
        self.vision.ready = True
        self.empty = np.full((256, 256, 3), 120, np.uint8)
        angles = np.linspace(0, 2 * np.pi, 48, endpoint=False)
        self.board = {"anchors": canonical_cal_points_norm().tolist(),
                      "ring": np.column_stack((.5 + .375 * np.cos(angles),
                                               .5 + .375 * np.sin(angles))).tolist()}

    def tearDown(self):
        self.vision.db.close()
        self.temp.cleanup()

    def feed(self, frame, tip=(.5, .5), count=3):
        data = {"board": self.board, "darts": [{"x": tip[0], "y": tip[1], "confidence": .95}]}
        encoded = jpeg(frame)
        for tick in range(count):
            self.vision.process(frame, encoded, data, tick)
        return encoded

    def capture(self):
        self.vision.capture()
        return self.feed(self.empty)

    def test_guided_setup(self):
        """Reject stale calibration and preserve the selected device in standby."""
        v = self.vision
        self.capture()
        v.enabled = True
        v.learning = Mock(base=v.model)
        revision = v.learning_reference()
        with self.assertRaises(RuntimeError):
            v.enable_learning("stale")
        v.learning.configure.assert_not_called()
        v.enable_learning(revision)
        self.assertEqual((v.mode, v.preferred, v.learning_reference()), ("auto", 0, revision))
        v.learning.configure.assert_called_once_with(dict(collection=True, training=True, review=False))

    def test_perspective(self):
        """Project an oblique board back to the camera and align the mask with its bull."""
        v = self.vision
        with self.assertRaises(ValueError):
            v.set_perspective("0", None, True)
        skew = np.array([[.7, .05, .09], [.02, .92, .04], [.08, .01, 1.]])
        v.capture(warp_points(canonical_cal_points_norm(), skew).tolist())
        self.feed(self.empty)
        rev = v.learning_reference()
        self.assertIsNotNone(v.rectification)
        with self.assertRaises(ValueError):
            v.set_perspective("1", rev, True)
        with self.assertRaises(ValueError):
            v.set_perspective("0", "stale", True)
        v.set_perspective("0", rev, True)
        center = warp_points(np.array([[.5, .5]]), skew)[0]
        detector = Mock(size=None)
        v.detector = detector
        def predict(image, manual):
            """Return a fresh normalized detector response for each frame."""
            return {"board": dict(self.board), "darts": [{"x": .5, "y": .5}]}
        detector.detect.side_effect = predict
        for tick in range(3):
            v.analyze_frame(self.empty, tick)
        self.assertTrue(v.armed)
        np.testing.assert_allclose(v.latest["candidates"][0]["x"], center[0], atol=1e-5)
        frame = self.empty.copy()
        cv2.circle(frame, tuple(np.rint(center * 256).astype(int)), 8, (10, 10, 10), -1)
        for tick in range(3, 7):
            v.analyze_frame(frame, tick)
        self.assertEqual(v.darts[0]["score"], 50)
        images, fraction = v.framed_debug(v.debug_frame, v.debug_context, 18, 3, True)
        self.assertGreater(fraction, 0)
        self.assertGreater(cv2.imdecode(np.frombuffer(images["binary"], np.uint8), 0)[128, 128], 200)
        v.live_frame = 10, frame
        self.assertEqual(set(v.comparison_views(rev)), {"original", "corrected"})
        self.assertNotEqual(v.preview_jpeg(None, rev)[1], v.preview_jpeg(None)[1])
        other = Vision(self.path, 1, None, "test-model")
        self.addCleanup(other.db.close)
        self.assertFalse(other.perspective)
        self.assertIsNone(other.reference)
        other.ready = True
        other.capture()
        for tick in range(3):
            other.process(self.empty, jpeg(self.empty), dict(board=self.board, darts=[]), tick)
        restored = Vision(self.path, 0, None, "test-model")
        self.addCleanup(restored.db.close)
        self.assertTrue(restored.perspective)
        self.assertEqual(restored.reference[0]["revision"], rev)
        v.set_perspective("0", rev, False)
        self.assertNotIn("_correction", v.detect(frame))
        v.set_region([.5, .5, .5])
        self.assertIsNone(v.rectification)

    def test_corrected_empty_capture(self):
        """Freeze the displayed projection during capture and reload the exact corrected pixels."""
        v = self.vision
        source = np.zeros((256, 384, 3), np.uint8)
        source[:, :, 1] = np.arange(256, dtype=np.uint8)[:, None]
        anchors = canonical_cal_points_norm() * [.62, .85] + [.17, .08]
        v.capture(anchors.tolist())
        self.feed(source)
        rev = v.learning_reference()
        v.set_perspective("0", rev, True)
        v.detector = Mock(size=None)
        v.detector.detect.return_value = {"board": None, "darts": []}
        for tick in range(3):
            v.analyze_frame(source, tick)
        projection = v.rectification
        self.assertIsNotNone(projection)
        v.live_frame = 10, source
        with self.assertRaises(ValueError):
            v.capture(anchors.tolist())
        v.capture()
        self.assertIsNone(v.learning_reference())
        self.assertEqual(v.status()["previewReference"], rev)
        self.assertTrue(v.status()["perspectiveAvailable"])
        self.assertIsNotNone(v.preview_jpeg(None, rev))
        for tick in range(3, 6):
            v.analyze_frame(source, tick)
        expected = Vision.framed(source, projection)[0]
        np.testing.assert_array_equal(v.detector.detect.call_args.args[0], expected)
        self.assertNotEqual(v.learning_reference(), rev)
        self.assertEqual(v.rectification, projection)
        self.assertIsNone(v.preview_jpeg(None, rev))
        restored = Vision(self.path, 0, None, "test-model")
        self.addCleanup(restored.db.close)
        self.assertEqual(restored.reference[1], jpeg(source))
        np.testing.assert_array_equal(restored.reference_gray(projection), Vision.gray(expected))
        self.assertEqual(restored.reference_gray(None).shape, (256, 256))
        v.set_perspective("0", v.learning_reference(), False)
        v.ready = True
        v.capture(anchors.tolist())
        self.feed(source)
        self.assertIsNone(v.db.execute("SELECT image FROM corrected_reference").fetchone())

    def test_bundled_model(self):
        """Check the deployed graph's output layout with a synthetic frame."""
        from src.config import load_config
        from src.live import LiveDetector
        root = Path(__file__).resolve().parents[1]
        cfg = load_config(root / "configs/deepdarts_d2.yaml")
        detector = LiveDetector(root / "models/deepdarts_d2.onnx", cfg)
        result = detector.detect(np.zeros((480, 480, 3), np.uint8), None, 0)
        self.assertIn("board", result)
        self.assertIsInstance(result["darts"], list)
        self.assertEqual(result["_maps"].size, 450)

    def test_learning_follows_live_calibration(self):
        """A missing landmark can use the same validated reference as Live throw, never a stale crop."""
        from src.score_head import features

        self.capture()
        raw = {"board": None, "darts": [{"x": .5, "y": .5, "confidence": .95}], "_maps": np.zeros(450)}
        projected = self.vision.process(self.empty, jpeg(self.empty), raw, 10)
        self.assertEqual(self.vision.status()["boardSource"], "reference")
        self.assertFalse(self.vision.status()["landmarksDetected"])
        self.assertEqual(projected["board"], self.vision.latest["board"])
        self.assertEqual(projected["darts"][0]["label"], self.vision.latest["candidates"][0]["label"])
        self.assertIsNotNone(features(projected, self.vision.gray(self.empty)))
        self.vision.set_region([.5, .5, .7])
        invalid = self.vision.process(self.empty, jpeg(self.empty), raw, 11)
        self.assertIsNone(invalid["board"])
        self.assertIsNone(invalid["referenceRevision"])
        self.assertEqual(self.vision.status()["boardSource"], "none")
        self.feed(self.empty)
        self.assertEqual(self.vision.status()["boardSource"], "detector")
        self.assertTrue(self.vision.status()["landmarksDetected"])

    def test_camera_switch(self):
        """Repeated enables share a thread and disabling releases the device before returning."""
        import threading
        opened = threading.Event()
        with patch("src.vision.cv2.VideoCapture") as camera:
            camera.return_value.read.return_value = (False, None)
            camera.side_effect = lambda _: (opened.set(), camera.return_value)[1]
            self.assertFalse(self.vision.enabled)
            self.vision.set_enabled(True)
            self.assertTrue(opened.wait(2))
            self.vision.set_enabled(True)
            self.vision.change_camera("manual", 0)
            self.assertFalse(self.vision.set_enabled(False))
            camera.return_value.set.assert_any_call(cv2.CAP_PROP_FRAME_WIDTH, 1920)
            camera.return_value.set.assert_any_call(cv2.CAP_PROP_FRAME_HEIGHT, 1080)
            camera.assert_called_once_with(0)
            camera.return_value.release.assert_called_once()
            self.assertFalse(self.vision.stop.is_set())

    def test_preview_does_not_wait_for_detector(self):
        """One camera can publish a newer JPEG while the first frame is still being analyzed."""
        import threading
        started = threading.Event()
        resume = threading.Event()
        next_read = threading.Event()
        calls = 0

        def read():
            """Publish two frames then block until the test releases the camera."""
            nonlocal calls
            calls += 1
            if calls == 1:
                return True, self.empty
            if calls == 2:
                started.wait(2)
                return True, self.empty + 20
            next_read.set()
            resume.wait(2)
            return False, None

        def analyze(frame, timestamp):
            """Simulate a slow detector without tying the test to host scheduling speed."""
            started.set()
            resume.wait(2)

        with patch("src.vision.cv2.VideoCapture") as camera, patch.object(
            self.vision, "analyze_frame", side_effect=analyze
        ) as detector:
            camera.return_value.read.side_effect = read
            camera.return_value.get.return_value = 0
            self.vision.start()
            try:
                self.assertTrue(next_read.wait(2))
                sequence, encoded = self.vision.preview_jpeg(None)
                self.assertEqual(sequence, 2)
                self.assertIsNone(self.vision.preview_jpeg(str(sequence)))
                self.assertIs(self.vision.preview_jpeg(None)[1], encoded)
                self.assertEqual(cv2.imdecode(np.frombuffer(encoded, np.uint8), 0)[0, 0], 140)
                detector.assert_called_once()
            finally:
                resume.set()
                self.vision.set_enabled(False)
            self.assertIsNone(self.vision.preview_jpeg(None))
            camera.return_value.release.assert_called_once()

    def test_debug_mask_follows_framing(self):
        """Framed diagnostics use the selected baseline and leave live thresholds untouched."""
        frame = np.full((256, 512, 3), 90, np.uint8)
        frame[100:120, 375:395] = 150
        gray = Vision.gray(frame)
        baseline = np.full_like(gray, 90)
        area = np.ones_like(gray)
        live = np.zeros_like(gray)
        snapshot = (frame, live, [])
        context = (gray, area, gray, baseline, [.75, .5, .5])
        images, percent = Vision.framed_debug(snapshot, context, 18, 3, True)
        self.assertGreater(percent, 0)
        for encoded in images.values():
            self.assertEqual(cv2.imdecode(np.frombuffer(encoded, np.uint8), 0).shape, (128, 128))
        self.assertEqual(Vision.framed_debug(snapshot, context, 100, 3, True)[1], 0)
        self.assertEqual(Vision.framed_debug(snapshot, context, 18, 3, False)[1], 0)
        zoomed = (*context[:-1], [.5, .5, .5, .5])
        images, _ = Vision.framed_debug(snapshot, zoomed, 18, 3, True)
        self.assertEqual(cv2.imdecode(np.frombuffer(images["ai"], np.uint8), 0).shape, (128, 256))
        self.assertFalse(live.any())

    def test_shared_preview(self):
        """Both clients receive the full camera JPEG and the actual negotiated dimensions."""
        frame = np.full((1080, 1920, 3), 120, np.uint8)
        encoded = self.feed(frame, count=1)
        self.assertIs(self.vision.preview, encoded)
        self.assertNotIn("ai", self.vision.images)
        debug = self.vision.debug_images()
        self.assertIs(debug["frame"], encoded)
        self.assertIs(debug["ai"], self.vision.debug_images()["ai"])
        self.assertEqual(self.vision.status()["resolution"], [1920, 1080])
        self.feed(self.empty, count=1)
        self.assertEqual(self.vision.status()["resolution"], [256, 256])

    def test_shared_framing(self):
        """Remember zoom and square independently, isolating cameras and preserving tip geometry."""
        frame = np.zeros((240, 320, 3), np.uint8)
        self.vision.set_region([0.75, 0.5, 0.5], 1.5)
        restored = Vision(self.path, 0, None, "test-model")
        self.addCleanup(restored.db.close)
        self.assertEqual(restored.zoom, 1.5)
        self.assertEqual(restored.manual_region, [0.75, 0.5, 0.5])
        with patch.object(restored, "detector") as detector:
            detector.detect.return_value = {"board": None, "darts": [{"x": 0.5, "y": 0.5}]}
            self.assertEqual(restored.detect(frame)["darts"][0], {"x": 0.75, "y": 0.5})
            self.assertEqual(detector.detect.call_args.args[0].shape, (120, 120, 3))
        other = Vision(self.path, 1, None, "test-model")
        self.addCleanup(other.db.close)
        self.assertIsNone(other.region)
        self.assertEqual(other.zoom, 1)
        restored.set_region(None, 2)
        view, x, y = restored.framed(frame, restored.region)
        self.assertEqual((view.shape, x, y), ((120, 160, 3), 80, 60))
        restored.set_region(None)
        self.assertIsNone(restored.region)

    def test_linux_discovery(self):
        """Skip metadata and codecs and prefer an accessible board camera even at a high index."""
        root = Path(self.temp.name)
        dev = root / "dev"
        dev.mkdir()
        for number, name, index in [(0, "Busy", 0), (1, "USB", 1), (2, "codec", 0), (6, "Board", 0)]:
            node = root / f"video{number}"
            node.mkdir()
            (node / "index").write_text(str(index))
            (node / "name").write_text(name)
            (dev / node.name).touch()
        with patch("src.vision.os.access", side_effect=lambda path, flags: path.name != "video0"):
            devices, blocked = Vision.linux_devices(root, dev)
        self.assertEqual(set(devices), {0, 6})
        self.assertEqual(blocked, [0])
        with patch("src.vision.sys.platform", "linux"), patch.object(
            Vision, "linux_devices", return_value=(devices, blocked)
        ):
            vision = Vision(self.path, None, None, "test-model")
            self.addCleanup(vision.db.close)
            self.assertEqual(vision.devices()["preferred"], 6)
            with patch.object(vision, "run"):
                vision.start()
                vision.game_camera(True)
                self.assertEqual(vision.camera, 6)
                vision.set_enabled(False)

    def test_camera_setup(self):
        """Keep overrides per device, reject stale writes and expose unsupported driver controls."""
        vision = self.vision
        with patch.object(vision, "run"):
            vision.start()
            for controls in ({"gain": True}, {"gain": float("nan")}, {"unknown": 1}, []):
                with self.assertRaises(ValueError):
                    vision.configure("0", "", controls)
            with self.assertRaises(ValueError):
                vision.configure("0", "999x1", {})
            with self.assertRaises(RuntimeError):
                vision.configure("1", "", {})
            vision.configure("0", "1280x720", {"brightness": 0, "gain": 4})
            self.assertTrue(vision.reference_invalid)
            self.assertFalse(vision.ready)
            device = Mock()
            device.set.side_effect = lambda prop, value: prop != cv2.CAP_PROP_GAIN
            device.get.return_value = 0
            vision.apply_setup(device)
            device.set.assert_any_call(cv2.CAP_PROP_FRAME_WIDTH, 1280)
            device.set.assert_any_call(cv2.CAP_PROP_FRAME_HEIGHT, 720)
            device.set.assert_any_call(cv2.CAP_PROP_BRIGHTNESS, 0)
            self.assertEqual(vision.status()["cameraSetup"]["rejected"], ["gain"])
            vision.change_camera("manual", 1)
            self.assertEqual(vision.setup["controls"], {})
            vision.change_camera("manual", 0)
            self.assertEqual(vision.setup["size"], "1280x720")
            vision.configure("0", "", {})
            self.assertEqual(vision.setup["controls"], {})
            vision.set_enabled(False)

    def test_managed_restart(self):
        """Shutdown preserves explicit selection, hardware and framing. Deselecting persists too."""
        def reopen():
            """Create a managed worker using only the existing SQLite database."""
            worker = Vision(self.path, None, None, "test-model")
            self.addCleanup(worker.db.close)
            worker.start(managed=True)
            return worker

        with patch.object(Vision, "run") as reader:
            first = reopen()
            self.assertFalse(first.enabled)
            first.set_enabled(True)
            first.change_camera("manual", 2)
            first.configure("2", "1280x720", {"brightness": 12})
            first.set_region([.5, .5, .6], 1.65)
            first.set_enabled(False, persist=False)
            reader.reset_mock()
            restored = reopen()
            self.assertTrue(restored.enabled)
            self.assertEqual((restored.mode, restored.camera), ("manual", 2))
            self.assertEqual(restored.setup, {"size": "1280x720", "controls": {"brightness": 12}})
            self.assertEqual(restored.zoom, 1.65)
            self.assertEqual(restored.manual_region, [.5, .5, .6])
            restored.set_enabled(False)
            reader.assert_called_once()
            self.assertFalse(reopen().enabled)
            reader.assert_called_once()

    def test_usb_reordering(self):
        """A missing camera must never be replaced by another using its old number."""
        with patch("src.vision.sys.platform", "linux"), patch.object(
            Vision, "linux_ids", return_value={"a": 2, "b": 4}
        ) as ids, patch.object(Vision, "linux_devices", return_value=({2: "B", 4: "A"}, [])):
            first = Vision(self.path, 2, None, "test-model")
            self.addCleanup(first.db.close)
            ids.return_value = {"b": 2, "a": 4}
            restored = Vision(self.path, 2, None, "test-model")
            self.addCleanup(restored.db.close)
            self.assertEqual(restored.devices()["devices"], {2: "A", 4: "B"})
            self.assertEqual(restored.capture_source(), 4)
            ids.return_value = {"b": 2}
            self.assertIsNone(restored.capture_source())

    def test_game_camera_selection(self):
        """A heartbeat cannot release a manually selected device or defeat Stop."""
        vision = Vision(self.path, None, None, "test-model")
        self.addCleanup(vision.db.close)
        with patch.object(vision, "run"):
            with self.assertRaises(RuntimeError):
                vision.change_camera("manual", 2)
            vision.start()
            for invalid in (True, -1, 10000, "/tmp/input", None):
                with self.assertRaises(ValueError):
                    vision.change_camera("manual", invalid)
            vision.change_camera("manual", 2)
            vision.game_camera(False)
            self.assertEqual(vision.camera, 2)
            vision.preview = b"stale"
            vision.change_camera("off")
            stopped = Vision(self.path, None, None, "test-model")
            self.addCleanup(stopped.db.close)
            self.assertEqual(stopped.mode, "off")
            vision.game_camera(True)
            self.assertIsNone(vision.camera)
            self.assertIsNone(vision.preview)
            vision.change_camera("auto", 3)
            vision.game_camera(True)
            self.assertEqual(vision.camera, 3)
            vision.game_camera(False)
            self.assertIsNone(vision.camera)
            vision.set_enabled(False)
        reopened = Vision(self.path, None, None, "test-model")
        self.addCleanup(reopened.db.close)
        self.assertEqual(reopened.preferred, 3)
        self.assertEqual(reopened.mode, "auto")

    def test_noise_calibration(self):
        """Suppress measured specks, retain real darts and bind the profile to one camera/reference."""
        v = self.vision
        self.capture()
        with self.assertRaises(ValueError):
            v.save_filters(dict(auto=True, cameraId="0", context=v.filter_context()))
        noisy = self.empty.copy()
        noisy[125:130, 125:130] += 28
        self.feed(noisy, count=10)
        self.assertFalse(v.darts)
        self.assertTrue(v.debug_frame[1].any())
        profile = v.save_filters(dict(auto=True, cameraId="0", context=v.filter_context()))
        self.assertNotEqual(profile["measured"], [18, 3])
        self.feed(noisy)
        self.assertEqual(v.state, "Empty board")
        v.save_filters(dict(cameraId="0", threshold=100, kernel=7, highlight=False, baseline="active"))
        reopened = Vision(self.path, 0, None, "test-model")
        self.addCleanup(reopened.db.close)
        self.assertEqual(reopened.filters, v.filters)
        self.assertFalse(reopened.filters["highlight"])
        with self.assertRaises(ValueError):
            v.save_filters(dict(cameraId="1", reset=True))
        with self.assertRaises(ValueError):
            v.save_filters(dict(cameraId="0", threshold=0, kernel=2, baseline="active", highlight=True))
        real = noisy.copy()
        cv2.line(real, (128, 128), (150, 160), (10, 10, 10), 8)
        self.feed(real)
        self.assertEqual(len(v.darts), 1)
        with self.assertRaises(ValueError):
            Vision.measure_noise([v.gray(real)] * 8, v.empty, v.debug_context[1])
        self.assertNotIn("measured", v.save_filters(dict(cameraId="0", reset=True)))

    def test_three_false_predictions(self):
        """Show raw empty-board mistakes for diagnosis without scoring them as throws."""
        self.capture()
        result = dict(board=self.board, darts=[dict(x=x, y=.5, confidence=.99) for x in (.4, .5, .6)])
        self.vision.process(self.empty, jpeg(self.empty), result, 10)
        self.assertEqual(self.vision.state, "Empty board")
        self.assertEqual(self.vision.latest["acceptedDarts"], [])
        self.assertEqual(len(self.vision.latest["candidates"]), 3)
        self.assertTrue(all(d["reason"] == "Rejected on empty board" for d in self.vision.latest["candidates"]))
        frame = self.empty.copy()
        cv2.line(frame, (95, 128), (152, 128), (0, 0, 0), 5)
        self.feed(frame, (.5, .5))
        self.assertFalse(self.vision.darts)

    def test_shaft_rejection(self):
        """Do not accept a prediction halfway down an unambiguous tapered change."""
        self.capture()
        frame = self.empty.copy()
        cv2.rectangle(frame, (80, 95), (95, 109), (0, 0, 0), -1)
        cv2.line(frame, (95, 102), (135, 102), (0, 0, 0), 3)
        self.feed(frame, (109 / 256, 102 / 256))
        self.assertFalse(self.vision.darts)
        self.assertIn("shaft", self.vision.latest["candidates"][0]["reason"])
        self.feed(frame, (137 / 256, 102 / 256))
        self.assertEqual(len(self.vision.darts), 1)

    def test_exact_negative_and_reopen(self):
        self.vision.set_collection(True)
        encoded = self.capture()
        self.feed(self.empty)
        status = self.vision.status()
        self.assertEqual(status["state"], "Empty board")
        self.assertEqual(sum(status["samples"].values()), 1)
        self.assertEqual(status["skips"]["Near duplicate"], 3)
        self.assertEqual(self.vision.db.execute("SELECT image FROM samples").fetchone()[0], encoded)
        self.assertFalse(self.vision.latest["candidates"][0]["accepted"])
        self.vision.db.close()
        self.vision = Vision(self.path, 0, None, "test-model")
        self.feed(self.empty)
        self.assertTrue(self.vision.collecting())
        self.assertEqual(self.vision.state, "Empty board")
        self.feed(self.empty[:200])
        self.assertEqual(self.vision.state, "Reference needed")

    def test_throw_removal_occlusion_and_exposure(self):
        self.capture()
        occluded = self.empty.copy()
        cv2.rectangle(occluded, (64, 60), (200, 190), (0, 0, 0), -1)
        self.feed(occluded)
        self.assertEqual(self.vision.state, "Inconclusive")
        self.feed(np.full_like(self.empty, 200))
        self.assertEqual(self.vision.state, "Inconclusive")
        first = self.empty.copy()
        cv2.line(first, (128, 128), (150, 160), (10, 10, 10), 8)
        self.feed(first)
        self.assertEqual(len(self.vision.darts), 1)
        self.feed(first)
        self.assertEqual(self.vision.state, "Occupied and unchanged")
        second = first.copy()
        cv2.line(second, (85, 75), (65, 52), (10, 10, 10), 8)
        self.feed(second, (85 / 255, 75 / 255))
        self.assertEqual(len(self.vision.darts), 2)
        self.feed(self.empty)
        self.assertFalse(self.vision.darts)
        feed = self.vision.events(0)
        self.assertEqual(len([event for event in feed["events"] if event["type"] == "dart"]), 2)
        self.assertFalse(self.vision.events(feed["cursor"])["events"])

    def test_mixed_entries_and_undo(self):
        self.vision.set_collection(True)
        self.capture()
        def submit(kind, event_id, **fields):
            return self.vision.submit_context({
                "eventId": event_id, "type": kind, "gameId": "game", **fields,
            })
        submit("game_started", "game-start")
        submit("turn_started", "turn-start", turnId="turn")
        first = self.empty.copy()
        cv2.line(first, (128, 128), (150, 160), (10, 10, 10), 8)
        self.feed(first)
        submit("score", "score-first", turnId="turn", throwOrder=1, segment="DB")
        self.assertFalse(self.vision.status()["confirmedPositives"])
        second = first.copy()
        cv2.line(second, (85, 75), (65, 52), (10, 10, 10), 8)
        self.feed(second, (85 / 255, 75 / 255))
        segment = self.vision.darts[1]["label"]
        if segment.isdecimal() and segment != "0":
            segment = "S" + segment
        submit("turn_ended", "turn-end", turnId="turn")
        self.assertFalse(self.vision.status()["confirmedPositives"])
        submit("score", "score-second", turnId="turn", throwOrder=2, segment=segment)
        metadata = self.vision.db.execute("SELECT metadata FROM confirmed_labels").fetchone()[0]
        self.assertEqual(len(json.loads(metadata)["xy"]), 5)
        submit("undo", "undo", turnId="turn", throwOrder=2)
        self.assertFalse(self.vision.status()["confirmedPositives"])

    def test_approval_activation_and_rollback(self):
        root = Path(self.temp.name)
        jobs = TrainingJobs(self.path, self.vision, root, None, root / "base.weights.h5",
                            root / "config.yaml", .25, 20, .1)
        jobs.load_model = lambda entry: entry["version"]
        with self.assertRaises(ValueError):
            jobs.switch("activate")
        with self.vision.db:
            self.vision.db.execute("INSERT INTO training_jobs VALUES (1, ?, ?, 1, 1, 4, '')",
                                   ("Approved", self.vision.model))
        folder = jobs.output / "1"
        folder.mkdir(parents=True)
        (folder / "progress.json").write_text(json.dumps({
            "phase": "Approved", "artifactSha256": "0123456789abcdef",
        }))
        self.vision.game = "in-progress"
        with self.assertRaises(ValueError):
            jobs.switch("activate", boundary=True)
        self.vision.game = None
        jobs.auto_activate()
        self.assertEqual(self.vision.model, "test-model")
        jobs.enable(True, "boundary_activation")
        jobs.auto_activate()
        self.assertEqual(self.vision.model, "candidate.keras@0123456789ab")
        self.assertEqual(jobs.switch("rollback")["active"], "test-model")

    def test_real_visit_replay_counts(self):
        class Detector:
            def __init__(self, darts):
                self.darts = darts

            def detect(self, frame, manual):
                return {"board": None, "darts": self.darts}

        folder = Path(self.temp.name)
        first = self.empty.copy()
        cv2.line(first, (128, 128), (150, 160), (10, 10, 10), 8)
        (folder / "empty.jpg").write_bytes(jpeg(self.empty))
        (folder / "board.jpg").write_bytes(jpeg(first))
        (folder / "visits.json").write_text(json.dumps({
            "visits": [{"reference": "empty.jpg", "board": self.board,
                        "throws": [{"segment": "DB", "frames": ["board.jpg"] * 4},
                                   {"segment": "miss", "frames": ["board.jpg"] * 4}]}],
        }))
        active = Detector([{"x": .5, "y": .5, "confidence": .95}])
        candidate = Detector([])
        results = replay_real_visits(folder, [active, candidate], hashlib.sha256())
        self.assertEqual(results["throws"], 2)
        self.assertEqual(results["active"], {"correct": 1, "missed": 0, "wrong": 0, "extra": 0})
        self.assertEqual(results["candidate"], {"correct": 0, "missed": 1, "wrong": 0, "extra": 0})

    def test_context_event_ids(self):
        score = {"eventId": "score-1", "gameId": "game", "turnId": "turn",
                 "type": "score", "throwOrder": 2, "segment": "D20"}
        self.assertFalse(self.vision.submit_context(score)["duplicate"])
        self.assertTrue(self.vision.submit_context(score)["duplicate"])
        with self.assertRaises(FileExistsError):
            self.vision.submit_context({**score, "segment": "T20"})


if __name__ == "__main__":
    unittest.main()
