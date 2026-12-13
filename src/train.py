"""Training entry point.

Reads a YAML config, trains one model, logs everything to MLflow, and exits
non-zero if the result misses its thresholds.

    python -m src.train --config configs/config.yaml
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

import mlflow
import mlflow.sklearn
from sklearn.ensemble import GradientBoostingRegressor, RandomForestRegressor
from sklearn.linear_model import Ridge
from sklearn.neural_network import MLPRegressor
from sklearn.pipeline import Pipeline

from src.config import load_config
from src.data import (
    FORBIDDEN_COLUMNS,
    data_version,
    dataset_summary,
    load_dataset,
    split_dataset,
    write_json,
)
from src.evaluate import baseline_metrics, check_thresholds, compute_metrics
from src.preprocess import build_preprocessor, select_features

MODEL_REGISTRY = {
    "random_forest": RandomForestRegressor,
    "gradient_boosting": GradientBoostingRegressor,
    "ridge": Ridge,
    "neural_network": MLPRegressor,
}

# MLflow 3.x serializes sklearn models with skops, which refuses to write types
# it cannot prove safe to load. Tree ensembles store raw node arrays and land
# on that list. These models are trained by this repository's own code, so they
# are trusted here by name rather than by a blanket opt out.
SKOPS_TRUSTED_TYPES = [
    "numpy.dtype",
    "sklearn.tree._tree.Tree",
    "sklearn.neural_network._multilayer_perceptron.MLPRegressor",
    "sklearn.neural_network._stochastic_optimizers.AdamOptimizer",
]


def build_model(model_config: dict):
    model_type = model_config["type"]
    if model_type not in MODEL_REGISTRY:
        raise ValueError(
            f"Unknown model type '{model_type}'. "
            f"Available: {', '.join(sorted(MODEL_REGISTRY))}"
        )
    params = {k: v for k, v in model_config.items() if k != "type"}
    return MODEL_REGISTRY[model_type](**params)


def train(config_path: str) -> dict:
    config = load_config(config_path)

    data_path = config.data["path"]
    df = load_dataset(data_path)

    # Guard rail, not a formality. If a grade column reappears upstream the
    # model would look excellent and mean nothing, and that is exactly the
    # failure this project is built to avoid.
    leaked = [c for c in FORBIDDEN_COLUMNS if c in df.columns]
    if leaked:
        raise ValueError(
            f"Leakage: {', '.join(leaked)} present in the dataset. "
            "These are period grades and must be dropped in data preparation."
        )

    version = data_version(data_path)
    summary = dataset_summary(df)

    X_train, X_test, y_train, y_test = split_dataset(
        df,
        test_size=config.training["test_size"],
        random_state=config.training["random_state"],
    )

    feature_subset = config.data.get("features")
    X_train = select_features(X_train, feature_subset)
    X_test = select_features(X_test, feature_subset)

    preprocessor = build_preprocessor(
        X_train,
        numeric_strategy=config.training.get("numeric_impute", "median"),
        scale_numeric=config.training.get("scale_numeric", True),
    )
    pipeline = Pipeline(
        [("preprocess", preprocessor), ("model", build_model(config.model))]
    )

    mlflow.set_tracking_uri(config.mlflow["tracking_uri"])
    mlflow.set_experiment(config.mlflow["experiment_name"])

    with mlflow.start_run(run_name=config.run_name):
        pipeline.fit(X_train, y_train)

        metrics = compute_metrics(y_test, pipeline.predict(X_test))
        baseline = baseline_metrics(y_train, y_test)

        for key, value in config.model.items():
            mlflow.log_param(f"model_{key}", value)
        for key, value in config.training.items():
            mlflow.log_param(f"train_{key}", value)

        mlflow.log_param("data_path", data_path)
        mlflow.log_param("data_version", version)
        mlflow.log_param("data_rows", summary["rows"])
        mlflow.log_param("feature_set", "all" if feature_subset is None else "subset")
        mlflow.log_param("n_features_in", X_train.shape[1])
        mlflow.log_param("config_file", config_path)

        mlflow.log_metrics(metrics)
        mlflow.log_metrics({f"baseline_{k}": v for k, v in baseline.items()})
        mlflow.log_metric("mae_improvement_over_baseline",
                          round(baseline["mae"] - metrics["mae"], 4))
        mlflow.set_tag("data_version", version)

        mlflow.sklearn.log_model(
            pipeline, name="model", skops_trusted_types=SKOPS_TRUSTED_TYPES
        )

        passed, failures = check_thresholds(metrics, config.thresholds)
        mlflow.set_tag("threshold_check", "pass" if passed else "fail")

        run_id = mlflow.active_run().info.run_id

    model_dir = Path(config.training.get("model_dir", "models"))
    model_dir.mkdir(parents=True, exist_ok=True)

    report = {
        "run_id": run_id,
        "run_name": config.run_name,
        "config": config_path,
        "data_version": version,
        "dataset": summary,
        "metrics": metrics,
        "baseline": baseline,
        "thresholds": config.thresholds,
        "passed": passed,
        "failures": failures,
    }
    write_json(report, model_dir / "last_run.json")

    print("=" * 64)
    print(f"RUN: {config.run_name}  ({config.model['type']})")
    print("=" * 64)
    print(f"data      {data_path}  [{version}]")
    print(f"rows      {summary['rows']}, train/test "
          f"{len(X_train)}/{len(X_test)}, pass rate {summary['pass_rate']:.1%}")
    print(f"features  {X_train.shape[1]} in")
    print("-" * 64)
    print(f"{'metric':<18}{'model':>10}{'baseline':>12}")
    for name in ("mae", "rmse", "r2", "pass_accuracy"):
        print(f"{name:<18}{metrics[name]:>10.4f}{baseline[name]:>12.4f}")
    print("-" * 64)

    if not passed:
        print("THRESHOLD CHECK FAILED")
        for failure in failures:
            print(f"  {failure}")
    else:
        print("Threshold check passed.")

    return report


def main() -> int:
    parser = argparse.ArgumentParser(description="Train the grade model.")
    parser.add_argument("--config", default="configs/config.yaml")
    args = parser.parse_args()
    return 0 if train(args.config)["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
