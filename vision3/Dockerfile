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

# CPU trainer only. Private models and images arrive through a read-only runtime mount.
FROM python:3.12-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 HOME=/state CUDA_VISIBLE_DEVICES=-1
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl libgomp1 libglib2.0-0 \
    && rm -r /var/lib/apt/lists/* && mkdir /state && chown 10001:10001 /state
COPY requirements-training-cpu.txt ./
# The native Linux ARM wheel is distributed under tensorflow.
RUN if [ "$(uname -m)" = aarch64 ]; then sed -i 's/^tensorflow-cpu==/tensorflow==/' requirements-training-cpu.txt; fi \
    && python -m pip install --no-cache-dir -r requirements-training-cpu.txt && python -m pip check
RUN python -m pip install --no-cache-dir onnx==1.20.1 && python -m pip check
COPY models/deepdarts_d2.onnx ./models/
ENV VISION3_EXPORT_ONNX=1
COPY src/*.py ./src/
COPY training/*.py ./training/
COPY configs/deepdarts_d2.yaml ./configs/
COPY predict.py ./
USER 10001:10001
ENTRYPOINT ["python", "-m", "training.trainer"]
CMD ["serve"]
