"""Tests for the insufficient input gate and the conformal interval.

Both of these exist because a reviewer found the first version wrong:
it predicted from a single stated feature, and it dressed the mean absolute
error up as a range. These tests pin down the fixes.
"""
from __future__ import annotations

import numpy as np
import pytest

from src.conformal import conformal_radius
from src.sufficiency import (
    CORE_COUNT,
    MIN_STATED,
    Sufficiency,
    check,
    clarifying_message,
)

RANKING = ["failures", "school", "schoolsup", "higher", "age",
           "Walc", "health", "reason", "studytime", "Fedu"]


# --- the sufficiency gate --------------------------------------------------

def test_a_single_feature_is_never_enough():
    """The exact case the reviewer raised: one valid feature used to produce a
    prediction with the other twenty nine silently imputed."""
    result = check(["failures"], RANKING)
    assert result.sufficient is False
    assert result.n_stated == 1


def test_nothing_stated_is_not_enough():
    assert check([], RANKING).sufficient is False


def test_enough_features_including_an_informative_one_passes():
    result = check(["failures", "age", "sex"], RANKING)
    assert result.sufficient is True
    assert result.ask_for == []


def test_features_the_model_ignores_do_not_count_as_enough():
    """Three features the model is insensitive to are worth no more than none,
    so the gate asks for something that actually moves the prediction."""
    result = check(["nursery", "famsize", "Pstatus", "activities"], RANKING)
    assert result.sufficient is False
    assert "sensitive" in result.reason


def test_it_asks_for_the_most_important_missing_features_in_order():
    result = check(["age"], RANKING)
    assert result.ask_for == ["failures", "school", "schoolsup"]


def test_it_never_asks_for_something_already_stated():
    result = check(["failures"], RANKING)
    assert "failures" not in result.ask_for


def test_the_threshold_constants_are_what_the_tests_assume():
    assert MIN_STATED == 3
    assert CORE_COUNT == 8


def test_the_clarifying_message_names_what_is_missing():
    result = check(["age"], RANKING)
    message = clarifying_message(result, ["age"])
    assert "age" in message
    assert "past class failures" in message


def test_the_clarifying_message_never_contains_a_prediction():
    message = clarifying_message(check([], RANKING), [])
    assert "out of 20" not in message


# --- the conformal radius --------------------------------------------------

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
