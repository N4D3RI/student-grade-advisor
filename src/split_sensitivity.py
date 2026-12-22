"""How much of the headline number is the model, and how much is the split?

    python -m src.split_sensitivity --splits 10

With 649 rows, a 20 percent test set is 130 students. That is small enough
that the random seed moves the metrics by more than the gap between two of the
models being compared. This script retrains the best configuration across many
splits and reports the spread, so the README can quote a range rather than a
single flattering number.

It also answers a product question the single split cannot: does the model
actually beat predicting the mean on the pass or fail call, or only on grade
point error? Those turn out to be different answers, and the difference decides
what the application is allowed to tell a user.

Writes reports/split_sensitivity.json.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline

from src.config import load_config
from src.data import load_dataset
from src.evaluate import compute_metrics
from src.preprocess import build_preprocessor, select_features, split_features_target
from src.train import build_model

RESULTS_DIR = Path("reports")


def main() -> int:
    parser = argparse.ArgumentParser(description="Measure split to split variance.")
    parser.add_argument("--config", default="configs/config.yaml")
    parser.add_argument("--splits", type=int, default=10)
    args = parser.parse_args()

    config = load_config(args.config)
    df = load_dataset(config.data["path"])
    X, y = split_features_target(df)
    X = select_features(X, config.data.get("features"))

    rows = []
    for seed in range(args.splits):
        X_train_full, X_test, y_train_full, y_test = train_test_split(
            X, y, test_size=config.training["test_size"], random_state=seed
        )
        # Same three way split the served model uses. Measuring a model fitted
        # on more data than the one that ships would describe something nobody
        # runs, which is the mistake the second review caught elsewhere.
        X_train, _, y_train, _ = train_test_split(
            X_train_full, y_train_full,
            test_size=config.training.get("calibration_size", 0.25),
            random_state=seed,
        )
        pipeline = Pipeline(
            [
                ("preprocess", build_preprocessor(X_train)),
                ("model", build_model(config.model)),
            ]
        ).fit(X_train, y_train)

        model = compute_metrics(y_test, pipeline.predict(X_test))
        baseline = compute_metrics(
            y_test, np.full(len(y_test), float(y_train.mean()))
        )
        rows.append(
            {
                "seed": seed,
                "mae": model["mae"],
                "baseline_mae": baseline["mae"],
                "r2": model["r2"],
                "pass_accuracy": model["pass_accuracy"],
                "baseline_pass_accuracy": baseline["pass_accuracy"],
            }
        )

    frame = pd.DataFrame(rows)
    mae_wins = int((frame.mae < frame.baseline_mae).sum())
    pass_wins = int((frame.pass_accuracy > frame.baseline_pass_accuracy).sum())

    print("=" * 76)
    print(f"SPLIT SENSITIVITY: {config.run_name}, {args.splits} random splits")
    print("=" * 76)
    print(frame.round(3).to_string(index=False))
    print("-" * 76)
    print(f"MAE            mean {frame.mae.mean():.3f}  "
          f"range {frame.mae.min():.3f} to {frame.mae.max():.3f}   "
          f"baseline mean {frame.baseline_mae.mean():.3f}")
    print(f"R2             mean {frame.r2.mean():.3f}  "
          f"range {frame.r2.min():.3f} to {frame.r2.max():.3f}")
    print(f"pass accuracy  mean {frame.pass_accuracy.mean():.3f}  "
          f"baseline mean {frame.baseline_pass_accuracy.mean():.3f}")
    print("-" * 76)
    print(f"beats baseline on MAE:            {mae_wins}/{args.splits}")
    print(f"beats baseline on pass accuracy:  {pass_wins}/{args.splits}")
    print()
    if pass_wins <= args.splits / 2:
        print("The model reduces grade point error reliably and does NOT improve the")
        print("pass or fail call over assuming every student passes. The application")
        print("must therefore report a predicted grade and its drivers, not a verdict.")

    RESULTS_DIR.mkdir(exist_ok=True)
    (RESULTS_DIR / "split_sensitivity.json").write_text(
        json.dumps(
            {
                "config": args.config,
                "splits": args.splits,
                "per_split": rows,
                "mae_mean": round(float(frame.mae.mean()), 4),
                "mae_min": round(float(frame.mae.min()), 4),
                "mae_max": round(float(frame.mae.max()), 4),
                "baseline_mae_mean": round(float(frame.baseline_mae.mean()), 4),
                "r2_mean": round(float(frame.r2.mean()), 4),
                "r2_min": round(float(frame.r2.min()), 4),
                "r2_max": round(float(frame.r2.max()), 4),
                "pass_accuracy_mean": round(float(frame.pass_accuracy.mean()), 4),
                "baseline_pass_accuracy_mean": round(
                    float(frame.baseline_pass_accuracy.mean()), 4
                ),
                "mae_wins": mae_wins,
                "pass_accuracy_wins": pass_wins,
            },
            indent=2,
        )
    )
    print(f"wrote {RESULTS_DIR}/split_sensitivity.json")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
