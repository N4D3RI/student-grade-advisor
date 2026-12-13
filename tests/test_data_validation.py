"""Tests of the dataset itself.

These do not test code. A schema change or a bad extract upstream is a silent
failure in every other kind of test, and the leakage guard is the single most
important assertion in this repository.
"""
from __future__ import annotations

import pandas as pd

from src.data import EXPECTED_COLUMNS, FORBIDDEN_COLUMNS
from src.preprocess import ORDINAL_RANGES, PASS_MARK, TARGET


def test_expected_columns_are_present(dataset: pd.DataFrame):
    missing = [c for c in EXPECTED_COLUMNS if c not in dataset.columns]
    assert missing == [], f"columns missing: {missing}"


def test_the_period_grades_are_absent(dataset: pd.DataFrame):
    """G1 and G2 correlate with G3 at 0.826 and 0.919. If either reappears,
    every metric in this repository becomes meaningless."""
    leaked = [c for c in FORBIDDEN_COLUMNS if c in dataset.columns]
    assert leaked == [], f"leakage: {leaked} must be dropped in data preparation"


def test_target_is_within_the_published_grade_scale(dataset: pd.DataFrame):
    assert dataset[TARGET].min() >= 0
    assert dataset[TARGET].max() <= 20
    assert dataset[TARGET].isna().sum() == 0


def test_ordinal_features_are_within_their_published_ranges(dataset: pd.DataFrame):
    violations = []
    for column, (low, high) in ORDINAL_RANGES.items():
        series = pd.to_numeric(dataset[column], errors="coerce").dropna()
        if series.min() < low or series.max() > high:
            violations.append(
                f"{column}: [{series.min()}, {series.max()}] outside [{low}, {high}]"
            )
    assert violations == [], "; ".join(violations)


def test_dataset_is_large_enough(dataset: pd.DataFrame):
    assert len(dataset) >= 500


def test_pass_rate_has_not_collapsed(dataset: pd.DataFrame):
    """The dataset is 84.6 percent passing. A big move in either direction
    means the extract changed, and the baseline every model is measured
    against would move with it."""
    pass_rate = (dataset[TARGET] >= PASS_MARK).mean()
    assert 0.6 <= pass_rate <= 0.95, f"pass rate {pass_rate:.3f}"


def test_missing_values_exist_but_stay_within_tolerance(dataset: pd.DataFrame):
    """Gaps are injected on purpose so the imputation path is real. A column
    that is mostly empty means the injection rate was set wrong."""
    rates = dataset.isna().mean()
    assert rates.max() > 0, "no missing values at all, run scripts/prepare_dataset.py"
    assert rates.max() <= 0.20, f"a column is {rates.max():.1%} empty"
