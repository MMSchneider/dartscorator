import unittest

import cv2
import numpy as np

from app.detection import decode_jpeg, detect_tip, difference_mask


class DetectionTests(unittest.TestCase):
    def test_difference_mask_finds_new_shape(self):
        before = np.zeros((240, 320, 3), dtype=np.uint8)
        after = before.copy()
        cv2.line(after, (80, 120), (220, 120), (255, 255, 255), 8)
        mask = difference_mask(before, after, 10)
        self.assertGreater(int(np.count_nonzero(mask)), 500)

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


if __name__ == "__main__":
    unittest.main()
