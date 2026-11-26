FROM debian:bookworm-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DEFAULT_TIMEOUT=180 \
    PIP_RETRIES=10 \
    VISION_CONFIG=/data/config.json \
    VISION_SNAPSHOT_DIR=/data/snapshots

RUN apt-get -o Acquire::Retries=3 update --error-on=any \
    && apt-get -o Acquire::Retries=3 install -y --no-install-recommends \
       python3 python3-venv python3-pip python3-numpy python3-opencv \
       libglib2.0-0 libgl1 v4l-utils \
    && python3 -m venv --system-site-packages /opt/vision-venv \
    && rm -rf /var/lib/apt/lists/*

ENV PATH="/opt/vision-venv/bin:$PATH"

WORKDIR /app
COPY vision/requirements-container.txt ./requirements.txt
RUN pip install --no-cache-dir --timeout 180 --retries 10 -r requirements.txt
ARG VISION_AI_RUNTIME=false
COPY vision/requirements-ai.txt ./requirements-ai.txt
RUN if [ "$VISION_AI_RUNTIME" = "true" ]; then pip install --no-cache-dir --timeout 180 --retries 10 -r requirements-ai.txt; fi
COPY vision/app ./app
COPY vision/main.py ./main.py
COPY vision/tools/install_throwvision_models.py ./tools/

RUN mkdir -p /data/snapshots
EXPOSE 8001
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8001/api/health', timeout=3)"
CMD ["python", "main.py"]
