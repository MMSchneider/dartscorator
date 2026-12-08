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

"""Start the Vision HTTP service and support graceful shutdown from the Windows launcher."""

import asyncio
import os
from pathlib import Path

import uvicorn


async def watch_stop_request(server: uvicorn.Server, request_file: Path) -> None:
    """Ask Uvicorn to drain connections when the launcher requests this process to exit."""
    # On Windows the virtual environment may start the interpreter as a child process.
    expected = {str(os.getpid()), str(os.getppid())}
    while not server.should_exit:
        try:
            if request_file.read_text(encoding="ascii").strip() in expected:
                server.should_exit = True
                return
        except (OSError, UnicodeError):
            pass  # The file is absent until Stop, or it may still be getting written.
        await asyncio.sleep(0.25)


async def serve_managed(config: uvicorn.Config, request_file: Path) -> None:
    """Run Vision with the launcher's stop file so FastAPI releases its camera handles."""
    server = uvicorn.Server(config)
    watcher = asyncio.create_task(watch_stop_request(server, request_file))
    try:
        await server.serve()
    finally:
        watcher.cancel()
        await asyncio.gather(watcher, return_exceptions=True)


def main() -> None:
    """Apply optional container permissions and run Vision with the configured host and port."""
    backup_group = os.getenv("VISION_BACKUP_GROUP")
    if backup_group:
        data = Path(os.environ["VISION_CONFIG"]).parent
        # Allow the app's www-data user to replace settings and references atomically.
        for directory in (data, data / "references"):
            directory.mkdir(parents=True, exist_ok=True)
            os.chown(directory, -1, int(backup_group))
            directory.chmod(directory.stat().st_mode | 0o2070)
    host = os.getenv("VISION_HOST", "0.0.0.0")
    port = int(os.getenv("VISION_PORT", "8001"))
    request_file = os.getenv("VISION_STOP_REQUEST")
    if request_file:
        config = uvicorn.Config("app.api:app", host=host, port=port, timeout_graceful_shutdown=5)
        asyncio.run(serve_managed(config, Path(request_file)))
    else:
        reload = os.getenv("VISION_RELOAD", "false").lower() in {"1", "true", "yes"}
        uvicorn.run("app.api:app", host=host, port=port, reload=reload)


if __name__ == "__main__":
    main()
