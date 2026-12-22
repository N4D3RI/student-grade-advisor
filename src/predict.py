"""Load the trained model and turn parsed features into a grounded prediction.

The explanation problem is the interesting part. An LLM asked "why did the
model predict this" will produce a fluent answer whether or not it has any idea,
and on a small model that answer is close to fiction. So the drivers are
computed from the model itself and handed to the LLM as facts to phrase.

The method is a leave one feature at typical counterfactual. For each feature
the user actually stated, substitute the value a typical student has, predict
again, and measure the shift. That shift is this model's real sensitivity to
that value for this student, not a global importance score and not a guess.
"""
from __future__ import annotations

import json
from pathlib import Path

import mlflow
import pandas as pd

from src.conformal import radius_for
from src.config import load_config
from src.data import load_dataset
from src.preprocess import PASS_MARK, TARGET, split_features_target
from src.schema import (
    FEATURE_NAMES,
    FEATURES_BY_NAME,
    ParseResult,
    describe_value,
)

BEST_RUN_PATH = Path("reports/best_run.json")
SENSITIVITY_PATH = Path("reports/split_sensitivity.json")
CONFORMAL_PATH = Path("reports/conformal.json")
GRADE_MIN, GRADE_MAX = 0.0, 20.0


def typical_row(df: pd.DataFrame) -> pd.Series:
    """Fallback typical values, used only when the run did not record its own.

    The values the application actually imputes come from the training split of
    the served model, saved alongside its conformal radii. Deriving them from
    the whole dataset, as this does, lets test rows influence what gets
    imputed, which is why it is a fallback rather than the path.
    """
    X, _ = split_features_target(df)
    values = {}
    for column in X.columns:
        series = X[column].dropna()
        if pd.api.types.is_numeric_dtype(series):
            values[column] = float(series.median())
        else:
            values[column] = series.mode().iloc[0]
    return pd.Series(values)


