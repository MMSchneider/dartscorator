#!/usr/bin/env bash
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

# Prepare a WSL2 training environment for TensorFlow on NVIDIA GPUs.
set -euo pipefail

# Run inside WSL2 Ubuntu from /mnt/c/dartscorator/vision3
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

sudo apt-get update
sudo apt-get install -y python3 python3-venv python3-pip libgl1 libglib2.0-0

python3 -m venv /opt/deepdarts_venv
source /opt/deepdarts_venv/bin/activate

pip install --upgrade pip
pip install "tensorflow[and-cuda]>=2.18.0"
pip install -r requirements.txt --no-deps

python3 -c "import tensorflow as tf, keras; print('TF:', tf.__version__, 'Keras:', keras.__version__); print('GPUs:', tf.config.list_physical_devices('GPU'))"
