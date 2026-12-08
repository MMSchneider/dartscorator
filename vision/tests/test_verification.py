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

import os
import unittest
from collections import deque
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import cv2
import numpy as np

from app.calibration import (AlignmentError, alignment_comparison, alignment_quality, auto_calibration, landmark_template,
                             refine_alignment, refine_proposal)
from app.camera import CameraManager, CameraWorker
from app.config import ConfigStore
from app.geometry import homography_from_normalized_points, transform_point
from app.hardware import capture_endpoint, parse_controls, parse_modes
from app.identity import connection_key, fingerprint, raw_view_match, view_match
from app.diagnostics import log, logs, processing_stage


def device(number, topology, product="USB Camera", serial="200901010001"):
    path = f"/dev/video{number}"
    return {
        "path": path, "real_path": path, "name": product,
        "usb": {"vid": "0bda", "pid": "5844", "manufacturer": "Generic", "product": product, "serial": serial,
                "revision": "0100", "topology": topology, "bus": "1", "address": str(number + 2)},
    }


class VerificationTests(unittest.TestCase):
    def setUp(self):
        self.temporary = TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.path = Path(self.temporary.name) / "config.json"
        self.config = ConfigStore(self.path)
        self.first = device(0, "1-2")
        self.inventory = [self.first, device(2, "1-3", product="Autodarts DIY Cam")]
        with patch.dict(os.environ, {"VISION_SIMULATION": "false"}):
            self.manager = CameraManager(self.config)
        self.manager.devices = lambda: self.inventory
        self.verification = self.manager.verification
        self.worker = self.manager.workers[1]
        self.frame = self.worker._simulation_frame(960, 540)
        labels, points = landmark_template()
        height, width = self.frame.shape[:2]
        scale = int(height * .38) / 170
        self.calibration = {
            **self.config.calibration(1), "point_labels": labels, "source_points_mm": points,
            "points": [[.5 + x * scale / width, .5 + y * scale / height] for x, y in points],
        }
        self.publish(self.first, self.frame)

    def publish(self, item, frame, reconnect=True):
        if reconnect:
            self.worker._invalidate("starting", "Test connection")
        self.worker._device = item["path"]
        self.worker._attachment = connection_key(item)
        self.worker._publish(frame, "connected", deque(), frame)
        # The fixture repeats this live frame without a capture thread.
        self.worker._last_frame_at = float("inf")
        self.verification.invalidate(1)
        self.verification.refresh(1, item, self.inventory)

    def confirm_and_save(self):
        connection = self.worker.status()["connection"]
        self.assertEqual(self.verification.status(1)["state"], "recalibration_required")
        self.verification.save(1, self.calibration, connection)
        self.verification.refresh(1, self.first, self.inventory)
        self.assertEqual(self.verification.status(1)["state"], "verified")

    def test_unique_camera_restores_calibration_after_port_change(self):
        self.assertEqual(self.verification.status(1)["state"], "recalibration_required")
        self.confirm_and_save()
        reference = self.config.calibration(1)["reference"]
        uuid = self.config.camera(1)["uuid"]
        # Restore only from disk and prefer the descriptor profile to /dev/videoN.
        self.config = ConfigStore(self.path)
        self.manager.config = self.config
        self.verification.config = self.config
        self.verification._states.clear()
        moved = device(6, "1-5")
        self.inventory[0] = moved
        self.assertNotEqual(fingerprint(moved), fingerprint(self.inventory[1]))
        self.assertEqual(fingerprint(moved), fingerprint(self.first))
        self.assertEqual(self.manager.assigned_device(1), moved["path"])
        self.publish(moved, self.frame)
        self.assertEqual(self.verification.status(1)["state"], "verified")
        self.assertEqual(self.config.calibration(1)["reference"], reference)
        self.assertEqual(self.config.camera(1)["uuid"], uuid)

    def test_identical_camera_returns_to_saved_port_automatically(self):
        duplicate = device(4, "1-7")
        self.inventory[1] = duplicate
        self.confirm_and_save()
        self.assertNotEqual(self.manager.assigned_device(1), self.manager.assigned_device(2))
        self.publish(self.first, self.frame)
        self.assertEqual(self.verification.status(1)["state"], "verified")
        self.publish(duplicate, np.roll(self.frame, 26, axis=1))
        verification = self.verification.status(1)
        self.assertEqual(verification["state"], "identification_required")
        self.assertIn("confirm which camera", verification["reason"])
        self.assertIsNone(self.verification.token(1))

    def test_failed_save_preserves_previous_calibration_and_reference(self):
        self.confirm_and_save()
        saved = self.config.calibration(1)
        self.publish(self.first, np.roll(self.frame, 18, axis=0), reconnect=False)
        self.assertEqual(self.verification.status(1)["state"], "recalibration_required")
        with self.assertRaises(AlignmentError) as result:
            self.verification.save(1, self.calibration)
        failed = [check for check in result.exception.quality["checks"] if not check["ok"]]
        self.assertTrue(failed)
        self.assertTrue(any("wire" in check["label"].lower() and check["unit"] == "mm" for check in failed))
        inner_double = next(check for check in result.exception.quality["checks"] if check["label"] == "Double ring inner wire")
        self.assertEqual(len(inner_double["adjustments"]), 3)
        for target in inner_double["adjustments"]:
            self.assertAlmostEqual(np.linalg.norm(target["point_mm"]), inner_double["radius_mm"])
            self.assertIn("divider", target["label"])
        self.assertEqual(self.config.calibration(1), saved)
        self.assertTrue(self.verification.reference_path(1).is_file())

    def test_whole_board_refinement_protects_passing_checks(self):
        draft = {**self.calibration, "points": [[x + .02, y] for x, y in self.calibration["points"]]}
        before = alignment_quality(self.frame, draft)
        result = refine_alignment(self.frame, draft)
        self.assertIsNotNone(result["proposal"])
        self.assertTrue(result["quality"]["ok"], result["quality"]["reason"])
        self.assertEqual(result["proposal"]["point_labels"], draft["point_labels"])
        self.assertEqual(result["proposal"]["source_points_mm"], draft["source_points_mm"])
        self.assertEqual(alignment_comparison(before, result["quality"]), {"improved": True, "regressions": []})

    def test_outdated_calibration_and_stale_connection_stay_blocked(self):
        self.confirm_and_save()
        stale = self.worker.status()["connection"]
        self.config.update_calibration(1, {"verification_version": 0})
        self.publish(self.first, self.frame)
        self.assertEqual(self.verification.status(1)["state"], "recalibration_required")
        self.assertIsNone(self.verification.token(1))
        with self.assertRaisesRegex(ValueError, "current camera preview"):
            self.verification.save(1, self.calibration, stale)

    def test_display_zoom_and_pan_persist_without_calibration_changes(self):
        self.confirm_and_save()
        saved = self.config.calibration(1)
        self.manager.settings.apply(1, {"display_zoom": 2.5, "display_pan": [.22, .8]})
        self.verification.refresh(1, self.first, self.inventory)
        self.assertEqual(self.verification.status(1)["state"], "verified")
        reloaded = ConfigStore(self.path).camera(1)
        self.assertEqual(reloaded["display_zoom"], 2.5)
        self.assertEqual(reloaded["display_pan"], [.22, .8])
        self.assertEqual(reloaded["calibration"], saved)

    def test_perspective_proposal_and_inverse_geometry(self):
        warp = np.float32([[1, -.08, 35], [.04, .83, 30], [.00012, -.00010, 1]])
        frame = cv2.warpPerspective(self.frame, warp, self.frame.shape[1::-1])
        proposal = refine_proposal(frame, auto_calibration(frame))
        self.assertTrue(alignment_quality(frame, proposal)["ok"], proposal["quality"])
        forward, inverse = homography_from_normalized_points(proposal["points"], frame.shape[1], frame.shape[0], proposal["source_points_mm"])
        self.assertTrue(np.allclose(transform_point(inverse, *transform_point(forward, 33, -145)), [33, -145]))
        self.assertFalse(view_match(frame, np.roll(frame, 25, axis=1), proposal)["ok"])

    def test_original_view_match_distinguishes_camera_angles(self):
        self.assertTrue(raw_view_match(self.frame, self.frame.copy()))
        self.assertFalse(raw_view_match(self.frame, np.roll(self.frame, 35, axis=1)))

    def test_control_preview_is_reverted_on_cancel(self):
        description = "brightness 0x00980900 (int) : min=-64 max=64 step=1 default=0 value=4"
        with patch("app.camera_settings.v4l2", return_value=description), patch("app.camera_settings.set_controls") as apply:
            token = self.manager.settings.begin(1)["token"]
            self.manager.settings.preview(1, token, {"brightness": 14})
            self.manager.settings.cancel(1, token)
        self.assertEqual(apply.call_args_list[0].args, (self.first["real_path"], {"brightness": 14}))
        self.assertEqual(apply.call_args_list[1].args, (self.first["real_path"], {"brightness": 4}))
        self.assertEqual(self.config.camera(1)["controls"], {})

    def test_diagnostic_stages_and_structured_log(self):
        for stage in ("raw", "corrected", "grayscale", "canny", "threshold", "contours", "ellipses", "landmarks", "rectified"):
            with self.subTest(stage=stage):
                result = processing_stage(self.frame, stage, self.calibration)
                self.assertGreater(int(result.size), 0)
        log("WARNING", "calibration", "Alignment check failed", 1, drift_mm=4.2)
        entry = logs()[-1]
        self.assertEqual([entry["severity"], entry["stage"], entry["camera_id"]], ["WARNING", "calibration", 1])
        self.assertEqual(entry["details"], {"drift_mm": 4.2})


