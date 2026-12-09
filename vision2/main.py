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

"""Start the Vision 2 service (``VISION2_HOST``/``VISION2_PORT``, default 0.0.0.0:8002).

When ``VISION2_STOP_REQUEST`` names a file, the native launcher can stop the service gracefully by writing this
process's id into it, so the camera is released and open streams are closed before the process exits.
"""

import asyncio
import os
from pathlib import Path

import uvicorn


async def watch_stop_request(server: uvicorn.Server, request_file: Path) -> None:
    """Ask Uvicorn to shut down once the launcher writes this process's id into ``request_file``."""
    # A virtual environment may start the interpreter through a parent process, so accept either id.
    expected = {str(os.getpid()), str(os.getppid())}
    while not server.should_exit:
        try:
            if request_file.read_text(encoding="ascii").strip() in expected:
                server.should_exit = True
                return
        except (OSError, UnicodeError):
            pass  # The file does not exist until a stop is requested, or it is still being written.
        await asyncio.sleep(0.25)


async def serve_managed(config: uvicorn.Config, request_file: Path) -> None:
    """Run the server together with the stop-file watcher."""
    server = uvicorn.Server(config)
    watcher = asyncio.create_task(watch_stop_request(server, request_file))
    try:
        await server.serve()
    finally:
        watcher.cancel()
        await asyncio.gather(watcher, return_exceptions=True)


def main() -> None:
    """Run the HTTP service until interrupted or asked to stop by the launcher."""
    host = os.getenv("VISION2_HOST", "0.0.0.0")
    port = int(os.getenv("VISION2_PORT", "8002"))
    request_file = os.getenv("VISION2_STOP_REQUEST")
    if request_file:
        config = uvicorn.Config("app.api:app", host=host, port=port, log_level="info", timeout_graceful_shutdown=5)
        asyncio.run(serve_managed(config, Path(request_file)))
    else:
        uvicorn.run("app.api:app", host=host, port=port, log_level="info")


if __name__ == "__main__":
    main()