class GradePredictor:
    """Wraps the trained pipeline, the typical row, and the driver logic."""

    def __init__(self, config_path: str = "configs/config.yaml"):
        config = load_config(config_path)
        self.df = load_dataset(config.data["path"])
        self.typical = typical_row(self.df)  # replaced below when the run has its own

        if not BEST_RUN_PATH.exists():
            raise FileNotFoundError(
                f"{BEST_RUN_PATH} not found. Run training and then "
                "'python -m src.compare_experiments' first."
            )
        self.best_run = json.loads(BEST_RUN_PATH.read_text())

        mlflow.set_tracking_uri(config.mlflow["tracking_uri"])
        try:
            self.model = mlflow.sklearn.load_model(self.best_run["model_uri"])
        except Exception as error:
            # reports/best_run.json is committed so the repository records which
            # run won, but a run id only resolves against the MLflow database
            # that produced it. A fresh clone has the file and not the database,
            # and MLflow's own error for that is unhelpful.
            raise RuntimeError(
                f"Could not load the model at {self.best_run['model_uri']}. "
                "reports/best_run.json records a run from a previous MLflow "
                "database. Train first:\n"
                "  python -m src.train --config configs/config.yaml\n"
                "  python -m src.compare_experiments\n"
                f"Underlying error: {error}"
            ) from error

        self.cohort_mean = float(self.df[TARGET].mean())
        # Mean absolute error, reported as the model's typical error. It is NOT
        # used to build the interval.
        self.uncertainty = 2.0
        if SENSITIVITY_PATH.exists():
            self.uncertainty = json.loads(SENSITIVITY_PATH.read_text())["mae_mean"]

        # The interval radius comes from split conformal calibration, which has
        # an actual coverage guarantee. An earlier version of this application
        # used the MAE above as a radius and called the result a "typical
        # range". That was wrong: an average error is not an interval and
        # carries no probability of containing the true value.
        # The radii and the typical values both belong to the fitted pipeline
        # above: they were measured against it, on a calibration set it never
        # trained on. Loading them from anywhere else would be calibrating one
        # model and serving another, which is exactly the bug this replaced.
        self.conformal = None
        if CONFORMAL_PATH.exists():
            self.conformal = json.loads(CONFORMAL_PATH.read_text())
            recorded = self.conformal.get("typical_values")
            if recorded:
                self.typical = pd.Series(recorded)[list(self.typical.index)]

    def build_row(self, features: dict) -> pd.DataFrame:
        """One row: stated values where given, typical values everywhere else."""
        row = self.typical.copy()
        for name, value in features.items():
            if name in row.index:
                row[name] = value
        return pd.DataFrame([row])[list(self.typical.index)]

    def raw_predict(self, features: dict) -> float:
        prediction = float(self.model.predict(self.build_row(features))[0])
        # The model is a regressor and nothing stops it leaving the grade
        # scale. Clipping here means the application cannot hand a user a
        # grade of 21 or a negative one.
        return min(max(prediction, GRADE_MIN), GRADE_MAX)

    def drivers(self, features: dict, top_n: int = 4) -> list[dict]:
        """Rank the stated features by how much each moved this prediction."""
        if not features:
            return []

        base = self.raw_predict(features)
        scored = []

        for name, value in features.items():
            if name not in self.typical.index:
                continue
            counterfactual = dict(features)
            counterfactual[name] = self.typical[name]
            shift = base - self.raw_predict(counterfactual)

            typical_value = self.typical[name]
            if isinstance(typical_value, float):
                typical_value = round(typical_value, 1)

            # Spell the comparison out here rather than leaving the language
            # model to work it out from two numbers. A small model reads
            # "2 versus 0" and writes "fewer failures" often enough that the
            # comparison has to be a stated fact, not an inference.
            if isinstance(value, (int, float)) and isinstance(
                typical_value, (int, float)
            ):
                if value > typical_value:
                    comparison = "higher than typical"
                elif value < typical_value:
                    comparison = "lower than typical"
                else:
                    comparison = "the same as typical"
            else:
                comparison = (
                    "the same as typical" if str(value) == str(typical_value)
                    else "different from typical"
                )

            scored.append(
                {
                    "feature": name,
                    "value": value,
                    "typical": typical_value,
                    "description": FEATURES_BY_NAME[name].description,
                    "value_label": describe_value(name, value),
                    "typical_label": describe_value(name, typical_value),
                    "comparison": comparison,
                    "shift": round(shift, 3),
                    "direction": (
                        "raises the estimate" if shift > 0.05
                        else "lowers the estimate" if shift < -0.05
                        else "little effect"
                    ),
                }
            )

        scored.sort(key=lambda item: abs(item["shift"]), reverse=True)
        return scored[:top_n]

    def predict(self, parse: ParseResult) -> dict:
        """Everything the interface and the explanation prompt need."""
        prediction = self.raw_predict(parse.features)

        n_stated = len(parse.provided)
        if self.conformal:
            radius, bucket = radius_for(
                self.conformal["radius_by_stated"], n_stated,
                tuple(self.conformal["buckets"]),
            )
            coverage = self.conformal["target_coverage"]
            measured = (
                self.conformal.get("coverage_on_test", {})
                .get(str(bucket), {})
                .get("coverage")
            )
        else:
            radius = coverage = measured = bucket = None

        return {
            "prediction": round(prediction, 2),
            "uncertainty": round(self.uncertainty, 2),
            "interval_radius": radius,
            "interval_coverage": coverage,
            "interval_coverage_measured": measured,
            "interval_bucket": bucket,
            "low": round(max(GRADE_MIN, prediction - radius), 1) if radius else None,
            "high": round(min(GRADE_MAX, prediction + radius), 1) if radius else None,
            "pass_mark": PASS_MARK,
            "cohort_mean": round(self.cohort_mean, 2),
            "drivers": self.drivers(parse.features),
            "stated": parse.provided,
            "imputed": parse.missing,
            "rejected": parse.rejected,
            "n_stated": len(parse.provided),
            "n_features": len(FEATURE_NAMES),
            "model_name": self.best_run["run_name"],
        }
