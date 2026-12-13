"""Unit tests for the preprocessing functions."""
from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from src.preprocess import (
    build_preprocessor,
    encode_categoricals,
    handle_missing_values,
    infer_column_types,
    select_features,
    split_features_target,
)


def test_handle_missing_values_fills_every_gap(toy_frame):
    assert handle_missing_values(toy_frame).isna().sum().sum() == 0


def test_handle_missing_values_uses_the_median_for_numerics(toy_frame):
    """Worked by hand: age is 16, 33, nan, 18, 51, so the median of the four
    known values is (18 + 33) / 2 = 25.5."""
    filled = handle_missing_values(toy_frame, numeric_strategy="median")
    assert filled.loc[2, "age"] == 25.5


def test_handle_missing_values_uses_a_sentinel_for_categoricals(toy_frame):
    filled = handle_missing_values(toy_frame)
    assert filled.loc[2, "Mjob"] == "Unknown"
    assert filled.loc[3, "higher"] == "Unknown"


def test_handle_missing_values_does_not_modify_its_input(toy_frame):
    before = toy_frame.copy(deep=True)
    handle_missing_values(toy_frame)
    pd.testing.assert_frame_equal(toy_frame, before)


def test_handle_missing_values_rejects_a_bad_strategy(toy_frame):
    with pytest.raises(ValueError, match="numeric_strategy"):
        handle_missing_values(toy_frame, numeric_strategy="mode")


def test_handle_missing_values_rejects_a_non_dataframe():
    with pytest.raises(TypeError):
        handle_missing_values({"age": [1, 2, 3]})


def test_encode_categoricals_leaves_no_object_columns(toy_frame):
    encoded = encode_categoricals(handle_missing_values(toy_frame))
    _, categorical = infer_column_types(encoded)
    assert categorical == []


def test_encode_categoricals_creates_one_column_per_level(toy_frame):
    filled = handle_missing_values(toy_frame)
    encoded = encode_categoricals(filled)
    created = [c for c in encoded.columns if c.startswith("Mjob_")]
    assert len(created) == filled["Mjob"].nunique()


def test_encode_categoricals_does_not_modify_its_input(toy_frame):
    filled = handle_missing_values(toy_frame)
    before = filled.copy(deep=True)
    encode_categoricals(filled)
    pd.testing.assert_frame_equal(filled, before)


def test_preprocessor_scales_numerics_to_roughly_zero_mean_unit_variance(sample):
    X, _ = split_features_target(sample)
    numeric, _ = infer_column_types(X)
    transformed = build_preprocessor(X).fit_transform(X)

    scaled = transformed[:, : len(numeric)]
    assert np.allclose(scaled.mean(axis=0), 0, atol=1e-6)
    assert np.allclose(scaled.std(axis=0), 1, atol=1e-6)


def test_preprocessor_output_has_no_missing_values(sample):
    X, _ = split_features_target(sample)
    transformed = build_preprocessor(X).fit_transform(X)
    assert transformed.shape[0] == len(X)
    assert not pd.isna(transformed).any()


def test_preprocessor_survives_an_unseen_category(sample):
    """The LLM can always parse a value the training data never contained.
    handle_unknown='ignore' has to turn that into zeros, not an exception."""
    X, _ = split_features_target(sample)
    fitted = build_preprocessor(X).fit(X)

    novel = X.iloc[[0]].copy()
    novel.loc[novel.index[0], "Mjob"] = "astronaut"
    assert fitted.transform(novel).shape == (1, fitted.transform(X.iloc[[0]]).shape[1])


def test_split_features_target_removes_the_target(sample):
    X, y = split_features_target(sample)
    assert "G3" not in X.columns
    assert len(X) == len(y)


def test_select_features_raises_on_an_unknown_column(sample):
    X, _ = split_features_target(sample)
    with pytest.raises(KeyError, match="not in dataframe"):
        select_features(X, ["age", "ThisColumnDoesNotExist"])
