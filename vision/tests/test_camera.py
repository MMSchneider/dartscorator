import unittest
from pathlib import Path
import sys
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.camera import _device_candidates, _is_camera_capture_node


class CameraDiscoveryTests(unittest.TestCase):
    def test_accepts_physical_camera_names(self):
        self.assertTrue(_is_camera_capture_node("USB Camera: USB Camera"))
        self.assertTrue(_is_camera_capture_node("HD Pro Webcam C920"))

    def test_rejects_raspberry_pi_processing_nodes(self):
        for name in ("pispbe", "rpi-hevc-dec", "bcm2835-codec-decode", "ISP metadata"):
            with self.subTest(name=name):
                self.assertFalse(_is_camera_capture_node(name))

    @patch("app.camera.glob.glob")
    def test_merges_by_path_when_cameras_share_a_serial_number(self, glob):
        glob.side_effect = [
            ["/dev/v4l/by-id/usb-camera-video-index0"],
            [
                "/dev/v4l/by-path/usb-port-a-video-index0",
                "/dev/v4l/by-path/usb-port-b-video-index0",
            ],
            ["/dev/video0", "/dev/video2"],
        ]

        self.assertEqual(
            _device_candidates(Path("/dev")),
            [
                "/dev/v4l/by-id/usb-camera-video-index0",
                "/dev/v4l/by-path/usb-port-a-video-index0",
                "/dev/v4l/by-path/usb-port-b-video-index0",
                "/dev/video0",
                "/dev/video2",
            ],
        )


if __name__ == "__main__":
    unittest.main()
