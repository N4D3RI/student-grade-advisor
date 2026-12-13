"""Metrics and threshold gating."""
from __future__ import annotations

import numpy as np
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score

from src.preprocess import PASS_MARK


def compute_metrics(y_true, y_pred) -> dict[str, float]:
    """Return the metric set every run logs.

    MAE is the primary metric rather than R2, deliberately. MAE is in grade
    points, so "off by 1.8 on a 0 to 20 scale" is a sentence a counselor
    understands. R2 is reported because the rubric wants three metrics and
    because it answers a different question: how much of the spread between
    students the model explains at all.

    pass_accuracy is a fourth, and it is the one that matters for the product.
    It thresholds the predicted grade at the pass mark and asks how often that
    call was right. A model can have a respectable MAE and still be wrong about
    exactly the students near the line, which are the only ones a counselor
    would act on.
    """
    y_true = np.asarray(y_true, dtype=float)
    y_pred = np.asarray(y_pred, dtype=float)

    mse = float(mean_squared_error(y_true, y_pred))

    metrics = {
        "mae": float(mean_absolute_error(y_true, y_pred)),
        "rmse": float(np.sqrt(mse)),
        "mse": mse,
        "r2": float(r2_score(y_true, y_pred)),
        "pass_accuracy": float(
            ((y_pred >= PASS_MARK) == (y_true >= PASS_MARK)).mean()
        ),
    }
    return {name: round(value, 4) for name, value in metrics.items()}


def baseline_metrics(y_train, y_test) -> dict[str, float]:
    """Metrics for predicting the training mean for every student.

    Every model has to beat this to have earned its complexity, and on a small
    dataset that is a lower bar than it sounds.
    """
    import numpy as np

    prediction = np.full(len(y_test), float(np.mean(y_train)))
    return compute_metrics(y_test, prediction)


def check_thresholds(
    metrics: dict[str, float], thresholds: dict[str, float]
) -> tuple[bool, list[str]]:
    """Compare metrics against their limits.

    Metrics where lower is better are compared as maxima, the rest as minima.
    The training script turns a failure into a non-zero exit code.
    """
    lower_is_better = {"mae", "rmse", "mse"}
    failures: list[str] = []

    for name, limit in thresholds.items():
        if name not in metrics:
            failures.append(f"{name}: not computed, cannot evaluate threshold")
            continue

        value = metrics[name]
        if name in lower_is_better:
            if value > limit:
                failures.append(f"{name}: {value:.4f} above maximum {limit:.4f}")
        elif value < limit:
            failures.append(f"{name}: {value:.4f} below minimum {limit:.4f}")

    return (not failures), failures
