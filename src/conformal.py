"""Split conformal prediction intervals.

The first version of this application reported a range of the prediction plus
or minus the mean absolute error and called it a "typical range". That was
wrong, and a reviewer was right to say so: MAE is an average error, not an
interval, and a band built from it has **no stated probability of containing
the true value**. It reads like a confidence interval and is not one.

Split conformal prediction fixes that with one idea and almost no assumptions.
Hold out a calibration set the model never trains on, measure the absolute
residuals it makes there, and take the appropriate quantile of those residuals
as a radius. Under exchangeability, the resulting interval covers the true
value at the chosen rate, whatever the model is and whatever the error
distribution looks like.

    python -m src.conformal --config configs/config.yaml --alpha 0.1

Writes reports/conformal.json and prints the empirical coverage measured on a
test set that was used for neither training nor calibration.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline

from src.config import load_config
from src.data import load_dataset
from src.preprocess import build_preprocessor, select_features, split_features_target

REPORTS_DIR = Path("reports")
GRADE_MIN, GRADE_MAX = 0.0, 20.0


def conformal_radius(residuals: np.ndarray, alpha: float = 0.1) -> float:
    """The conformal quantile of the absolute residuals.

    The finite sample correction is the whole trick. Taking a plain empirical
    quantile of n residuals gives coverage slightly below the target, because
    the new point is a draw the calibration set has not seen. Ranking at

        ceil((n + 1) * (1 - alpha)) / n

    instead restores the guarantee: with n calibration points the interval
    covers at least 1 - alpha of the time.
    """
    n = len(residuals)
    if n == 0:
        raise ValueError("No calibration residuals")

    level = np.ceil((n + 1) * (1 - alpha)) / n
    if level > 1:
        # Too few calibration points to guarantee this alpha at all.
        return float(np.max(residuals))
    return float(np.quantile(residuals, level, method="higher"))


def calibrate(config_path: str, alpha: float = 0.1, seed: int | None = None) -> dict:
    """Fit, calibrate and measure coverage on three disjoint splits."""
    config = load_config(config_path)
    from src.train import build_model  # imported here to avoid a cycle

    df = load_dataset(config.data["path"])
    X, y = split_features_target(df)
    X = select_features(X, config.data.get("features"))

    random_state = config.training["random_state"] if seed is None else seed

    # Three way split. The test set here is the same one train.py holds out, so
    # the coverage number below is measured on data the model has never seen in
    # any capacity.
    X_fit_cal, X_test, y_fit_cal, y_test = train_test_split(
        X, y, test_size=config.training["test_size"], random_state=random_state
    )
    X_fit, X_cal, y_fit, y_cal = train_test_split(
        X_fit_cal, y_fit_cal, test_size=0.25, random_state=random_state
    )

    pipeline = Pipeline(
        [
            ("preprocess", build_preprocessor(
                X_fit,
                numeric_strategy=config.training.get("numeric_impute", "median"),
                scale_numeric=config.training.get("scale_numeric", True),
            )),
            ("model", build_model(config.model)),
        ]
    ).fit(X_fit, y_fit)

    calibration_residuals = np.abs(y_cal - pipeline.predict(X_cal))
    radius = conformal_radius(calibration_residuals.to_numpy(), alpha)

    predictions = pipeline.predict(X_test)
    low = np.clip(predictions - radius, GRADE_MIN, GRADE_MAX)
    high = np.clip(predictions + radius, GRADE_MIN, GRADE_MAX)
    covered = ((y_test >= low) & (y_test <= high)).mean()

    return {
        "alpha": alpha,
        "target_coverage": round(1 - alpha, 4),
        "radius": round(radius, 4),
        "empirical_coverage": round(float(covered), 4),
        "mean_interval_width": round(float(np.mean(high - low)), 4),
        "n_fit": int(len(X_fit)),
        "n_calibration": int(len(X_cal)),
        "n_test": int(len(X_test)),
        "random_state": int(random_state),
        "method": "split conformal, absolute residual score",
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Calibrate prediction intervals.")
    parser.add_argument("--config", default="configs/config.yaml")
    parser.add_argument("--alpha", type=float, default=0.1,
                        help="Miscoverage rate. 0.1 gives a 90 percent interval.")
    parser.add_argument("--repeats", type=int, default=20,
                        help="Seeds to average coverage over, as a sanity check.")
    args = parser.parse_args()

    result = calibrate(args.config, args.alpha)

    print("=" * 70)
    print("SPLIT CONFORMAL CALIBRATION")
    print("=" * 70)
    print(f"target coverage     {result['target_coverage']:.0%}")
    print(f"radius              plus or minus {result['radius']:.2f} grade points")
    print(f"empirical coverage  {result['empirical_coverage']:.1%} "
          f"on {result['n_test']} held out students")
    print(f"mean width          {result['mean_interval_width']:.2f} grade points")
    print(f"split               {result['n_fit']} fit / "
          f"{result['n_calibration']} calibrate / {result['n_test']} test")

    # One split's coverage is itself noisy on 130 students, so repeat it.
    coverages = []
    for seed in range(args.repeats):
        coverages.append(calibrate(args.config, args.alpha, seed=seed)
                         ["empirical_coverage"])
    result["coverage_over_seeds_mean"] = round(float(np.mean(coverages)), 4)
    result["coverage_over_seeds_min"] = round(float(np.min(coverages)), 4)
    result["coverage_over_seeds_max"] = round(float(np.max(coverages)), 4)
    result["repeats"] = args.repeats

    print("-" * 70)
    print(f"across {args.repeats} seeds: mean {result['coverage_over_seeds_mean']:.1%}, "
          f"range {result['coverage_over_seeds_min']:.1%} to "
          f"{result['coverage_over_seeds_max']:.1%}")

    REPORTS_DIR.mkdir(exist_ok=True)
    (REPORTS_DIR / "conformal.json").write_text(json.dumps(result, indent=2))
    print(f"\nwrote {REPORTS_DIR}/conformal.json")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
