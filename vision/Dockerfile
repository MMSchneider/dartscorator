FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    VISION_CONFIG=/data/config.json \
    VISION_SNAPSHOT_DIR=/data/snapshots

RUN apt-get update \
    && apt-get install -y --no-install-recommends libglib2.0-0 libgl1 v4l-utils \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY vision/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY vision/app ./app
COPY vision/main.py ./main.py

RUN mkdir -p /data/snapshots
EXPOSE 8001
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8001/api/health', timeout=3)"
CMD ["python", "main.py"]
