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
from pathlib import Path

import uvicorn


if __name__ == "__main__":
    backup_group = os.getenv("VISION_BACKUP_GROUP")
    if backup_group:
        data = Path(os.environ["VISION_CONFIG"]).parent
        # Allow the app's www-data user to replace settings and references atomically.
        # The volume stays outside Apache's document root.
        for directory in (data, data / "references"):
            directory.mkdir(parents=True, exist_ok=True)
            os.chown(directory, -1, int(backup_group))
            directory.chmod(directory.stat().st_mode | 0o2070)
    uvicorn.run(
        "app.api:app",
        host=os.getenv("VISION_HOST", "0.0.0.0"),
        port=int(os.getenv("VISION_PORT", "8001")),
        reload=os.getenv("VISION_RELOAD", "false").lower() in {"1", "true", "yes"},
    )
