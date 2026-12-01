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

import asyncio
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from fastapi import HTTPException

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import api


class CameraStreamTests(unittest.IsolatedAsyncioTestCase):
    async def test_single_frame_preview_is_bounded_and_reports_reconnect(self):
        worker = Mock()
        worker.jpeg.return_value = b"jpeg"
        with patch.dict(api.manager.workers, {1: worker}):
            response = api.camera_preview_frame(1)
            self.assertEqual(response.body, b"jpeg")
            self.assertEqual(response.headers["cache-control"], "no-store")
            worker.jpeg.return_value = None
            with self.assertRaises(HTTPException) as error:
                api.camera_preview_frame(1)
            self.assertEqual(error.exception.status_code, 503)

    async def test_idle_viewer_does_not_block_api_worker_waiting_for_frame(self):
        worker = Mock()
        worker.frame.return_value = (0, None)
        with patch.dict(api.manager.workers, {1: worker}):
            viewer = api.mjpeg_frames(1)
            pending = asyncio.create_task(anext(viewer))
            await asyncio.sleep(.04)
            self.assertTrue(worker.frame.called)
            self.assertEqual(worker.frame.call_args.args, (-1, 0.0))
            pending.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await pending
            await viewer.aclose()
