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

# Native Windows CPU setup (Note: TensorFlow >= 2.11 is CPU-only on native Windows).
# For RTX 3070 GPU training with latest TensorFlow, use WSL2 + setup_wsl.sh instead.

$ErrorActionPreference = "Stop"

if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
    Write-Host "Python not found on PATH. Installing Python 3.12 via winget..."
    winget install -e --id Python.Python.3.12
    Write-Host "Restart your terminal so python is on PATH, then re-run this script."
    exit 0
}

python -m venv .venv_win
.\.venv_win\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt

python -c "import tensorflow as tf, keras; print('TF:', tf.__version__, 'Keras:', keras.__version__); print('Devices:', tf.config.list_physical_devices())"
