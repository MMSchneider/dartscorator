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

"""Camera settings assistant: search, scoring and the preview lifecycle."""
import copy
import sys
import time
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.camera_assistant import SettingsAssistant, climb, model_score, snap, tunable_controls


def control(value, minimum=0, maximum=255, step=1, **extra):
    return {"type": "int", "min": minimum, "max": maximum, "step": step, "value": value, "default": value, "inactive": False, "options": {}, **extra}


class SearchTests(unittest.TestCase):
    def test_only_adjustable_numeric_controls_are_tuned_in_order(self):
        controls = {"contrast": control(128), "brightness": control(0, -64, 64), "focus_absolute": control(10),
                    "gain": control(5, inactive=True), "gamma": control(300, 100, 500), "power_line_frequency": {"type": "menu", "value": 1, "inactive": False},
                    "hue": control(0, 0, 0)}
        self.assertEqual(tunable_controls(controls), ["brightness", "contrast", "gamma"])

    def test_values_snap_to_the_step_grid_inside_the_range(self):
        item = control(0, -64, 64, 8)
        self.assertEqual(snap(item, 1000), 64)
        self.assertEqual(snap(item, -1000), -64)
        self.assertEqual(snap(item, 13), 16)

    def test_model_score_rewards_more_and_surer_landmarks(self):
        landmarks = [{"class": "cal", "confidence": .9}] * 40
        self.assertGreater(model_score(landmarks), model_score(landmarks[:20]))
        self.assertGreater(model_score(landmarks), model_score([{"class": "cal", "confidence": .45}] * 40))
        self.assertEqual(model_score([{"class": "tip", "confidence": 1}] * 100), 0)
        self.assertEqual(model_score([{"class": "cal", "confidence": 1}] * 500), 1.0)

    def test_search_moves_each_control_toward_its_best_value_and_stops_when_it_cannot_improve(self):
        controls = {"contrast": control(128), "brightness": control(60, -64, 64, 4), "gamma": control(300, 100, 500, 10)}
        state = {name: item["value"] for name, item in controls.items()}
        best = {"contrast": 180, "brightness": 20, "gamma": 300}

        def evaluate():
            return 1 - sum(abs(state[name] - best[name]) / (item["max"] - item["min"]) for name, item in controls.items())

        trials = []
        result = climb(controls, ["contrast", "brightness", "gamma"], evaluate, state.update, lambda: False,
                       lambda name, value, score: trials.append((name, value)))
        self.assertGreater(result["best"], result["baseline"])
        self.assertEqual({name: value for name, value in state.items() if value != controls[name]["value"]}, result["changes"])
        self.assertNotIn("gamma", result["changes"])
        self.assertLess(abs(state["contrast"] - 180), abs(128 - 180))
        self.assertLess(abs(state["brightness"] - 20), abs(60 - 20))
        self.assertTrue(all(0 <= value <= 255 for name, value in trials if name == "contrast"))

    def test_noise_below_the_minimum_gain_changes_nothing(self):
        controls = {"contrast": control(128)}
        state = {"contrast": 128}
        result = climb(controls, ["contrast"], lambda: .5 + (state["contrast"] != 128) * .004, state.update, lambda: False, lambda *_: None)
        self.assertEqual(result["changes"], {})
        self.assertEqual(state["contrast"], 128)

    def test_stopping_leaves_the_search_before_any_trial(self):
        controls = {"contrast": control(128)}
        applied = []
        result = climb(controls, ["contrast"], lambda: .5, applied.append, lambda: True, lambda *_: None)
        self.assertEqual((applied, result["changes"]), ([], {}))


class FakeWorker:
    def __init__(self):
        self.sequence = 0
        self.frame = np.random.default_rng(1).integers(0, 255, (240, 320, 3), dtype=np.uint8)

    def status(self):
        return {"connection": "c1", "connected": True}

    def corrected_image(self, after_sequence=None, wait_seconds=0):
        self.sequence += 1
        return self.status(), self.sequence, self.frame


