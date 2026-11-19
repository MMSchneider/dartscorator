import unittest
from pathlib import Path
import sys
from collections import deque
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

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

    @patch("cv2.VideoCapture")
    def test_first_hardware_capture_has_a_connection_and_corrected_frame(self, video_capture):
        device = {"path": "/dev/video0", "real_path": "/dev/video0"}
        worker = CameraWorker(1, dict, lambda: device, False)
        image = np.zeros((32, 64, 3), np.uint8)
        first_connection = worker.status()["connection"]

        def capture(*args):
            worker._publish(image, "connected", deque())
            worker._stop.set()

        worker._capture = Mock(side_effect=capture)
        worker._run()
        status, _, corrected = worker.corrected_image()
        self.assertTrue(status["connected"])
        self.assertTrue(status["connection"])
        self.assertNotEqual(status["connection"], first_connection)
        self.assertIs(corrected, image)

    def test_capture_encodes_only_when_requested_and_shares_jpeg(self):
        import cv2

        worker = CameraWorker(1, dict, lambda: None, False)
        image = np.zeros((32, 64, 3), np.uint8)
        timestamps = deque()
        with patch("cv2.imencode", wraps=cv2.imencode) as encode:
            worker._publish(image, "connected", timestamps)
            worker.corrected_image()
            encode.assert_not_called()
            first = worker.frame(wait_seconds=0)
            self.assertTrue(first[1])
            self.assertEqual(worker.frame(wait_seconds=0), first)
            encode.assert_called_once()
            worker._publish(image, "connected", timestamps)
            self.assertGreater(worker.frame(after_sequence=first[0], wait_seconds=0)[0], first[0])
            self.assertEqual(encode.call_count, 2)
            worker.reconfigure()
            self.assertIsNone(worker.frame(wait_seconds=0)[1])


if __name__ == "__main__":
    unittest.main()
