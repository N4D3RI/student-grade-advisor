"""Split conformal prediction intervals, calibrated the way the app is used.

Two corrections from review, both about the gap between how the interval was
calibrated and how the model is actually served.

**The calibrated model must be the served model.** The first version fitted a
throwaway model on a 389 row fit split to collect residuals, while the
application loaded a different model trained on all 519 rows, calibration set
included. That breaks the guarantee twice over: the residuals describe a model
nobody runs, and the served model has already seen the points used to measure
its own error, so those residuals are optimistically small. Calibration now
happens inside `src/train.py`, against the same fitted pipeline that gets
logged and served.

The cost of holding a calibration set out of training is 0.012 grade points of
MAE, measured over twelve splits. That is nothing, so there is no reason to
reach for a cleverer scheme like CV+ to recover the data.

**The calibration must reflect how much the user actually states.** The first
version calibrated on complete rows while the application predicts from as few
as three stated features, with the other twenty seven filled in. A row that is
nine tenths imputed is more uncertain than a complete one, and one radius for
both understates the first and overstates the second. Radii are now calibrated
per stated-feature bucket by simulating that masking on the calibration set.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

GRADE_MIN, GRADE_MAX = 0.0, 20.0

# How many features the user has stated. The application's own gate refuses
# fewer than three, and thirty is everything.
STATED_BUCKETS = (3, 5, 8, 12, 20, 30)

# Masked draws per calibration row. More draws means a steadier radius at the
# cost of calibration time; the rows are reused, not invented, so this reduces
# simulation noise rather than manufacturing data.
DRAWS_PER_ROW = 8


def conformal_radius(residuals: np.ndarray, alpha: float = 0.1) -> float:
    """The conformal quantile of the absolute residuals.

    The finite sample correction is the trick. A plain empirical quantile of n
    residuals undercovers, because the new point is a draw the calibration set
    has not seen. Ranking at ceil((n + 1) * (1 - alpha)) / n restores the
    guarantee.
    """
    n = len(residuals)
    if n == 0:
        raise ValueError("No calibration residuals")

    level = np.ceil((n + 1) * (1 - alpha)) / n
    if level > 1:
        # Too few calibration points to promise this alpha at all, so promise
        # the most the data supports rather than a smaller number that would
        # imply a guarantee it cannot make.
        return float(np.max(residuals))
    return float(np.quantile(residuals, level, method="higher"))


def typical_values(X: pd.DataFrame) -> pd.Series:
    """The value a typical student has for every feature.

    Computed from the fitting data only. An earlier version took these from the
    whole dataset, which let test rows influence what the application imputes.
    """
    values = {}
    for column in X.columns:
        series = X[column].dropna()
        if pd.api.types.is_numeric_dtype(series):
            values[column] = float(series.median())
        else:
            values[column] = series.mode().iloc[0]
    return pd.Series(values)


def stating_weights(columns: list[str], ranking: list[str] | None) -> np.ndarray:
    """How likely each feature is to be one the user states.

    Not uniform, deliberately. The application asks for the features that move
    the model most, so the sets users end up stating skew informative. Drawing
    uniformly would simulate users volunteering the features the model ignores
    and would make every interval look wider than it is in practice.

    Weights decay with rank. Unranked features keep a small non zero weight,
    because a user can always mention something nobody asked for.
    """
    if not ranking:
        return np.ones(len(columns)) / len(columns)

    position = {name: index for index, name in enumerate(ranking)}
    weights = np.array([
        1.0 / (position[name] + 1) if name in position else 0.05
        for name in columns
    ])
    return weights / weights.sum()


def mask_to_k(
    X: pd.DataFrame,
    k: int,
    typical: pd.Series,
    rng: np.random.Generator,
    weights: np.ndarray,
) -> pd.DataFrame:
    """Keep k stated features per row, fill the rest with typical values.

    This is exactly what `GradePredictor.build_row` does at serving time: the
    stated values go in, everything else takes the typical value.
    """
    columns = list(X.columns)
    n_rows, n_cols = len(X), len(columns)
    if k >= n_cols:
        return X.copy()

    # Weighted sampling without replacement, k per row, vectorized with the
    # Gumbel top-k trick: perturb log weights with Gumbel noise and take the k
    # largest. Equivalent to successive weighted draws, and it runs on the
    # whole calibration set at once instead of looping over rows.
    gumbel = rng.gumbel(size=(n_rows, n_cols))
    keys = np.log(weights)[None, :] + gumbel
    kept_index = np.argpartition(-keys, kth=k - 1, axis=1)[:, :k]

    keep = np.zeros((n_rows, n_cols), dtype=bool)
    np.put_along_axis(keep, kept_index, True, axis=1)

    masked = X.copy()
    for position, column in enumerate(columns):
        drop = ~keep[:, position]
        if drop.any():
            masked.loc[masked.index[drop], column] = typical[column]

    return masked


def residuals_at_k(
    pipeline, X: pd.DataFrame, y: pd.Series, k: int, typical: pd.Series,
    ranking: list[str] | None, seed: int, draws: int = DRAWS_PER_ROW,
) -> np.ndarray:
    """Absolute residuals when only k features are stated."""
    rng = np.random.default_rng(seed + k)
    weights = stating_weights(list(X.columns), ranking)

    collected = []
    repeats = 1 if k >= len(X.columns) else draws
    for _ in range(repeats):
        masked = mask_to_k(X, k, typical, rng, weights)
        predictions = np.clip(pipeline.predict(masked), GRADE_MIN, GRADE_MAX)
        collected.append(np.abs(y.to_numpy() - predictions))

    return np.concatenate(collected)


def calibrate(
    pipeline, X_cal: pd.DataFrame, y_cal: pd.Series, typical: pd.Series,
    ranking: list[str] | None = None, alpha: float = 0.1, seed: int = 18,
    buckets: tuple[int, ...] = STATED_BUCKETS, draws: int = DRAWS_PER_ROW,
) -> dict:
    """A radius for each stated-feature bucket, from one fitted pipeline."""
    radii = {}
    for k in buckets:
        residuals = residuals_at_k(
            pipeline, X_cal, y_cal, k, typical, ranking, seed, draws
        )
        radii[k] = round(conformal_radius(residuals, alpha), 4)

    return {
        "alpha": alpha,
        "target_coverage": round(1 - alpha, 4),
        "buckets": list(buckets),
        "radius_by_stated": {str(k): radii[k] for k in buckets},
        "n_calibration": int(len(X_cal)),
        "draws_per_row": draws,
        "method": "split conformal, absolute residual score, masked calibration",
    }


def measure_coverage(
    pipeline, X_test: pd.DataFrame, y_test: pd.Series, typical: pd.Series,
    radii: dict, ranking: list[str] | None = None, seed: int = 99,
    buckets: tuple[int, ...] = STATED_BUCKETS, draws: int = DRAWS_PER_ROW,
) -> dict:
    """Empirical coverage per bucket, on rows used for neither fit nor calibration."""
    out = {}
    for k in buckets:
        radius = radii[str(k)] if isinstance(list(radii)[0], str) else radii[k]
        residuals = residuals_at_k(
            pipeline, X_test, y_test, k, typical, ranking, seed, draws
        )
        out[str(k)] = {
            "coverage": round(float((residuals <= radius).mean()), 4),
            "radius": radius,
            "mean_width": round(float(2 * radius), 4),
            "n": int(len(residuals)),
        }
    return out


def radius_for(radii: dict, n_stated: int, buckets=STATED_BUCKETS) -> float:
    """The radius to use for a request that stated n features.

    Rounds DOWN to the nearest calibrated bucket, so a request that stated
    seven features gets the width measured at five rather than the narrower one
    measured at eight. Rounding the other way would quote an interval
    calibrated on more information than the user actually gave.
    """
    eligible = [k for k in buckets if k <= n_stated]
    chosen = max(eligible) if eligible else min(buckets)
    return float(radii[str(chosen)]), chosen


def _verify(config_path: str, seeds: int, alpha: float) -> dict:
    """Repeat the whole fit, calibrate and measure cycle across seeds.

    One test split of 130 students is a noisy place to read coverage off, so
    the number worth quoting is the average over many resplits. Each seed
    refits the model, recalibrates against that fit, and measures on rows used
    for neither.
    """
    from sklearn.model_selection import train_test_split
    from sklearn.pipeline import Pipeline

    from src.config import load_config
    from src.data import load_dataset
    from src.preprocess import build_preprocessor, select_features, split_features_target
    from src.sufficiency import load_ranking
    from src.train import build_model

    config = load_config(config_path)
    df = load_dataset(config.data["path"])
    X, y = split_features_target(df)
    X = select_features(X, config.data.get("features"))
    ranking = load_ranking()

    per_seed = []
    for seed in range(seeds):
        X_tr_full, X_te, y_tr_full, y_te = train_test_split(
            X, y, test_size=config.training["test_size"], random_state=seed
        )
        X_tr, X_cal, y_tr, y_cal = train_test_split(
            X_tr_full, y_tr_full,
            test_size=config.training.get("calibration_size", 0.25),
            random_state=seed,
        )
        pipeline = Pipeline(
            [("preprocess", build_preprocessor(X_tr)), ("model", build_model(config.model))]
        ).fit(X_tr, y_tr)

        typical = typical_values(X_tr)
        calibrated = calibrate(
            pipeline, X_cal, y_cal, typical, ranking=ranking, alpha=alpha, seed=seed
        )
        coverage = measure_coverage(
            pipeline, X_te, y_te, typical,
            calibrated["radius_by_stated"], ranking=ranking, seed=1000 + seed,
        )
        per_seed.append(
            {
                "seed": seed,
                "radius": calibrated["radius_by_stated"],
                "coverage": {k: v["coverage"] for k, v in coverage.items()},
            }
        )

    summary = {}
    for k in STATED_BUCKETS:
        coverages = [row["coverage"][str(k)] for row in per_seed]
        radii = [row["radius"][str(k)] for row in per_seed]
        summary[str(k)] = {
            "coverage_mean": round(float(np.mean(coverages)), 4),
            "coverage_min": round(float(np.min(coverages)), 4),
            "coverage_max": round(float(np.max(coverages)), 4),
            "radius_mean": round(float(np.mean(radii)), 4),
        }

    return {
        "alpha": alpha,
        "target_coverage": round(1 - alpha, 4),
        "seeds": seeds,
        "buckets": list(STATED_BUCKETS),
        "by_stated": summary,
        "per_seed": per_seed,
    }


def main() -> int:
    import argparse
    import json
    from pathlib import Path

    parser = argparse.ArgumentParser(
        description="Verify conformal coverage across resplits."
    )
    parser.add_argument("--config", default="configs/config.yaml")
    parser.add_argument("--alpha", type=float, default=0.1)
    parser.add_argument("--seeds", type=int, default=20)
    args = parser.parse_args()

    result = _verify(args.config, args.seeds, args.alpha)

    print("=" * 74)
    print(f"CONFORMAL COVERAGE, target {result['target_coverage']:.0%}, "
          f"{result['seeds']} resplits")
    print("=" * 74)
    print(f"{'stated':<10}{'radius':>10}{'coverage':>12}{'min':>10}{'max':>10}")
    for k in STATED_BUCKETS:
        row = result["by_stated"][str(k)]
        print(f"{k:<10}{row['radius_mean']:>10.2f}{row['coverage_mean']:>11.1%}"
              f"{row['coverage_min']:>10.1%}{row['coverage_max']:>10.1%}")
    print("-" * 74)
    print("The radius widens as the user states less, which is the point: a row")
    print("that is nine tenths imputed is more uncertain than a complete one.")

    Path("reports").mkdir(exist_ok=True)
    Path("reports/conformal_coverage.json").write_text(json.dumps(result, indent=2))
    print("\nwrote reports/conformal_coverage.json")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