class FakeSettings:
    def __init__(self, controls, fail_begin=False):
        self.controls = controls
        self.state = {name: item["value"] for name, item in controls.items()}
        self.fail_begin = fail_begin
        self.calls = []

    def begin(self, camera_id):
        if self.fail_begin:
            raise ValueError("Wait for the camera to connect")
        return {"token": "token", "controls": copy.deepcopy(self.controls)}

    def preview(self, camera_id, token, values):
        self.calls.append(("preview", dict(values)))
        self.state.update(values)
        return {}

    def cancel(self, camera_id, token):
        self.calls.append(("cancel",))

    def apply(self, camera_id, changes, token=None):
        self.calls.append(("apply", changes, token))
        return {}


class FakeAI:
    def __init__(self, settings, working=True):
        self.settings = settings
        self.working = working

    def predict(self, task, image):
        if not self.working:
            raise ValueError("No active local calibration model")
        sure = 1 - abs(self.settings.state["contrast"] - 160) / 255
        return [{"class": "cal", "confidence": sure}] * 80


class Cameras:
    def __init__(self, settings):
        self.settings = settings
        self.workers = {1: FakeWorker()}


def wait_for(assistant, states, camera_id=1, timeout=20):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        status = assistant.status(camera_id)
        if status["state"] in states:
            return status
        time.sleep(.02)
    raise AssertionError(f"assistant stayed in {assistant.status(camera_id)['state']}")


class AssistantTests(unittest.TestCase):
    def build(self, **options):
        settings = FakeSettings({"contrast": control(128)}, fail_begin=options.pop("fail_begin", False))
        ai = FakeAI(settings, options.pop("model", True))
        return SettingsAssistant(Cameras(settings), ai, lambda: options.get("detecting", False), settle_frames=1), settings

    def test_model_scored_search_previews_better_settings_that_can_be_kept(self):
        assistant, settings = self.build()
        assistant.start(1)
        result = wait_for(assistant, {"ready", "error", "done"})
        self.assertEqual(result["state"], "ready", result["message"])
        self.assertEqual(result["engine"], "ai")
        self.assertGreater(result["best"], result["baseline"])
        change = result["changes"][0]
        self.assertEqual((change["name"], change["before"]), ("contrast", 128))
        self.assertLess(abs(change["after"] - 160), 32)
        self.assertTrue(result["before_image"] and result["after_image"])
        self.assertEqual(settings.state["contrast"], change["after"])
        assistant.keep(1)
        self.assertEqual(assistant.status(1)["state"], "kept")
        self.assertEqual(settings.calls[-1], ("apply", {}, "token"))
        with self.assertRaises(ValueError):
            assistant.keep(1)

    def test_without_a_model_the_search_falls_back_to_image_quality(self):
        assistant, _ = self.build(model=False)
        assistant.start(1)
        result = wait_for(assistant, {"ready", "error", "done"})
        self.assertIn(result["state"], {"done", "ready"})
        self.assertEqual(result["engine"], "opencv")
        self.assertIn("OpenCV", result["note"])

    def test_reverting_a_result_restores_the_camera(self):
        assistant, settings = self.build()
        assistant.start(1)
        wait_for(assistant, {"ready"})
        status = assistant.cancel(1)
        self.assertEqual(status["state"], "cancelled")
        self.assertEqual(settings.calls[-1], ("cancel",))

    def test_problems_are_reported_and_detection_blocks_the_assistant(self):
        assistant, _ = self.build(fail_begin=True)
        assistant.start(1)
        self.assertEqual(wait_for(assistant, {"error"})["message"], "Wait for the camera to connect")
        blocked, _ = self.build(detecting=True)
        with self.assertRaisesRegex(ValueError, "Stop detection"):
            blocked.start(1)

    def test_a_camera_without_adjustable_controls_is_explained(self):
        assistant, settings = self.build()
        settings.controls = {}
        assistant.start(1)
        self.assertIn("no adjustable image controls", wait_for(assistant, {"error"})["message"])


if __name__ == "__main__":
    unittest.main()
