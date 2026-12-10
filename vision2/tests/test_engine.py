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

"""Engine state building and the HTTP handlers, without a camera or network model."""
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

TEMP = tempfile.TemporaryDirectory()
os.environ["VISION2_DATA_DIR"] = TEMP.name

from fastapi import HTTPException  # noqa: E402

from app import api  # noqa: E402
from app.config import Roi, SettingsStore  # noqa: E402
from app.engine import CalibrationFilter, Engine  # noqa: E402
from app.model import Detection  # noqa: E402


def keypoints(dart_at=((0.55, 0.30),)):
    """Four calibration keypoints of a frontal board filling the crop plus some darts (crop fractions)."""
    cal = [(0.5, 0.125), (0.5, 0.875), (0.125, 0.5), (0.875, 0.5)]
    found = [Detection(x, y, 0.03, 0.03, cls, 0.95) for cls, (x, y) in enumerate(cal, start=1)]
    return found + [Detection(x, y, 0.03, 0.03, 0, 0.9) for x, y in dart_at]


class FakeCamera:
    """Stands in for the capture thread."""

    status, message, device, fps, actual = "stopped", "", None, 0.0, (0, 0)

    def start(self, *args):
        self.status = "running"

    def stop(self):
        self.status = "stopped"

    def latest(self):
        return None


def make_engine():
    folder = tempfile.mkdtemp(dir=TEMP.name)
    return Engine(SettingsStore(Path(folder) / "settings.json"), FakeCamera())


class EngineTests(unittest.TestCase):
    def test_state_contains_overlay_in_frame_fractions(self):
        engine = make_engine()
        engine.settings.roi = Roi(0.5, 0.5, 1.0)  # square crop of a 1280x720 frame: x 280..1000
        state = engine.process(keypoints(), 1280, 720, 1.0)
        self.assertTrue(state["calibration"]["ok"])
        self.assertAlmostEqual(state["roi"]["x"], 280 / 1280)
        top = state["calibration"]["points"][0]
        self.assertAlmostEqual(top[0], 0.5)
        self.assertAlmostEqual(top[1], 0.125)
        self.assertEqual(len(state["calibration"]["overlay"]["rings"]["double"]), 96)
        self.assertEqual(state["darts"][0]["label"], "S20")

    def test_missing_point_is_estimated_and_unknown_board_is_not_scored(self):
        engine = make_engine()
        state = engine.process(keypoints()[:3] + keypoints()[4:], 1280, 720, 1.0)
        self.assertTrue(state["calibration"]["ok"])
        self.assertEqual(state["calibration"]["estimated"], 3)
        engine = make_engine()
        state = engine.process([d for d in keypoints() if d.cls in (0, 1)], 1280, 720, 1.0)
        self.assertFalse(state["calibration"]["ok"])
        self.assertNotIn("label", state["darts"][0])
        self.assertEqual(engine.tracker.last_seq, 0)

    def test_three_frames_produce_a_throw_event(self):
        engine = make_engine()
        for frame in range(3):
            engine.process(keypoints(), 1280, 720, 1.0 + frame * 0.2)
        self.assertEqual([t["label"] for t in engine.tracker.current_throws()], ["S20"])

    def test_calibration_filter_uses_the_median_and_forgets_lost_points(self):
        smoother = CalibrationFilter(window=3, max_missed=2)
        for x in (100, 102, 300):
            result = smoother.update([(x, 0), None, None, None])
        self.assertEqual(result[0], (102.0, 0.0))
        for _ in range(3):
            result = smoother.update([None] * 4)
        self.assertIsNone(result[0])


class ApiTests(unittest.TestCase):
    def setUp(self):
        self.engine = make_engine()
        patcher = patch.object(api, "engine", self.engine)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_throws_endpoint_supports_polling_and_reset(self):
        for frame in range(3):
            self.engine.process(keypoints(), 1280, 720, 1.0 + frame * 0.2)
        data = api.throws(after=0)
        self.assertEqual([t["label"] for t in data["throws"]], ["S20"])
        self.assertEqual(api.throws(after=data["last_seq"])["events"], [])
        api.reset_round()
        after = api.throws(after=data["last_seq"])
        self.assertEqual([e["type"] for e in after["events"]], ["round_cleared"])
        self.assertEqual((after["round"], after["throws"]), (2, []))

    def test_only_discovered_cameras_and_known_models_are_accepted(self):
        with patch.object(api, "discover_cameras", return_value=[{"id": "/dev/video0", "name": "Cam"}]):
            with self.assertRaises(HTTPException) as error:
                api.select_camera(api.CameraRequest(id="/etc/passwd"))
            self.assertEqual(error.exception.status_code, 404)
            status = api.select_camera(api.CameraRequest(id="/dev/video0", width=640, height=480))
        self.assertEqual(status["camera"]["id"], "/dev/video0")
        self.assertEqual(self.engine.settings.width, 640)
        with self.assertRaises(HTTPException):
            api.set_model(api.ModelRequest(name="missing"))

    def test_switch_releases_the_camera_and_blocks_the_api_while_off(self):
        import asyncio
        from starlette.requests import Request
        from starlette.responses import Response

        async def next_request(_):
            return Response()

        def status_of(path):
            request = Request({"type": "http", "method": "GET", "path": path, "headers": [], "query_string": b"",
                               "scheme": "http", "server": ("localhost", 80)})
            return asyncio.run(api.require_vision2_enabled(request, next_request)).status_code

        self.assertFalse(api.vision_status()["enabled"])
        self.assertEqual(status_of("/api/status"), 503)
        self.assertEqual(status_of("/api/vision"), 200)
        self.assertEqual(status_of("/api/health"), 200)
        with patch.object(api, "discover_cameras", return_value=[{"id": "/dev/video0", "name": "Cam"}]):
            api.select_camera(api.CameraRequest(id="/dev/video0"))
        self.assertEqual(self.engine.camera.status, "stopped")  # selected while off: nothing is opened
        self.assertTrue(api.update_vision(api.VisionSwitch(enabled=True))["enabled"])
        self.assertEqual((self.engine.camera.status, status_of("/api/status")), ("running", 200))
        self.assertFalse(api.update_vision(api.VisionSwitch(enabled=False))["enabled"])
        self.assertEqual(self.engine.camera.status, "stopped")
        self.assertEqual(self.engine.settings.camera, "/dev/video0")  # remembered for the next start
        self.assertFalse(SettingsStore(self.engine.store.path).settings.enabled)

    def test_installations_with_a_camera_stay_on_after_the_upgrade(self):
        folder = Path(tempfile.mkdtemp(dir=TEMP.name))
        (folder / "old.json").write_text('{"camera": "/dev/video0"}', encoding="utf-8")
        (folder / "fresh.json").write_text("{}", encoding="utf-8")
        self.assertTrue(SettingsStore(folder / "old.json").settings.enabled)
        self.assertFalse(SettingsStore(folder / "fresh.json").settings.enabled)

    def test_roi_is_saved(self):
        api.set_roi(api.RoiRequest(cx=0.4, cy=0.6, size=0.8))
        self.assertEqual(SettingsStore(self.engine.store.path).settings.roi, Roi(0.4, 0.6, 0.8))


if __name__ == "__main__":
    unittest.main()
