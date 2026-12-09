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

"""Start the Vision 2 service (``VISION2_HOST``/``VISION2_PORT``, default 0.0.0.0:8002)."""

import os

import uvicorn


def main() -> None:
    """Run the HTTP service until interrupted."""
    uvicorn.run("app.api:app", host=os.getenv("VISION2_HOST", "0.0.0.0"),
                port=int(os.getenv("VISION2_PORT", "8002")), log_level="info")


if __name__ == "__main__":
    main()
