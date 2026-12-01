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

import cv2
import numpy as np

from app.calibration_capture import CalibrationCaptures, measure_frame


class CalibrationCaptureTests(unittest.TestCase):
    def test_prefers_sharp_frame_persists_png_and_invalidates_on_reconnect(self):
        frame = np.full((240, 320, 3), 90, np.uint8)
        cv2.rectangle(frame, (80, 50), (230, 180), (255, 255, 255), 3)
        soft = cv2.GaussianBlur(frame, (35, 35), 10)
        status = {"id": 1, "connection": "first", "connected": True, "capture_format": "MJPG"}
        worker = Mock()
        worker.status.return_value = status
        worker.capture_pair.side_effect = [(status, 0, None, None)] + [
            (status, index, image, image) for index, image in enumerate(
                [soft, frame, soft, soft, soft, soft, soft, soft], 1)]
        with TemporaryDirectory() as directory:
            captures = CalibrationCaptures(Path(directory))
            best = captures.capture(worker, {"uuid": "camera-one"})
            np.testing.assert_array_equal(best.image, frame)
            self.assertTrue(best.jpeg)
            self.assertEqual(best.quality["sampled_frames"], 8)
            self.assertEqual(cv2.imread(str(best.directory / "raw.png")).shape, frame.shape)
            self.assertEqual(cv2.imread(str(best.directory / "corrected.png")).shape, frame.shape)
            self.assertIn("camera-one", (best.directory / "metadata.json").read_text())
            self.assertIs(captures.get(worker, best.id), best)
            self.assertEqual(captures.sessions(1)[0]["id"], best.id)
            metadata, image_path = captures.persisted(best.id)
            self.assertEqual(metadata["camera_id"], 1)
            self.assertEqual(cv2.imread(str(image_path)).shape, frame.shape)
            worker.status.return_value = {**status, "connection": "second"}
            with self.assertRaisesRegex(ValueError, "no longer current"):
                captures.get(worker, best.id)

    def test_rejects_incomplete_and_featureless_images(self):
        self.assertFalse(measure_frame(np.zeros((20, 20, 3), np.uint8))["accepted"])
        self.assertFalse(measure_frame(np.full((240, 320, 3), 90, np.uint8))["accepted"])
