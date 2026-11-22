import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import ConfigStore


class ConfigTests(unittest.TestCase):
    def test_camera_and_calibration_persist_independently(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "config.json"
            store = ConfigStore(path)
            store.update_camera(2, {"width": 640, "height": 480, "device": "/dev/video8", "rotation": 180, "flip_horizontal": True})
            store.update_calibration(2, {"tolerance_mm": 2.5, "points": [[0.1, 0.2], [0.8, 0.1], [0.9, 0.9], [0.2, 0.8]]})

            loaded = ConfigStore(path)
            self.assertEqual(loaded.camera(2)["width"], 640)
            self.assertEqual(loaded.camera(2)["device"], "/dev/video8")
            self.assertEqual(loaded.camera(2)["rotation"], 180)
            self.assertTrue(loaded.camera(2)["flip_horizontal"])
            self.assertEqual(loaded.calibration(2)["tolerance_mm"], 2.5)
            self.assertEqual(loaded.camera(1)["width"], 1280)


if __name__ == "__main__":
    unittest.main()
