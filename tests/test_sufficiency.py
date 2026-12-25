"""Tests for the insufficient input gate.

This exists because the first version predicted from a single stated feature,
imputing the other twenty nine and presenting the result as though it were
about that student. The interval tests live in test_conformal.py.
"""
from __future__ import annotations

import pytest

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
