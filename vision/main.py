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
