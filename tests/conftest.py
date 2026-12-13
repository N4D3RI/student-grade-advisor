"""Shared fixtures.

The toy frame is deliberately tiny and hand written, so every assertion about
imputation can be checked by arithmetic rather than by trusting pandas.
"""
from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from src.data import load_dataset

DATA_PATH = "data/raw/students.csv"


@pytest.fixture(scope="session")
def dataset() -> pd.DataFrame:
    return load_dataset(DATA_PATH)


@pytest.fixture(scope="session")
def sample(dataset: pd.DataFrame) -> pd.DataFrame:
    return dataset.sample(n=300, random_state=18).reset_index(drop=True)


@pytest.fixture
def toy_frame() -> pd.DataFrame:
    """Known values, known gaps. Median of age is 33, of absences is 4."""
    return pd.DataFrame(
        {
            "age": [16, 33, np.nan, 18, 51],
            "absences": [0.0, np.nan, 4.0, 8.0, 12.0],
            "Mjob": ["teacher", "at_home", None, "services", "health"],
            "higher": ["yes", "no", "yes", None, "yes"],
        }
    )
