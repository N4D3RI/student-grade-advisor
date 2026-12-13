"""Feature preprocessing.

Two decisions here carry the whole design.

First, every function returns a new dataframe and never mutates its input.
Silent mutation is what makes a notebook give a different answer the second
time you run the cell, and it is what makes a training script and a serving
path disagree.

Second, the fitted transformer is a single sklearn ColumnTransformer saved as
one artifact with the model. Training and the Gradio app therefore run the
exact same imputation and encoding objects, not two implementations of one
description. That is what closes training and serving skew, and it matters
more here than usual, because the app feeds the model values parsed out of a
sentence by an LLM.
"""
from __future__ import annotations

import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.impute import SimpleImputer
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

TARGET = "G3"
PASS_MARK = 10  # the grade a student needs to pass, on the 0 to 20 scale

# Ordinal codes stored as integers. They are numeric to the model, but a value
# outside the published range is a data error rather than an outlier, so the
# validation tests check them against these bounds.
ORDINAL_RANGES = {
    "Medu": (0, 4),
    "Fedu": (0, 4),
    "traveltime": (1, 4),
    "studytime": (1, 4),
    "failures": (0, 4),
    "famrel": (1, 5),
    "freetime": (1, 5),
    "goout": (1, 5),
    "Dalc": (1, 5),
    "Walc": (1, 5),
    "health": (1, 5),
    "age": (15, 22),
    "absences": (0, 93),
}


def split_features_target(df: pd.DataFrame, target: str = TARGET):
    """Return (X, y). Does not modify df."""
    if target not in df.columns:
        raise KeyError(f"Target column '{target}' not in dataframe")
    return df.drop(columns=[target]), df[target]


def infer_column_types(X: pd.DataFrame) -> tuple[list[str], list[str]]:
    """Split columns into numeric and categorical by dtype.

    Booleans count as numeric: they are already 0/1, and one hot encoding them
    would produce a redundant pair of columns.
    """
    numeric = X.select_dtypes(include=["number", "bool"]).columns.tolist()
    categorical = [column for column in X.columns if column not in numeric]
    return numeric, categorical


def handle_missing_values(
    df: pd.DataFrame,
    numeric_strategy: str = "median",
    categorical_fill: str = "Unknown",
) -> pd.DataFrame:
    """Fill gaps and return a new dataframe.

    Numeric columns take a median. Categorical columns take an explicit
    sentinel rather than the mode, because "we do not know who the guardian is"
    is itself information, and collapsing it into the most common category
    throws that information away.
    """
    if not isinstance(df, pd.DataFrame):
        raise TypeError(f"Expected a DataFrame, got {type(df).__name__}")
    if numeric_strategy not in {"median", "mean"}:
        raise ValueError(
            f"numeric_strategy must be 'median' or 'mean', got '{numeric_strategy}'"
        )

    out = df.copy()
    numeric, categorical = infer_column_types(out)

    for column in numeric:
        if out[column].isna().any():
            value = (
                out[column].median()
                if numeric_strategy == "median"
                else out[column].mean()
            )
            out[column] = out[column].fillna(value)

    for column in categorical:
        if out[column].isna().any():
            out[column] = out[column].fillna(categorical_fill)

    return out


def encode_categoricals(df: pd.DataFrame, drop_first: bool = False) -> pd.DataFrame:
    """One hot encode every non numeric column. Returns a new dataframe.

    This exists for inspection and for testing the encoding rule on its own.
    The training path uses build_preprocessor below.
    """
    if not isinstance(df, pd.DataFrame):
        raise TypeError(f"Expected a DataFrame, got {type(df).__name__}")

    _, categorical = infer_column_types(df)
    if not categorical:
        return df.copy()

    return pd.get_dummies(df, columns=categorical, drop_first=drop_first)


def build_preprocessor(
    X: pd.DataFrame,
    numeric_strategy: str = "median",
    scale_numeric: bool = True,
) -> ColumnTransformer:
    """Assemble the fitted-once, used-everywhere preprocessing transformer.

    handle_unknown="ignore" on the encoder is load bearing for this project.
    The LLM parses user text into categories, and a user can always produce a
    value the training data never contained. Without it, one unexpected string
    raises at inference time instead of degrading to all zeros.
    """
    numeric, categorical = infer_column_types(X)

    numeric_steps: list[tuple[str, object]] = [
        ("impute", SimpleImputer(strategy=numeric_strategy))
    ]
    if scale_numeric:
        numeric_steps.append(("scale", StandardScaler()))

    categorical_steps = [
        ("impute", SimpleImputer(strategy="constant", fill_value="Unknown")),
        ("encode", OneHotEncoder(handle_unknown="ignore", sparse_output=False)),
    ]

    return ColumnTransformer(
        transformers=[
            ("numeric", Pipeline(numeric_steps), numeric),
            ("categorical", Pipeline(categorical_steps), categorical),
        ],
        remainder="drop",
    )


def select_features(X: pd.DataFrame, keep: list[str] | None) -> pd.DataFrame:
    """Restrict to a named feature subset. None keeps everything."""
    if keep is None:
        return X.copy()

    missing = [column for column in keep if column not in X.columns]
    if missing:
        raise KeyError(f"Requested features not in dataframe: {', '.join(missing)}")

    return X[keep].copy()
