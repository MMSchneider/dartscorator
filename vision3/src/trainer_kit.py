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

"""Build the downloadable Docker trainer kit from a fixed public file list."""

import io
import zipfile

# Never walk the working directory. Installed training folders contain private photos and labels.
PUBLIC_FILES = (
    "Dockerfile", ".dockerignore", "compose.yaml", "requirements-training-cpu.txt", "predict.py",
    "models/deepdarts_d2.onnx", "configs/deepdarts_d2.yaml",
    "src/__init__.py", "src/board.py", "src/capture.py", "src/config.py", "src/dataloader.py",
    "src/live.py", "src/loss.py", "src/model.py", "src/onnx_model.py", "src/remote.py", "src/vision.py",
    "training/export_d2.py", "training/refine_d2_empty.py", "training/replay_validation.py",
    "training/smoke_training.py", "training/trainer.py", "training/vision_worker.py",
)


def trainer_kit(root):
    """Return a ZIP with executable Unix launchers and no private data or credentials."""
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=1) as archive:
        for name in PUBLIC_FILES:
            source = root / name
            if not source.resolve().is_relative_to(root.resolve()) or source.is_symlink():
                raise ValueError("Unexpected trainer file")
            archive.write(source, "Vision3-Trainer/vision3/" + name)
        for label, ext in (("Mac.command", "sh"), ("Linux.sh", "sh"), ("Windows.cmd", "cmd")):
            source = root / "setup" / ("start-trainer." + ext)
            if source.is_symlink() or not source.resolve().is_relative_to(root.resolve()):
                raise ValueError("Unexpected launcher")
            info = zipfile.ZipInfo("Vision3-Trainer/Start Trainer - " + label)
            info.create_system = 3
            info.external_attr = 0o100755 << 16
            data = source.read_text(encoding="utf-8")
            archive.writestr(info, data.replace("\n", "\r\n") if ext == "cmd" else data)
        archive.writestr("Vision3-Trainer/Read me.txt",
            "1. Install and start Docker Desktop or Docker Engine with Compose.\n"
            "2. Put the unopened DartScorator-Vision3-Training.zip in this folder.\n"
            "3. Open Start Trainer for your operating system. Wait for Ready.\n"
            "4. Copy Connect Vision 3.txt to the scoring computer. Keep this file private.\n"
            "5. Open Detector training on the scorer. Choose Add computer and select the file.\n"
            "Keep Docker running. You can close the launcher.\n")
    return output.getvalue()
