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
import sys
from collections import deque
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import Mock, patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.camera import CameraManager, CameraWorker, _device_candidates, _is_camera_capture_node, discover_windows_devices
from app.config import ConfigStore
from app.identity import connection_key, fingerprint


class CameraDiscoveryTests(unittest.TestCase):
    def test_windows_camera_identity_survives_directshow_index_changes(self):
        first = SimpleNamespace(path="USB Camera A", name="USB Camera", index=0)
        second = SimpleNamespace(path="USB Camera B", name="USB Camera", index=1)
        enumerate_cameras = Mock(side_effect=[
            [first, second],
            [SimpleNamespace(path=second.path, name=second.name, index=0),
             SimpleNamespace(path=first.path.lower(), name=first.name, index=1)],
        ])
        with patch.dict(sys.modules, {"cv2_enumerate_cameras": SimpleNamespace(enumerate_cameras=enumerate_cameras)}):
            before, _ = discover_windows_devices()
            _, after = discover_windows_devices()
        self.assertEqual(fingerprint(before), fingerprint(after))
        self.assertNotEqual(connection_key(before), connection_key(after))

    @patch("cv2.VideoCapture")
    def test_windows_camera_opens_directshow_capture(self, open_capture):
        import cv2

        device = {"path": "windows:camera", "real_path": "windows:camera", "capture_index": 2}
        worker = CameraWorker(1, dict, lambda: device, False)
        with patch.object(worker, "_capture", side_effect=lambda *args: worker._stop.set()) as capture:
            worker._run()
        open_capture.assert_called_once_with(2, cv2.CAP_DSHOW)
        capture.assert_called_once_with(open_capture.return_value, None, {})
        open_capture.return_value.release.assert_called_once()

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

    def test_identical_cameras_reconnect_to_saved_usb_ports(self):
        def camera(path, topology):
            return {"path": path, "real_path": path, "usb": {"vid": "0bda", "pid": "5844", "product": "USB Camera", "topology": topology}}

        with TemporaryDirectory() as directory:
            config = ConfigStore(Path(directory) / "config.json")
            first, second = camera("/dev/video0", "1-2"), camera("/dev/video2", "1-3")
            config.save_calibration_identity(1, config.calibration(1), {"fingerprint": fingerprint(first), "topology": "1-2"})
            config.save_calibration_identity(2, config.calibration(2), {"fingerprint": fingerprint(second), "topology": "1-3"})
            manager = CameraManager(config)
            inventory = [camera("/dev/video8", "1-3"), camera("/dev/video6", "1-2")]
            self.assertEqual(manager._assign(inventory), {1: "/dev/video6", 2: "/dev/video8"})

    @patch.object(CameraManager, "devices")
    def test_manual_identity_confirmation_keeps_logical_uuid(self, devices):
        with TemporaryDirectory() as directory:
            config = ConfigStore(Path(directory) / "config.json")
            manager = CameraManager(config)
            camera = {"path": "/dev/video6", "real_path": "/dev/video6",
                      "usb": {"vid": "0bda", "pid": "5844", "serial": "shared", "topology": "1-2"}}
            devices.return_value = [camera]
            worker = manager.workers[1]
            worker._device = camera["path"]
            worker._attachment = connection_key(camera)
            worker._publish(np.zeros((240, 320, 3), np.uint8), "connected", deque())
            old_uuid = config.camera(1)["uuid"]
            result = manager.confirm_identity(1, camera["path"])
            self.assertEqual(result["uuid"], old_uuid)
            self.assertEqual(config.camera(1)["identity"]["topology"], "1-2")
            with self.assertRaisesRegex(ValueError, "live camera preview"):
                manager.confirm_identity(2, camera["path"])

    def test_calibration_and_camera_identity_save_atomically(self):
        with TemporaryDirectory() as directory:
            config = ConfigStore(Path(directory) / "config.json")
            before = config.camera(1)
            with patch.object(config, "_save", side_effect=OSError("disk full")):
                with self.assertRaises(OSError):
                    config.save_calibration_identity(1, {"reference": "new.jpg"}, {"fingerprint": {"serial": "new"}})
            self.assertEqual(config.camera(1), before)

    def test_saved_board_views_reassign_identical_cameras_after_port_swap(self):
        def camera(path, topology):
            return {"path": path, "real_path": path, "usb": {"vid": "0bda", "pid": "5844", "product": "USB Camera", "topology": topology}}

        with TemporaryDirectory() as directory:
            config = ConfigStore(Path(directory) / "config.json")
            first, second = camera("/dev/video0", "1-2"), camera("/dev/video2", "1-3")
            for slot, item in enumerate((first, second), 1):
                config.save_calibration_identity(slot, {"reference": f"camera-{slot}.jpg", "reference_identity": fingerprint(item),
                                                        "verification_version": 1},
                                                 {"fingerprint": fingerprint(item), "topology": item["usb"]["topology"]})
            manager = CameraManager(config)
            frames = {1: np.full((8, 8, 3), 1, np.uint8), 2: np.full((8, 8, 3), 2, np.uint8)}
            for slot, item, viewed_camera in ((1, first, 2), (2, second, 1)):
                worker = manager.workers[slot]
                worker._device = item["path"]
                worker._attachment = connection_key(item)
                worker._publish(frames[viewed_camera], "connected", deque(), frames[viewed_camera])
            with patch.object(manager.verification, "reference_image", side_effect=lambda slot: frames[slot]), \
                 patch("app.identity.raw_view_match", side_effect=lambda reference, frame: np.array_equal(reference, frame)), \
                 patch("app.identity.view_match", side_effect=lambda reference, frame, calibration: {"ok": np.array_equal(reference, frame)}):
                manager._reconcile_viewpoints([first, second])
            self.assertEqual(manager._assign([first, second]), {1: second["path"], 2: first["path"]})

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

    def test_capture_pair_copies_raw_and_corrected_from_one_frame(self):
        worker = CameraWorker(1, dict, lambda: None, False)
        raw = np.full((32, 64, 3), 42, np.uint8)
        corrected = np.full((32, 64, 3), 84, np.uint8)
        worker._publish(corrected, "connected", deque(), raw)
        status, sequence, saved_raw, saved_corrected = worker.capture_pair()
        self.assertTrue(status["connected"])
        self.assertGreater(sequence, 0)
        raw[:] = corrected[:] = 0
        self.assertEqual(int(saved_raw[0, 0, 0]), 42)
        self.assertEqual(int(saved_corrected[0, 0, 0]), 84)


if __name__ == "__main__":
    unittest.main()
