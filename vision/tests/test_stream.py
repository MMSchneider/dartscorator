import asyncio
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import api


class CameraStreamTests(unittest.IsolatedAsyncioTestCase):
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
