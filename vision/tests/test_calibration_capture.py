import unittest
from unittest.mock import Mock, patch

import cv2
import numpy as np

from app.calibration_capture import CalibrationCaptures


class CalibrationCaptureTests(unittest.TestCase):
    @patch("app.calibration_capture.time.sleep")
    def test_prefers_sharp_frame_and_invalidates_it_on_reconnect(self, sleep):
        frame = np.zeros((240, 320, 3), np.uint8)
        cv2.rectangle(frame, (80, 50), (230, 180), (255, 255, 255), 3)
        soft = cv2.GaussianBlur(frame, (35, 35), 10)
        status = {"id": 1, "connection": "first", "connected": True}
        worker = Mock()
        worker.status.return_value = status
        worker.corrected_image.side_effect = [
            (status, 0, soft),
            (status, 1, soft), (status, 2, frame), (status, 3, soft),
            (status, 4, soft), (status, 5, soft), (status, 6, soft),
        ]
        captures = CalibrationCaptures()
        best = captures.capture(worker)
        self.assertIs(best.image, frame)
        self.assertTrue(best.jpeg)
        self.assertIs(captures.get(worker, best.id), best)
        worker.status.return_value = {**status, "connection": "second"}
        with self.assertRaisesRegex(ValueError, "no longer current"):
            captures.get(worker, best.id)
