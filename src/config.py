"""Config loading.

Nothing in src/ hardcodes a path, a hyperparameter or a threshold. Swapping an
experiment means passing a different YAML file, never editing code. The loader
validates that every required section exists and fails at startup rather than
three minutes into a training run.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml

REQUIRED_SECTIONS = ("data", "model", "training", "mlflow", "thresholds")


@dataclass
class Config:
    raw: dict[str, Any] = field(default_factory=dict)
    path: str = ""

    @property
    def data(self) -> dict[str, Any]:
        return self.raw["data"]

    @property
    def model(self) -> dict[str, Any]:
        return self.raw["model"]

    @property
    def training(self) -> dict[str, Any]:
        return self.raw["training"]

    @property
    def mlflow(self) -> dict[str, Any]:
        return self.raw["mlflow"]

    @property
    def thresholds(self) -> dict[str, float]:
        return self.raw["thresholds"]

    @property
    def run_name(self) -> str:
        return self.raw.get("run_name", Path(self.path).stem)


def load_config(path: str | Path) -> Config:
    path = Path(path)
    if not path.exists():
        raise FileNotFoundError(f"Config not found: {path}")

    with path.open() as handle:
        raw = yaml.safe_load(handle)

    if not isinstance(raw, dict):
        raise ValueError(f"Config must be a mapping, got {type(raw).__name__}")

    missing = [section for section in REQUIRED_SECTIONS if section not in raw]
    if missing:
        raise ValueError(f"Config {path} is missing sections: {', '.join(missing)}")

    return Config(raw=raw, path=str(path))