class HardwareParserTests(unittest.TestCase):
    def test_capture_node_uses_device_capabilities(self):
        generic = "Capabilities : 0x84a00001\n\tVideo Capture\n\tMetadata Capture\n"
        self.assertTrue(capture_endpoint(generic + "Device Caps : 0x04200001\n\tVideo Capture\n"))
        self.assertFalse(capture_endpoint(generic + "Device Caps : 0x04a00000\n\tMetadata Capture\n"))

    def test_modes_and_uvc_controls(self):
        modes = parse_modes("""
        [0]: 'MJPG' (Motion-JPEG)
              Size: Discrete 1280x720
                    Interval: Discrete 0.033s (30.000 fps)
                    Interval: Discrete 0.067s (15.000 fps)
        [1]: 'YUYV' (YUYV)
              Size: Discrete 640x480
                    Interval: Discrete 0.050s (20.000 fps)
        """)
        self.assertEqual(modes[0]["fps"], [30, 15])
        self.assertEqual(modes[1]["pixel_format"], "YUYV")
        controls = parse_controls("""
                brightness 0x00980900 (int)    : min=-64 max=64 step=1 default=0 value=-2
        power_line_frequency 0x00980918 (menu)   : min=0 max=2 default=1 value=2
                       0: Disabled
                       1: 50 Hz
                       2: 60 Hz
           exposure_absolute 0x009a0902 (int)  : min=50 max=10000 step=1 default=166 value=100 flags=inactive
                   extension 0x0a550990 (int)  : min=0 max=2 step=1 default=0 value=0
        """)
        self.assertEqual(controls["brightness"]["min"], -64)
        self.assertEqual(controls["power_line_frequency"]["options"][2], "60 Hz")
        self.assertTrue(controls["exposure_absolute"]["inactive"])
        self.assertNotIn("extension", controls)


if __name__ == "__main__":
    unittest.main()

