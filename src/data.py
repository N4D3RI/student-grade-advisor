"""Dataset loading, splitting and versioning."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pandas as pd
from sklearn.model_selection import train_test_split

from src.preprocess import PASS_MARK, TARGET, split_features_target

EXPECTED_COLUMNS = [
    "school", "sex", "age", "address", "famsize", "Pstatus", "Medu", "Fedu",
    "Mjob", "Fjob", "reason", "guardian", "traveltime", "studytime", "failures",
    "schoolsup", "famsup", "paid", "activities", "nursery", "higher", "internet",
    "romantic", "famrel", "freetime", "goout", "Dalc", "Walc", "health",
    "absences", "G3",
]

# The grade columns the preparation script removes. If either reappears in the
# dataset, something upstream regressed and the model is about to look much
# better than it is.
FORBIDDEN_COLUMNS = ["G1", "G2"]


def load_dataset(path: str | Path) -> pd.DataFrame:
    path = Path(path)
    if not path.exists():
        raise FileNotFoundError(
            f"{path} not found. Run 'dvc pull' to fetch the tracked dataset."
        )
    return pd.read_csv(path)


def data_version(path: str | Path) -> str:
    """Return the DVC content hash, or a direct md5 fallback.

    A metric without the data version that produced it is a number with no
    provenance.
    """
    pointer = Path(f"{path}.dvc")
    if pointer.exists():
        for line in pointer.read_text().splitlines():
            # DVC writes the hash as a YAML list item, "- md5: <hash>", so the
            # leading dash has to come off before the prefix check.
            stripped = line.strip().lstrip("-").strip()
            if stripped.startswith("md5:"):
                return f"dvc:{stripped.split('md5:', 1)[1].strip()}"

    return f"md5:{hashlib.md5(Path(path).read_bytes()).hexdigest()}"


def split_dataset(df: pd.DataFrame, test_size: float = 0.2, random_state: int = 18):
    """Plain random split.

    No stratification, because the target is continuous. With 649 rows a
    20 percent test set is 130 students, which is small enough that the
    random_state matters. It is fixed in config and logged with every run, so
    the five experiment comparisons are at least measured on the same students.
    """
    X, y = split_features_target(df, TARGET)
    return train_test_split(X, y, test_size=test_size, random_state=random_state)


def dataset_summary(df: pd.DataFrame) -> dict:
    return {
        "rows": int(df.shape[0]),
        "columns": int(df.shape[1]),
        "missing_cells": int(df.isna().sum().sum()),
        "target_mean": round(float(df[TARGET].mean()), 4),
        "pass_rate": round(float((df[TARGET] >= PASS_MARK).mean()), 4),
    }


def write_json(payload: dict, path: str | Path) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2))
