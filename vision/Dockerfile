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
