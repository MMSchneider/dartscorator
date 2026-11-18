import unittest
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.camera import CameraManager, CameraWorker, _device_candidates, _is_camera_capture_node
from app.config import ConfigStore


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

    @patch.object(CameraManager, "devices")
    def test_auto_assignment_releases_path_moved_to_another_usb_port(self, devices):
        with TemporaryDirectory() as directory:
            config = ConfigStore(Path(directory) / "config.json")
            manager = CameraManager(config)
            devices.side_effect = [
                [{"path": "/by-path/port-a"}, {"path": "/by-path/port-b"}],
                [{"path": "/by-path/port-b"}, {"path": "/by-path/port-c"}],
                [{"path": "/by-path/port-b"}, {"path": "/by-path/port-c"}],
            ]

            self.assertEqual(manager.assigned_device(1), "/by-path/port-a")
            self.assertEqual(manager.assigned_device(2), "/by-path/port-b")
            self.assertEqual(manager.assigned_device(1), "/by-path/port-c")

    @patch.object(CameraManager, "devices")
    def test_missing_explicit_path_falls_back_to_available_camera(self, devices):
        with TemporaryDirectory() as directory:
            config = ConfigStore(Path(directory) / "config.json")
            config.update_camera(1, {"device": "/by-path/old-port"})
            manager = CameraManager(config)
            devices.side_effect = [
                [{"path": "/by-path/new-port"}],
                [{"path": "/by-path/new-port"}],
            ]

            self.assertEqual(manager.assigned_device(1), "/by-path/new-port")

    def test_orientation_rotation_and_flip(self):
        frame = np.array([[1, 2], [3, 4]], dtype=np.uint8)
        rotated = CameraWorker._orient(frame, {"rotation": 180})
        self.assertEqual(rotated.tolist(), [[4, 3], [2, 1]])
        flipped = CameraWorker._orient(frame, {"flip_horizontal": True})
        self.assertEqual(flipped.tolist(), [[2, 1], [4, 3]])


if __name__ == "__main__":
    unittest.main()
