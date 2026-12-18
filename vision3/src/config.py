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

"""Configuration loading and path resolution helpers."""

from __future__ import annotations

from pathlib import Path
from typing import Any
import yaml


class ConfigDict(dict):
    """Dictionary supporting attribute-style access recursively."""

    def __getattr__(self, key: str) -> Any:
        try:
            value = self[key]
        except KeyError as exc:
            raise AttributeError(key) from exc
        if isinstance(value, dict) and not isinstance(value, ConfigDict):
            value = ConfigDict(value)
            self[key] = value
        return value

    def __setattr__(self, key: str, value: Any) -> None:
        self[key] = value


def _to_config_dict(obj: Any) -> Any:
    if isinstance(obj, dict):
        return ConfigDict({k: _to_config_dict(v) for k, v in obj.items()})
    if isinstance(obj, list):
        return [_to_config_dict(v) for v in obj]
    return obj


def load_config(cfg_path: str | Path) -> ConfigDict:
    """Load a YAML config file and resolve dataset paths relative to workspace."""
    path = Path(cfg_path).resolve()
    if not path.exists():
        raise FileNotFoundError(f"Config file not found: {path}")

    with path.open("r", encoding="utf-8") as f:
        raw = yaml.safe_load(f)

    cfg = _to_config_dict(raw)

    # Resolve dataset_root relative to project root (parent of configs/ if inside configs/)
    root = Path(cfg.data.dataset_root)
    if not root.is_absolute():
        candidate = path.parent.parent / root if path.parent.name == "configs" else path.parent / root
        root = candidate.resolve()
    cfg.data.dataset_root = str(root)

    for key in ("labels_path", "images_dir"):
        p = Path(cfg.data[key])
        if not p.is_absolute():
            cfg.data[key] = str((root / p).resolve())

    if cfg.model.get("pretrained_weights"):
        pw = Path(cfg.model.pretrained_weights)
        if not pw.is_absolute():
            cfg.model.pretrained_weights = str((root / pw).resolve())

    out_dir = Path(cfg.train.output_dir)
    if not out_dir.is_absolute():
        cfg.train.output_dir = str((root / out_dir).resolve())

    # Validate input size and scale anchors from base size (416) to input_size
    input_size = int(cfg.data.input_size)
    if input_size % 32 != 0:
        raise ValueError(f"data.input_size ({input_size}) must be divisible by 32.")

    base_size = float(cfg.model.get("anchors_base_size", 416))
    scale = input_size / base_size
    cfg.model.scaled_anchors = [
        [[w * scale, h * scale] for (w, h) in level]
        for level in cfg.model.anchors
    ]
    return cfg
