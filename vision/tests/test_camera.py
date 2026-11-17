import unittest

from app.camera import _is_camera_capture_node


class CameraDiscoveryTests(unittest.TestCase):
    def test_accepts_physical_camera_names(self):
        self.assertTrue(_is_camera_capture_node("USB Camera: USB Camera"))
        self.assertTrue(_is_camera_capture_node("HD Pro Webcam C920"))

    def test_rejects_raspberry_pi_processing_nodes(self):
        for name in ("pispbe", "rpi-hevc-dec", "bcm2835-codec-decode", "ISP metadata"):
            with self.subTest(name=name):
                self.assertFalse(_is_camera_capture_node(name))


if __name__ == "__main__":
    unittest.main()
