"""Model validation tests.

Trained on a 300 row sample so the suite stays under a second. A test suite
that takes a minute gets skipped by the person in a hurry, and a skipped test
protects nothing.
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestRegressor
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline

from src.evaluate import baseline_metrics, check_thresholds, compute_metrics
from src.preprocess import build_preprocessor, split_features_target


def _fit_small_pipeline(sample: pd.DataFrame):
    X, y = split_features_target(sample)
    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=0.25, random_state=18
    )
    pipeline = Pipeline(
        [
            ("preprocess", build_preprocessor(X_train)),
            (
                "model",
                RandomForestRegressor(
                    n_estimators=120, max_depth=10, min_samples_leaf=4,
                    random_state=18, n_jobs=-1,
                ),
            ),
        ]
    ).fit(X_train, y_train)
    return pipeline, X_test, y_test, y_train


def test_predictions_have_the_right_type_shape_and_range(sample):
    pipeline, X_test, _, _ = _fit_small_pipeline(sample)
    predictions = pipeline.predict(X_test)

    assert isinstance(predictions, np.ndarray)
    assert predictions.shape == (len(X_test),)
    assert predictions.dtype.kind == "f"
    # Grades live on a 0 to 20 scale. A prediction outside it is nonsense the
    # application would hand straight to a user.
    assert predictions.min() >= 0
    assert predictions.max() <= 20


def test_model_beats_predicting_the_mean(sample):
    """The only performance bar that means anything on a small dataset."""
    pipeline, X_test, y_test, y_train = _fit_small_pipeline(sample)
    model = compute_metrics(y_test, pipeline.predict(X_test))
    baseline = baseline_metrics(y_train, y_test)

    assert model["mae"] < baseline["mae"], (model, baseline)
    assert model["r2"] > 0


def test_model_handles_rows_with_missing_values(sample):
    """Production sends incomplete rows, because a user will not know every
    field. The pipeline must impute rather than raise."""
    pipeline, X_test, _, _ = _fit_small_pipeline(sample)

    damaged = X_test.copy()
    damaged.loc[damaged.index[:5], "Medu"] = np.nan
    damaged.loc[damaged.index[:5], "Mjob"] = np.nan

    assert pipeline.predict(damaged).shape == (len(damaged),)


def test_threshold_gate_rejects_an_underperforming_model():
    """mae is a maximum, r2 a minimum. Both directions have to work."""
    passed, failures = check_thresholds(
        {"mae": 2.60, "r2": 0.05}, {"mae": 2.10, "r2": 0.20}
    )
    assert passed is False
    assert len(failures) == 2


def test_threshold_gate_accepts_a_passing_model():
    passed, failures = check_thresholds(
        {"mae": 1.85, "r2": 0.36}, {"mae": 2.10, "r2": 0.20}
    )
    assert passed is True
    assert failures == []
