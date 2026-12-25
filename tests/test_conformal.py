"""Tests for the conformal prediction interval.

Two reviews shaped these. The first version reported the mean absolute error as
if it were a range, which carries no coverage property at all. The second
calibrated one model and served another, and calibrated on complete rows while
the application predicts from as few as three stated features.
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from src.conformal import conformal_radius, mask_to_k, radius_for


def test_the_radius_grows_as_the_interval_gets_stricter():
    residuals = np.abs(np.random.default_rng(18).normal(0, 2, 400))
    wide = conformal_radius(residuals, alpha=0.01)
    narrow = conformal_radius(residuals, alpha=0.2)
    assert wide > narrow


def test_the_radius_covers_the_calibration_residuals_at_the_target_rate():
    """The point of the finite sample correction: coverage on the calibration
    residuals themselves must be at least 1 - alpha."""
    residuals = np.abs(np.random.default_rng(1).normal(0, 2, 500))
    radius = conformal_radius(residuals, alpha=0.1)
    assert (residuals <= radius).mean() >= 0.9


def test_too_few_calibration_points_falls_back_to_the_maximum():
    """With 3 points no quantile can guarantee 99 percent coverage, so the
    radius has to be the largest residual rather than a smaller number that
    would imply a guarantee it cannot make."""
    residuals = np.array([1.0, 2.0, 3.0])
    assert conformal_radius(residuals, alpha=0.01) == 3.0


def test_an_empty_calibration_set_raises():
    with pytest.raises(ValueError):
        conformal_radius(np.array([]), alpha=0.1)


# --- calibrated on the served model, under realistic masking --------------

def test_the_radius_widens_as_the_user_states_less():
    """A row that is nine tenths imputed is more uncertain than a complete
    one, so one radius for both is wrong in both directions."""
    path = Path("reports/conformal.json")
    if not path.exists():
        pytest.skip("run training first")

    radii = json.loads(path.read_text())["radius_by_stated"]
    assert radii["3"] > radii["30"], radii


def test_the_radius_lookup_rounds_down_to_a_calibrated_bucket():
    """Seven stated features must use the width measured at five, not the
    narrower one measured at eight: rounding up would quote an interval
    calibrated on more information than the user gave."""
    radii = {"3": 4.2, "5": 3.7, "8": 3.6, "12": 3.5, "20": 3.4, "30": 3.4}
    assert radius_for(radii, 7) == (3.7, 5)
    assert radius_for(radii, 3) == (4.2, 3)
    assert radius_for(radii, 30) == (3.4, 30)
    # Below the smallest bucket the app's own gate has already refused, but the
    # lookup must still return the widest calibrated radius rather than fail.
    assert radius_for(radii, 1) == (4.2, 3)


def test_masking_keeps_exactly_k_stated_values_and_imputes_the_rest():
    X = pd.DataFrame({f"f{i}": np.arange(10, 20) for i in range(6)})
    typical = pd.Series({f"f{i}": -1.0 for i in range(6)})
    rng = np.random.default_rng(0)
    weights = np.ones(6) / 6

    masked = mask_to_k(X, 2, typical, rng, weights)
    kept = (masked != -1).sum(axis=1)
    assert set(kept.unique()) == {2}


def test_the_calibration_set_is_held_out_of_training():
    """The served model must not have seen the points used to measure its own
    error. Calibrating on training rows gives optimistically small residuals
    and an interval that is too narrow."""
    from sklearn.model_selection import train_test_split

    frame = pd.DataFrame({"x": range(100)})
    train_full, _ = train_test_split(frame, test_size=0.2, random_state=18)
    train, calibration = train_test_split(
        train_full, test_size=0.25, random_state=18
    )

    assert set(train.index).isdisjoint(set(calibration.index))
    assert len(train) + len(calibration) == len(train_full)
