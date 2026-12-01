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

"""Run with: python tests/vision_switch_test.py"""
import os
import json
import asyncio
import tempfile
import time
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

with tempfile.TemporaryDirectory() as folder:
    os.environ["VISION_CONFIG"] = str(Path(folder) / "config.json")
    os.environ["VISION_SIMULATION"] = "true"
    os.environ["VISION_SNAPSHOT_DIR"] = str(Path(folder) / "snapshots")

    from vision.app.api import config, detection, manager, set_vision_enabled
    from vision.app.api import require_vision_enabled
    from vision.app.config import ConfigStore
    from starlette.requests import Request
    from starlette.responses import Response

    async def next_request(_):
        return Response()

    def gated_status(path):
        request = Request({"type": "http", "method": "GET", "path": path,
                           "headers": [], "query_string": b"", "scheme": "http", "server": ("localhost", 80)})
        return asyncio.run(require_vision_enabled(request, next_request)).status_code

    legacy = Path(folder) / "legacy.json"
    legacy.write_text(json.dumps({"cameras": config.all()["cameras"]}), encoding="utf-8")
    old_installation = ConfigStore(legacy)
    assert old_installation.enabled()
    old_installation.ensure_persisted()
    assert json.loads(legacy.read_text(encoding="utf-8"))["enabled"] is True

    config.ensure_persisted()
    assert not config.enabled()
    assert gated_status("/api/cameras") == 503
    assert gated_status("/api/vision") == 200
    assert all(not worker._thread or not worker._thread.is_alive() for worker in manager.workers.values())
    try:
        assert set_vision_enabled(True)
        assert gated_status("/api/cameras") == 200
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline and not any(item["connected"] for item in manager.statuses()):
            time.sleep(.1)
        assert any(item["connected"] for item in manager.statuses())
        assert detection.start()["running"]

        assert not set_vision_enabled(False)
        assert not detection.status()["running"]
        assert all(not worker._thread.is_alive() for worker in manager.workers.values())
        assert not config.enabled()
        assert not ConfigStore(config.path).enabled()

        assert set_vision_enabled(True)
        assert all(worker._thread.is_alive() for worker in manager.workers.values())
    finally:
        detection.stop()
        manager.stop()

print("Vision switch lifecycle passed")
