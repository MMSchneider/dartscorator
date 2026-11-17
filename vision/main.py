import os

import uvicorn


if __name__ == "__main__":
    uvicorn.run(
        "app.api:app",
        host=os.getenv("VISION_HOST", "0.0.0.0"),
        port=int(os.getenv("VISION_PORT", "8001")),
        reload=os.getenv("VISION_RELOAD", "false").lower() in {"1", "true", "yes"},
    )
